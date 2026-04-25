// 日志行类型
export interface LogLine {
  level: number;
  time: number;
  pid: number;
  hostname: string;
  reqId: string;
  req?: any;
  res?: any;
  responseTime?: number;
  type?: string;
  data?: any;
  msg: string;
  [key: string]: any;
}

// 会话
export interface Session {
  reqId: string;
  startTime: number;
  endTime: number;
  duration: number;
  method: string;
  url: string;
  model: string;
  targetUrl: string;
  statusCode: number;
  apiKey: string;
  sourceFile: string;
  messages: SessionMessage[];
  /** 文件级会话时，包含的所有 reqId 列表 */
  reqIds?: string[];
  /** 该会话包含的请求组列表（用于渲染轮次分隔线） */
  requestGroups?: RequestGroupInfo[];
}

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
  /** 请求分类（仅 role=request 时有值）：探活 / 计数 / 对话 / 其他 */
  requestType?: 'probe' | 'count_tokens' | 'conversation' | 'other';
  /**
   * 管线阶段标记：此消息属于 CCR 数据流的哪个阶段
   * 1 = Agent → CCR（入站原始数据：user/system/tool_result）
   * 2 = CCR → Model（出站转发请求）
   * 3 = Model → CCR（响应数据：thinking/assistant/tool_use/token usage）
   * 4 = CCR → Agent（出站 SSE 转发）
   * null = CCR 基础设施噪音（request/route/statusCode/modelSelection 等，不属于 4 类通信数据）
   */
  pipelineStage?: 1 | 2 | 3 | 4 | null;
}

/** 请求组信息（用于前端渲染轮次分隔线） */
export interface RequestGroupInfo {
  reqId: string;
  startTime: number;
  endTime: number;
  messageCount: number;
}

// API 响应
export interface SessionsListResponse {
  sessions: Session[];
  total: number;
  page: number;
  pageSize: number;
}

export interface StatsResponse {
  totalSessions: number;
  errorRate: number;
  avgResponseTime: number;
  modelDistribution: Record<string, number>;
}
