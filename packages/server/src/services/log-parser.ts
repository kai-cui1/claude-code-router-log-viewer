import { LogLine, Session } from '@router-manager/models';
import fs from 'fs/promises';
import readline from 'readline';

/** 带有原始文件行索引的 LogLine（运行时注入） */
export type IndexedLogLine = LogLine & { _lineIndex: number };

/**
 * 解析单行 JSON Lines 日志
 */
export function parseLine(line: string): LogLine | null {
  try {
    return JSON.parse(line) as LogLine;
  } catch {
    return null;
  }
}

/**
 * 按 reqId 分组解析日志文件，返回所有会话
 */
export async function* parseLogStream(filePath: string) {
  const file = await fs.open(filePath, 'r');
  const rl = readline.createInterface({ input: file.createReadStream(), crlfDelay: Infinity });

  for await (const line of rl) {
    const parsed = parseLine(line as string);
    if (parsed) yield parsed;
  }
}

/**
 * 解析日志文件流，每行附带其在文件中的索引（0-based）
 */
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

/**
 * 将同一 reqId 的所有日志行构建为一个 Session 对象
 */
export function buildSession(lines: IndexedLogLine[], sourceFile?: string): Session | null {
  if (!lines.length) return null;

  let method = 'GET';
  let url = '';
  let model = '';
  let targetUrl = '';
  let apiKey = '';

  for (const line of lines) {
    if (line.req?.method) method = line.req.method;
    if (line.req?.url) url = line.req.url;

    if (line.type === 'request body' && line.data?.model) {
      model = line.data.model;
    }

    if (line.msg === 'final request' && line.requestUrl) {
      targetUrl = line.requestUrl;
      if (line.headers?.['x-api-key']) {
        apiKey = line.headers['x-api-key'];
        if (apiKey.length > 6) {
          apiKey = apiKey.slice(0, 6) + '***' + apiKey.slice(-4);
        }
      }
    }
  }

  if (lines.length < 2) {
    return null;
  }

  const startTime = lines[0].time;
  const endTime = lines[lines.length - 1].time;
  const statusCode = lines[lines.length - 1]?.res?.statusCode ?? 0;
  // responseTime 单位是毫秒，需要转为秒
  const responseTimeMs = lines.find(l => l.msg === 'request completed')?.responseTime ?? 0;
  const duration = responseTimeMs > 0 ? responseTimeMs / 1000 : (endTime - startTime) / 1000;

  const messages = buildMessages(lines);

  return {
    reqId: lines[0].reqId,
    startTime,
    endTime,
    duration,
    method,
    url,
    model,
    targetUrl,
    statusCode,
    apiKey,
    sourceFile: sourceFile || '',
    messages,
  };
}

/**
 * 从 content 字段提取纯文本
 * 支持: string | {type, text} | [{type, text}, ...]
 */
function extractText(content: any): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(part => {
      if (typeof part === 'string') return part;
      if (part?.text) return part.text;
      return '';
    }).filter(Boolean).join('\n');
  }
  if (content?.text) return content.text;
  return JSON.stringify(content);
}

/**
 * 分类请求类型：探活 / 计数 / 对话 / 其他
 */
function classifyRequestType(
  method: string, url: string,
  hasBody: boolean, hasSendData: boolean
): 'probe' | 'count_tokens' | 'conversation' | 'other' {
  if (method === 'GET' || method === 'HEAD') return 'probe';
  if (url.includes('count_tokens')) return 'count_tokens';
  if (hasBody && hasSendData) return 'conversation';
  return 'other';
}

/** 从 final request 行提取有意义的路由摘要（模型名 + 提供商），而非裸 URL */
function extractRouteSummary(routeLine: IndexedLogLine): string {
  // 尝试从 request.body 解析出 model 字段
  const req = routeLine.request;
  if (req && typeof req === 'object' && req.body) {
    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      if (body.model) {
        // 从 URL 提取提供商域名作为辅助信息
        const url = routeLine.requestUrl || '';
        let provider = '';
        if (url.includes('bigmodel.cn')) provider = '智谱';
        else if (url.includes('openai.com')) provider = 'OpenAI';
        else if (url.includes('anthropic.com')) provider = 'Anthropic';
        else if (url.includes('googleapis.com') || url.includes('generativelanguage')) provider = 'Google';
        else if (url.includes('ollama')) provider = 'Ollama';
        else {
          try { const h = new URL(url); provider = h.hostname; } catch { /* ignore */ }
        }
        return provider ? `${body.model} (${provider})` : body.model;
      }
    } catch { /* parse failed, fallback */ }
  }
  // fallback: 返回 URL 的最后两段路径
  return routeLine.requestUrl || '';
}

