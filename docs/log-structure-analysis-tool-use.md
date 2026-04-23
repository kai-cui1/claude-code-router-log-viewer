# Tool Use 日志内容分析报告

> 分析日期：2026-04-23
> 分析文件：`logs/router-logs/完整日志/02-第二句话/ccr-20260422172810.log`
> 文件大小：~6.8MB，共 2552 行

---

## 一、结论：日志中存在大量 tool_use 内容，但解析器完全未处理

该日志文件包含 **约 20+ 次工具调用**，全部是大模型（glm-5v-turbo）通过 tool_calls 机制返回给 agent 的指令。
当前 `log-parser.ts` 的 assistant 消息解析逻辑 **完全没有提取和展示这些工具调用**。

---

## 二、Tool Use 数据在日志中的存在形式

### 2.1 双格式记录

CCR（Claude Code Router）作为中间代理层，同时记录了两种格式的 tool_use 数据：

| 格式 | 日志字段 | 出现场景 | 示例行号 |
|------|----------|----------|----------|
| **OpenAI 格式** (上游原始) | `recieved data` / `tppe: "Original Response"` | 大模型返回的原始 chunk | 1138, 1139, 1173, 1174, ... |
| **Anthropic SSE 格式** (转发给客户端) | `send data` | CCR 转换后发给 Claude 客户端 | 1140, 1175, 1176, 1212, ... |

### 2.2 OpenAI 格式结构

字段路径：`data.choices[0].delta.tool_calls[0]`

```json
{
  "id": "call_709a1e9e7e0346cf8fa620ad",
  "index": 0,
  "type": "function",
  "function": {
    "name": "Read",
    "arguments": "{\"file_path\": \"/Users/.../01-刚启动ccr的第一句话\"}"
  }
}
```

关键点：
- `function.name` — 工具名称（Read、Bash、Glob、Grep 等）
- `function.arguments` — 工具参数（JSON 字符串）
- 同一调用可能分多个 chunk 传输（arguments 累积）

### 2.3 Anthropic SSE 格式结构

一次完整的 tool_use 在 SSE 中由 **三个事件** 组成：

```
1. content_block_start   → 声明这是一个 tool_use 块（含 id 和 name）
2. input_json_delta(s)   → 流式传递参数 JSON 片段（partial_json）
3. content_block_stop    → 标记块结束
4. message_delta         → stop_reason = "tool_use"
```

示例（行 1175-1177）：

```text
event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"call_a666daae501e48e39b2392b8","name":"Bash","input":{}}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"command\":\"ls -la ...\"}"}}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"tool_use",...}}
```

### 2.4 完整行号索引

以下为该文件中所有 tool_use 调用的行号及摘要：

| 行号范围 | reqId | 工具名 | 调用内容 |
|----------|-------|--------|----------|
| 1138-1149 | req-5 | **Read** | Read("01-刚启动ccr的第一句话") — 读取目录 |
| 1173-1184 | req-6 | **Bash** | `ls -la "01-刚启动ccr的第一句话"` — 列出目录文件 |
| 1210-1224 | req-7 | **Read** | Read(".../ccr-20260422172810.log", limit=100) — 读日志前100行 |
| 1293-1308 | req-9 | **Read** | Read(".../ccr-20260422172810.log") — 再次读取 |
| 1354-1365 | req-b | **Bash** | Bash 命令（工具调用） |
| 1433-1444 | req-c | **Bash** | `wc -l ...log` — 统计日志行数 |
| 1494-1505 | req-d | **Bash** | Bash 命令 |
| 1609-1621 | req-e | **Bash** | `cat ... \| python3 -c "..."` — 用 Python 分析日志结构 |
| 1764-1776 | req-f | **Bash** | Bash 命令 |
| 1816-1827 | req-g | **Bash** | Bash 命令 |
| 1875-1886 | req-h | **Bash** | Bash 命令 |
| 1976-1987 | req-i | **Bash** | Bash 命令 |
| 2061-2072 | req-j | **Bash** | Bash 命令 |
| 2118-2129 | req-k | **Bash** | Bash 命令 |
| 2185-2196 | req-l | **Bash** | Bash 命令 |
| 2334-2345 | req-m | **Bash** | Bash 命令 |
| 2419-2430 | req-n | **Bash** | Bash 命令 |
| 2538-2550 | req-o | **Bash** | `cat ... \| python3` — 展示 final request 详情 |

---

## 三、为什么会话展示区域没有显示

根本原因在 `packages/server/src/services/log-parser.ts` 的 assistant 消息解析逻辑中存在 **三道过滤**：

### 过滤 1：不读 OpenAI 格式的 tool_calls 字段

代码位置：`buildMessages()` 第 205-216 行 / `buildMergedMessages()` 第 466-471 行

```typescript
// 当前只处理这两种情况：
const delta = data.choices?.[0]?.delta;
const openaiContent = delta?.content || delta?.reasoning;  // ← 只取 content/reasoning
if (openaiContent) { content += openaiContent; }

else if (data.delta?.text) { content += data.delta.text; }   // ← Anthropic delta.text
// ❌ 完全没有处理 delta.tool_calls
```

**问题**：`recieved data` 行中的 `choices[0].delta.tool_calls[]` 被直接忽略。

### 过滤 2：显式排除 Anthropic SSE 的 input_json_delta

代码位置：`buildMessages()` 第 232-236 行 / `buildMergedMessages()` 第 482-484 行

