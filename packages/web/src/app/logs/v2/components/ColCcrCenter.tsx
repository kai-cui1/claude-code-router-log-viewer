'use client';

import { SessionMessage } from '@router-manager/models';

/**
 * 列 3 (CCR, 8%) — 原型 .axis-line + .meta-card
 */
export default function ColCcrCenter({ message }: { message: SessionMessage | null }) {
  return (
    <div className="zc">
      {/* 中轴线 */}
      <div className="axis-line" />

      {/* 基础设施消息 */}
      {message && (
        <>
          {message.role === 'route' && (
            <div className="meta-card tag-route">
              <span className="tag-route-label">路由</span>
              <span className="tag-route-target">{message.content}</span>
            </div>
          )}
          {message.role === 'metadata' && (() => {
            const code = parseInt(message.content);
            if (!isNaN(code) && code > 0) {
              const isError = code >= 400;
              return (
                <div className={`meta-card tag-status ${isError ? 'status-err' : 'status-ok'}`}>
                  {isError ? '\u2717 ' : '\u2713 '}
                  {isError ? (code === 429 ? '429 Too Many Requests' : `${code}`) : `${code}`}
                </div>
              );
            }
            if (message.meta?.modelSelection) {
              return (
                <div className="meta-card" style={{ color: '#fbbf24' }}>
                  think model
                </div>
              );
            }
            return null;
          })()}
        </>
      )}
    </div>
  );
}
