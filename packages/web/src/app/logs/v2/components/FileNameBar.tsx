'use client';

interface Props {
  fileName: string;
  messageCount?: number;
  reqCount?: number;
}

export default function FileNameBar({ fileName, messageCount, reqCount }: Props) {
  if (!fileName) return null;

  const parts: string[] = [];
  if (messageCount != null) parts.push(`${messageCount} 条消息`);
  if (reqCount != null) parts.push(`${reqCount} 个请求`);

  return (
    <div className="file-name-bar">
      <span className="fn-text">{fileName}</span>
      {parts.length > 0 && (
        <span className="fn-meta">{parts.join(' · ')}</span>
      )}
    </div>
  );
}
