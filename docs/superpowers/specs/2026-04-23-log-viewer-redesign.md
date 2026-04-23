# 日志查看器三区时间线重设计

> 日期：2026-04-23
> 状态：已批准
> 关联分析：[tool_use 分析](../../log-structure-analysis-tool-use.md) | [缺失数据分析](../../log-structure-analysis-missing-data.md)

---

## 一、设计目标

将日志查看器从「聊天记录视图」升级为 **Agent 工作轨迹序列图**，完整呈现 CCR 日志中所有数据：

| 区域 | 代表方 | 展示内容 |
|------|--------|---------|
| **左侧** | 大模型 | 文本回复、工具调用(tool_use)、思维链(thinking)、Agent 思考文字 |
| **中间** | CCR 路由器 | 路由决策、状态码、耗时、Token 用量、模型选择、SSE 转发记录 |
| **右侧** | Agent/用户 | 用户消息、System Prompt、Request Body、工具结果(tool_result) |

**关键决策**：
- 布局：三区严格时间线对齐（序列图风格）
- 信息密度：智能折叠（高容量内容默认折叠）
- Minimap：保留并扩展颜色图例
- 数据源优先级：OpenAI 格式（recieved data）为主，Anthropic 格式（send data）补充独有字段

---

## 二、数据模型变更

### 2.1 SessionMessage role 扩展

```typescript
// packages/shared/src/index.ts

export interface SessionMessage {
  id: string;
  // === 新增角色类型 ===
  role: 'user' | 'assistant' | 'system' | 'request' | 'route' | 'metadata'
      | 'thinking'
      | 'tool_use'        // 新增：大模型的工具调用指令
      | 'tool_result';    // 新增：工具执行结果
  timestamp: number;
  content: string;
  /** 新增：结构化元数据（用于 tool_use / tool_result 等需要额外信息的消息） */
  meta?: {
    /** tool_use: 工具名 (Read, Bash, Glob, ...) */
    name?: string;
    /** tool_use: 调用 ID */
    callId?: string;
    /** tool_result: 关联的 callId */
    toolUseId?: string;
    /** tool_result: 是否为错误 */
    isError?: boolean;
    /** usage: token 统计 */
    inputTokens?: number;
    outputTokens?: number;
    cacheReadTokens?: number;
    stopReason?: string;       // end_turn | tool_use
    /** CCR: SSE 转发的 chunk 数量 */
    sseChunkCount?: number;
    /** CCR: 模型选择信息 */
    modelSelection?: string;
  };
  rawLineIndices?: number[];
}
```

### 2.2 新增 Session 辅助字段

```typescript
export interface Session {
  // ... 现有字段不变 ...
  /** 新增：该会话包含的请求组列表（用于渲染轮次分隔线） */
  requestGroups?: RequestGroupInfo[];
}

export interface RequestGroupInfo {
  reqId: string;
  startTime: number;
  endTime: number;
  messageCount: number;  // 该组的消息数
}
```

---

## 三、Parser 变更 (`log-parser.ts`)

### 3.1 核心原则变更

**旧逻辑**：只提取对话文本，过滤掉所有"非对话"内容
**新逻辑**：提取所有有意义的数据，按来源归入对应角色

### 3.2 数据提取策略

```
对于每个 reqId 组的日志行：
│
├─ level=30 (CCR 自身) → 中间列消息
│   ├─ incoming request     → role: 'request' (保持不变)
│   ├─ final request        → role: 'route' + 扩展 meta (URL, headers)
│   ├─ Using think model    → role: 'metadata' + meta.modelSelection
│   ├─ request completed    → role: 'metadata' + meta (status, time)
│   └─ Model * tokenizer    → role: 'metadata' (低优先级)
│
├─ type='request body' → 右侧消息
│   ├─ messages[role=user]    → role: 'user' (保持不变)
│   ├─ messages[role=system]  → role: 'system' (保持不变)
│   ├─ messages[role=assistant][type=text]  → ★ 新增 role: 'assistant'
│   │   └─ 提取 assistant 历史消息中的文本内容
│   └─ messages[role=user][type=tool_result] → ★ 新增 role: 'tool_result'
│       └─ 提取 tool_use_id + content (可含错误信息)
│
├─ tppe='Original Response' / type='recieved data' → 左侧消息
│   ├─ delta.content          → role: 'assistant' (保持不变)
│   ├─ delta.reasoning_content → role: 'thinking' (保持不变)
│   └─ delta.tool_calls[]     → ★ 新增 role: 'tool_use'
│       └─ 提取 name + arguments (完整 JSON)
│
└─ type='send data' → 中间列补充消息
    ├─ message_delta.usage     → 附加到最近的 metadata 消息
    │   └─ 或生成独立的 usage 摘要消息
    └─ content_block_start/stop 计数 → sseChunkCount 元数据
```