/**
 * 判断 assistant 响应内容是否为真正的对话文本
 * 过滤掉内部请求的纯 JSON 响应（如标题生成 {"title":"..."}、工具调用结果等）
 */
function isConversationalContent(text: string): boolean {
  const trimmed = text.trim();
  // 纯 JSON 对象 → 非对话内容（标题生成、结构化 API 响应等）
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try { JSON.parse(trimmed); return false; } catch { /* 不是合法JSON，继续判断 */ }
  }
  // 极短内容（< 15字符）且不含中文/英文句子特征 → 可能是状态值或 ID
  if (trimmed.length < 15 && !/[。！？.!?\n]/.test(trimmed)) {
    return false;
  }
  return true;
}

import { SessionMessage } from '@router-manager/models';

/**
 * 根据消息角色和元数据，标记其所属的 CCR 数据流管线阶段
 * 1 = Agent→CCR（入站原始数据：user/system/tool_result）
 * 2 = CCR→Model（出站转发请求）
 * 3 = Model→CCR（响应数据：thinking/assistant/tool_use/token usage）
 * 4 = CCR→Agent（出站 SSE 转发）
 * null = 基础设施噪音（不属于 4 类通信数据）
 */
function assignPipelineStage(msg: SessionMessage): SessionMessage {
  switch (msg.role) {
    case 'user':
    case 'system':
    case 'tool_result':
      return { ...msg, pipelineStage: 1 };
    case 'thinking':
    case 'tool_use':
    case 'assistant':
      return { ...msg, pipelineStage: 3 };
    case 'metadata':
      // token usage 元数据跟随模型响应 → stage 3
      if (msg.meta?.inputTokens != null || msg.meta?.outputTokens != null) {
        return { ...msg, pipelineStage: 3 };
      }
      // SSE chunk 数量描述 CCR→Agent 转发 → stage 4
      if (msg.meta?.sseChunkCount != null) {
        return { ...msg, pipelineStage: 4 };
      }
      // 其余 metadata（statusCode、modelSelection）→ 基础设施
      return { ...msg, pipelineStage: null };
    case 'request':
    case 'route':
    default:
      return { ...msg, pipelineStage: null };
  }
}

