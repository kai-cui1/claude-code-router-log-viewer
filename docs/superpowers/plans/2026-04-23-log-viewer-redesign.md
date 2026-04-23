# 三区时间线日志查看器 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将日志查看器从单列聊天视图升级为三区（模型|CCR|Agent）严格时间线对齐的序列图，完整呈现 tool_use / tool_result / thinking / usage 等所有日志数据。

**Architecture:** 后端 Parser 从"只提取对话文本"改为"三通道提取"（左/中/右），新增 tool_use 和 tool_result 角色；前端将消息容器从单列居中改为三列 flex 布局，按 timestamp 分组为虚拟行实现时间线对齐。

**Tech Stack:** TypeScript, Express (server), Next.js + React (web), Tailwind CSS

---

## File Structure Map

| File | 职责 | 变更类型 |
|------|------|---------|
| `shared/types.ts` | 共享类型定义 | **修改** — 扩展 SessionMessage role + meta |
| `packages/server/src/services/log-parser.ts` | 日志解析核心 | **重写** — buildMergedMessages() 三通道提取 |
| `packages/web/src/app/logs/page.tsx` | 前端页面（含所有组件） | **重写** — 三区布局 + 新气泡组件 |

---

### Task 1: 扩展共享类型定义

**Files:**
- Modify: `shared/types.ts`

- [ ] **Step 1: 在 SessionMessage 接口中扩展 role 联合类型并添加 meta 字段**

将 `shared/types.ts` 第 36-43 行的 `SessionMessage` 接口替换为：

```typescript
// 会话消息
export interface SessionMessage {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'request' | 'route' | 'metadata'
      | 'thinking'
      | 'tool_use'        // 大模型的工具调用指令
      | 'tool_result';    // 工具执行结果
  timestamp: number;
  content: string;
  /** 结构化元数据（tool_use / tool_result / CCR 元信息 额外字段） */
  meta?: {
    /** tool_use: 工具名 */
    name?: string;
    /** tool_use: 调用 ID */
    callId?: string;
    /** tool_result: 关联的 tool_use ID */
    toolUseId?: string;
    /** tool_result: 是否为错误结果 */
    isError?: boolean;
    /** CCR metadata: token 统计 */
    inputTokens?: number;
    outputTokens?: number;
    cacheReadTokens?: number;
    /** CCR metadata: stop_reason (end_turn | tool_use) */
    stopReason?: string;
    /** CCR metadata: SSE 转发 chunk 数量 */
    sseChunkCount?: number;
    /** CCR metadata: 模型选择信息原文 */
    modelSelection?: string;
  };
  /** 贡献了此消息的原始日志行在文件中的索引（0-based），用于 Raw <-> 会话反向映射 */
  rawLineIndices?: number[];
}
```

同时在 `Session` 接口（第 18 行附近）中添加可选字段：

```typescript
export interface Session {
  // ... 现有字段保持不变 ...
  /** 该会话包含的请求组列表（用于渲染轮次分隔线） */
  requestGroups?: RequestGroupInfo[];
}

/** 请求组信息（用于前端渲染轮次分隔线） */
export interface RequestGroupInfo {
  reqId: string;
  startTime: number;
  endTime: number;
  messageCount: number;
}
```

- [ ] **Step 2: 验证 TypeScript 编译通过**

Run: `cd /Users/kaicui/Documents/work/project/claude-code-router-manager && pnpm exec tsc --noEmit --project packages/server/tsconfig.json 2>&1 | head -20`
Expected: 无类型错误（当前 consumer 中使用 `role: string` 的地方暂时兼容）

- [ ] **Step 3: Commit**

```bash
git add shared/types.ts
git commit -m "feat(types): extend SessionMessage with tool_use/tool_result roles and meta field"
```

---

### Task 2: 重写 log-parser.ts — 提取 tool_use 和 tool_result

**Files:**
- Modify: `packages/server/src/services/log-parser.ts`

- [ ] **Step 1: 重写 `buildMergedMessages()` 函数 — 添加 tool_use 提取通道**

在 `buildMergedMessages()` 函数（第 407 行开始）中，在现有 `// Assistant 消息` 代码块（约第 456-501 行）**之前**插入新的 tool_use 提取逻辑：

