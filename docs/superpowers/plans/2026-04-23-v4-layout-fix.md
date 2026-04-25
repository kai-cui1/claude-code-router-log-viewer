# v4 五栏布局修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复五栏时间线布局与 v4 原型的所有视觉偏差：行稀疏、路由/状态码拆分、Minimap 坏掉、system 气泡过大、token 重复、缺少组分隔线。

**Architecture:** 纯前端改动 `packages/web/src/app/logs/page.tsx`。核心变更：(1) 重写 `buildTimelineRows` 为语义分组算法 (2) 中心列过滤 token metadata (3) system 消息截断折叠 (4) Minimap 测量基准修正 (5) 组分隔线渲染。

**Tech Stack:** TypeScript, React, Tailwind CSS

---

### Task 1: 重写 buildTimelineRows — 语义分组替代时间窗口

**Files:**
- Modify: `packages/web/src/app/logs/page.tsx` (lines 112-168)

**问题:** 当前按 1200ms 时间窗口分组，导致 route/status/thinking/user/assistant 被拆散到不同行。原型是"一个逻辑时刻 = 一行"，同一时刻的所有参与者共享一行。

**方案:** 改为"请求组语义分组"——以 request 消息（CCR→M badge）为锚点，向前/向后收集属于同一交互周期的消息放入同一行。

- [ ] **Step 1: 替换 buildTimelineRows 函数体**

删除整个函数体（保留接口签名和 TimelineRow 类型），替换为：

```typescript
function buildTimelineRows(messages: SessionMessage[]): TimelineRow[] {
  if (messages.length === 0) return [];

  type ColKey = 'left' | 'ccrLeft' | 'center' | 'ccrRight' | 'right';

  const assignColumn = (msg: SessionMessage): ColKey => {
    switch (msg.role) {
      case 'assistant': case 'thinking': case 'tool_use':
        return 'left';
      case 'route': case 'metadata':
        return 'center';
      case 'request':
        return 'ccrLeft';
      case 'user': case 'system': case 'tool_result':
        return 'right';
      default:
        return 'right';
    }
  };

  // ★ 核心：按 request 组（对话轮次）分组，而非时间窗口
  // 每个 request 消息（CCR→M badge）开启一个新行，后续消息尽量填入当前行
  const rows: TimelineRow[] = [];
  let currentRow: TimelineRow = { timestamp: 0, left: null, ccrLeft: null, center: null, ccrRight: null, right: null };

  // 第一遍：找出所有 "行锚点" —— request 消息和独立左/右列消息
  const anchors: number[] = []; // messages 中作为新行起点的 index
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    // request 消息总是新行锚点（CCR→M badge）
    if (msg.role === 'request') {
      anchors.push(i);
      continue;
    }
    // assistant 消息（有实际内容输出的）也作为锚点
    if ((msg.role === 'assistant' || msg.role === 'thinking') && msg.content.length > 10) {
      // 检查前面是否已有 nearby anchor（避免太密集）
      const lastAnchor = anchors[anchors.length - 1];
      if (lastAnchor == null || i - lastAnchor > 3) {
        anchors.push(i);
      }
    }
  }

  // 第二遍：按锚点分配消息到行
  let anchorIdx = 0;
  for (let i = 0; i < messages.length; i++) {
    // 如果遇到下一个锚点且当前行非空，先保存当前行
    if (anchorIdx < anchors.length && i === anchors[anchorIdx]) {
      if (currentRow.left || currentRow.ccrLeft || currentRow.center || currentRow.ccrRight || currentRow.right) {
        rows.push(currentRow);
      }
      currentRow = { timestamp: messages[i].timestamp, left: null, ccrLeft: null, center: null, ccrRight: null, right: null };
      anchorIdx++;
    }

    const msg = messages[i];
    const col = assignColumn(msg);

    // 尝试放入当前目标列
    if (!currentRow[col]) {
      currentRow[col] = msg;
    } else {
      // 目标列已占用：尝试放入兼容的列
      const fallbacks: Record<ColKey, ColKey[]> = {
        left:       ['center', 'ccrLeft', 'ccrRight', 'right'],
        ccrLeft:    ['center', 'left', 'ccrRight', 'right'],
        center:     ['ccrLeft', 'ccrRight', 'left', 'right'],
        ccrRight:   ['center', 'left', 'ccrLeft', 'right'],
        right:      ['ccrRight', 'center', 'left', 'ccrLeft'],
      };
      for (const fallback of fallbacks[col]) {
        if (!currentRow[fallback]) {
          currentRow[fallback] = msg;
          break;
        }
      }
      // 所有列都满 → 强制开新行（极少发生）
      if (!currentRow[col] && !currentRow.left && !currentRow.ccrLeft && !currentRow.center && !currentRow.ccrRight && !currentRow.right) {
        rows.push(currentRow);
        currentRow = { timestamp: msg.timestamp, left: null, ccrLeft: null, center: null, ccrRight: null, right: null };
        currentRow[col] = msg;
      }
    }

    // ★ 合成 CCR→Agent 转发卡片（assistant + token 时）
    if (col === 'left' && msg.role === 'assistant' && msg.meta?.inputTokens != null && !currentRow.ccrRight) {
      currentRow.ccrRight = {
        id: `fw-${msg.id}`,
        role: 'metadata',
        timestamp: msg.timestamp,
        content: msg.content,
        meta: { ...msg.meta, _isForwardSummary: true as any },
        rawLineIndices: msg.rawLineIndices,
      } as SessionMessage;
    }
  }

  // 最后一行
  if (currentRow.left || currentRow.ccrLeft || currentRow.center || currentRow.ccrRight || currentRow.right) {
    rows.push(currentRow);
  }

  return rows;
}
```

