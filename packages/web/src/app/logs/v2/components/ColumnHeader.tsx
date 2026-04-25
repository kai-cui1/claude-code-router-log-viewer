'use client';

/**
 * 粘性 5 区列头 — 原型 v6 的精确结构
 */
export default function ColumnHeader() {
  return (
    <div className="col-header">
      <div className="ch-model"><span className="col-label cl-m">MODEL&rarr;CCR</span></div>
      <div className="ch-ccr-l"><span className="col-label cl-side">MODEL&larr;CCR</span></div>
      <div className="ch-ccr"><span className="col-label cl-c">CCR</span></div>
      <div className="ch-ccr-r"><span className="col-label cl-side">CCR &rarr; Agent</span></div>
      <div className="ch-agent"><span className="col-label cl-a">CCR &larr; Agent</span></div>
    </div>
  );
}