### 3.3 `buildMergedMessages()` 重写要点

1. **遍历顺序不变**：按 reqId 组按时间排序
2. **每组的消息构建改为多通道输出**：
   - 左侧通道（modelOutput）：from_model 数据
   - 中间通道（ccrMeta）：level=30 + send data 统计
   - 右侧通道（agentInput）：from_agent 数据
3. **时间戳对齐**：所有消息带精确 timestamp，前端按 timestamp 排序后分列渲染
4. **去除 `isConversationalContent()` 过滤**：此函数不再用于丢弃消息，仅用于决定默认折叠状态

### 3.4 折叠状态判定规则

```typescript
function getDefaultFoldState(role: string, content: string): 'collapsed' | 'expanded' {
  switch (role) {
    case 'assistant':
    case 'user':
      return 'expanded';           // 对话文本始终展开
    case 'tool_use':
      return 'collapsed';          // 工具调用默认折叠（显示名称+参数预览）
    case 'tool_result':
      return 'collapsed';          // 工具结果默认折叠（显示摘要+错误标记）
    case 'thinking':
      return 'collapsed';          // 思维链默认折叠
    case 'system':
      return 'collapsed';          // System prompt 默认折叠（通常很长）
    default:
      return 'expanded';
  }
}
```

---

## 四、前端渲染变更 (`page.tsx`)

### 4.1 布局结构重构

```
当前布局:
  [文件列表] | [会话面板(单列居中)] [Minimap] | [Raw抽屉]

目标布局:
  [文件列表] | [三区时间线面板              ] [Minimap] | [Raw抽屉]
                 |  左(42%)  | 中(16%) | 右(42%)  |
```

**消息容器**从单列 `max-w-3xl mx-auto` 改为三列 flex 布局：

```tsx
// 消息列表容器
<div className="flex gap-2 px-4">
  {/* 左列：Model → Agent */}
  <div className="flex-1 flex flex-col items-start gap-3" style={{flex: '4.2'}}>
    {leftMessages.map(msg => <MessageBubble key={msg.id} message={msg} />)}
  </div>

  {/* 中列：CCR */}
  <div className="flex flex-col items-center gap-2" style={{flex: '1.6', maxWidth: '140px'}}>
    {centerMessages.map(msg => <CcrMetaBubble key={msg.id} message={msg} />)}
  </div>

  {/* 右列：Agent → Model */}
  <div className="flex-1 flex flex-col items-end gap-3" style={{flex: '4.2'}}>
    {rightMessages.map(msg => <MessageBubble key={msg.id} message={msg} />)}
  </div>
</div>
```

### 4.2 时间线对齐实现

**方案**：不使用 CSS grid 的行对齐（因为每行高度不固定），而是采用 **虚拟行** 概念：

1. 所有消息按 timestamp 排序
2. 将消息按时间窗口分组（如同一秒内的消息视为同一"逻辑行"）
3. 每个逻辑行渲染为一个 flex row，三列各自填充或留空
4. 使用 CSS `align-items: flex-start` 让不同高度的消息顶部对齐

```tsx
interface TimelineRow {
  timestamp: number;
  left: SessionMessage | null;   // 可能为空（该时刻模型无输出）
  center: SessionMessage | null;
  right: SessionMessage | null;  // 可能为空（该时刻 agent 无输入）
}

// 构建时间线行
function buildTimelineRows(messages: SessionMessage[]): TimelineRow[] {
  // 1. 按 timestamp 分组（容差 500ms）
  // 2. 每组内按 role 分配到 left/center/right
  // 3. 返回行数组
}
```

### 4.3 MessageBubble 组件扩展

新增 role 的渲染规格：

