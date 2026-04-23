# CCR 路由器日志结构分析文档

> 分析日期: 2026-04-22
> 分析样本: `logs/router-logs/完整日志/01-刚启动ccr的第一句话/ccr-20260422172810.log`
> 样本内容: 用户发送 "你好啊，我们在哪个项目" → 模型回复的完整一次对话

---

## 1. 日志文件总览

| 属性 | 值 |
|------|-----|
| 格式 | JSON Lines (NDJSON)，每行一个 JSON 对象 |
| 总行数 | 1088 行 |
| 文件大小 | ~575KB |
| 编码 | UTF-8 |

---

## 2. 七种日志结构类型

### 2.1 系统启动 / 注册信息（无 reqId）

路由器自身的启动日志，记录 transformer 注册、服务监听等。

```json
{
  "level": 30,
  "time": 1776850090610,
  "pid": 10254,
  "hostname": "kaicuideMacBook-Pro.local",
  "msg": "register transformer: Anthropic (endpoint: /v1/messages)"
}
```

**常见 msg 值**:
- `register transformer: xxx` — 注册请求转换器
- `TokenizerService initialized successfully` — Tokenizer 初始化
- `xxx provider registered` — 模型提供商注册
- `Server listening at http://127.0.0.1:3456` — 服务启动
- `Using think model for [object Object]` — 模型选择日志

**用途**: 可忽略，与对话内容无关。

---

### 2.2 入站请求（incoming request）

Claude Code (agent) 发给 CCR 路由器的 HTTP 请求记录。

```json
{
  "level": 30,
  "time": 1776850095768,
  "pid": 10254,
  "hostname": "kaicuideMacBook-Pro.local",
  "reqId": "req-1",
  "req": {
    "method": "GET",
    "url": "/",
    "host": "127.0.0.1:3456",
    "remoteAddress": "127.0.0.1",
    "remotePort": 64218
  },
  "msg": "incoming request"
}
```

**关键字段**:
- `reqId`: 请求唯一标识，用于关联同一请求的所有日志
- `req.method`: HTTP 方法
- `req.url`: 请求路径
- `req.remoteAddress`: 来源 IP

**用途**: 记录请求入口，可用于识别会话开始时间。

---

### 2.3 请求完成（request completed）

路由器处理完请求后的响应记录。

```json
{
  "level": 30,
  "time": 1776850095771,
  "pid": 10254,
  "hostname": "kaicuideMacBook-Pro.local",
  "reqId": "req-1",
  "res": {
    "statusCode": 200
  },
  "responseTime": 2.25229199975729,
  "msg": "request completed"
}
```

**关键字段**:
- `res.statusCode`: HTTP 状态码
- `responseTime`: 响应耗时（毫秒）

**用途**: 与 `incoming request` 配对使用，标记请求生命周期。

---

### 2.4 请求体（request body）⭐ 核心数据 — Agent 发给大模型的内容

这是**最重要的结构之一**，包含 Claude Code agent 组装后发给大模型的完整 payload。

```json
{
  "level": 30,
  "time": 1776850137176,
  "pid": 10254,
  "hostname": "kaicuideMacBook-Pro.local",
  "reqId": "req-3",
  "data": {
    "model": "glm-5v-turbo",
    "messages": [
      {
        "role": "user",
        "content": [
          { "type": "text", "text": "用户原始消息在这里" }
        ]
      }
    ],
    "system": [
      { "type": "text", "text": "x-anthropic-billing-header: cc_version=2.1.84.845; ..." },
      { "type": "text", "text": "You are Claude Code, Anthropic's official CLI for Claude." },
      { "type": "text", "text": "完整的系统提示词（几百行）..." }
    ],
    "tools": [ /* 工具定义数组 */ ],
    "metadata": {
      "user_id": "{\"device_id\":\"...\",\"account_uuid\":\"\",\"session_id\":\"...\"}"
    },
    "max_tokens": 32000,
    "temperature": 1,
    "output_config": {
      "effort": "medium",
      "format": { "type": "json_schema", "schema": { ... } }
    },
    "stream": true
  },
  "type": "request body"
}
```

#### data 字段详解

| 字段 | 类型 | 说明 |
|------|------|------|
| `model` | string | 目标模型名称，如 `glm-5v-turbo` |
| `messages` | array | **用户消息数组**。注意：用户的原始消息通常在最后一个 text block 中，前面可能包裹了 `<system-reminder>` 技能上下文、CLAUDE.md 内容等注入信息 |
| `system` | array | 系统提示词数组，通常 3 条：① billing header ② Claude Code 身份说明 ③ 具体指令/规则 |
| `tools` | array | 工具（函数调用）定义列表，每个工具包含 name、description、input_schema 等 |
| `metadata` | object | 用户设备/会话元信息（JSON 字符串） |
| `max_tokens` | number | 最大输出 token 数 |
| `temperature` | number | 温度参数 |
| `output_config` | object | 输出配置（如 effort、format） |
| `stream` | boolean | 是否流式输出 |
| `thinking` | object | 思考模式配置（某些请求有） |
| `context_management` | object | 上下文管理配置（某些请求有） |