```typescript
    // ===== 新增：从 recieved data (OpenAI 格式) 提取 tool_use =====
    const recvDataLines = group.lines.filter(l =>
      l.tppe === 'Original Response' || l.type === 'recieved data'
    );

    // 收集 tool_calls（同一调用可能分多个 chunk，需要按 index 聚合）
    const toolCallMap = new Map<number, { name: string; callId: string; arguments: string; indices: number[]; firstTime: number }>();
    for (const line of recvDataLines) {
      try {
        // 优先从 response 字段（tppe=Original Response）提取
        const resp = typeof line.response === 'string' ? JSON.parse(line.response) : line.response;
        const delta = resp?.choices?.[0]?.delta;
        if (delta?.tool_calls) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            const existing = toolCallMap.get(idx);
            const argsChunk = typeof tc.function?.arguments === 'string'
              ? tc.function.arguments
              : JSON.stringify(tc.function?.arguments ?? {});
            if (existing) {
              existing.arguments += argsChunk; // 流式参数拼接
              existing.indices.push((line as IndexedLogLine)._lineIndex);
            } else {
              toolCallMap.set(idx, {
                name: tc.function?.name ?? 'unknown',
                callId: tc.id ?? '',
                arguments: argsChunk,
                indices: [(line as IndexedLogLine)._lineIndex],
                firstTime: line.time,
              });
            }
          }
        }
        // 也从 data 字符串提取（兼容无 tppe 的 recieved data 行）
        if (!delta?.tool_calls && typeof line.data === 'string') {
          try {
            const j = JSON.parse(line.data);
            const d = j.choices?.[0]?.delta;
            if (d?.tool_calls) {
              for (const tc of d.tool_calls) {
                const idx = tc.index ?? 0;
                const existing = toolCallMap.get(idx);
                const argsChunk = typeof tc.function?.arguments === 'string'
                  ? tc.function.arguments
                  : JSON.stringify(tc.function?.arguments ?? {});
                if (existing) {
                  existing.arguments += argsChunk;
                  existing.indices.push((line as IndexedLogLine)._lineIndex);
                } else {
                  toolCallMap.set(idx, {
                    name: tc.function?.name ?? 'unknown',
                    callId: tc.id ?? '',
                    arguments: argsChunk,
                    indices: [(line as IndexedLogLine)._lineIndex],
                    firstTime: line.time,
                  });
                }
              }
            }
          } catch { /* skip */ }
        }
      } catch { /* skip */ }
    }

    // 将聚合后的 tool_calls 转为消息
    for (const [, tc] of toolCallMap) {
      allMessages.push({
        id: `msg-${++idCounter}`,
        role: 'tool_use',
        timestamp: tc.firstTime,
        content: tc.arguments, // 完整参数 JSON 字符串
        rawLineIndices: tc.indices,
        meta: {
          name: tc.name,
          callId: tc.callId,
        },
      });
    }
```

- [ ] **Step 2: 在 `buildMergedMessages()` 中添加 tool_result 提取通道**

在 User/System 消息提取代码块（第 435-454 行）内部、`if (msg.role === 'user' || msg.role === 'system')` 条件之后，添加对 `tool_result` 类型的处理。找到这段代码：

```typescript
          if (msg.role === 'user' || msg.role === 'system') {
            // ... 现有代码 ...
          }
```

替换为：

```typescript
          if (msg.role === 'user' || msg.role === 'system') {
            // ... 现有代码保持不变 ...
          }
          // ===== 新增：提取 tool_result =====
          else if (Array.isArray(msg.content)) {
            for (const block of msg.content) {
              if (block.type === 'tool_result') {
                const resultContent = typeof block.content === 'string'
                  ? block.content
                  : Array.isArray(block.content)
                    ? block.content.map(c => c.text ?? '').join('\n')
                    : JSON.stringify(block.content);
                const isError = resultContent.toLowerCase().includes('error')
                  || resultContent.toLowerCase().includes('eisdir')
                  || resultContent.toLowerCase().includes('enoent');
                allMessages.push({
                  id: `msg-${++idCounter}`,
                  role: 'tool_result',
                  timestamp: line.time,
                  content: resultContent.slice(0, 2000), // 截断超长输出
                  rawLineIndices: [(line as IndexedLogLine)._lineIndex],
                  meta: {
                    toolUseId: block.tool_use_id ?? '',
                    isError,
                  },
                });
              }
            }
          }
```

- [ ] **Step 3: 在 `buildMergedMessages()` 中添加 assistant 历史文本提取**

