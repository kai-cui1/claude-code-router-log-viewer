'use client';

interface Props {
  rawTotal: number;
  rawPage: number;
  rawPageSize: number;
  setRawPageSize: (v: number) => void;
  onPrev: () => void;
  onNext: () => void;
  loading: boolean;
}

export default function RawPager({ rawTotal, rawPage, rawPageSize, setRawPageSize, onPrev, onNext, loading }: Props) {
  const from = (rawPage - 1) * rawPageSize + 1;
  const to = Math.min(rawPage * rawPageSize, rawTotal);

  return (
    <div className="raw-pager">
      <span className="rp-info">第 {from}–{to} 行 / 共 {rawTotal} 行</span>
      <div className="rp-controls">
        <span className="rp-label">每页</span>
        <input
          className="rp-input"
          type="number"
          min={10}
          max={50000}
          value={rawPageSize}
          onChange={e => {
            const v = parseInt(e.target.value) || 200;
            setRawPageSize(Math.min(50000, Math.max(10, v)));
          }}
        />
        <button
          className="rp-btn"
          disabled={rawPage <= 1 || loading}
          onClick={onPrev}
        >
          ← 上一页
        </button>
        <button
          className="rp-btn"
          disabled={(rawPage * rawPageSize) >= rawTotal || loading}
          onClick={onNext}
        >
          下一页 →
        </button>
      </div>
    </div>
  );
}