- [ ] **Step 2: TypeScript 编译验证**

Run: `cd packages/web && npx tsc --noEmit`
Expected: 无错误

---

### Task 2: 中心列过滤 token metadata + system 消息截断

**Files:**
- Modify: `packages/web/src/app/logs/page.tsx` MessageBubble isMeta 分支 (lines ~1077-1132)
- Modify: `packages/web/src/app/logs/page.tsx` MessageBubble isUser 分支 (lines ~1134-1141)

#### Step 2a: 中心列不再显示 token metadata

在 `isMeta` 分支中，token metadata（`message.meta?.inputTokens`）的 indigo 卡片改为**不渲染**（返回 null）。这些 token 信息现在只出现在：
- 左列 assistant 下方（Model token bar）
- 右侧 CCR→A 过渡区（转发卡片 token bar）

找到 `if (message.meta?.inputTokens)` 块（约 line 1094），整个 if 块替换为：

```tsx
    // Token 元信息已在左侧 Model token 栏和右侧转发卡片中展示，中心列不再重复显示
    if (false && message.meta?.inputTokens) {
      return (...);  // 保留代码但永远不执行，或直接删除此块
    }
```

更干净的做法：直接删除或注释掉 lines 1094-1102 的 token 渲染块。

#### Step 2b: system 消息截断 + 折叠

找到 `isUser` 分支中 `role === 'system'` 的渲染（约 line 1134-1141）。当前 system 消息显示全文（可能数千字的 superpowers 技能内容）。

将 system 消息的渲染从：

```tsx
<div className="max-w-full rounded-2xl rounded-br-md px-3 py-2 text-sm leading-relaxed bg-[#2563eb] text-white">
  <div className="whitespace-pre-wrap break-words">{message.content}</div>
</div>
```

改为：

```tsx
<div className="flex justify-end my-1 gap-2 items-start">
  <div className="max-w-[90%] rounded-xl rounded-br-md px-3 py-1.5 text-xs leading-relaxed bg-blue-600/80 text-blue-100 border border-blue-400/30">
    <div className="flex items-center gap-1 mb-1 text-[9px] font-medium text-blue-300 opacity-80">
      <span>&lt;system&gt;</span>
    </div>
    <div className="whitespace-pre-wrap break-words max-h-[120px] overflow-y-auto text-[11px] leading-relaxed opacity-90">
      {message.content.length > 200 ? message.content.slice(0, 200) + '\n\n... (' + message.content.length + ' chars)' : message.content}
    </div>
  </div>
</div>
```