function buildMessages(lines: IndexedLogLine[]): SessionMessage[] {
  const messages: SessionMessage[] = [];
  let idCounter = 0;

  // ===== incoming request → request 消息 =====
  const incomingLine = lines.find(l => l.msg === 'incoming request');
  if (incomingLine?.req) {
    const req = incomingLine.req;
    const hasBody = lines.some(l => l.type === 'request body');
    const hasSendData = lines.some(l => l.type === 'send data' || l.tppe === 'Original Response');
    const reqType = classifyRequestType(req.method, req.url, hasBody, hasSendData);
    messages.push({
      id: `msg-${++idCounter}`,
      role: 'request',
      timestamp: incomingLine.time,
      content: `${req.method} ${req.url}`,
      rawLineIndices: [incomingLine._lineIndex],
      requestType: reqType,
    });
  }

  const bodyLines = lines.filter(l => l.type === 'request body');
  // 只取 send data（CCR→Agent 的 Anthropic 格式 SSE）
  // 不取 recieved data（上游→CCR 的原始格式），避免同一内容被重复提取
  const sendDataLines = lines.filter(l => l.type === 'send data');
  const routeLine = lines.find(l => l.msg === 'final request');
  const completedLine = lines.find(l => l.msg === 'request completed');

    // ===== 新增：从 recieved data (OpenAI 格式) 提取 tool_use =====
    const recvDataLines = lines.filter(l =>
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
      messages.push({
        id: `msg-${++idCounter}`,
        role: 'tool_use',
        timestamp: tc.firstTime,
        content: tc.arguments,
        rawLineIndices: tc.indices,
        meta: { name: tc.name, callId: tc.callId },
      });
    }

  // 聚合 user/system 消息
  const seenToolResultIdsReq = new Set<string>(); // 单请求内 tool_result 去重
  for (const line of bodyLines) {
    if (line.data?.messages) {
      for (const msg of line.data.messages) {
        if (msg.role === 'user' || msg.role === 'system') {
          const text = extractText(msg.content);
          if (text) {
            messages.push({
              id: `msg-${++idCounter}`,
              role: msg.role,
              timestamp: line.time,
              content: text,
              rawLineIndices: [(line as IndexedLogLine)._lineIndex],
            });
          }
        }
          // ===== 新增：提取 tool_result（独立于角色判断，按 tool_use_id 去重）=====
          if (Array.isArray(msg.content)) {
            for (const block of msg.content) {
              if (block.type === 'tool_result') {
                const tid = block.tool_use_id ?? '';
                if (tid && seenToolResultIdsReq.has(tid)) continue;
                if (tid) seenToolResultIdsReq.add(tid);
                const resultContent = typeof block.content === 'string'
                  ? block.content
                  : Array.isArray(block.content)
                    ? block.content.map((c: any) => c.text ?? '').join('\n')
                    : JSON.stringify(block.content);
                const isError = resultContent.toLowerCase().includes('error')
                  || resultContent.toLowerCase().includes('eisdir')
                  || resultContent.toLowerCase().includes('enoent');
                messages.push({
                  id: `msg-${++idCounter}`,
                  role: 'tool_result',
                  timestamp: line.time,
                  content: resultContent.slice(0, 2000),
                  rawLineIndices: [(line as IndexedLogLine)._lineIndex],
                  meta: { toolUseId: tid, isError },
                });
              }
            }
          }
          // ===== 新增：提取 assistant 历史消息中的纯文本 =====
          else if (msg.role === 'assistant' && Array.isArray(msg.content)) {
            const textParts = msg.content
              .filter((b: any) => b.type === 'text' && b.text)
              .map((b: any) => b.text);
            if (textParts.length > 0) {
              const text = textParts.join('\n').trim();
              if (text.length > 0) {
                messages.push({
                  id: `msg-${++idCounter}`,
                  role: 'assistant',
                  timestamp: line.time,
                  content: text,
                  rawLineIndices: [(line as IndexedLogLine)._lineIndex],
                });
              }
            }
          }
      }
    }
  }

  // 聚合 assistant 消息（流式 chunks）
  // 兼容三种 data 格式：string(SSE)、dict(已解析对象)、None
  if (sendDataLines.length > 0) {
    let content = '';
    let firstTime = sendDataLines[0].time;
    const assistantIndices: number[] = [];
    let _usage: any = null;
    let _stopReason: string | null = null;

    for (const line of sendDataLines) {
      assistantIndices.push((line as IndexedLogLine)._lineIndex);
      try {
        const data = line.data;

        // 格式1: data 已是 dict 对象（如 recieved data 行）
        // 兼容 OpenAI (choices[0].delta.content/reasoning) 和 Anthropic (delta.text)
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          // OpenAI format — content 或 reasoning 字段都取
          const delta = data.choices?.[0]?.delta;
          const openaiContent = delta?.content || delta?.reasoning;
          if (openaiContent) {
            content += openaiContent;
          }
          // Anthropic format (recieved data 行常为此格式)
          else if (data.delta?.text) {
            content += data.delta.text;
          }
          continue;
        }

        // 格式2: data 是字符串，SSE 格式 "data: {...}\ndata: {...}"
        // 兼容 OpenAI 格式 (choices[0].delta.content) 和 Anthropic 格式 (content_block_delta -> delta.text)
        if (typeof data === 'string') {
          const parts = data.split('\n');
          for (const part of parts) {
            if (part.startsWith('data: ')) {
              try {
                const json = JSON.parse(part.slice(6));
                // OpenAI 格式 — content 或 reasoning 字段都取
                const sseDelta = json.choices?.[0]?.delta;
                if (sseDelta?.content || sseDelta?.reasoning) {
                  content += (sseDelta.content || sseDelta.reasoning);
                }
                // Anthropic Messages API 格式：仅从 content_block_delta + text_delta 事件提取文本
                // 排除 input_json_delta（工具调用JSON）和其他非文本类型
                else if (json.type === 'content_block_delta' && json.delta?.type === 'text_delta' && json.delta?.text) {
                  content += json.delta.text;
                }
                // Anthropic message_delta → 提取 usage 和 stop_reason
                else if (json.type === 'message_delta') {
                  const mdDelta = json.delta;
                  if (mdDelta?.stop_reason) {
                    if (!_stopReason) _stopReason = mdDelta.stop_reason;
                  }
                  if (json.usage) {
                    _usage = json.usage;
                  }
                }
              } catch { /* skip malformed */ }
            }
          }
        }
      } catch { /* skip */ }
    }

    if (content && isConversationalContent(content)) {
      const msgEntry: SessionMessage = {
        id: `msg-${++idCounter}`,
        role: 'assistant',
        timestamp: firstTime,
        content,
        rawLineIndices: assistantIndices,
      };
      if (_usage) {
        msgEntry.meta = {
          inputTokens: _usage.input_tokens,
          outputTokens: _usage.output_tokens,
          cacheReadTokens: _usage.cache_read_input_tokens,
          stopReason: _stopReason ?? undefined,
        };
      }
      messages.push(msgEntry);
    }
    // 即使内容为空或非对话性，如果有 usage 也记录
    else if (_usage || _stopReason) {
      messages.push({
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
  }

    // ===== 处理 thinking data 行 → thinking 消息 =====
    // 只从 Original Response / thinking data 行提取 reasoning，
    // 不包含 recieved data（完整响应行也含 reasoning_content，会导致重复）
    const recvDataLinesForThinking = lines.filter(l =>
      l.tppe === 'Original Response' || l.type === 'thinking data'
    );
    if (recvDataLinesForThinking.length > 0) {
      let reasoning = '';
      let recvFirstTime = recvDataLinesForThinking[0].time;
      const thinkingIndices: number[] = [];
      for (const line of recvDataLinesForThinking) {
        thinkingIndices.push((line as IndexedLogLine)._lineIndex);
        try {
          let resp: any;
          // 优先从 response 字段读取（Original Response 行）
          if (line.response) {
            resp = typeof line.response === 'string'
              ? JSON.parse(line.response)
              : line.response;
          }
          // fallback: 从 data 字段读取（recieved data 行的 payload 在此处）
          else if (typeof line.data === 'string') {
            resp = JSON.parse(line.data);
          } else if (line.data && typeof line.data === 'object') {
            resp = line.data;
          } else {
            continue; // 无可解析数据，跳过
          }
          const delta = resp?.choices?.[0]?.delta;
          // 兼容不同 provider 的 reasoning 字段名：ollama 用 reasoning，智谱用 reasoning_content
          if (delta?.reasoning) reasoning += delta.reasoning;
          else if (delta?.reasoning_content) reasoning += delta.reasoning_content;
        } catch { /* skip malformed */ }
      }
      if (reasoning.trim()) {
        messages.push({
          id: `msg-${++idCounter}`,
          role: 'thinking',
          timestamp: recvFirstTime,
          content: reasoning.trim(),
          rawLineIndices: thinkingIndices,
        });
      }
    }

    // ===== 新增：CCR 自身元信息 =====
    const modelSelLine = lines.find(l => l.msg && l.msg.startsWith('Using think model'));
    if (modelSelLine) {
      messages.push({
        id: `msg-${++idCounter}`,
        role: 'metadata',
        timestamp: modelSelLine.time,
        content: modelSelLine.msg,
        rawLineIndices: [(modelSelLine as IndexedLogLine)._lineIndex],
        meta: { modelSelection: modelSelLine.msg },
      });
    }

    // 从 send data 统计 SSE chunk 数量，附加到最近的 metadata 消息
    const sdeCount = sendDataLines.length;
    if (sdeCount > 0) {
      let lastMetaIdx = -1;
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].role === 'metadata') { lastMetaIdx = i; break; }
      }
      if (lastMetaIdx >= 0) {
        if (!messages[lastMetaIdx].meta) messages[lastMetaIdx].meta = {};
        messages[lastMetaIdx].meta!.sseChunkCount = sdeCount;
      }
    }

  // 路由信息 — 提取目标模型名 + 提供商，而非裸 URL
  if (routeLine) {
    const routeContent = extractRouteSummary(routeLine);
    messages.push({
      id: `msg-${++idCounter}`,
      role: 'route',
      timestamp: routeLine.time,
      content: routeContent,
      rawLineIndices: [routeLine._lineIndex],
    });
  }

  // 元数据
  if (completedLine) {
    const sc = completedLine.res?.statusCode;
    messages.push({
      id: `msg-${++idCounter}`,
      role: 'metadata',
      timestamp: completedLine.time,
      content: `${sc}`,
      rawLineIndices: [completedLine._lineIndex],
    });
  }

  return messages.map(assignPipelineStage);
}

