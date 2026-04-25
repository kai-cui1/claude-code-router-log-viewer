'use client';

import { formatTime } from '@/lib/utils';

interface FileInfo {
  name: string;
  path: string;
  birthtime: number;
  mtime: number;
  size: number;
}

interface Props {
  files: FileInfo[];
  activeFile: string;
  onSelect: (path: string) => void;
  loading: boolean;
  hasDir: boolean;
}

export default function FileSidebar({ files, activeFile, onSelect, loading, hasDir }: Props) {
  return (
    <div className="file-sidebar">
      <div className="fs-header">
        日志文件 (<span>{files.length}</span>)
      </div>

      {!hasDir ? (
        <div style={{ padding: '16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>请先加载目录</div>
      ) : loading ? (
        <div style={{ padding: '16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>加载中...</div>
      ) : files.length === 0 ? (
        <div style={{ padding: '16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>无日志文件</div>
      ) : (
        <div className="fs-list">
          {files.map(f => (
            <div
              key={f.path}
              onClick={() => onSelect(f.path)}
              className={`fs-item ${activeFile === f.path ? 'active' : ''}`}
            >
              <span className={`fs-filename ${activeFile === f.path ? '' : ''}`}>{f.name}</span>
              <span className="fs-time">{formatTime(f.birthtime)} ~ {formatTime(f.mtime)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
