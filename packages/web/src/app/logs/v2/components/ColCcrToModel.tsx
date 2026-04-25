'use client';

import { useState } from 'react';
import { Session, SessionMessage } from '@router-manager/models';
import { JsonView, allExpanded, darkStyles } from 'react-json-view-lite';
import 'react-json-view-lite/dist/index.css';

interface Props {
  session: Session;
  showForward?: boolean;
  /** 转发给模型的实际输入消息列表 */
  messages?: SessionMessage[];
}

/**
 * 列 2 (MODEL←CCR, 10%) — 可展开的转发卡片
 * 默认显示 badge + JSON 预览，点击展开查看完整消息体（JsonView）
 */
export default function ColCcrToModel({ session, showForward, messages = [] }: Props) {
  if (!showForward) return null;

  const [expanded, setExpanded] = useState(false);

  const model = session.model || 'unknown';
  const targetUrl = session.targetUrl || '';

  let provider = '';
  if (targetUrl.includes('bigmodel.cn')) provider = '智谱';
  else if (targetUrl.includes('openai.com')) provider = 'OpenAI';
  else if (targetUrl.includes('anthropic.com')) provider = 'Anthropic';
  else if (targetUrl.includes('googleapis.com') || targetUrl.includes('generativelanguage')) provider = 'Google';
  else if (targetUrl.includes('ollama')) provider = 'Ollama';
  else if (targetUrl) {
    try { const h = new URL(targetUrl); provider = h.hostname; } catch { /* ignore */ }
  }

  // 将消息列表构建为 API 请求格式
  const forwardPayload = buildForwardPayload(messages, model);

  return (
    <div>
      {/* 转发 badge — 点击切换展开 */}
      <div
        className="badge-fwd-model"
        onClick={() => setExpanded(e => !e)}
        style={{ cursor: 'pointer', userSelect: 'none' }}
        title={expanded ? '收起' : '点击展开查看完整转发内容'}
      >
        <span style={{ marginRight: 4 }}>{expanded ? '▲' : '▼'} send data</span>
        <br />
        <span>→ {provider || targetUrl.slice(0, 20) || 'LLM'}</span>
      </div>

      {/* JSON 预览（始终可见） */}
      <div className="fwd-json">
        {'{ '}
        <span style={{ color: '#82aaff' }}>"model"</span>: <span style={{ color: '#c3e88d' }}>"{model}"</span>,
        <span style={{ color: '#82aaff' }}>"messages"</span>: <span style={{ color: '#c792ea' }}>[{messages.length}]</span>,
        <span style={{ color: '#82aaff' }}>"stream"</span>: <span style={{ color: '#89ddff' }}>true</span>
        {' }'}
      </div>

      {/* 展开区：完整消息体 + 格式转换标注 */}
      {expanded && (
        <>
          {/* 格式标注 */}
          <div className="fwd-format">Claude API → OpenAI API</div>

          {/* 消息列表预览 */}
          {messages.length > 0 && (
            <div style={{
              background: 'rgba(139,92,246,0.06)',
              border: '1px solid rgba(139,92,246,0.15)',
              borderRadius: 6,
              padding: '8px 10px',
              marginTop: 4,
            }}>
              {messages.map((msg, i) => (
                <div key={msg.id} style={{
                  fontSize: 10,
                  fontFamily: "'SF Mono', monospace",
                  lineHeight: 1.5,
                  padding: '3px 0',
                  borderBottom: i < messages.length - 1 ? '1px solid rgba(139,92,246,0.1)' : 'none',
                }}>
                  <span style={{
                    display: 'inline-block',
                    width: 55,
                    color: msg.role === 'user' ? '#60a5fa'
                      : msg.role === 'system' ? '#93c5fd'
                      : msg.role === 'tool_result' ? '#4ade80'
                      : '#a78bfa',
                    fontWeight: 600,
                    fontSize: 9,
                  }}>
                    [{msg.role}]
                  </span>
                  <span style={{ color: '#c4b5fd', fontSize: 10 }}>
                    {msg.content.length > 80 ? msg.content.slice(0, 80) + '...' : msg.content}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* 完整 JSON（JsonView） */}
          <div style={{
            marginTop: 6,
            borderRadius: 6,
            overflow: 'hidden',
            border: '1px solid var(--border)',
          }}>
            <JsonView
              data={forwardPayload}
              shouldExpandNode={allExpanded}
              style={{
                ...darkStyles,
                container: 'padding: 10px 14px; font-size: 11px; line-height: 1.5;',
              }}
            />
          </div>
        </>
      )}

      {!expanded && (
        <div className="fwd-format">Claude API → OpenAI API</div>
      )}
    </div>
  );
}

/**
 * 将消息列表构建为 OpenAI API 兼容的请求格式
 */
function buildForwardPayload(messages: SessionMessage[], model: string): object {
  const apiMessages = messages.map(msg => {
    const base: Record<string, any> = { role: msg.role };
    if (msg.role === 'tool_result') {
      base.role = 'tool';
      base.tool_call_id = msg.meta?.toolUseId || '';
      base.content = msg.content;
    } else if (msg.role === 'system' || msg.role === 'user') {
      base.content = msg.content;
    }
    return base;
  });

  return {
    model,
    messages: apiMessages,
    stream: true,
  };
}