/**
 * 将一个日志文件的所有行构建为一个合并会话（文件级视图）
 * 同一文件的多个 reqId 会被合并为一条完整对话流
 * 用户消息去重（相同文本只保留首次出现）
 */
export function buildFileSession(allLines: IndexedLogLine[], sourceFile: string): Session | null {
  if (!allLines.length || allLines.length < 2) return null;

  // 1. 按 reqId 分组
  const reqMap = new Map<string, IndexedLogLine[]>();
  for (const line of allLines) {
    if (!line.reqId) continue;
    if (!reqMap.has(line.reqId)) reqMap.set(line.reqId, []);
    reqMap.get(line.reqId)!.push(line);
  }

  if (reqMap.size === 0) return null;

  // 2. 按组的首行时间排序
  const sortedGroups = Array.from(reqMap.entries())
    .map(([reqId, lines]) => ({ reqId, lines }))
    .sort((a, b) => a.lines[0].time - b.lines[0].time);

  // 3. 找到"有实质内容"的请求组（有用户消息 + 有响应，且耗时 > 100ms）
  const isSubstantial = (group: { lines: LogLine[] }) => {
    const hasBody = group.lines.some(l => l.type === 'request body');
    const hasResponse = group.lines.some(l => l.type === 'send data');
    const duration = group.lines[group.lines.length - 1].time - group.lines[0].time;
    return hasBody && hasResponse && duration > 100;
  };

  // 4. 从第一个实质请求提取元数据
  const primaryGroup = sortedGroups.find(isSubstantial) ?? sortedGroups[0];
  let method = 'GET', url = '', model = '', targetUrl = '', apiKey = '';
  for (const line of primaryGroup.lines) {
    if (line.req?.method) method = line.req.method;
    if (line.req?.url) url = line.req.url;
    if (line.type === 'request body' && line.data?.model) model = line.data.model;
    if (line.msg === 'final request' && line.requestUrl) {
      targetUrl = line.requestUrl;
      if (line.headers?.['x-api-key']) {
        apiKey = line.headers['x-api-key'];
        if (apiKey.length > 6) apiKey = apiKey.slice(0, 6) + '***' + apiKey.slice(-4);
      }
    }
  }

  // 5. 合并消息（跨 reqId 去重）
  const messages = buildMergedMessages(sortedGroups);

  // 6. 全局时间范围
  const startTime = allLines[0].time;
  const endTime = allLines[allLines.length - 1].time;

  // statusCode 取最后一个有 completed 的请求
  let statusCode = 0;
  for (let i = sortedGroups.length - 1; i >= 0; i--) {
    const completed = sortedGroups[i].lines.find(l => l.msg === 'request completed');
    if (completed) {
      statusCode = completed.res?.statusCode ?? 0;
      break;
    }
  }

  // duration：优先用最后一个 completed 的 responseTime（毫秒→秒），否则用全局时间差
  let duration = 0;
  for (let i = sortedGroups.length - 1; i >= 0; i--) {
    const completed = sortedGroups[i].lines.find(l => l.msg === 'request completed');
    if (completed?.responseTime) {
      duration = completed.responseTime / 1000;
      break;
    }
  }
  if (duration <= 0) duration = (endTime - startTime) / 1000;

  // 构建 requestGroups（用于前端轮次分隔线渲染）
  // 每组消息数 = rawLineIndices 落在该组行范围内的消息数量
  const requestGroups = sortedGroups.map(g => {
    const groupLineMin = g.lines[0]._lineIndex;
    const groupLineMax = g.lines[g.lines.length - 1]._lineIndex;
    const msgCount = messages.filter(m =>
      m.rawLineIndices?.some(idx => idx >= groupLineMin && idx <= groupLineMax)
    ).length;
    return {
      reqId: g.reqId,
      startTime: g.lines[0].time,
      endTime: g.lines[g.lines.length - 1].time,
      messageCount: msgCount,
    };
  });

  return {
    reqId: sourceFile,
    startTime,
    endTime,
    duration,
    method,
    url,
    model,
    targetUrl,
    statusCode,
    apiKey,
    sourceFile,
    messages,
    reqIds: sortedGroups.map(g => g.reqId),
    requestGroups,
  };
}

