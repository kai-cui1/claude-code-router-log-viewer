# 日志未展示数据全面分析报告

> 分析日期：2026-04-23
> 分析文件：`logs/router-logs/完整日志/02-第二句话/ccr-20260422172810.log`
> 文件大小：~6.8MB，共 **5993 行**（非 2552 行，之前统计有误）
> 关联文档：[tool_use 专项分析](./log-structure-analysis-tool-use.md)

---

## 一、日志全貌：字段分布统计

### 1.1 `type` 字段分布（核心数据载体）

| type | 数量 | 说明 |
|------|------|------|
| `recieved data` | **2166** | 从上游大模型收到的原始响应（OpenAI 格式） |
| `send data` | **1521** | 转换后发给 Claude Code 客户端的 SSE（Anthropic 格式） |
| `request body` | **21** | 发给大模型的完整请求体（含 messages/tools/system） |

### 1.2 `msg` 字段分布（事件类型）

| msg | 数量 | 解析器是否处理 |
|-----|------|--------------|
| `incoming request` | 25 | ✅ 提取为 `role: 'request'` |
| `request completed` | 25 | ✅ 提取为 `role: 'metadata'` |
| `final request` | 21 | ✅ 提取为 `role: 'route'` |
| `Using think model for [object Object]` | **20** | ❌ **完全忽略** |
| `Model "glm-5v-turbo" does not contain comma...` | 2 | ❌ **完全忽略** |
| `register transformer: *` | 19 | ❌ 启动日志（合理忽略） |
| 其他启动信息 | 6 | ❌ 启动日志（合理忽略） |

### 1.3 `tppe` 字段分布

| tppe | 数量 | 说明 |
|-----|------|------|
| `Original Response` | **2166** | 与 `recieved data` 配对，包含结构化的 response 对象 |

### 1.4 SSE 事件类型分布（send data 中）

| event 类型 | 数量 | 解析器是否处理 |
|-----------|------|--------------|
| `content_block_delta` | **1408** | ⚠️ 只提取 `text_delta`，忽略 `input_json_delta` |
| `content_block_start` | **25** | ❌ **完全忽略**（含 tool_use 声明和 text 块声明） |
| `content_block_stop` | **25** | ❌ **完全忽略** |
| `message_start` | **21** | ❌ **完全忽略**（含 model、usage 初始值） |
| `message_delta` | **21** | ⚠️ 只用 stop_reason，**丢弃 usage 统计** |
| `message_stop` | **21** | ❌ **完全忽略** |

---

## 二、未展示数据详细分析（按重要性排序）

### 🔴 P0 — 核心对话内容缺失

#### 2.1 Tool Use（工具调用）— 已在 [tool_use 专项报告](./log-structure-analysis-tool-use.md) 详细记录

**摘要**：约 20+ 次工具调用，包括 Read、Bash、Glob 等操作。解析器三道过滤导致完全不可见。

---

#### 2.2 Tool Result（工具执行结果）

**数据位置**：`request body` → `data.messages[]` 中 role 为 `user` 的消息，content 类型为 `tool_result`

**存在形式**：
```json
{
  "role": "user",
  "content": [{
    "type": "tool_result",
    "tool_use_id": "call_709a1e9e7e0346cf8fa620ad",
    "content": "EISDIR: illegal operation on a directory, read '/Users/...'"
  }]
}
```

**实际样本**（行 1149, req-6）：

| tool_use_id | 工具名 | 结果摘要 |
|-------------|--------|----------|
| `call_709a1e9e7e0346cf8fa620ad` | Read | `EISDIR: illegal operation on a directory, read '...'` — 读目录报错 |
| `call_a666daae501e48e39b2392b8` | Bash | `ls -la` 的输出结果（文件列表） |
| `call_8e27d1e9bc5a4a30a470fa5a` | Read | 日志文件前 100 行内容 |
| 后续... | Bash/Read | 各命令的执行输出或文件读取结果 |

**为什么没展示**：

解析器 `buildMessages()` / `buildMergedMessages()` 第 172-189 行：

```typescript
// 只提取 role === 'user' || role === 'system'
for (const msg of line.data.messages) {
  if (msg.role === 'user' || msg.role === 'system') {
    const text = extractText(msg.content);  // ← extractText 不识别 tool_result 类型
    // ...
  }
}
```