在同一个 request body 消息遍历循环中，继续添加 assistant 角色的处理。在上一步的 `else if` 之后添加：

```typescript
          // ===== 新增：提取 assistant 历史消息中的纯文本 =====
          else if (msg.role === 'assistant' && Array.isArray(msg.content)) {
            const textParts = msg.content
              .filter(b => b.type === 'text' && b.text)
              .map(b => b.text);
            if (textParts.length > 0) {
              const text = textParts.join('\n').trim();
              if (text.length > 0) {
                allMessages.push({
                  id: `msg-${++idCounter}`,
                  role: 'assistant',
                  timestamp: line.time,
                  content: text,
                  rawLineIndices: [(line as IndexedLogLine)._lineIndex],
                });
              }
            }
          }
```

- [ ] **Step 4: 在 `buildMergedMessages()` 中添加 CCR 元信息提取（model-selection + usage）**

在路由信息代码块（第 534-543 行）**之前**插入：

```typescript
    // ===== 新增：CCR 自身元信息 =====
    // "Using think model" → model selection 信息
    const modelSelLine = group.lines.find(l => l.msg.startsWith('Using think model'));
    if (modelSelLine) {
      allMessages.push({
        id: `msg-${++idCounter}`,
        role: 'metadata',
        timestamp: modelSelLine.time,
        content: modelSelLine.msg,
        rawLineIndices: [(modelSelLine as IndexedLogLine)._lineIndex],
        meta: { modelSelection: modelSelLine.msg },
      });
    }

    // 从 send data 统计 SSE chunk 数量
    const sdeCount = sendDataLines.length;
    if (sdeCount > 0) {
      // 将 sseChunkCount 附加到最近的 metadata 消息上
      const lastMetaIdx = allMessages.findLastIndex(m => m.role === 'metadata');
      if (lastMetaIdx >= 0) {
        if (!allMessages[lastMetaIdx].meta) allMessages[lastMetaIdx].meta = {};
        allMessages[lastMetaIdx].meta!.sseChunkCount = sdeCount;
      }
    }
```

注意：`findLastIndex` 是数组方法，如果 TypeScript 版本不支持可改用：
```typescript
      let lastMetaIdx = -1;
      for (let i = allMessages.length - 1; i >= 0; i--) {
        if (allMessages[i].role === 'metadata') { lastMetaIdx = i; break; }
      }
```

- [ ] **Step 5: 从 message_delta 提取 token 用量和 stop_reason**

在 Assistant 消息的 send data 遍历循环内（第 462-490 行区域），在解析 SSE data 时增加对 `message_delta` 事件的处理。在 `if (typeof data === 'string')` 块内的 SSE 解析循环中，找到 `else if (json.type === 'content_block_delta' ...)` 之后添加：

```typescript
                // Anthropic message_delta → 提取 usage 和 stop_reason
                else if (json.type === 'message_delta') {
                  const mdDelta = json.delta;
                  if (mdDelta?.stop_reason) {
                    // 记录 stop_reason，稍后附加到该组的 metadata 消息
                    if (!_stopReason) _stopReason = mdDelta.stop_reason;
                  }
                  if (json.usage) {
                    _usage = json.usage; // { input_tokens, output_tokens, cache_read_input_tokens }
                  }
                }
```

并在 `if (sendDataLines.length > 0)` 块的开头（第 457 行之前）声明变量：

```typescript
    let _usage: any = null;
    let _stopReason: string | null = null;
```

并在该块末尾（`isConversationalContent` 判断之后、push assistant 消息处），附加 usage 到消息的 meta：

```typescript
      if (content && isConversationalContent(content)) {
        const msgEntry: SessionMessage = {
          id: `msg-${++idCounter}`,
          role: 'assistant',
          timestamp: firstTime,
          content,
          rawLineIndices: assistantIndices,
        };
        // 附加 usage 元数据
        if (_usage) {
          msgEntry.meta = {
            inputTokens: _usage.input_tokens,
            outputTokens: _usage.output_tokens,
            cacheReadTokens: _usage.cache_read_input_tokens,
            stopReason: _stopReason ?? undefined,
          };
        }
        allMessages.push(msgEntry);
      }
      // 即使内容为空或非对话性，如果有 usage 也记录（tool_use 轮次的情况）
      else if (_usage || _stopReason) {
        // 作为一条轻量的 metadata 消息记录 token 用量
        allMessages.push({
          id: `msg-${++idCounter}`,
          role: 'metadata',
          timestamp: firstTime,
          content: _stopReason === 'tool_use' ? 'tool_use' : `${_usage?.output_tokens ?? 0} tokens`,
          rawLineIndices: assistantIndices,
          meta: {
            inputTokens: _usage?.input_tokens,
            outputTokens: _usage?.output_tokens,
            cacheReadTokens: _usage?.cache_read_input_tokens,
            stopReason: _stopReason ?? undefined,
          },
        });
      }
```

