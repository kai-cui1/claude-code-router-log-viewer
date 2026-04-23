# 修复未展示的日志数据（tppe + thinking + request 消息）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复 CCR 日志 `tppe` 字段 typo 导致 13133 行 recieved data 丢失的问题，并新增 thinking/request 两种消息角色以完整展示日志数据。

**Architecture:** 后端 log-parser 兼容 tppe 字段、从 recieved data 提取 reasoning 为 thinking 消息、从 incoming request 生成 request 消息；前端 MessageBubble 组件新增两种角色的渲染。

**Tech Stack:** TypeScript, Express, Next.js (React), Tailwind CSS

---

### Task 1: 后端 — 兼容 tppe 字段 + 提取 thinking 消息

**Files:**
- Modify: `packages/server/src/services/log-parser.ts`

**Context:** CCR 日志将 type 写成了 `tppe`（typo），导致 parser 的 `l.type === 'recieved data'` 匹配不到。这些行包含上游 provider 返回的原始流式数据，其中 `choices[0].delta.reasoning` 是 send data 中没有的独特内容。

**改动点：**

- **`buildMessages()` 函数（第 125-240 行）**：在 assistant 消息聚合之后、route 消息之前，新增 received data 处理块
- **`buildMergedMessages()` 函数（第 337-439 行）**：同样位置新增相同逻辑

两个函数的处理逻辑完全一致，代码如下：

```typescript
// ===== 新增：处理 recieved data (tppe) 行 → thinking 消息 =====
const recvDataLines = group.lines.filter(l =>
  l.tppe === 'Original Response' || l.type === 'recieved data'
);
if (recvDataLines.length > 0) {
  let reasoning = '';
  let recvFirstTime = recvDataLines[0].time;
  for (const line of recvDataLines) {
    try {
      const resp = typeof line.response === 'string'
        ? JSON.parse(line.response)
        : line.response;
      const delta = resp?.choices?.[0]?.delta;
      if (delta?.reasoning) reasoning += delta.reasoning;
    } catch { /* skip malformed */ }
  }
  if (reasoning.trim()) {
    allMessages.push({
      id: `msg-${++idCounter}`,
      role: 'thinking',
      timestamp: recvFirstTime,
      content: reasoning.trim(),
    });
  }
}
```

在 `buildMessages()` 中，变量名用 `messages` 替代 `allMessages`，用 `lines` 替代 `group.lines`，其余逻辑相同。

**插入位置：** 在 assistant 消息 push 之后（`buildMessages()` 第 215 行后 / `buildMergedMessages()` 第 413 行后），route 消息 push 之前。

- [ ] **Step 1: 修改 buildMessages() — 新增 thinking 消息提取逻辑**

在 `log-parser.ts` 第 215 行（assistant 消息 push 结束处）之后、第 219 行（route 消息）之前，插入上述代码（适配单函数变量名）。

- [ ] **Step 2: 修改 buildMergedMessages() — 新增同样的 thinking 提取逻辑**

在 `log-parser.ts` 第 413 行（assistant 消息 push 结束处）之后、第 417 行（route 消息）之前，插入上述代码（使用 allMessages/group.lines 变量名）。

- [ ] **Step 3: 验证 TypeScript 编译通过**

Run: `cd packages/server && npx tsc --noEmit`
Expected: 无错误

---

### Task 2: 后端 — incoming request 生成 request 消息

**Files:**
- Modify: `packages/server/src/services/log-parser.ts`

**Context:** 当前 incoming request 仅用于提取 method/url 元数据，不生成可见消息。用户希望所有代表模型-agent通讯的请求都在会话中展示（弱色）。

**改动点：** 同样是 `buildMessages()` 和 `buildMergedMessages()` 两个函数。

```typescript
// ===== 新增：incoming request → request 消息 =====
const incomingLine = lines.find(l => l.msg === 'incoming request');
if (incomingLine?.req) {
  const req = incomingLine.req;
  messages.push({
    id: `msg-${++idCounter}`,
    role: 'request',
    timestamp: incomingLine.time,
    content: `${req.method} ${req.url}`,
  });
}
```

在 `buildMergedMessages()` 中：
```typescript
const incomingLine = group.lines.find(l => l.msg === 'incoming request');
if (incomingLine?.req) {
  const req = incomingLine.req;
  allMessages.push({
    id: `msg-${++idCounter}`,
    role: 'request',
    timestamp: incomingLine.time,
    content: `${req.method} ${req.url}`,
  });
}
```

**插入位置：** 在每个 reqId 组处理的**最前面**（bodyLines 提取之前），确保 request 消息在该组所有消息之前显示。

- [ ] **Step 1: 修改 buildMessages() — 在 bodyLines 过滤之前插入 incoming request 处理**

在第 129 行（`const bodyLines = ...`）之前插入代码。

- [ ] **Step 2: 修改 buildMergedMessages() — 同样位置插入**

在第 345 行（`const bodyLines = group.lines.filter(...)`）之前插入代码。

- [ ] **Step 3: 验证 TypeScript 编译通过**

Run: `cd packages/server && npx tsc --noEmit`
Expected: 无错误

---

### Task 3: 前端 — 新增 thinking 消息渲染

**Files:**
- Modify: `packages/web/src/app/logs/page.tsx`

