# Raw ↔ 会话双向关联功能 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实现 Raw 数据面板与会话面板的双向关联：可配置分页、点击 Raw 行跳转到对应会话消息并高亮。

**Architecture:** 后端在构建 SessionMessage 时注入 `rawLineIndices`（记录聚合源行的文件索引）；前端构建反向映射 Map，Raw 摘要行可点击触发 scrollIntoView + 高亮动画。无 reqId 的行用时间戳就近匹配作为 fallback。

**Tech Stack:** TypeScript, Express, Next.js (React), Tailwind CSS

---

### Task 1: 后端 — SessionMessage 新增 rawLineIndices 字段

**Files:**
- Modify: `packages/server/src/services/log-parser.ts`
- Modify: `packages/shared/src/index.ts` (or wherever SessionMessage type is defined)

#### Step 1: 更新 SessionMessage 类型定义

SessionMessage 接口新增可选字段：

```typescript
export interface SessionMessage {
  id: string;
  role: string;
  content: string;
  timestamp: number;
  /** 贡献了此消息的原始日志行在文件中的索引（0-based），用于 Raw ↔ 会话反向映射 */
  rawLineIndices?: number[];
}
```

找到当前 SessionMessage 定义位置并添加该字段。

#### Step 2: 创建带索引的行类型 + 修改 parseLogStream

在 `log-parser.ts` 顶部新增类型：

```typescript
/** 带有原始文件行索引的 LogLine（运行时注入，不改变 LogLine 本身） */
export type IndexedLogLine = LogLine & { _lineIndex: number };
```

修改 `parseLogStream` 使其 yield 带索引的对象：

```typescript
export async function* parseLogStreamWithIndex(filePath: string) {
  const file = await fs.open(filePath, 'r');
  const rl = readline.createInterface({ input: file.createReadStream(), crlfDelay: Infinity });
  let lineIndex = 0;
  for await (const line of rl) {
    const parsed = parseLine(line as string);
    if (parsed) {
      (parsed as IndexedLogLine)._lineIndex = lineIndex;
      yield parsed as IndexedLogLine;
    }
    lineIndex++;
  }
}
```

保留原有 `parseLogStream` 不变（其他地方可能引用），新增 `parseLogStreamWithIndex`。

#### Step 3: 修改 buildFileSession 使用带索引的流

修改 `buildFileSession` 函数签名和内部逻辑，使用 `parseLogStreamWithIndex` 替代 `parseLogStream`：

```typescript
export async function buildFileSession(filePath: string, dir: string): Promise<Session | null> {
  const fullPath = path.isAbsolute(filePath) ? filePath : path.join(dir, filePath);
  const allLines: IndexedLogLine[] = [];

  for await (const line of parseLogStreamWithIndex(fullPath)) {
    allLines.push(line);
  }

  // ... 其余不变，但 allLines 现在是 IndexedLogLine[] ...

  // 传递给 buildMergedMessages 时类型兼容（IndexedLogLine 是 LogLine 子类型）
  const messages = buildMergedMessages(sortedGroups);
  // ...
}
```

同时需要更新 `log-reader.ts` 中调用 `buildFileSession` 的路径，确保传入的是带索引的数据。最简单的方式：让 `getFileSession` 内部改用 `parseLogStreamWithIndex` 并将结果传给 `buildFileSession`。

实际上更简洁的做法：**直接在 `log-reader.ts` 的 `getFileSession` 中用 `parseLogStreamWithIndex` 收集带索引的行，然后调 `buildFileSession`**。而 `buildFileSession` 接受 `IndexedLogLine[]`。

#### Step 4: 修改 buildMergedMessages 记录 rawLineIndices

这是核心改动。在 `buildMergedMessages` 中每个 `allMessages.push({...})` 处添加 `rawLineIndices`：

**request 消息：**
```typescript
      allMessages.push({
        id: `msg-${++idCounter}`,
        role: 'request',
        timestamp: incomingLine.time,
        content: `${req.method} ${req.url}`,
        rawLineIndices: [(incomingLine as IndexedLogLine)._lineIndex],
      });
```