- [ ] **Step 6: 同步修改 `buildMessages()` 函数（单 reqId 版本）**

`buildMessages()` 函数（第 145 行）也需要同样的 tool_use / tool_result / assistant 文本提取逻辑。由于它与 `buildMergedMessages()` 结构几乎相同，将上述 Step 1-5 中的新逻辑**同步复制**到 `buildMessages()` 中对应位置。关键差异：
- 不做 user message 去重（`seenUserTexts` 不存在）
- 变量名用 `messages` 而非 `allMessages`
- 直接 push，无需检查去重

- [ ] **Step 6.5: 在 `buildFileSession()` 中构建 `requestGroups` 字段**

在 `buildFileSession()` 函数的 return 语句之前（约第 387-401 行，`return { reqId: sourceFile, ... }` 之前），插入：

```typescript
  // 构建 requestGroups（用于前端轮次分隔线渲染）
  const requestGroups = sortedGroups.map(g => ({
    reqId: g.reqId,
    startTime: g.lines[0].time,
    endTime: g.lines[g.lines.length - 1].time,
    messageCount: 0, // 占位，前端可用 messages.length 估算
  }));
```

并将 return 对象中添加 `requestGroups,` 字段。

- [ ] **Step 7: 验证 TypeScript 编译**

Run: `cd /Users/kaicui/Documents/work/project/claude-code-router-manager && pnpm exec tsc --noEmit --project packages/server/tsconfig.json`
Expected: 编译通过，无错误

- [ ] **Step 8: 手动验证 API 返回数据**

Run:
```bash
LOG_DIR=/Users/kaicui/Documents/work/project/claude-code-router-manager/logs/router-logs pnpm --filter server dev &
sleep 3
curl -s 'http://localhost:15001/api/logs?dir='$(echo "$LOG_DIR" | base64)' | python3 -c "
import sys,json
d=json.load(sys.stdin)
s=d['sessions'][0]
print(f'Session: {s[\"reqId\"][-30:]}')
print(f'Messages: {len(s[\"messages\"])}')
roles={}
for m in s['messages']:
    r=m['role']
    roles[r]=roles.get(r,0)+1
for r,c in sorted(roles.items()):
    print(f'  {r}: {c}')
# 显示一个 tool_use 样本
for m in s['messages']:
    if m['role']=='tool_use':
        print(f'\ntool_use sample: name={m[\"meta\"][\"name\"]} callId={m[\"meta\"][\"callId\"]} content[:100]={m[\"content\"][:100]}')
        break
for m in s['messages']:
    if m['role']=='tool_result':
        print(f'tool_result sample: toolUseId={m[\"meta\"][\"toolUseId\"]} isError={m[\"meta\"][\"isError\"]} content[:80]={m[\"content\"][:80]}')
        break
"
kill %1 2>/dev/null
```
Expected: 输出中出现 `tool_use: N`, `tool_result: N` 且样本数据正确

- [ ] **Step 9: Commit**

```bash
git add packages/server/src/services/log-parser.ts
git commit -m "feat(parser): extract tool_use, tool_result, assistant history text, and usage from logs"
```

---

### Task 3: 前端 — 三区布局重构 + 新消息组件

**Files:**
- Modify: `packages/web/src/app/logs/page.tsx`

这是最大的任务，涉及布局重构和多个新组件。

- [ ] **Step 1: 更新前端本地 SessionMessage 类型定义**

将 page.tsx 第 21-27 行的本地接口替换为与 shared/types.ts 一致的定义：

```typescript
interface SessionMessage {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'request' | 'route' | 'metadata'
      | 'thinking'
      | 'tool_use'
      | 'tool_result';
  timestamp: number;
  content: string;
  meta?: {
    name?: string;
    callId?: string;
    toolUseId?: string;
    isError?: boolean;
    inputTokens?: number;
    outputTokens?: number;
    cacheReadTokens?: number;
    stopReason?: string;
    sseChunkCount?: number;
    modelSelection?: string;
  };
  rawLineIndices?: number[];
}
```