**Context:** `MessageBubble` 组件当前处理 user/system/assistant/route/metadata 五种 role。需要新增 `thinking` 角色：右侧（模型侧）、灰色可折叠块、默认收起。

**改动点 A — MessageBubble 组件内新增 thinking 分支：**

在 `isAssistant` 判断分支之后、`return null` 之前（约第 709 行后），添加：

```tsx
// Thinking 消息 — 可折叠的推理过程展示
if (message.role === 'thinking') {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="flex justify-start my-2 gap-2 items-start">
      <Avatar icon="TH" label="Thinking" isModel />
      <div className="max-w-[70%] rounded-xl rounded-bl-md overflow-hidden border border-[var(--border)]">
        {/* 折叠头部 */}
        <button
          onClick={() => setExpanded(e => !e)}
          className="w-full px-4 py-2 flex items-center gap-2 text-xs bg-[#1a1a2e] text-gray-400 hover:bg-[#252540] transition-colors cursor-pointer"
        >
          <span className="animate-pulse">●</span>
          <span>Thinking...</span>
          <span className="text-gray-600">{message.content.length} chars</span>
          <span className={`ml-auto transition-transform ${expanded ? 'rotate-180' : ''}`}>▼</span>
        </button>
        {/* 展开内容 */}
        {expanded && (
          <div className="px-4 py-3 text-xs leading-relaxed bg-[#12121f] text-gray-300 max-h-[400px] overflow-y-auto whitespace-pre-wrap break-words">
            {message.content}
          </div>
        )}
      </div>
    </div>
  );
}
```

注意：MessageBubble 目前不是用 `useState` 的组件（它是纯渲染组件）。需要将其改为支持 hooks 的形式——或者把 thinking 渲染提取为独立子组件。推荐后者：

创建一个内联的 `ThinkingBubble` 子组件（定义在 MessageBubble 外部或同文件底部），这样不影响现有 MessageBubble 的纯渲染特性。

**实际方案：** 将 thinking 渲染直接放在 MessageBubble 内部即可。React 允许在条件分支中使用 hooks，只要调用顺序稳定。由于 `message.role === 'thinking'` 在每次渲染中固定返回同一结果，hooks 调用顺序不会变。

**改动点 B — Minimap 色块：**

在 SessionMinimap 组件的色块映射中（约第 599-604 行），新增 thinking 和 request 的颜色：

```tsx
else if (msg.role === 'thinking') { bg = '#6366f1'; radius = '3px'; }   // indigo
else if (msg.role === 'request') { bg = '#4b5563'; radius = '3px'; }     // gray
```

opacity 对 thinking 设为 0.6（弱于普通消息）。

- [ ] **Step 1: 在 MessageBubble 中新增 thinking 角色的渲染分支**

在第 709 行（assistant 分支结束）之后、第 711 行（return null）之前插入 thinking 条件渲染代码。

- [ ] **Step 2: 更新 SessionMinimap 的颜色映射**

在 minimap 的 if-else 链中新增 thinking (#6366f1) 和 request (#4b5563) 的颜色配置。

- [ ] **Step 3: 验证前端编译通过**

Run: `cd packages/web && npx next build` 或确认 dev server 无报错
Expected: 无编译错误

---

### Task 4: 前端 — 新增 request 消息渲染

**Files:**
- Modify: `packages/web/src/app/logs/page.tsx`

**Context:** incoming request 生成的 `role: 'request'` 消息需要在前端渲染。方向左侧（用户侧，表示请求发起），弱色/淡色文字。

**改动点 — MessageBubble 组件内新增 request 分支：**

在 thinking 分支之后（或 isUser 判断附近），添加：

```tsx
// Request 消息 — 弱色展示 HTTP 请求行
if (message.role === 'request') {
  return (
    <div className="flex justify-start my-1">
      <div className="px-3 py-1 rounded-lg text-xs font-mono bg-transparent text-gray-500 border border-gray-800">
        {message.content}
      </div>
    </div>
  );
}
```

样式说明：
- 左对齐（与 user 同侧）
- 极简风格：无背景色、细边框、灰色文字
- font-mono 等宽字体（符合 HTTP 请求行的技术感）
- my-1 比 my-2 更紧凑（这是元信息级消息）

- [ ] **Step 1: 在 MessageBubble 中新增 request 角色的渲染分支**

在 thinking 分支之后、return null 之前插入 request 条件渲染代码。

- [ ] **Step 2: 端到端验证**

启动服务 `pnpm dev`，打开一个有数据的日志文件（如 ccr-20260421161242.log），验证：
1. 会话中出现 thinking 消息（可折叠灰色块）
2. 出现 request 消息（弱色 METHOD URL）
3. minimap 上新角色有色块
4. 点击 thinking 可展开/收起

---

## 文件变更总览

| 文件 | Task | 改动 |
|------|------|------|
| `packages/server/src/services/log-parser.ts` | 1 | tppe 兼容 + thinking 提取（2 个函数） |
| `packages/server/src/services/log-parser.ts` | 2 | request 消息生成（2 个函数） |
| `packages/web/src/app/logs/page.tsx` | 3 | thinking 渲染 + minimap 颜色 |
| `packages/web/src/app/logs/page.tsx` | 4 | request 渲染 |
