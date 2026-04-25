'use client';

import { Session, SessionMessage } from '@router-manager/models';
import ColModel from './ColModel';
import ColAgent from './ColAgent';
import ColCcrToModel from './ColCcrToModel';
import ColCcrCenter from './ColCcrCenter';
import ColCcrToAgent from './ColCcrToAgent';

/** 一行的时间线数据：每列可包含多条消息 */
interface GroupedRow {
  key: string;
  zm: SessionMessage[];
  showForward: boolean;
  forwardMessages: SessionMessage[];
  zc: SessionMessage | null;
  zcr: SessionMessage[];
  za: SessionMessage[];
}

interface Props {
  row: GroupedRow;
  session: Session;
  commOnlyMode?: boolean;
}

export default function TimelineRow({ row, session, commOnlyMode }: Props) {
  const hasContent = row.zm.length > 0 || row.za.length > 0 || row.zcr.length > 0
    || row.showForward || row.zc !== null;

  if (!hasContent) return null;

  return (
    <div className="row">
      {/* 列 1: Model 输出 (36%) */}
      <div className="zm">
        {row.zm.map(msg => (
          <ColModel key={msg.id} message={msg} model={session.model} />
        ))}
      </div>

      {/* 列 2: CCR→Model (10%) — 转发 badge（可展开查看实际消息） */}
      <div className="zcl">
        {row.showForward && !commOnlyMode && (
          <ColCcrToModel
            session={session}
            showForward
            messages={row.forwardMessages}
          />
        )}
      </div>

      {/* 列 3: CCR 中轴 (8%) — 仅显示轴线，不渲染任何基础设施消息 */}
      <div className="zc">
        <ColCcrCenter message={null} />
      </div>

      {/* 列 4: CCR→Agent (18%) — SSE 转发摘要 */}
      <div className="zcr">
        {row.zcr.map(msg => {
          const isError = msg.meta?.isError
            || (msg.role === 'metadata' && parseInt(msg.content) >= 400);
          return (
            <ColCcrToAgent key={msg.id} message={msg} isError={isError} />
          );
        })}
      </div>

      {/* 列 5: Agent 输入 (28%) */}
      <div className="za">
        {row.za.map(msg => (
          <ColAgent key={msg.id} message={msg} />
        ))}
      </div>
    </div>
  );
}