#### ⚠️ messages 字段的复杂性

`messages[0].content` 是一个**数组**（不是纯字符串），每个元素是 `{ type: "text", text: "..." }` 格式。其中：

1. **前 N 个 text block**: 系统自动注入的内容（技能提醒、CLAUDE.md、系统规则等），以 `<system-reminder>` 开头
2. **最后 1 个 text block**: **用户的真实消息**

提取用户消息时需要过滤掉 `<system-reminder>` 包裹的块。

---

### 2.5 最终请求（final request）⭐ 实际发往上游 API 的 HTTP 请求

经过 CCR 转换后实际发出的请求。

```json
{
  "level": 20,
  "time": 1776850137181,
  "pid": 10254,
  "hostname": "kaicuideMacBook-Pro.local",
  "reqId": "req-3",
  "headers": {
    "authorization": "Bearer xxx...",
    "content-type": "application/json"
  },
  "request": {
    "method": "POST",
    "headers": {},
    "body": "{...JSON字符串...}",
    "signal": {}
  },
  "requestUrl": "https://open.bigmodel.cn/api/paas/v4/chat/completions",
  "useProxy": "",
  "msg": "final request"
}
```

**关键字段**:
- `requestUrl`: 上游 API 地址（决定使用了哪个模型提供商）
- `headers.authorization`: API Key（需脱敏显示）
- `request.body`: 经过格式转换后的最终 JSON body 字符串
- `useProxy`: 是否使用代理

**用途**: 了解实际调用了哪个 API、请求体转换结果。

---

### 2.6 原始响应（Original Response）⭐ 大模型的流式回复

上游大模型返回的 SSE 流式数据，**每个 token 一条记录**。

```json
{
  "level": 20,
  "time": 1776850138807,
  "pid": 10254,
  "hostname": "kaicuideMacBook-Pro.local",
  "reqId": "req-3",
  "response": {
    "id": "202604221728573107498a1a2540d6",
    "created": 1776850137,
    "object": "chat.completion.chunk",
    "model": "glm-5v-turbo",
    "choices": [
      {
        "index": 0,
        "delta": {
          "role": "assistant",
          "content": "你",
          "reasoning_content": null
        },
        "finish_reason": null
      }
    ]
  },
  "tppe": "Original Response"
}
```

#### response 字段详解

| 字段 | 说明 |
|------|------|
| `id` | 响应唯一 ID |
| `created` | 时间戳 |
| `object` | 固定值 `"chat.completion.chunk"`（OpenAI 兼容格式） |
| `model` | 模型名 |
| `choices[0].delta.role` | 角色，固定 `"assistant"` |
| `choices[0].delta.content` | **本次 token 的文本内容**（逐字返回） |
| `choices[0].delta.reasoning_content` | 推理内容（思考模型的思考过程） |
| `choices[0].finish_reason` | 结束原因：`null`（继续）、`"stop"`（结束） |

#### 还原完整回复的方法

将同一个 `reqId` 下所有 `tppe=Original Response` 记录的 `choices[0].delta.content` 按 **time 顺序拼接**，即可得到模型的完整回复文本。

---

### 2.7 数据转换记录（send data / recieved data）

CCR 在上下游之间做格式转换的中间数据。

```json
{
  "level": 30,
  "time": 1776850137193,
  "pid": 10254,
  "hostname": "kaicuideMacBook-Pro.local",
  "reqId": "req-4",
  "data": "event: message_start\ndata: {...}\n\n",
  "type": "send data"
}
```

或

```json
{
  "level": 30,
  "time": 1776850137190,
  "pid": 10254,
  "hostname": "kaicuideMacBook-Pro.local",
  "reqId": "req-4",
  "data": '{"id":"...","object":"chat.completion.chunk",...}',
  "type": "recieved data"
}
```

| type 值 | data 格式 | 方向 | 说明 |
|---------|-----------|------|------|
| `"send data"` | Anthropic SSE 格式字符串 | CCR → Claude Code | 转换后的响应，发给 agent。格式为 `event: xxx\ndata: {...}\n\n` |
| `"recieved data"` | OpenAI JSON 字符串 | 上游模型 → CCR | 从模型收到的原始响应块 |

**用途**: 调试格式转换问题，一般不需要展示给用户。

---

## 3. 三方信息归属

### 3.1 用户发的消息 → 从 `type=request body` 的 `data.messages` 提取

**位置**: `data.messages[0].content` 数组中的**最后一个** `{ type: "text", text: "..." }` 元素

**特征**:
- 不以 `<system-reminder>` 或 `<EXTREMELY_IMPORTANT>` 开头
- 是用户在终端中输入的原始文本
- 可能被包裹在多个系统注入的 text block 之后

