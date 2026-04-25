'use client';

import { useState } from 'react';
import { SessionMessage } from '@router-manager/models';
import { formatTokens } from '@/lib/utils';

export default function ColModel({ message, model }: { message: SessionMessage; model?: string }) {
  const isThinking = message.role === 'thinking';
  const isAssistant = message.role === 'assistant';
  const isToolUse = message.role === 'tool_use';

  // Thinking — 原型 .msg-thinking
  if (isThinking) {
    const [expanded, setExpanded] = useState(false);
    return (
      <div className="msg-thinking">
        <div className="thinking-header">
          <div className="th-avatar">TH</div>
          <div className="th-dot" />
          <span className="th-label">Thinking...</span>
          <span className="th-count">{message.content.length} chars</span>
        </div>
        {expanded && (
          <div className="th-body">{message.content}</div>
        )}
        {!expanded && (
          <button
            onClick={() => setExpanded(true)}
            style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: 11, padding: 0 }}
          >
            &#9660;
          </button>
        )}
      </div>
    );
  }

  // Assistant — 原型 .msg-assistant + .model-token-bar
  if (isAssistant) {
    const hasTokenMeta = message.meta?.inputTokens != null;
    const isError = message.meta?.isError;

    return (
      <>
        <div className="msg-assistant" style={isError ? { borderColor: 'rgba(239,68,68,0.3)' } : undefined}>
          <div className="as-header">
            <div className="as-avatar">AI</div>
            <span className="as-name">{model || ''}</span>
          </div>
          <div className="as-body" style={isError ? { color: '#fca5a5' } : undefined}>
            {message.content}
          </div>
        </div>
        {hasTokenMeta && (() => {
          const meta = message.meta!;
          return (
            <div className="model-token-bar" style={isError ? { borderColor: 'rgba(239,68,68,0.2)', color: '#fca5a5' } : undefined}>
              <span className="mt-icon">&#9889;</span>
              <span className="mt-label">Usage</span>
              <span className="mt-in">in {formatTokens(meta.inputTokens!)}</span>
              <span className="mt-arrow">&rarr;</span>
              <span className="mt-out">out {formatTokens(meta.outputTokens ?? 0)}</span>
            </div>
          );
        })()}
      </>
    );
  }

  // Tool Use — 原型 .tool-card
  if (isToolUse) {
    const [expanded, setExpanded] = useState(false);
    const toolName = message.meta?.name ?? 'Tool';
    const callId = message.meta?.callId ?? '';

    return (
      <div className="tool-card">
        <div className="tool-hdr" onClick={() => setExpanded(e => !e)}>
          <span className="tool-name">{toolName}</span>
          <span className="tool-id">{callId.slice(0, 10)}...</span>
          <span className="tool-preview">
            {message.content.length > 60 ? message.content.slice(0, 60) + '...' : message.content}
          </span>
          <span className={`tool-expand ${expanded ? '' : ''}`}>&#9654;</span>
        </div>
        {expanded && (
          <div className="tool-body open">
            {(() => { try { return JSON.stringify(JSON.parse(message.content), null, 2); } catch { return message.content; } })()}
          </div>
        )}
      </div>
    );
  }

  return null;
}
