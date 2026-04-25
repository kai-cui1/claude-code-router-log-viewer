'use client';

import { SessionMessage } from '@router-manager/models';

export default function ColAgent({ message }: { message: SessionMessage }) {
  const isUser = message.role === 'user';
  const isSystem = message.role === 'system';
  const isToolResult = message.role === 'tool_result';

  // System — 原型 .msg-system
  if (isSystem) {
    return (
      <div className="msg-system">
        <div className="sys-tag">&lt;system&gt;</div>
        {message.content.length > 200 ? message.content.slice(0, 200) + '\n\n... (' + message.content.length + ' chars)' : message.content}
      </div>
    );
  }

  // User — 原型 .msg-user
  if (isUser) {
    return (
      <div className="msg-user">{message.content}</div>
    );
  }

  // Tool Result — 原型 .msg-tool-result
  if (isToolResult) {
    const isError = message.meta?.isError ?? false;
    const toolUseId = message.meta?.toolUseId ?? '';
    const shortId = toolUseId ? toolUseId.replace('call_', '').slice(0, 8) : '';
    return (
      <div className="msg-tool-result">
        <div className="tr-name">
          {isError ? '\u2717 Error' : '\u2713 tool_result'}
          {shortId && <span className="tr-id">&larr; {shortId}</span>}
        </div>
        <div className="tr-desc">
          {message.content.split('\n')[0].slice(0, 80)}
        </div>
      </div>
    );
  }

  return null;
}