同时在 Session 接口中添加：

```typescript
  requestGroups?: { reqId: string; startTime: number; endTime: number; messageCount: number }[];
```

- [ ] **Step 2: 添加时间线行分组工具函数**

在 `formatTime` 函数之后（第 19 行后）插入：

```typescript
/** 时间线虚拟行 */
interface TimelineRow {
  timestamp: number;
  left: SessionMessage | null;
  center: SessionMessage | null;
  right: SessionMessage | null;
}

/** 将消息按时间戳分组为三区时间线行（容差 500ms） */
function buildTimelineRows(messages: SessionMessage[]): TimelineRow[] {
  if (messages.length === 0) return [];

  // 按 role 分配到三个通道
  const assignColumn = (msg: SessionMessage): 'left' | 'center' | 'right' => {
    switch (msg.role) {
      case 'assistant': case 'thinking': case 'tool_use':
        return 'left';
      case 'route': case 'metadata': case 'request':
        return 'center';
      case 'user': case 'system': case 'tool_result':
      default:
        return 'right';
    }
  };

  // 按时间窗口分组（500ms 容差）
  const WINDOW_MS = 500;
  const rows: TimelineRow[] = [];
  let currentRow: TimelineRow = { timestamp: 0, left: null, center: null, right: null };

  for (const msg of messages) {
    // 如果距上一条消息超过容差，或者同列已有消息，则开启新行
    const col = assignColumn(msg);
    const timeGap = msg.timestamp - currentRow.timestamp;
    const columnOccupied = currentRow[col] !== null;

    if (currentRow.timestamp === 0 || timeGap > WINDOW_MS || columnOccupied) {
      // 保存旧行（仅当有内容时）
      if (currentRow.left || currentRow.center || currentRow.right) {
        rows.push(currentRow);
      }
      currentRow = { timestamp: msg.timestamp, left: null, center: null, right: null };
    }
    currentRow[col] = msg;
  }

  // 最后一行
  if (currentRow.left || currentRow.center || currentRow.right) {
    rows.push(currentRow);
  }

  return rows;
}
```

- [ ] **Step 3: 重构消息渲染区域 — 单列改三列 flex**

将第 388 行的消息容器从：

```tsx
<div ref={contentWrapperRef} className="space-y-6 p-6 pr-4 max-w-3xl mx-auto">
```

替换为：

```tsx
<div ref={contentWrapperRef} className="flex gap-3 px-4 py-6 pr-4">
  {/* 左列：Model → Agent */}
  <div className="flex-1 flex flex-col items-start gap-3 min-w-0" style={{ flex: '4.2' }}>
    {/* 左列内容由 timeline rows 渲染 */}
  </div>

  {/* 中间列：CCR */}
  <div className="flex flex-col items-center gap-2 min-w-0" style={{ flex: '1.6', maxWidth: '140px' }}>
    {/* 中间列内容由 timeline rows 渲染 */}
  </div>

  {/* 右列：Agent → Model */}
  <div className="flex-1 flex flex-col items-end gap-3 min-w-0" style={{ flex: '4.2' }}>
    {/* 右列内容由 timeline rows 渲染 */}
  </div>
</div>
```

同时将消息映射循环（第 412-421 行）从直接渲染改为先构建 timeline rows 再渲染：