**user/system 消息：**
```typescript
              allMessages.push({
                id: `msg-${++idCounter}`,
                role: msg.role,
                timestamp: line.time,
                content: text,
                rawLineIndices: [(line as IndexedLogLine)._lineIndex],
              });
```

**assistant 消息（需要在循环中收集索引）：**
```typescript
    if (sendDataLines.length > 0) {
      let content = '';
      let firstTime = sendDataLines[0].time;
      const assistantIndices: number[] = [];

      for (const line of sendDataLines) {
        assistantIndices.push((line as IndexedLogLine)._lineIndex);
        // ... 现有的解析逻辑不变 ...

      if (content && isConversationalContent(content)) {
        allMessages.push({
          id: `msg-${++idCounter}`,
          role: 'assistant',
          timestamp: firstTime,
          content,
          rawLineIndices: assistantIndices,
        });
      }
    }
```

**thinking 消息（同样收集索引）：**
```typescript
    if (recvDataLines.length > 0) {
      let reasoning = '';
      let recvFirstTime = recvDataLines[0].time;
      const thinkingIndices: number[] = [];

      for (const line of recvDataLines) {
        thinkingIndices.push((line as IndexedLogLine)._lineIndex);
        // ... 现有的解析逻辑不变 ...

      if (reasoning.trim()) {
        allMessages.push({
          id: `msg-${++idCounter}`,
          role: 'thinking',
          timestamp: recvFirstTime,
          content: reasoning.trim(),
          rawLineIndices: thinkingIndices,
        });
      }
    }
```

**route 消息：**
```typescript
      allMessages.push({
        id: `msg-${++idCounter}`,
        role: 'route',
        timestamp: routeLine.time,
        content: routeLine.requestUrl ?? '',
        rawLineIndices: [(routeLine as IndexedLogLine)._lineIndex],
      });
```

**metadata 消息：**
```typescript
      allMessages.push({
        id: `msg-${++idCounter}`,
        role: 'metadata',
        timestamp: completedLine.time,
        content: `${sc}`,
        rawLineIndices: [(completedLine as IndexedLogLine)._lineIndex],
      });
```

#### Step 5: 同步修改 buildMessages

`buildMessages()` 也需要同样的改动。它接收 `lines: LogLine[]` 参数——改为接收 `IndexedLogLine[]`（或内部 cast）。在每个 push 处添加对应的 `rawLineIndices`。

注意 `buildSession()` 调用了 `buildMessages(lines)`，所以也需要确保传入带索引的行。

#### Step 6: 修改 log-reader.ts 使用带索引的流

修改 `getFileSession` 函数，使用 `parseLogStreamWithIndex`：

```typescript
import { parseLogStream, parseLogStreamWithIndex, buildSession, buildFileSession } from './log-parser.js';
// ...

export async function getFileSession(filePath: string, dir: string): Promise<Session | null> {
  const fullPath = path.isAbsolute(filePath) ? filePath : path.join(dir, filePath);
  const allLines: LogLine[] = [];

  for await (const line of parseLogStreamWithIndex(fullPath)) {  // 改用 WithIndex 版本
    allLines.push(line);
  }

  if (allLines.length < 2) return null;

  const relName = path.relative(dir, fullPath);
  return buildFileSession(allLines, relName);  // allLines 现在带 _lineIndex
}
```

同样修改 `readLogs` 和 `getSession` 如果它们也走 `buildSession`/`buildMessages` 路径。

#### Step 7: 验证 TypeScript 编译

Run: `cd packages/server && npx tsc --noEmit`
Expected: 无错误

---

### Task 2: 前端 — 分页参数可配置

**Files:**
- Modify: `packages/web/src/app/logs/page.tsx`

#### Step 1: 修改 RAW_PAGE_SIZE 默认值

