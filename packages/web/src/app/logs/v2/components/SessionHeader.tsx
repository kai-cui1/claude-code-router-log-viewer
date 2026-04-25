'use client';

import Link from 'next/link';
import { Session } from '@router-manager/models';

interface Props {
  session: Session;
  logDir: string;
  activeFile: string;
  toRelativePath: (fullPath: string) => string;
}

export default function SessionHeader({ session, logDir, activeFile, toRelativePath }: Props) {
  return (
    <div className="session-header" style={{
      display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap',
      padding: '8px 16px', background: 'rgba(99,102,241,0.03)',
      borderBottom: '1px solid var(--border)', flexShrink: 0,
    }}>
      {session.model && (
        <span className="sh-badge sh-model">{session.model}</span>
      )}
      <span className="sh-badge sh-duration">
        {session.duration.toFixed(1)}s
      </span>
      {session.reqIds && session.reqIds.length > 1 && (
        <span className="sh-badge" style={{ background:'rgba(99,102,241,0.1)', color:'#a5b4fc', border:'1px solid rgba(99,102,241,0.2)' }}>
          {session.reqIds.length} 个请求片段
        </span>
      )}
      <span className={`sh-badge ${session.statusCode >= 400 ? 'sh-status err' : 'sh-status'}`}>
        {session.statusCode}
      </span>
      {session.targetUrl && (
        <span className="sh-url" title={session.targetUrl}>{session.targetUrl}</span>
      )}
      <a
        href={`/api/logs/export?format=json&dir=${encodeURIComponent(logDir)}&file=${encodeURIComponent(toRelativePath(activeFile))}`}
        target="_blank"
        className="sh-export"
      >
        导出 JSON
      </a>
    </div>
  );
}