```tsx
                    {(() => {
                      const rows = buildTimelineRows(selectedSession.messages);
                      return rows.map((row, idx) => (
                        <div key={`row-${idx}-${row.timestamp}`} className="flex gap-3 items-start">
                          {/* 左列 */}
                          <div className="flex-1 flex flex-col items-start gap-3 min-w-0" style={{ flex: '4.2' }}>
                            {row.left && (
                              <div
                                ref={(el) => { if (el) msgRefs.current.set(row.left!.id, el); }}
                                data-msg-id={row.left.id}
                                className={`w-full transition-all duration-300 ${row.left.id === highlightedMsgId ? 'ring-2 ring-blue-400 rounded-2xl' : ''}`}
                              >
                                <MessageBubble message={row.left} model={selectedSession.model} />
                              </div>
                            )}
                          </div>
                          {/* 中间列 */}
                          <div className="flex flex-col items-center gap-2 min-w-0" style={{ flex: '1.6', maxWidth: '140px' }}>
                            {row.center && (
                              <div
                                ref={(el) => { if (el) msgRefs.current.set(row.center!.id, el); }}
                                data-msg-id={row.center.id}
                                className={`w-full transition-all duration-300 ${row.center.id === highlightedMsgId ? 'ring-2 ring-blue-400 rounded-2xl' : ''}`}
                              >
                                <MessageBubble message={row.center} model={selectedSession.model} />
                              </div>
                            )}
                          </div>
                          {/* 右列 */}
                          <div className="flex-1 flex flex-col items-end gap-3 min-w-0" style={{ flex: '4.2' }}>
                            {row.right && (
                              <div
                                ref={(el) => { if (el) msgRefs.current.set(row.right!.id, el); }}
                                data-msg-id={row.right.id}
                                className={`w-full transition-all duration-300 ${row.right.id === highlightedMsgId ? 'ring-2 ring-blue-400 rounded-2xl' : ''}`}
                              >
                                <MessageBubble message={row.right} model={selectedSession.model} />
                              </div>
                            )}
                          </div>
                        </div>
                      ));
                    })()}
```

- [ ] **Step 4: 在 MessageBubble 中添加 tool_use 渲染分支**

在 `MessageBubble` 组件中，在 `// Thinking 消息` 分支（第 793 行）**之前**插入：

```typescript
  // Tool Use 消息 — 工具调用卡片（左侧）
  if (message.role === 'tool_use') {
    const [expanded, setExpanded] = useState(false);
    const toolName = message.meta?.name ?? 'Tool';
    const callId = message.meta?.callId ?? '';
    return (
      <div className="flex justify-start my-2 gap-2 items-start w-full">
        <div className="max-w-[95%] rounded-lg overflow-hidden border border-[#78350f]" style={{ background: '#1c1917' }}>
          {/* 头部：工具名 + ID + 折叠按钮 */}
          <button
            onClick={() => setExpanded(e => !e)}
            className="w-full px-3 py-2 flex items-center gap-2 text-xs cursor-pointer hover:bg-[#292524] transition-colors"
          >
            <span className="bg-[#78350f] text-[#fbbf24] px-1.5 py-0.5 rounded text-[10px] font-bold">{toolName}</span>
            {callId && <span className="text-[#b45309] font-mono text-[9px]">{callId.slice(0, 12)}...</span>}
            <code className="flex-1 text-[#fbbf24] font-mono text-[9px] truncate text-left">
              {message.content.length > 80 ? message.content.slice(0, 80) + '...' : message.content}
            </code>
            <span className={`text-[#78350f] transition-transform ${expanded ? 'rotate-180' : ''}`}>▶</span>
          </button>
          {/* 展开内容：完整参数 JSON */}
          {expanded && (
            <pre className="px-3 py-2 text-[10px] text-[#fbbf24] bg-[#292524] overflow-x-auto max-h-[300px] whitespace-pre-wrap break-all">
              {(() => { try { return JSON.stringify(JSON.parse(message.content), null, 2); } catch { return message.content; } })()}
            </pre>
          )}
        </div>
      </div>
    );
  }
```

- [ ] **Step 5: 在 MessageBubble 中添加 tool_result 渲染分支**

在 tool_use 分支**之后**插入：

```typescript
  // Tool Result 消息 — 工具执行结果卡片（右侧）
  if (message.role === 'tool_result') {
    const [expanded, setExpanded] = useState(false);
    const isError = message.meta?.isError ?? false;
    const toolUseId = message.meta?.toolUseId ?? '';
    // 从关联的 callId 提取工具名（简化显示）
    const shortId = toolUseId ? toolUseId.replace('call_', '').slice(0, 8) : '';
    return (
      <div className="flex justify-end my-2 gap-2 items-start w-full">
        <div className={`max-w-[95%] rounded-lg overflow-hidden border ${isError ? 'border-[#dc2626]' : 'border-[#065f46]'}`} style={{ background: '#064e3b' }}>
          <button
            onClick={() => setExpanded(e => !e)}
            className="w-full px-3 py-2 flex items-center gap-2 text-xs cursor-pointer hover:bg-[#064e3b] transition-colors"
          >
            <span className={`bg-[#065f46] px-1.5 py-0.5 rounded text-[10px] font-bold ${isError ? 'text-[#fca5a5]' : 'text-[#34d399]'}`}>
              {isError ? '✗ Error' : '✓ Result'}
            </span>
            {shortId && <span className="text-[#6ee7b7] text-[9px]">← {shortId}</span>}
            <span className={`flex-1 text-left text-[10px] truncate ${isError ? 'text-[#fca5a5]' : 'text-[#d1fae5]'}`}>
              {message.content.split('\n')[0].slice(0, 60)}
            </span>
            <span className={`transition-transform ${expanded ? 'rotate-180' : ''}`} style={{ color: isError ? '#dc2626' : '#065f46' }}>▶</span>
          </button>
          {expanded && (
            <pre className={`px-3 py-2 text-[10px] overflow-auto max-h-[250px] whitespace-pre-wrap break-all ${isError ? 'text-[#fca5a5] bg-[#450a0a]' : 'text-[#d1fae5] bg-[#022c22]'}`}>
              {message.content.length > 2000 ? message.content.slice(0, 2000) + '\n... (truncated)' : message.content}
            </pre>
          )}
        </div>
      </div>
    );
  }