关键变化：
- 加 `<span>&lt;system&gt;</span>` 标签头区分于 user 消息
- `max-h-[120px] overflow-y-auto` 限制最大高度
- 超过 200 字符时截断并显示总长度
- 字号从 `text-sm` 缩小到 `text-xs`
- 背景用半透明 `bg-blue-600/80` 区别于 user 的实心蓝色

- [ ] **Step 3: TypeScript 编译验证**

Run: `cd packages/web && npx tsc --noEmit`
Expected: 无错误

---

### Task 3: CcrToLeftBadge 内容截断

**Files:**
- Modify: `packages/web/src/app/logs/page.tsx` CcrToLeftBadge 组件 (lines ~1003-1018)

badge 显示了完整 URL（如 `POST /v1/messages?beta=true`），在 12% 列中溢出。

将 badge 内的 `{message.content}` 截断：

```tsx
<span className="text-[9px] opacity-70 truncate max-w-[80px]" title={message.content}>
  {message.content.length > 25 ? message.content.slice(0, 22) + '...' : message.content}
</span>
```

- [ ] **Step 4: TypeScript 编译验证**

---

### Task 4: Minimap 测量基准修正

**Files:**
- Modify: `packages/web/src/app/logs/page.tsx` SessionMinimap 组件 measure 函数 (lines ~843-874)

**问题：** 当前用 `wrapper.offsetTop`（相对于 scrollContainer）+ `scrollContainer.scrollHeight` 计算百分比。当 header 区域很高时，DOM 元素的 `offsetTop` 可能超出 scrollHeight 范围导致负值或 >100% 值。

**方案：改用 `getBoundingClientRect()` 相对于可视区域计算位置：

替换 measure 函数的核心计算逻辑：

```typescript
const measure = () => {
  const container = scrollContainerRef.current;
  const wrapper = contentWrapperRef.current;
  if (!container || !wrapper) return;

  const containerRect = container.getBoundingClientRect();
  const wrapperRect = wrapper.getBoundingClientRect();
  // 可视滚动区域高度
  const visibleHeight = containerRect.height;

  if (visibleHeight <= 10) return;

  const raw: Array<{ absTop: number; height: number }> = [];

  for (const m of messages) {
    const el = msgRefs.current.get(m.id);
    if (!el) continue;
    const h = el.offsetHeight;
    if (h <= 0) continue;
    // 使用 getBoundingClientRect 获取相对于容器顶部的偏移
    const elRect = el.getBoundingClientRect();
    const relativeTop = elRect.top - containerRect.top;
    raw.push({ absTop: relativeTop, height: h });
  }

  if (raw.length === 0) return;

  const firstTop = raw[0].absTop;
  const lastBottom = raw[raw.length - 1].absTop + raw[raw.length - 1].height;
  const span = Math.max(lastBottom - firstTop, 1);
  // bodySpan 是消息区域占可视区域的百分比（不是 scrollHeight 百分比）
  const topOffsetPct = (firstTop / visibleHeight) * 100;
  const bodySpanPct = Math.min(100 - topOffsetPct, (span / visibleHeight) * 100);

  const blocks = raw.map(r => {
    const topPct = Math.max(0, topOffsetPct + ((r.absTop - firstTop) / span) * bodySpanPct);
    const heightPct = Math.max(0.5, Math.min(40, (r.height / visibleHeight) * 100));
    return { topPct, heightPct };
  });

  blocksRef.current = blocks;
  forceUpdate();
};
```

关键变化：
- `wrapper.offsetTop` → `el.getBoundingClientRect().top - containerRect.top`（相对于可视区域）
- `container.scrollHeight` → `containerRect.height`（可视高度）
- `headerPct` 基于 `firstTop / visibleHeight` 计算（header 在可视区域中的占比）
- 高度百分比上限从 50% 降到 40%（防止单条消息占半屏）