两个问题：
1. **extractText()** 不处理 `tool_result` 类型的 content block — 它只认 `string`、`{type,text}`、`[{type,text}]`
2. 即使能提取到文本，tool_result 内容（如文件列表、命令输出）可能被 `isConversationalContent()` 过滤为"非对话内容"

**影响**：用户看不到 agent 执行了什么命令、得到了什么结果。这是理解 agent 行为的关键信息。

---

#### 2.3 Assistant 历史消息中的文本内容（request body 内）

**数据位置**：`request body` → `data.messages[]` 中 `role === 'assistant'` 的消息

**关键发现**：assistant 消息中存在 **text + tool_use 混合内容**。模型在调用工具的同时会输出解释性文字。

**实际样本**（req-b ~ req-p，大量重复出现）：

| 消息位置 | text 内容 | 同消息中的 tool_use |
|----------|-----------|-------------------|
| msg[9] | `文件很大，让我分段读取来分析结构。` | Read (file_path, limit) |
| msg[17] | `很好，日志有 7 种不同的结构模式。让我深入分析每种类型的具体内容。` | Bash (分析命令) |
| msg[19] | `让我进一步深入分析 request body 和 response 的详细结构。` | Bash (深入分析) |
| msg[37] (仅 req-p) | `现在我对日志结构有了完整的理解。让我再看看完整的请求流程。` | Bash |

**为什么没展示**：

解析器第 172-189 行**显式跳过 assistant 角色**：

```typescript
if (msg.role === 'user' || msg.role === 'system') {
  // 只处理 user 和 system
}
// ❌ assistant 角色的消息被完全跳过
```

解析器依赖 `send data` 的 SSE 流来重建 assistant 文本，但这种方式有两个盲区：
1. **混合消息中的 text 被丢失** — 当 assistant 同时输出 text + tool_use 时，SSE 中只有 tool_use 的 `input_json_delta`，没有对应的 `text_delta`（已验证：18 个 tool_use 请求中 0 个同时有 text_delta）
2. **历史 assistant 消息不经过 send data** — request body 中的历史 assistant 消息是对话上下文的一部分，不会再次流式输出

**影响**：agent 在工具调用之间的**思考性文字**完全丢失。这些文字是理解 agent 决策过程的重要线索。

---

#### 2.4 最终回复的完整文本（req-p 的长文本回复）

**数据位置**：req-p 的 `send data` 中最后一段 `text_delta` 流（行 5825~5990）

**内容**：这是模型对用户问题 "帮我分析一下这个日志文件里有没有大模型返回给 agent 的告知 agent 使用 tools 的内容" 的**最终完整回复**，约 **2899 字符**，包含完整的日志结构分析（7 种类型、三方归属总结等）。

**是否展示**：⚠️ **部分可能展示** — 这段内容走的是标准 `text_delta` 路径，理论上会被解析器捕获。但需要确认 `isConversationalContent()` 是否通过。

---

### 🟡 P1 — 重要上下文信息缺失

#### 2.5 Token 用量统计（usage）

**数据位置**：`send data` → `message_delta` 事件的 `usage` 字段

**样本数据**（每次请求结束时的 message_delta）：

| reqId | input_tokens | output_tokens | cache_read_input_tokens | stop_reason |
|-------|-------------|---------------|------------------------|-------------|
| req-3 | 214 | 205 | 2 | end_turn |
| req-4 | 24814 | 220 | 44 | end_turn |
| req-5 | 25115 | 63 | 44 | tool_use |
| req-6 | 25203 | 67 | 44 | tool_use |
| req-7 | 25417 | 70 | 42 | tool_use |
| ... | ... | ... | ... | tool_use |
| req-p | ~34000+ | ~3400+ | ~55 | end_turn |

**为什么没展示**：解析器第 232-236 行只从 `message_delta` 提取 `stop_reason`，**直接丢弃了整个 usage 对象**。

```typescript
else if (json.type === 'message_delta') {
  // 只关心 stop_reason，usage 被忽略
  // 实际代码中 message_delta 甚至没有进入文本提取分支
}
```

**影响**：无法看到每轮对话的 token 消耗，无法评估成本和效率。

---

