'use client';

interface Props {
  label: string;
}

/**
 * 轮次分隔线 — 原型 .group-sep 样式
 */
export default function TurnSeparator({ label }: Props) {
  return (
    <div className="group-sep" data-label={label} />
  );
}
