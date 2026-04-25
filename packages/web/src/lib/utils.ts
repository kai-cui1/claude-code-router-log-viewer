/** 格式化时间戳为可读字符串 */
export function formatTime(ts: number): string {
  if (!ts) return '-';
  const d = new Date(ts);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  const isYesterday = new Date(now.getTime() - 86400000).toDateString() === d.toDateString();

  if (isToday) return `今天 ${d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`;
  if (isYesterday) return `昨天 ${d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`;
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** 格式化 token 数（如 25115 → 25.1k） */
export function formatTokens(n: number): string {
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return String(n);
}

/** 将绝对路径转为相对路径（用于传给后端 API） */
export function toRelativePath(fullPath: string, logDir: string): string {
  if (!logDir || !fullPath.startsWith(logDir)) return fullPath;
  return fullPath.slice(logDir.length).replace(/^\/+/, '');
}

// ========== Raw 日志行视觉分类 ==========

/** Raw 日志行视觉分类结果 */
export interface RawLineClassification {
  category: 'lifecycle' | 'model_data' | 'agent_data' | 'neutral';
  subType?: string;
  icon: string;
  borderColor: string;
  iconColor: string;
  bgTint: string;
}

/** lifecycle 子类型视觉配置 */
export const LIFECYCLE_SUB_CONFIG: Record<string, Pick<RawLineClassification, 'icon' | 'borderColor' | 'iconColor' | 'bgTint'>> = {
  probe:        { icon: '\u267a', borderColor: '#6b7280', iconColor: '#9ca3af', bgTint: 'rgba(107,114,128,0.08)' },
  count_tokens: { icon: '#', borderColor: '#f59e0b', iconColor: '#fbbf24', bgTint: 'rgba(245,158,11,0.08)' },
  conversation: { icon: '\U0001f4ac', borderColor: '#0ea5e9', iconColor: '#38bdf8', bgTint: 'rgba(14,165,233,0.08)' },
  other:        { icon: '?', borderColor: '#78716c', iconColor: '#a8a29e', bgTint: 'rgba(120,113,108,0.08)' },
};

/**
 * 对单条 Raw 日志行进行视觉分类
 * 返回 icon、左边框颜色、图标颜色、背景色调
 */
export function classifyRawLine(line: any): RawLineClassification {
  const { type, tppe, msg, level, req } = line;

  // === Agent 发送的数据 (request body) ===
  if (type === 'request body') {
    return { category: 'agent_data', icon: '\u2191', borderColor: '#3b82f6', iconColor: '#60a5fa', bgTint: 'rgba(59,130,246,0.06)' };
  }

  // === 模型发送的数据 ===
  if (type === 'send data') {
    return { category: 'model_data', subType: 'send_data', icon: '\u2193', borderColor: '#8b5cf6', iconColor: '#a78bfa', bgTint: 'rgba(139,92,246,0.06)' };
  }
  if (type === 'recieved data') {
    return { category: 'model_data', subType: 'recieved_data', icon: '\u21e3', borderColor: '#a855f7', iconColor: '#c084fc', bgTint: 'rgba(168,85,247,0.06)' };
  }
  if (tppe === 'Original Response') {
    return { category: 'model_data', subType: 'original_response', icon: '{', borderColor: '#6366f1', iconColor: '#818cf8', bgTint: 'rgba(99,102,241,0.06)' };
  }

  // === CCR 基础设施 / 生命周期行 ===
  if (msg === 'incoming request') {
    const method = req?.method || '';
    const url = req?.url || '';
    let subType: 'probe' | 'count_tokens' | 'conversation' | 'other' = 'other';
    if (method === 'GET' || method === 'HEAD') subType = 'probe';
    else if (url.includes('count_tokens')) subType = 'count_tokens';
    else subType = 'conversation';
    const c = LIFECYCLE_SUB_CONFIG[subType];
    return { category: 'lifecycle', subType, ...c };
  }
  if (msg === 'final request') {
    return { category: 'lifecycle', icon: '\u25ba', borderColor: '#ca8a04', iconColor: '#eab308', bgTint: 'rgba(202,138,4,0.06)' };
  }
  if (msg === 'request completed') {
    const isError = (line.res?.statusCode || 0) >= 400;
    return {
      category: 'lifecycle',
      icon: isError ? '\u2717' : '\u2713',
      borderColor: isError ? '#ef4444' : '#22c55e',
      iconColor: isError ? '#f87171' : '#4ade80',
      bgTint: isError ? 'rgba(239,68,68,0.06)' : 'rgba(34,197,94,0.06)',
    };
  }

  // === 错误行 (level >= 50) ===
  if (level >= 50) {
    return { category: 'neutral', icon: '\u26a0', borderColor: '#ef4444', iconColor: '#f87171', bgTint: 'rgba(239,68,68,0.05)' };
  }

  // === 默认中性（启动信息、模型选择等）===
  return { category: 'neutral', icon: '\u21a9', borderColor: 'transparent', iconColor: '#60a5fa', bgTint: 'transparent' };
}