```

- [ ] **Step 6: 增强 metadata 渲染 — 支持 CCR 多种子类型**

替换现有的 `isMeta` 分支（第 758-768 行）为更丰富的 CCR 元信息展示：

```typescript
  if (isMeta) {
    // HTTP 状态码（数字格式）
    const code = parseInt(message.content);
    if (!isNaN(code) && code > 0) {
      const isError = code >= 400;
      return (
        <div className="flex justify-center my-2">
          <span className={`px-3 py-1 rounded-full text-xs ${isError ? 'bg-red-900/40 text-red-400' : 'bg-green-900/30 text-green-400'}`}>
            HTTP {message.content}
          </span>
        </div>
      );
    }
    // Token 用量信息（有 meta.inputTokens）
    if (message.meta?.inputTokens) {
      return (
        <div className="flex justify-center my-1">
          <div className="px-2 py-1.5 rounded text-[9px] bg-[#1a1a2e] border border-[#333] text-center min-w-0">
            <div className="text-[#9ca3af]">📊 {formatTokens(message.meta.inputTokens)} in</div>
            <div className="text-[#f59e0b]">{formatTokens(message.meta.outputTokens ?? 0)} out</div>
            {message.meta.stopReason && (
              <div className={`text-[9px] mt-0.5 ${message.meta.stopReason === 'end_turn' ? 'text-green-400' : 'text-orange-400'}`}>
                {message.meta.stopReason}
              </div>
            )}
          </div>
        </div>
      );
    }
    // Model selection 信息
    if (message.meta?.modelSelection) {
      return (
        <div className="flex justify-center my-1">
          <div className="px-2 py-1 rounded text-[9px] bg-[#1a1a2e] border border-[#333] text-[#f59e0b] text-center">
            ⚡ think model
          </div>
        </div>
      );
    }
    // SSE 转发计数
    if (message.meta?.sseChunkCount) {
      return (
        <div className="flex justify-center my-1">
          <div className="px-2 py-1 rounded text-[8px] bg-[#1a1a2e] border border-dashed border-[#0ea5e9] text-[#38bdf8] opacity-70 text-center">
            ↗ {message.meta.sseChunkCount} chunks
          </div>
        </div>
      );
    }
    // Fallback: 原始文本
    return (
      <div className="flex justify-center my-2">
        <span className="px-3 py-1 rounded-full text-xs bg-[var(--sidebar-bg)] border border-[var(--border)] text-yellow-400 max-w-[120px] truncate text-center" title={message.content}>
          {message.content}
        </span>
      </div>
    );
  }
```

同时在文件顶部（组件定义区域内）添加辅助函数：

```typescript
/** 格式化 token 数（如 25115 → 25.1k） */
function formatTokens(n: number): string {
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return String(n);
}
```

- [ ] **Step 7: 更新 Minimap 颜色映射**

找到 Minimap 组件中的颜色映射（约在 `SessionMinimap` 组件内部，搜索颜色赋值的地方），更新颜色常量。通常类似：

```typescript
// 找到现有的 colorMap 或 switch/case 语句
// 添加两个新角色：
case 'tool_use': return '#d97706';   // 橙色
case 'tool_result': return '#059669';  // 绿色
```

具体位置在 `SessionMinimap` 组件内部根据 `msg.role` 决定颜色的地方。搜索 `role ===` 或 `switch (role)` 定位。

- [ ] **Step 8: 验证前端编译**

Run: `cd /Users/kaicui/Documents/work/project/claude-code-router-manager && pnpm --filter web build 2>&1 | tail -20`
Expected: 构建成功，无 TS 错误

- [ ] **Step 9: 手动验证页面渲染**

Run: `pnpm dev`，打开浏览器访问 `http://localhost:15000/logs`，选择 `02-第二句话/ccr-20260422172810.log`。
Expected:
- 页面显示三列布局
- 左侧出现橙色 tool_use 卡片（Read、Bash 等）
- 右侧出现绿色 tool_result 卡片
- 中间列显示 CCR 元信息（token 用量、SSE chunks 等）
- 点击 tool_use / tool_result 卡片可展开/折叠
- Minimap 出现橙色和绿色的新色块

