'use client';

import { useEffect, useState } from 'react';

interface StatItem {
  label: string;
  value: string | number;
}

export default function DashboardPage() {
  const [stats, setStats] = useState<Record<string, string | number> | null>(null);

  useEffect(() => {
    fetch('/api/logs/stats')
      .then(r => r.json())
      .then(data => setStats(data))
      .catch(() => setStats(null));
  }, []);

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top bar */}
      <div className="flex items-center justify-between px-6 py-3 border-b border-[var(--border)]">
        <h1 className="text-lg font-semibold">Claude Code Router Manager</h1>
        <div className="text-sm text-[var(--text-muted)]">
          <a href="/logs" className="text-blue-400 hover:underline">进入日志查看 →</a>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="flex items-center justify-center flex-1 p-8">
        <div className="grid grid-cols-2 gap-4 max-w-2xl w-full">
          {stats ? (
            <>
              <StatCard label="总会话数" value={stats.totalSessions ?? 0} />
              <StatCard label="错误率" value={`${stats.errorRate}%`} />
              <StatCard label="平均延迟" value={`${stats.avgResponseTime}ms`} />
              <StatCard label="模型分布" value={formatModels(stats.modelDistribution as unknown as Record<string, number> | null)} />
            </>
          ) : (
            <div className="col-span-2 text-center text-[var(--text-muted)]">
              暂无数据，请确认日志目录已配置
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="p-6 rounded-xl bg-[var(--card-bg)] border border-[var(--border)]">
      <div className="text-sm text-[var(--text-muted)] mb-2">{label}</div>
      <div className="text-2xl font-bold text-blue-400">
        {typeof value === 'number' ? value.toLocaleString() : value}
      </div>
    </div>
  );
}

function formatModels(dist: Record<string, number> | null): string {
  if (!dist) return '-';
  return Object.entries(dist)
    .map(([k, v]) => `${k}(${v})`)
    .join(', ') || '-';
}
