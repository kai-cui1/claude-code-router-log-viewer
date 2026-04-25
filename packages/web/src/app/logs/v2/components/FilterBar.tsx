'use client';

interface Props {
  modelFilter: string;
  setModelFilter: (v: string) => void;
  codeFilter: string;
  setCodeFilter: (v: string) => void;
  search: string;
  setSearch: (v: string) => void;
  showRawPanel: boolean;
  setShowRawPanel: (v: boolean) => void;
  commOnlyMode: boolean;
  setCommOnlyMode: (v: boolean) => void;
  models: string[];
  messageCount?: number;
  reqCount?: number;
}

export default function FilterBar({
  modelFilter, setModelFilter,
  codeFilter, setCodeFilter,
  search, setSearch,
  showRawPanel, setShowRawPanel,
  commOnlyMode, setCommOnlyMode,
  models,
  messageCount, reqCount,
}: Props) {
  const countParts: string[] = [];
  if (messageCount != null) countParts.push(`${messageCount} 条消息`);
  if (reqCount != null) countParts.push(`${reqCount} 个请求`);

  return (
    <div className="filter-bar">
      <select
        value={modelFilter}
        onChange={e => setModelFilter(e.target.value)}
        className="fb-select"
        disabled={models.length === 0}
      >
        <option value="">全部模型</option>
        {models.map(m => (<option key={m} value={m}>{m}</option>))}
      </select>

      <select
        value={codeFilter}
        onChange={e => setCodeFilter(e.target.value)}
        className="fb-select"
      >
        <option value="">全部状态</option>
        {[200, 400, 401, 404, 500].map(c => (<option key={c} value={String(c)}>{c}</option>))}
      </select>

      <input
        type="search"
        placeholder="搜索关键词..."
        value={search}
        onChange={e => setSearch(e.target.value)}
        className="fb-search"
      />

      <button
        onClick={() => setShowRawPanel(!showRawPanel)}
        className={`fb-toggle ${showRawPanel ? 'active' : 'inactive'}`}
      >
        Raw 数据
      </button>

      <label style={{ display:'inline-flex', alignItems:'center', gap:'5px', fontSize:12, color:'var(--text-muted)', cursor:'pointer' }}>
        <input
          type="checkbox"
          checked={commOnlyMode}
          onChange={e => setCommOnlyMode(e.target.checked)}
        />
        仅通信日志
      </label>

      {countParts.length > 0 && (
        <span className="fb-count">{countParts.join(' · ')}</span>
      )}
    </div>
  );
}
