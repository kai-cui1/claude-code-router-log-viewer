# Design: 修复未展示的日志数据（tppe typo + thinking/request 消息）

**Date:** 2026-04-23
**Status:** Draft

## 背景

日志文件中大量数据未被会话展示系统解析和渲染。经分析最大的日志文件（29808 行），发现以下问题：

1. **`tppe` 字段 typo 导致 13133 行 recieved data 完全丢失** — CCR 日志将 type 写成了 `tppe`，parser 无法识别这些行。其中包含模型 reasoning/思考内容，是 send data 中没有的独特数据。
2. **incoming request 不生成消息** — 116 行 incoming request 仅用于提取元数据，不产生可见的消息条目。

## 改动范围

### 1. 兼容 tppe 字段 + 新增 thinking 消息角色

#### 后端：`packages/server/src/services/log-parser.ts`

**改动 A — parseLine / 数据读取层兼容 tppe：**

在解析 LogLine 时，若 `type` 字段不存在但 `tppe` 存在，将 `tppe` 值映射到 `type`：

```typescript
// 在 parseLine 或 buildMergedMessages 的数据处理中：
// tppe 是 CCR 日志的 typo，实际含义是 "Original Response" = recieved data
const lineType = line.type || line.tppe || '';
```

**改动 B — buildMergedMessages() 提取 reasoning：**

新增处理逻辑：当遇到 `tppe === 'Original Response'`（或 type 等效为 'recieved data'）时：
- 解析 `response` 字段（字符串化的 JSON）
- 从 `choices[0].delta.reasoning` 提取思考文本
- 聚合同一 reqId 的所有 reasoning chunk 为完整文本
- 若有内容，生成 `role: 'thinking'` 的 SessionMessage

```typescript
// 新增：处理 recieved data (tppe) 行
const recvDataLines = group.lines.filter(l =>
  l.tppe === 'Original Response' || l.type === 'recieved data'
);
if (recvDataLines.length > 0) {
  let reasoning = '';
  for (const line of recvDataLines) {
    try {
      const resp = typeof line.response === 'string'
        ? JSON.parse(line.response)
        : line.response;
      const delta = resp?.choices?.[0]?.delta;
      if (delta?.reasoning) reasoning += delta.reasoning;
      // 也提取 content（作为 fallback）
      else if (delta?.content) reasoning += delta.content;
    } catch { /* skip */ }
  }
  if (reasoning.trim()) {
    allMessages.push({
      id: `msg-${++idCounter}`,
      role: 'thinking',
      timestamp: recvDataLines[0].time,
      content: reasoning.trim(),
    });
  }
}
```

**注意：** `buildMessages()`（旧的单 reqId 版本）也需要同步修改，保持一致。

#### 共享类型

前端 `page.tsx` 中已定义 `SessionMessage.role: string`（宽松类型），无需改类型定义。但需确认后端返回的 `role: 'thinking'` 能被前端正确识别和渲染。

#### 前端：`packages/web/src/app/logs/page.tsx`

**新增 thinking 消息渲染：**

- 方向：右侧（与 assistant 同侧），表示 模型→用户
- 样式：灰色背景块，默认折叠（只显示 "Thinking..." + 字数）
- 点击展开显示完整推理内容
- 弱于 assistant 消息的视觉权重

### 2. incoming request 展示为 request 消息

#### 后端：`packages/server/src/services/log-parser.ts`

**改动 — buildMergedMessages() 新增 incoming request 处理：**

在每个 reqId 组的处理中，从 lines 中找到 `msg === 'incoming request'` 的行，生成消息：

```typescript
// 新增：incoming request → request 消息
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

**顺序：** request 消息应在该组的最前面（早于 user/system 消息），因为它标记通讯起点。

#### 前端：`packages/web/src/app/logs/page.tsx`

**新增 request 消息渲染：**
- 方向：左侧（与 user 同侧），表示 用户→模型 的请求发起
- 样式：弱色/淡色文字，小字号，类似元信息但更轻
- 内容格式：`HEAD /` 或 `POST /v1/messages`

## 不在此范围的内容

以下数据类型暂不处理，留待后续讨论：
- 运行时信息（Using think model / Using long context model / Model parse warning）
- 错误/异常行（provider_error / cancel stream / Premature close / fetch failed）
- 启动注册关闭行（register transformer / Server listening / SIGTERM）
- `isConversationalContent()` 对纯 JSON assistant 响应的过滤策略

## 文件变更清单

| 文件 | 改动类型 | 说明 |
|------|---------|------|
| `packages/server/src/services/log-parser.ts` | 修改 | tppe 兼容 + thinking 提取 + request 消息生成 |
| `packages/web/src/app/logs/page.tsx` | 修改 | thinking 可折叠渲染 + request 弱色渲染 |