```typescript
const RAW_PAGE_SIZE = 20000;  // 从 50 改为 20000
```

#### Step 2: 新增 pageSize state 和输入框

在组件 state 区域新增：

```typescript
const [rawPageSize, setRawPageSize] = useState(20000);
```

#### Step 3: 修改分页栏 UI

找到分页栏 JSX（约第 401-415 行），在 `[上一页] [下一页]` 按钮之前插入输入框：

```tsx
            {/* 分页栏（sticky 固定在顶部） */}
            <div className="sticky top-0 z-10 flex items-center justify-between px-4 py-2 bg-[var(--background)] border-b border-[var(--border)]">
              <span className="text-xs text-[var(--text-muted)]">
                第 {(rawPage - 1) * rawPageSize + 1}-{Math.min(rawPage * rawPageSize, rawTotal)} 行 / 共 {rawTotal} 行
              </span>
              <div className="flex gap-2 items-center">
                <span className="text-xs text-[var(--text-muted)]">每页</span>
                <input
                  type="number"
                  min={10}
                  max={50000}
                  value={rawPageSize}
                  onChange={e => {
                    const v = parseInt(e.target.value) || 20000;
                    setRawPageSize(Math.min(50000, Math.max(10, v)));
                  }}
                  onKeyDown={e => { if (e.key === 'Enter') fetchRaw(1); }}
                  onBlur={() => fetchRaw(1)}
                  className="w-20 px-2 py-1 text-sm rounded bg-[var(--card-bg)] border border-[var(--border)] text-[var(--foreground)] text-center font-mono"
                />
                <button disabled={rawPage <= 1 || loadingRaw} onClick={() => fetchRaw(rawPage - 1)}
                  className="px-2 py-0.5 text-xs rounded bg-[var(--card-bg)] border border-[var(--border)] disabled:opacity-30 hover:bg-[var(--sidebar-bg)]">
                  &larr; 上一页
                </button>
                <button disabled={(rawPage * rawPageSize) >= rawTotal || loadingRaw} onClick={() => fetchRaw(rawPage + 1)}
                  className="px-2 py-0.5 text-xs rounded bg-[var(--card-bg)] border border-[var(--border)] disabled:opacity-30 hover:bg-[var(--sidebar-bg)]">
                  下一页 &rarr;
                </button>
              </div>
            </div>
```

注意：所有原来使用 `RAW_PAGE_SIZE` 的地方改为使用 `rawPageSize` state 变量（`fetchRaw` 函数中）。

#### Step 4: 修改 fetchRaw 使用 rawPageSize

确保 `fetchRaw` 函数中使用 `rawPageSize` 而非常量 `RAW_PAGE_SIZE`：

```typescript
const params = new URLSearchParams();
params.set('pageSize', String(rawPageSize));  // 用 state 变量
```

---

### Task 3: 前端 — Raw 点击跳转 + 会话高亮

**Files:**
- Modify: `packages/web/src/app/logs/page.tsx`

#### Step 1: 新增状态变量

```typescript
// Raw ↔ 会话关联
const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
```

#### Step 2: 构建 rawLineIndex → messageId 反向映射

在 session 数据加载后（`setSelectedSession(data)` 之后或用 useMemo），构建映射：

```tsx
import { useMemo } from 'react';

// 在组件内：
const rawToMsgMap = useMemo(() => {
  const map = new Map<number, string>();
  if (!selectedSession?.messages) return map;
  for (const msg of selectedSession.messages) {
    if (msg.rawLineIndices) {
      for (const idx of msg.rawLineIndices) {
        map.set(idx, msg.id);
      }
    }
  }
  return map;
}, [selectedSession]);
```

#### Step 3: 新增跳转+高亮函数