```typescript
// Anthropic Messages API 格式：仅从 content_block_delta + text_delta 事件提取文本
// 排除 input_json_delta（工具调用JSON）和其他非文本类型
else if (json.type === 'content_block_delta'
    && json.delta?.type === 'text_delta'        // ← 只接受 text_delta
    && json.delta?.text) {
  content += json.delta.text;
}
// ❌ input_json_delta 被显式跳过
```

**问题**：`send data` 行中携带工具参数的 `input_json_delta` 事件被注释明确声明为"需要排除"。

### 过滤 3：isConversationalContent() 二次拦截

代码位置：第 130-141 行

```typescript
function isConversationalContent(text: string): boolean {
  const trimmed = text.trim();
  // 纯 JSON 对象 → 非对话内容（标题生成、工具调用结果等）
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try { JSON.parse(trimmed); return false; } catch { /* 不是合法JSON */ }
  }
  // 极短内容（< 15字符）且不含句子特征 → 可能是状态值或 ID
  if (trimmed.length < 15 && !/[。！？.!?\n]/.test(trimmed)) {
    return false;
  }
  return true;
}
```

**问题**：即使前两道过滤没拦住，拼出来的工具调用参数（如 `{"command":"ls -la","description":"..."}`）也会因为以 `{` 开头 `}` 结尾而被判定为"纯 JSON → 非对话内容 → 返回 false"。

---

## 四、数据流完整链路图

```
┌─────────────────────────────────────────────────────────────────────┐
│                        大模型 (glm-5v-turbo)                         │
│  返回 chunk: choices[0].delta.tool_calls[{name:"Bash", arguments}]  │
└──────────────────────────────┬──────────────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────────────┐
│                     CCR (Claude Code Router)                        │
│                                                                      │
│  ┌─ recieved data (记录上游原始响应)                                 │
│  │  data = '{"choices":[{"delta":{"tool_calls":[{...}]}}]}'          │
│  │  response = { same structure }  (tppe: "Original Response")       │
│  │                                                                   │
│  └─ send data (转换后发给 Claude 客户端)                             │
│     event: content_block_start  { type:"tool_use", name:"Bash" }     │
│     event: input_json_delta    { partial_json:"{\"command\":...}" }  │
│     event: content_block_stop                                            │
│     event: message_delta      { stop_reason:"tool_use" }              │
└──────────────────────────────┬──────────────────────────────────────┘
                               │
                               ▼  写入 .log 文件
┌─────────────────────────────────────────────────────────────────────┐
│                      log-parser.ts 解析流程                          │
│                                                                      │
│  ① sendDataLines 筛选 (type="send data" 或含 "data: ")               │
│  ② 遍历每行，尝试提取文本内容                                        │
│     ├─ OpenAI 路径：只看 delta.content / delta.reasoning             │
│     │   ❌ delta.tool_calls → 不处理                                  │
│     ├─ Anthropic SSE 路径：只看 text_delta                           │
│     │   ❌ input_json_delta → 显式排除                                │
│     └─ 其他格式 → skip                                               │
│  ③ isConversationalContent(content) 校验                            │
│     ├─ JSON 对象 → false → 丢弃                                      │
│     └─ 极短无标点 → false → 丢弃                                     │
│  ④ 结果：content 为空或不通过校验 → 不生成 assistant 消息            │
│                                                                      │
│  ✅ 最终效果：所有 tool_use 内容完全不可见                              │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 五、涉及的类型定义

当前 `@router-manager/models` 中的 `SessionMessage.role` 类型：

```typescript
// packages/shared/src/index.ts
type SessionMessageRole = 'user' | 'assistant' | 'system' | 'request' | 'route'
                       | 'metadata' | 'thinking';
```

**缺少** `'tool_use'` 角色。如果要展示工具调用，需要扩展此联合类型。

---

## 六、修复方向建议

### 方案 A：新增 tool_use 消息类型（推荐）

1. **扩展 SessionMessageRole**：增加 `'tool_use'` 类型
2. **修改 log-parser.ts**：
   - 从 `recieved data` 的 `delta.tool_calls[]` 提取工具名和参数
   - 或从 `send data` 的 `content_block_start(tool_use)` + `input_json_delta` 组装完整参数
   - 将结果包装为 `role: 'tool_use'` 的消息
3. **前端渲染**：为 `tool_use` 角色添加专用 UI 组件（展示工具名 + 参数折叠面板）

### 方案 B：将 tool_use 内联到 assistant 消息中

将工具调用作为 assistant 消息的一部分（类似 Claude Code UI 中的内联展示），不需要新角色类型，但需要修改消息内容的数据结构。

### 关键决策点

- **数据源选择**：用 OpenAI 格式（`recieved data`）还是 Anthropic 格式（`send data`）？
  - OpenAI 格式的 `arguments` 是完整 JSON 字符串，更易解析
  - Anthropic 格式的 `input_json_delta` 是分片流式数据，需要拼接
  - **建议优先使用 OpenAI 格式**（`recieved data` / `tppe="Original Response"`），数据更完整
- **粒度选择**：每个 tool_call 一条消息，还是同一轮的多条 tool_call 合并？
  - 同一轮（同一 reqId）可能有多个 tool_use（如 `content_block_start index:0` 和 `index:1`）
  - **建议按 tool_call id 分别生成消息**，保留完整调用链路
