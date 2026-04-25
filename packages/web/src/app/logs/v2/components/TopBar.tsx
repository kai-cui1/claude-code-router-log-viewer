'use client';

import Link from 'next/link';

export default function TopBar() {
  return (
    <div className="top-bar">
      <div className="top-bar-title">
        <div className="icon">CR</div>
        日志查看器
      </div>
      <a className="top-bar-back" href="/">← 返回 Dashboard</a>
    </div>
  );
}