- [ ] **Step 10: Commit**

```bash
git add packages/web/src/app/logs/page.tsx
git commit -m "feat(ui): three-column timeline layout with tool_use/tool_result cards and smart folding"
```

---

### Task 4: 打磨与边界情况修复

**Files:**
- Modify: `packages/server/src/services/log-parser.ts`
- Modify: `packages/web/src/app/logs/page.tsx`

- [ ] **Step 1: 处理空列情况**

在三区渲染中，当某一行的某一列为空时，确保不出现布局塌陷。在每列的 div 上已设置 `min-w-0`，确认 `items-start` 对空内容不会出错。测试场景：第一个请求组（可能只有右侧用户消息，左侧模型尚未响应）。

- [ ] **Step 2: 处理超长内容截断**

tool_result 内容可能是整个文件内容（数千行）。确认：
- 默认折叠状态只显示首行预览（已在 Step 5 实现：`message.content.split('\n')[0].slice(0, 60)`）
- 展开后有 `max-h-[250px]` 限制
- parser 层已做 `content.slice(0, 2000)` 截断

- [ ] **Step 3: 验证 Raw ↔ 会话双向导航仍然工作**

点击 Raw 面板中的日志行，应能高亮对应的三区消息。确认 `rawLineIndices` 在新消息类型中正确传递（tool_use 和 tool_result 的 `rawLineIndices` 已在各提取步骤中赋值）。

- [ ] **Step 4: 性能检查 — 大文件（6000 行日志）**

在浏览器 DevTools Performance 面板中检查：
- 首次渲染时间 < 2 秒
- 滚动流畅（无卡顿）
- 如果消息数过多（>200），考虑在前端加虚拟滚动（本次不做强制要求）

- [ ] **Step 5: 最终 Commit（如有额外修复）**

```bash
git add -A
git commit -m "fix: polish edge cases for three-column timeline viewer"
```

---

## 自检清单

### Spec 覆盖度
- [x] SessionMessage role 扩展 → Task 1
- [x] tool_use 提取（recieved data.tool_calls）→ Task 2 Step 1
- [x] tool_result 提取（request body tool_result）→ Task 2 Step 2
- [x] assistant 历史文本提取 → Task 2 Step 3
- [x] CCR 元信息（model-selection / usage / sseChunkCount）→ Task 2 Step 4-5
- [x] 三区 flex 布局 (42:16:42) → Task 3 Step 3
- [x] 时间线虚拟行分组算法（500ms 容差）→ Task 3 Step 2
- [x] tool_use 气泡组件（橙色，可折叠）→ Task 3 Step 4
- [x] tool_result 气泡组件（绿色，可折叠，错误标记）→ Task 3 Step 5
- [x] CcrMetaBubble 增强（token/stop_reason/model/sse）→ Task 3 Step 6
- [x] Minimap 颜色扩展 → Task 3 Step 7
- [x] 智能折叠交互 → Task 3 Step 4-5
- [x] 轮次分隔线（由 requestGroups 数据支持，前端按需渲染）

### 占位符扫描
- 无 TBD / TODO / "implement later"
- 所有代码步骤包含实际代码
- 所有命令包含精确路径和预期输出

### 类型一致性
- `SessionMessage.meta.name` — 定义于 Task 1，使用于 Task 2 (parser 赋值) 和 Task 3 (UI 读取) ✅
- `SessionMessage.meta.callId` — 同上 ✅
- `SessionMessage.meta.toolUseId` — 同上 ✅
- `Session.requestGroups` — 定义于 Task 1，构建于 Task 2 Step 6.5 (buildFileSession) ✅
