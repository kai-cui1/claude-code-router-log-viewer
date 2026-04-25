'use client';

interface Props {
  logDir: string;
  setLogDir: (dir: string) => void;
  onLoad: () => void;
  loading: boolean;
  error?: string;
}

export default function DirBar({ logDir, setLogDir, onLoad, loading, error }: Props) {
  return (
    <div className="dir-bar">
      <span className="dir-label">日志目录：</span>
      <input
        className="dir-input"
        type="text"
        value={logDir}
        onChange={e => setLogDir(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') onLoad(); }}
        placeholder="输入日志目录路径..."
      />
      <button
        className="dir-btn"
        onClick={onLoad}
        disabled={loading}
      >
        {loading ? '加载中...' : '加载日志'}
      </button>
      {error && (
        <span className="dir-error">{error}</span>
      )}
    </div>
  );
}