#### 2.6 模型选择信息（"Using think model"）

**数据位置**：独立日志行，`msg` 字段

**样本**：
```
msg: "Using think model for [object Object]"
```
出现在每个实质性的 `/v1/messages` 请求之前（req-4, req-5, req-6, ..., req-p），共 20 次。

**为什么没展示**：此 msg 类型不在解析器的任何处理分支中。它既不是 `incoming request`、`request body`、`send data`、`final request`、`request completed`，也不是 `recieved data`。

**影响**：无法看到 CCR 选择了哪个模型/配置来处理请求。

---

#### 2.7 count_tokens 请求（token 预计数）

**数据位置**：req-8, req-a — 独立的 HTTP 请求

```
POST /v1/messages/count_tokens?beta=true
```

共 2 次，用于在发送正式请求前预估 token 用量。

**为什么没展示**：这些请求有 `incoming request` 和 `request completed`，但：
- 没有 `request body`（或 body 结构不同）
- 没有 `send data`（没有流式响应）
- 被 `isSubstantial()` 过滤（duration < 100ms 或没有 response）

实际上这类请求 duration 约 30-37ms，且可能不产生 messages 输出，所以即使生成了 session 也会是空的。

**影响**：低影响——token 预计数不是核心对话内容。

---

### 🟢 P2 — 结构化元数据缺失

#### 2.8 message_start 事件（会话/响应起始标记）

**数据位置**：每个响应的第一个 `send data` 行

**样本**（行 1095）：
```json
{
  "type": "message_start",
  "message": {
    "id": "msg_1776850503996",
    "type": "message",
    "role": "assistant",
    "content": [],
    "model": "glm-5v-turbo",
    "stop_reason": null,
    "usage": { "input_tokens": 0, "output_tokens": 0 }
  }
}
```

**包含信息**：
- `message.id` — 唯一消息 ID
- `message.model` — 实际使用的模型名
- 初始 usage 计数器

**为什么没展示**：解析器不区分 SSE 事件类型，将所有 `send data` 统一处理为文本提取源。

---

#### 2.9 content_block_start (type: "text") — 文本块声明

**数据位置**：每个文本响应的 `send data` 中

**样本**（行 82, req-4）：
```json
{
  "type": "content_block_start",
  "index": 0,
  "content_block": { "type": "text", "text": "" }
}
```

**为什么没展示**：同上——不区分事件类型。不过此事件本身不含实质性文本内容，影响较低。

---

#### 2.10 content_block_stop — 块结束标记

**数据位置**：每个 content_block（text 或 tool_use）结束后

**用途**：标记一个内容块（文本块或工具调用块）的边界。对于 tool_use 块，它标志着 `input_json_delta` 流的结束。

**为什么没展示**：同上。

---

#### 2.11 stop_reason 语义差异

**数据位置**：`message_delta.stop_reason`

**两种值**：
- `"end_turn"` — 正常结束，模型给出了最终文本回复（req-3, req-4, req-p）
- `"tool_use"` — 模型要求使用工具（req-5 ~ req-o）

**当前状态**：解析器不提取或展示 stop_reason。这个字段可以用来判断一轮响应是"说了话"还是"调了工具"。

---

#### 2.12 reasoning_content（思维链/推理过程）

**数据位置**：`recieved data` → `response.choices[0].delta.reasoning_content`（OpenAI 格式原始响应）

**样本**（行 38, req-3）：
```json
{ "delta": { "reasoning_content": "The user is greeting..." } }
```

**当前状态**：⚠️ **部分处理** — 解析器的 `thinking` 消息分支（第 256-284 行）尝试从 `recieved data` 的 `response` 字段提取 `reasoning` / `reasoning_content`。但该分支筛选条件是 `tppe === 'Original Response' || type === 'recieved data'`，逻辑正确。

**潜在问题**：如果 reasoning_content 存在但内容被 `isConversationalContent` 类似逻辑过滤，或者提取的内容为空，则 thinking 消息不会生成。需要验证实际是否生成了 thinking 消息。

---

## 三、数据覆盖度矩阵

