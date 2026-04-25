'use client';

import { SessionMessage } from '@router-manager/models';
import { formatTokens } from '@/lib/utils';

interface Props {
  message: SessionMessage;
  isError?: boolean;
}

/**
 * 列 4 (CCR→Agent, 18%) — 原型 .fw-card + .fw-hdr + .fw-body + .fw-token-bar
 */
export default function ColCcrToAgent({ message, isError = false }: Props) {
  const meta = message.meta!;
  const inT = meta?.inputTokens ?? 0;
  const outT = meta?.outputTokens ?? 0;

  // 截断到 ~80 字符
  const raw = message.content.replace(/\*\*[^*]*\*\*/g, '').replace(/`[^`]*`/g, '').replace(/\n/g, ' ');
  const preview = raw.length > 80 ? raw.slice(0, 77) + '...' : raw;

  return (
    <div className={`fw-card ${isError ? 'sse-error' : ''}`}>
      <div className="fw-hdr">
        <span>&rarr;</span>
        {isError ? 'error &rarr; Agent' : 'CCR &rarr; Agent'}
      </div>
      <div className="fw-body">{preview}</div>
      {!isError && ((inT > 0) || (outT > 0)) && (
        <div className="fw-token-bar">
          <span className="ft-icon">&#8635;</span>
          <span className="ft-in">{formatTokens(inT)} &rarr; {formatTokens(outT)} tokens</span>
        </div>
      )}
    </div>
  );
}
