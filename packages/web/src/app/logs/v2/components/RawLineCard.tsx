'use client';

import { useState } from 'react';
import { JsonView, allExpanded, darkStyles } from 'react-json-view-lite';
import 'react-json-view-lite/dist/index.css';
import { classifyRawLine, RawLineClassification } from '@/lib/utils';

interface Props {
  line: any;
  globalIdx: number;
  onClick: () => void;
}

export default function RawLineCard({ line, globalIdx, onClick }: Props) {
  const [expanded, setExpanded] = useState(false);
  const cls: RawLineClassification = classifyRawLine(line);
  const timeStr = line.time
    ? new Date(line.time).toLocaleTimeString('zh-CN', { hour12: false })
    : '';

  const summaryParts: string[] = [];
  if (line.level != null) summaryParts.push(`L${line.level}`);
  if (line.reqId) summaryParts.push(line.reqId);
  if (line.msg) summaryParts.push(line.msg.substring(0, 60));
  if (line.type) summaryParts.push(`[${line.type}]`);
  if (line.res?.statusCode) summaryParts.push(`${line.res.statusCode}`);
  const summary = summaryParts.join(' | ') || '(空行)';

  // 根据 category + subType 映射到 CSS 类名
  const catClass = (() => {
    if (cls.category === 'lifecycle') {
      if (!cls.subType) return 'cat-lifecycle';
      const map: Record<string, string> = {
        probe: 'cat-lifecycle', count_tokens: 'cat-lifecycle-warn',
        conversation: 'cat-lifecycle-sky', completed: 'cat-lifecycle-green',
        error: 'cat-lifecycle-red', done: 'cat-lifecycle-green',
      };
      return map[cls.subType] || 'cat-lifecycle';
    }
    if (cls.category === 'model_data') {
      if (cls.subType === 'recieved_data') return 'cat-model-data-light';
      if (cls.subType === 'thinking_data') return 'cat-model-data-indigo';
      return 'cat-model-data';
    }
    if (cls.category === 'agent_data') return 'cat-agent-data';
    if (cls.category === 'neutral') {
      if (cls.borderColor.includes('244')) return 'cat-neutral-warn';
      return 'cat-neutral';
    }
    return '';
  })();

  const bgClass = cls.category === 'lifecycle' ? 'bg-tint-lifecycle'
    : cls.category === 'model_data' ? 'bg-tint-model'
    : cls.category === 'agent_data' ? 'bg-tint-agent'
    : 'bg-tint-neutral';

  // 点击摘要行：切换展开；如果该行可跳转则同时触发
  const handleClick = () => {
    setExpanded(e => !e);
    onClick();
  };

  return (
    <div className={`raw-line-card ${catClass}`}>
      {/* 摘要行 — 点击展开/收起 JSON */}
      <div
        className={`raw-summary-row ${bgClass}`}
        onClick={handleClick}
        title="点击展开/收起 JSON"
      >
        <span className="rs-icon" style={{ color: cls.iconColor }}>
          {expanded ? '▼' : cls.icon}
        </span>
        <span className="rs-idx">{globalIdx}</span>
        <span className="rs-time">{timeStr}</span>
        <span className="rs-summary">{summary}</span>
      </div>

      {/* JSON 展示区 — 使用 react-json-view-lite 渲染 */}
      {expanded && (
        <div className="raw-json-area">
          <JsonView
            data={line}
            shouldExpandNode={allExpanded}
            style={{
              ...darkStyles,
              container: 'padding: 10px 14px; font-size: 12px; line-height: 1.6;',
            }}
          />
        </div>
      )}
    </div>
  );
}