| 数据类别 | 日志来源 | 当前状态 | 优先级 |
|---------|---------|---------|--------|
| 用户原始输入 | request body → user messages | ✅ 已展示 | - |
| 系统 prompt | request body → system messages | ✅ 已展示（作为 system 消息） | - |
| **Assistant 文本回复** | send data → text_delta | ✅ 已展示 | - |
| **Assistant 工具调用 (tool_use)** | recieved data → tool_calls / send data → input_json_delta | ❌ **完全缺失** | **P0** |
| **工具执行结果 (tool_result)** | request body → user(tool_result) | ❌ **完全缺失** | **P0** |
| **Assistant 思考文字（混合消息）** | request body → assistant(text+tool_use) | ❌ **完全缺失** | **P0** |
| **Token 用量统计** | send data → message_delta.usage | ❌ **完全缺失** | P1 |
| **模型选择信息** | msg = "Using think model..." | ❌ **完全缺失** | P1 |
| **思维链 (reasoning)** | recieved data → reasoning_content | ⚠️ 可能部分工作 | P2 |
| **响应唯一 ID** | send data → message_start.message.id | ❌ 未展示 | P2 |
| **stop_reason** | send data → message_delta.stop_reason | ❌ 未展示 | P2 |
| **count_tokens 请求** | 独立 HTTP 请求 | ❌ 被过滤 | P2 (低) |
| **系统启动日志** | level=30, 无 reqId | ❌ 合理忽略 | N/A |

---

## 四、根因总结：解析器的设计假设与实际情况的偏差

### 解析器的设计假设

```
日志 = 一系列"对话轮次"
每轮 = [用户消息] + [Assistant 纯文本回复]
Assistant 回复 = 纯文本流式输出（text_delta）
非文本内容 = 噪声，应过滤掉
```

### 实际日志结构

```
日志 = 一个 Agent 的完整工作 session
每轮可能是:
  ├─ 纯文本回复 (end_turn)          ← ✅ 能处理
  ├─ 工具调用 (tool_use)            ← ❌ 不能处理
  └─ 混合: 文本 + 工具调用           ← ❌ 不能处理

对话上下文 = 累积的消息历史
  ├─ user messages                  ← ✅ 能处理
  ├─ system prompt                  ← ✅ 能处理
  ├─ assistant 历史文本             ← ❌ 在 request body 中被跳过
  ├─ assistant 历史工具调用          ← ❌ 完全不存在于处理路径
  └─ tool execution results         ← ❌ 完全不存在于处理路径
```

### 核心差距

解析器是为 **"聊天记录查看器"** 设计的，而实际日志是 **"Agent 工作轨迹记录"**。两者的数据模型有本质区别：

| 维度 | 聊天记录 | Agent 工作轨迹 |
|------|---------|---------------|
| 消息角色 | user / assistant / system | user / assistant / system / **tool** / **tool_result** |
| 消息内容 | 纯文本 | 文本 + **工具调用 JSON** + **工具结果** |
| 对话结构 | 线性问答 | **图结构**（工具调用形成分支） |
| 元数据需求 | 时间戳 | + token 用量 + **stop_reason** + 模型信息 |

---

## 五、修复建议概要

### 必须修复（P0）

1. **新增 `tool_use` 消息类型**
   - 数据源：`recieved data` 的 `delta.tool_calls[]`（推荐，数据完整）
   - 或：`send data` 的 `content_block_start(tool_use)` + `input_json_delta` 拼接
   - 展示：工具名 + 参数折叠面板

2. **新增 `tool_result` 消息类型**
   - 数据源：`request body` → messages 中 `type=tool_result` 的 content block
   - 展示：工具执行输出（可折叠）

3. **提取 assistant 历史消息中的文本**
   - 数据源：`request body` → `messages` 中 `role=assistant` 且 `content` 含 `type=text` 的块
   - 这些是 agent 在工具调用间的思考性文字

### 建议修复（P1）

4. **提取 usage/token 统计**
   - 数据源：`message_delta.usage`
   - 可附加到 metadata 消息或新增独立消息类型

5. **展示模型选择信息**
   - 数据源：`msg = "Using think model for ..."`
   - 可附加到 route 消息

### 可选修复（P2）

6. **提取 stop_reason** — 区分 end_turn vs tool_use
7. **提取 message id** — 响应唯一标识
8. **验证 reasoning/thinking 提取** — 确认是否正常工作