**提取策略**:
```
遍历 messages[0].content 数组：
  - 跳过 text 以 "<system-reminder>" 开头的块（系统注入）
  - 跳过 text 以 "# claudeMd" 开头的块（项目指令）
  - 取最后一个非系统注入的 text 块作为用户消息
```

### 3.2 Agent (Claude Code) 发给大模型的 → 整个 `type=request body` 记录

包含:
- 完整的 system prompt（billing header + 身份说明 + 规则指令）
- 所有 tools 定义
- 用户消息（含注入上下文）
- metadata、参数配置等

**这就是 agent 的完整"思维"——它把什么交给了模型来判断**

### 3.3 大模型回复的 → `tppe=Original Response` 的 `response.choices[0].delta.content`

- 流式返回，逐 token 记录
- 同一 reqId 下按 time 排序拼接 = 完整回复
- 最后一条记录的 `finish_reason` 为 `"stop"` 表示回复结束

---

## 4. 请求流程时序（以本样本为例）

```
时间轴 →

[启动阶段] 无 reqId
  ├── register transformer: Anthropic
  ├── register transformer: gemini
  ├── ... (共 24 个 transformer)
  ├── TokenizerService initialized
  ├── zhipu provider registered
  └── Server listening at 127.0.0.1:3456

[req-1] GET / → 200 (健康检查/首页)

[req-2] 入站请求 → 完成 (可能是预检或其他)

[req-3] ⭐ 第一次 LLM 调用（生成会话标题）
  ├── incoming request
  ├── request body (messages 只有用户短消息, system 较简短)
  ├── final request → open.bigmodel.cn
  ├── recieved data × N (OpenAI 格式流)
  ├── send data × N (Anthropic 格式流)
  ├── Original Response × N (逐 token)
  │   delta.content 拼接后 ≈ "claude-code-router-manager 项目概览"
  └── request completed

[req-4] ⭐ 第二次 LLM 调用（正式对话）
  ├── incoming request
  ├── request body (完整 system prompt + tools + 注入上下文)
  ├── final request → open.bigmodel.cn
  ├── recieved data × ~300 (大量流数据)
  ├── send data × ~200 (转换后发给 Claude Code)
  ├── Original Response × ~400 (逐 token 回复)
  │   delta.content 拼接后 = 完整的中文回复
  └── request completed
```

**关键发现**: 一次用户消息可能触发**多个 reqId**（本例中 req-3 用于生成标题，req-4 用于正式回复）。构建会话时需要按时间顺序把相关 reqId 归为一组。

---

## 5. 各类型统计（本样本）

| 类型 | 数量 | 说明 |
|------|------|------|
| `Original Response` | 418 | 大模型流式响应 token |
| `recieved data` | 418 | 收到的上游原始数据 |
| `send data` | 213 | 发给 Claude Code 的转换数据 |
| `incoming request` | 4 | 入站请求 |
| `request completed` | 4 | 请求完成 |
| `request body` | 2 | 请求体（2 次 LLM 调用） |
| `final request` | 2 | 最终发出请求 |
| 启动/注册日志 | ~30 | 系统初始化 |

---

## 6. 消息解析程序开发要点

### 6.1 识别关键行

通过 key 组合判断日志类型:

| 判断条件 | 类型 |
|----------|------|
| 有 `tppe` == `"Original Response"` | 大模型响应 |
| 有 `type` == `"request body"` | 请求体（含用户消息+system prompt） |
| 有 `msg` == `"final request"` | 最终 HTTP 请求 |
| 有 `msg` == `"incoming request"` | 入站请求 |
| 有 `msg` == `"request completed"` | 请求完成 |
| 有 `type` in (`"send data"`, `"recieved data"`) | 数据转换中间态 |
| 无 `reqId` | 系统日志（可忽略） |

### 6.2 提取用户消息

```javascript
// 伪代码
function extractUserMessage(requestBody) {
  const contentBlocks = requestBody.data.messages[0].content;
  const userBlocks = contentBlocks.filter(block => {
    const text = block.text || '';
    // 过滤系统注入的内容
    return !text.startsWith('<system-reminder>')
        && !text.startsWith('# claudeMd')
        && !text.includes('SessionStart hook')
        && text.trim().length > 0;
  });
  // 通常最后一个是用户真实输入
  return userBlocks[userBlocks.length - 1]?.text || '';
}
```

### 6.3 还原模型回复

```javascript
// 伪代码
function reconstructAssistantResponse(logLines, targetReqId) {
  return logLines
    .filter(line => line.reqId === targetReqId && line.tppe === 'Original Response')
    .sort((a, b) => a.time - b.time)
    .map(line => line.response.choices[0].delta.content)
    .filter(content => content != null && content !== '')
    .join('');
}
```

### 6.4 构建会话

1. 找出所有 `type=request body` 的记录，按 time 排序
2. 每个 request body 代表一轮对话的用户输入侧
3. 关联同时间段内的 `tppe=Original Response` 得到模型回复
4. 注意：一个用户消息可能对应多个 reqId（标题生成 + 正式回复）