#### `tool_use`（左侧）
```
┌──────────────────────────────────────┐
│ 🔧 Read          call_709a1e    [▶] │  ← 橙色标签 + ID + 折叠按钮
│ "file_path": ".../01-刚启动..."     │  ← 参数预览（单行截断）
└──────────────────────────────────────┘
展开后:
┌──────────────────────────────────────┐
│ 🔧 Read          call_709a1e    [-] │
│ {                                   │
│   "file_path": "/Users/.../...",    │  ← 完整 JSON 格式化
│   "limit": 100                      │
│ }                                   │
└──────────────────────────────────────┘
```
- 背景：`#1c1917`（深棕）
- 边框：`#78350f`（橙褐）
- 标签：`#fbbf24`（琥珀色）

#### `tool_result`（右侧）
```
┌──────────────────────────────────────┐
│ ✅ Result  ← Read call_709a    [▶] │  ← 绿色标签 + 关联 call ID
│ EISDIR: illegal operation on...     │  ← 结果预览（首行）
└──────────────────────────────────────┘
```
- 背景：`#064e3b`（深绿）
- 边框：`#065f46`
- 错误结果：红色文字 + ❌ 图标

#### `CcrMetaBubble`（中间列专用组件）
```
┌──────────┐
│ ⚡ think  │  ← 模型选择
│ POST /v1 │  ← 请求方法+路径
├──────────┤
│ → .cn    │  ← 路由目标
│ 200 8.9s │  ← 状态码 + 耗时
├──────────┤
│ 📊 25k   │  ← Token 用量
│ end_turn │  ← stop_reason
├──────────┤
│ ↗ 220    │  ← SSE 转发 chunk 数（虚线边框）
└──────────┘
```
- 紧凑型卡片，宽度受限（~120px）
- 字体缩小（8-10px）
- 多个 meta 消息垂直堆叠

#### 轮次分隔线
```
── req-5 ~ req-o ── 工具调用循环（14 轮）────────────────
```
- 在每个 reqId 组的第一个消息前插入
- 灰色小字，显示 reqId 范围和简要描述
- 帮助用户理解对话的阶段划分

### 4.4 Minimap 扩展

新增颜色映射：

| 角色 | 颜色 | 色值 |
|------|------|------|
| user/system | 蓝 | `#2563eb` |
| assistant | 紫 | `#8b5cf6` |
| **tool_use** | **橙** | **`#d97706`** (新增) |
| **tool_result** | **绿** | **`#059669`** (新增) |
| thinking | 靛蓝 | `#6366f1` |
| route | 黄 | `#ca8a04` |
| metadata (status) | 绿圆 | `#16a34a` |
| metadata (CCR其他) | 灰 | `#6b7280` |
| request | 灰 | `#4b5563` |

Minimap 的 block 高度仍按 DOM 实际测量，新增角色的色块自动使用新颜色。

---

## 五、实施步骤概要

### Phase 1: 类型 + Parser（后端）
1. 扩展 `SessionMessage.role` 联合类型 + `meta` 字段
2. 重写 `buildMergedMessages()` 实现三通道提取
3. 新增 `tool_use` 提取逻辑（从 recieved data.tool_calls）
4. 新增 `tool_result` 提取逻辑（从 request body messages）
5. 新增 assistant 历史文本提取（从 request body assistant messages）
6. 新增 usage/stop_reason 提取（从 message_delta）
7. 新增 CCR 元信息提取（model-selection 等）
8. 构建 `requestGroups` 用于轮次分隔线

### Phase 2: 前端布局 + 组件
9. 重构消息容器为三列 flex 布局
10. 实现 `buildTimelineRows()` 时间线行分组算法
11. 实现 `CcrMetaBubble` 中间列组件
12. 扩展 `MessageBubble` 支持 tool_use / tool_result 渲染
13. 实现智能折叠交互（点击展开/收起）
14. 添加轮次分隔线组件
15. 扩展 Minimap 颜色图例

### Phase 3: 打磨 + 测试
16. 验证大文件（6000 行）的性能
17. 验证 Raw ↔ 会话双向导航仍然工作
18. 边界情况处理（空列、超长内容、单列溢出等）

---

## 六、不做的事项

- 不做拖拽调整列宽（固定比例 42:16:42 已足够）
- 不做消息搜索/过滤增强（后续迭代）
- 不做导出功能增强（后续迭代）
- 不拆分 page.tsx 为多个文件（本次聚焦功能，不重构架构）
- 不修改 Raw 数据面板（保持原样）
