'use client';

import { useState } from 'react';
import RawPager from './RawPager';
import RawLineCard from './RawLineCard';

interface RawLine {
  [key: string]: any;
}

interface Props {
  show: boolean;
  lines: RawLine[];
  total: number;
  page: number;
  pageSize: number;
  setPage: (p: number) => void;
  setPageSize: (s: number) => void;
  loading: boolean;
  rawToMsgMap: Map<number, string>;
  onJumpToMessage: (msgId: string) => void;
  fetchRaw: (page: number) => void;
}

export default function RawDrawer({
  show, lines, total, page, pageSize, setPage, setPageSize,
  loading, rawToMsgMap, onJumpToMessage, fetchRaw,
}: Props) {
  if (!show) return null;

  const handleLineClick = (globalIdx: number) => {
    const targetId = rawToMsgMap.get(globalIdx);
    if (targetId) {
      onJumpToMessage(targetId);
    }
  };

  return (
    <div className={`raw-drawer ${!show ? 'closed' : ''}`}>
      <RawPager
        rawTotal={total}
        rawPage={page}
        rawPageSize={pageSize}
        setRawPageSize={(v) => { setPageSize(v); fetchRaw(1); }}
        onPrev={() => fetchRaw(page - 1)}
        onNext={() => fetchRaw(page + 1)}
        loading={loading}
      />

      <div className="raw-scroll">
        {loading ? (
          <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 13, padding: '32px 0' }}>加载中...</div>
        ) : lines.length === 0 ? (
          <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 13, padding: '32px 0' }}>暂无数据</div>
        ) : (
          lines.map((line, idx) => {
            const globalIdx = (page - 1) * pageSize + idx;
            return (
              <RawLineCard
                key={globalIdx}
                line={line}
                globalIdx={globalIdx}
                onClick={() => handleLineClick(globalIdx)}
              />
            );
          })
        )}
      </div>
    </div>
  );
}