/**
 * 跨多个 reqId 组合并消息，用户消息去重
 */
function buildMergedMessages(
  groups: { reqId: string; lines: IndexedLogLine[] }[]
): SessionMessage[] {
  const allMessages: SessionMessage[] = [];
  let idCounter = 0;
  const seenUserTexts = new Set<string>(); // 用户消息去重
  const seenToolResultIds = new Set<string>(); // tool_result 按 tool_use_id 去重

  for (const group of groups) {
    // ===== incoming request → request 消息 =====
    const incomingLine = group.lines.find(l => l.msg === 'incoming request');
    if (incomingLine?.req) {
      const req = incomingLine.req;
      allMessages.push({
        id: `msg-${++idCounter}`,
        role: 'request',
        timestamp: incomingLine.time,
        content: `${req.method} ${req.url}`,
        rawLineIndices: [incomingLine._lineIndex],
        requestType: classifyRequestType(
          req.method, req.url,
          group.lines.some(l => l.type === 'request body'),
          group.lines.some(l => l.type === 'send data' || l.tppe === 'Original Response')
        ),
      });
    }

    const bodyLines = group.lines.filter(l => l.type === 'request body');
    const sendDataLines = group.lines.filter(l => l.type === 'send data');
    const routeLine = group.lines.find(l => l.msg === 'final request');
    const completedLine = group.lines.find(l => l.msg === 'request completed');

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
        content: tc.arguments,
        rawLineIndices: tc.indices,
        meta: { name: tc.name, callId: tc.callId },
      });
    }

    // User/System 消息 — 去重
    for (const line of bodyLines) {
      if (line.data?.messages) {
        for (const msg of line.data.messages) {
          if (msg.role === 'user' || msg.role === 'system') {
            const text = extractText(msg.content);
            if (text && !seenUserTexts.has(text)) {
              seenUserTexts.add(text);
              allMessages.push({
                id: `msg-${++idCounter}`,
                role: msg.role,
                timestamp: line.time,
                content: text,
                rawLineIndices: [(line as IndexedLogLine)._lineIndex],
              });
            }
          }
          // ===== 新增：提取 tool_result（独立于角色判断，按 tool_use_id 去重）=====
          if (Array.isArray(msg.content)) {
            for (const block of msg.content) {
              if (block.type === 'tool_result') {
                const tid = block.tool_use_id ?? '';
                // 去重：同一 tool_use_id 只保留最后一次出现（最新内容）
                if (tid && seenToolResultIds.has(tid)) continue;
                if (tid) seenToolResultIds.add(tid);
                const resultContent = typeof block.content === 'string'
                  ? block.content
                  : Array.isArray(block.content)
                    ? block.content.map((c: any) => c.text ?? '').join('\n')
                    : JSON.stringify(block.content);
                const isError = resultContent.toLowerCase().includes('error')
                  || resultContent.toLowerCase().includes('eisdir')
                  || resultContent.toLowerCase().includes('enoent');
                allMessages.push({
                  id: `msg-${++idCounter}`,
                  role: 'tool_result',
                  timestamp: line.time,
                  content: resultContent.slice(0, 2000),
                  rawLineIndices: [(line as IndexedLogLine)._lineIndex],
                  meta: { toolUseId: tid, isError },
                });
              }
            }
          }
          // ===== 新增：提取 assistant 历史消息中的纯文本 =====
          else if (msg.role === 'assistant' && Array.isArray(msg.content)) {
            const textParts = msg.content
              .filter((b: any) => b.type === 'text' && b.text)
              .map((b: any) => b.text);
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
        }
      }
    }

    // Assistant 消息 — 不去重（每轮响应不同）
    if (sendDataLines.length > 0) {
      let content = '';
      let firstTime = sendDataLines[0].time;
      const assistantIndices: number[] = [];
      let _usage: any = null;
      let _stopReason: string | null = null;

      for (const line of sendDataLines) {
        assistantIndices.push((line as IndexedLogLine)._lineIndex);
        try {
          const data = line.data;
          if (data && typeof data === 'object' && !Array.isArray(data)) {
            const delta = data.choices?.[0]?.delta;
            const openaiContent = delta?.content || delta?.reasoning;
            if (openaiContent) content += openaiContent;
            else if (data.delta?.text) content += data.delta.text;
            continue;
          }
          if (typeof data === 'string') {
            const parts = data.split('\n');
            for (const part of parts) {
              if (part.startsWith('data: ')) {
                try {
                  const json = JSON.parse(part.slice(6));
                  const sseDelta = json.choices?.[0]?.delta;
                  if (sseDelta?.content || sseDelta?.reasoning) {
                    content += (sseDelta.content || sseDelta.reasoning);
                  } else if (json.type === 'content_block_delta' && json.delta?.type === 'text_delta' && json.delta?.text) {
                    content += json.delta.text;
                  }
                  // Anthropic message_delta → 提取 usage 和 stop_reason
                  else if (json.type === 'message_delta') {
                    const mdDelta = json.delta;
                    if (mdDelta?.stop_reason) {
                      if (!_stopReason) _stopReason = mdDelta.stop_reason;
                    }
                    if (json.usage) {
                      _usage = json.usage;
                    }
                  }
                } catch { /* skip */ }
              }
            }
          }
        } catch { /* skip */ }
      }

      if (content && isConversationalContent(content)) {
        const msgEntry: SessionMessage = {
          id: `msg-${++idCounter}`,
          role: 'assistant',
          timestamp: firstTime,
          content,
          rawLineIndices: assistantIndices,
        };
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
      // 即使内容为空或非对话性，如果有 usage 也记录
      else if (_usage || _stopReason) {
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
    }

    // ===== 处理 thinking data 行 → thinking 消息 =====
    const recvDataLinesForThinking = group.lines.filter(l =>
      l.tppe === 'Original Response' || l.type === 'thinking data'
    );
    if (recvDataLinesForThinking.length > 0) {
      let reasoning = '';
      let recvFirstTime = recvDataLinesForThinking[0].time;
      const thinkingIndices: number[] = [];
      for (const line of recvDataLinesForThinking) {
        thinkingIndices.push((line as IndexedLogLine)._lineIndex);
        try {
          let resp: any;
          // 优先从 response 字段读取（Original Response 行）
          if (line.response) {
            resp = typeof line.response === 'string'
              ? JSON.parse(line.response)
              : line.response;
          }
          // fallback: 从 data 字段读取（recieved data 行的 payload 在此处）
          else if (typeof line.data === 'string') {
            resp = JSON.parse(line.data);
          } else if (line.data && typeof line.data === 'object') {
            resp = line.data;
          } else {
            continue; // 无可解析数据，跳过
          }
          const delta = resp?.choices?.[0]?.delta;
          // 兼容不同 provider 的 reasoning 字段名：ollama 用 reasoning，智谱用 reasoning_content
          if (delta?.reasoning) reasoning += delta.reasoning;
          else if (delta?.reasoning_content) reasoning += delta.reasoning_content;
        } catch { /* skip malformed */ }
      }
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

    // ===== 新增：CCR 自身元信息 =====
    const modelSelLine = group.lines.find(l => l.msg && l.msg.startsWith('Using think model'));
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

    // 从 send data 统计 SSE chunk 数量，附加到最近的 metadata 消息
    const sdeCount = sendDataLines.length;
    if (sdeCount > 0) {
      let lastMetaIdx = -1;
      for (let i = allMessages.length - 1; i >= 0; i--) {
        if (allMessages[i].role === 'metadata') { lastMetaIdx = i; break; }
      }
      if (lastMetaIdx >= 0) {
        if (!allMessages[lastMetaIdx].meta) allMessages[lastMetaIdx].meta = {};
        allMessages[lastMetaIdx].meta!.sseChunkCount = sdeCount;
      }
    }

    // 路由信息 — 提取目标模型名 + 提供商，而非裸 URL
    if (routeLine) {
      const routeContent = extractRouteSummary(routeLine);
      allMessages.push({
        id: `msg-${++idCounter}`,
        role: 'route',
        timestamp: routeLine.time,
        content: routeContent,
        rawLineIndices: [routeLine._lineIndex],
      });
    }

    // 元数据 — 每个 completed 都显示
    if (completedLine) {
      const sc = completedLine.res?.statusCode;
      allMessages.push({
        id: `msg-${++idCounter}`,
        role: 'metadata',
        timestamp: completedLine.time,
        content: `${sc}`,
        rawLineIndices: [completedLine._lineIndex],
      });
    }
  }

  return allMessages.map(assignPipelineStage);
}