```typescript
const jumpToMessageFromRaw = useCallback((globalLineIdx: number, reqId?: string, time?: number) => {
  // 优先通过 rawLineIndex 精确匹配
  const targetId = rawToMsgMap.get(globalLineIdx);
  if (targetId) {
    highlightAndScroll(targetId);
    return;
  }

  // Fallback: 无 reqId 的行用时间戳就近匹配
  if (time && selectedSession) {
    let nearest: { id: string; diff: number } | null = null;
    for (const msg of selectedSession.messages) {
      const diff = Math.abs(msg.timestamp - time);
      if (!nearest || diff < nearest.diff) {
        nearest = { id: msg.id, diff };
      }
    }
    if (nearest) {
      highlightAndScroll(nearest.id);
    }
  }
}, [rawToMsgMap, selectedSession]);

const highlightAndScroll = useCallback((msgId: string) => {
  setHighlightedMsgId(msgId);
  const el = msgRefs.current.get(msgId);
  if (el && detailRef.current) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  // 3 秒后清除高亮
  setTimeout(() => setHighlightedMsgId(null), 3000);
}, []);
```

#### Step 4: 修改 MessageBubble 支持高亮

在 `MessageBubble` 组件的最外层 div 上添加条件高亮 class：

```tsx
<div
  key={msg.id}
  ref={(el) => { if (el) msgRefs.current.set(msg.id, el); }}
  data-msg-id={msg.id}
  className={`transition-all duration-300 ${msg.id === highlightedMsgId ? 'ring-2 ring-blue-400 rounded-2xl' : ''}`}
>
  <MessageBubble message={msg} model={selectedSession.model} />
</div>
```

#### Step 5: 修改 Raw 摘要行增加点击按钮

在 Raw 面板的摘要 header div 上添加点击事件。找到渲染 Raw 行的代码（约第 438-456 行），修改 summary header：

```tsx
                      <div
                        key={globalIdx}
                        className="rounded-lg border border-[var(--border)] overflow-hidden"
                      >
                          {/* 摘要行 — 可点击跳转到对应会话消息 */}
                          <div
                            className="flex items-center gap-2 px-3 py-2 bg-[var(--card-bg)] cursor-pointer select-none text-xs hover:bg-[var(--sidebar-bg)] transition-colors"
                            onClick={() => jumpToMessageFromRaw(
                              globalIdx,
                              line.reqId,
                              line.time
                            )}
                            title="点击定位到对应会话消息"
                          >
                            <span className="text-blue-400 text-[10px]">↗</span>
                            <span className="text-[var(--text-muted)] w-7 text-right flex-shrink-0 font-mono">{globalIdx}</span>
                            <span className="text-[var(--text-muted)] w-16 flex-shrink-0 font-mono">{timeStr}</span>
                            <span className="truncate text-[var(--foreground)] flex-1">{summary}</span>
                          </div>
```

关键变化：
- 整个 summary header 变为 `cursor-pointer` + `onClick`
- 左侧增加蓝色 ↗ 图标提示可点击
- `hover:bg-[var(--sidebar-bg)]` 提供悬停反馈
- 调用 `jumpToMessageFromRaw(globalIdx, line.reqId, line.time)` 传入三个参数用于精确/模糊匹配

#### Step 6: 验证前端编译

确认无语法错误，dev server 正常运行。

---

## 文件变更总览

| 文件 | Task | 改动 |
|------|------|------|
| `packages/shared/src/index.ts` (或 types 定义处) | 1 | SessionMessage 新增 `rawLineIndices?: number[]` |
| `packages/server/src/services/log-parser.ts` | 1 | 新增 IndexedLogLine 类型、parseLogStreamWithIndex、buildMergedMessages/buildMessages 所有 push 处加 rawLineIndices |
| `packages/server/src/services/log-reader.ts` | 1 | getFileSession/readLogs/getSession 改用 parseLogStreamWithIndex |
| `packages/web/src/app/logs/page.tsx` | 2 | RAW_PAGE_SIZE 默认值 20000 + 输入框 |
| `packages/web/src/app/logs/page.tsx` | 3 | 反向映射 Map + jumpToMessageFromRaw + highlightAndScroll + MessageBubble 高亮 + Raw 摘要行点击 |