- [ ] **Step 5: TypeScript 编译验证**

---

### Task 5: 组分隔线渲染

**Files:**
- Modify: `packages/web/src/app/logs/page.tsx` rows.map 回调 (lines ~605-660)

**问题：** 不同 reqId 的对话组之间没有视觉分隔线。Session 数据中有 `requestGroups` 字段（`reqId, startTime, endTime, messageCount`），可用于插入分隔线。

**方案：** 在 rows.map 循环中，检测是否跨越了 requestGroup 边界，在对应行前插入分隔线 div。

在 `{rows.map((row, idx) => (` 之前添加预处理：

```tsx
// 预计算每个 row 对应的 group 边界
const groupBoundaries = useMemo(() => {
  if (!selectedSession?.requestGroups) return new Set<number>();
  const bounds = new Set<number>();
  let groupIdx = 0;
  for (let i = 0; i < rows.length; i++) {
    // 简查当前行的 timestamp是否跨过了下一个 group 的 startTime
    while (groupIdx < selectedSession.requestGroups!.length - 1
           && rows[i].timestamp >= selectedSession.requestGroups[groupIdx + 1].startTime) {
      groupIdx++;
    }
    if (groupIdx > 0) bounds.add(i);  // 第 groupIdx 个组的起始行需要分隔线
  }
  return bounds;
}, [rows, selectedSession?.requestGroups]);
```

然后在 rows.map 内部，在每个 row div 之前：

```tsx
{groupBoundaries.has(idx) && (
  <div key={`sep-${idx}`} className="h-px mx-4 my-2" style={{
    background: 'linear-gradient(to right, transparent, var(--border), transparent)',
  }} />
)}
<div key={`row-${idx}-${row.timestamp}`} ...>
```

- [ ] **Step 6: TypeScript 编译验证**

---

### Task 6: CcrToRightCard 微调

**Files:**
- Modify: `packages/web/src/app/logs/page.tsx` CcrToRightCard 组件 (lines ~1022-1051)

上一轮已做了截断和 markdown 清理，做最终微调：

- 确保 `overflow-hidden` 生效
- 卡片内边距从 `p-1.5` 减小到 `p-1`
- token 栏字体从 `text-[8px]` 到 `text-[7px]`
- 整体加 `max-h-[120px] overflow-hidden` 防止极端情况溢出

- [ ] **Step 7: TypeScript 编译验证 + 视觉检查**

Run: `cd packages/web && npx tsc --noEmit`
Expected: 无错误

---

## 文件变更总览

| 文件 | Task | 改动 |
|------|------|------|
| `packages/web/src/app/logs/page.tsx` | 1 | buildTimelineRows 重写为语义分组 |
| `packages/web/src/app/logs/page.tsx` | 2a | 中心列过滤 token metadata |
| `packages/web/src/app/logs/page.tsx` | 2b | system 消息截断折叠 |
| `packages/web/src/app/logs/page.tsx` | 3 | CcrLeftBadge URL 截断 |
| `packages/web/src/app/logs/page.tsx` | 4 | Minimap getBoundingClientRect 修正 |
| `packages/web/src/app/logs/page.tsx` | 5 | 组分隔线渲染 |
| `packages/web/src/app/logs/page.tsx` | 6 | CcrToRightCard 最终微调 |

## 验证清单

1. `cd packages/web && npx tsc --noEmit` 通过
2. 浏览器打开日志页面，选择有数据的文件
3. 对比 v4 原型 `docs/prototype-3column.html` 检查：
   - [ ] 行密度明显提升（一个对话轮次占 3-5 行而非 10+ 行）
   - [ ] 路由标签和状态码在同一行或相邻行
   - [ ] 探活 badge 紧凑无溢出
   - [ ] system 消息有高度限制和截断
   - [ ] Minimap 色块从上到下顺序排列，无负值
   - [ ] 不同对话组之间有分隔线
   - [ ] 中心列无重复 token 信息
   - [ ] CCR→A 转发卡片紧凑（~2行文本 + token 栏）
