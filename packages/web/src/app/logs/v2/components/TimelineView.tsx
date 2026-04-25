'use client';

import { Session, SessionMessage } from '@router-manager/models';
import '../timeline-prototype.css';
import ColumnHeader from './ColumnHeader';
import TimelineRow from './TimelineRow';

interface Props {
  messages: SessionMessage[];
  session: Session;
  commOnlyMode?: boolean;
  msgRefs?: React.MutableRefObject<Map<string, HTMLDivElement>>;
  highlightedMsgId?: string | null;
}

/** 一行的时间线数据 */
interface GroupedRow {
  key: string;
  zm: SessionMessage[];
  showForward: boolean;
  /** 转发给模型时的实际输入消息（user/system/tool_result），用于展开查看 */
  forwardMessages: SessionMessage[];
  zc: SessionMessage | null;
  zcr: SessionMessage[];
  za: SessionMessage[];
}

/**
 * 将扁平消息列表按管线阶段分组为多列行（匹配原型 v6 的紧凑布局）
 */
function groupMessages(messages: SessionMessage[]): GroupedRow[] {
  const rows: GroupedRow[] = [];
  let turnIdx = 0;

  let zaBuf: SessionMessage[] = [];
  let zmBuf: SessionMessage[] = [];
  let zcrBuf: SessionMessage[] = [];

  const flushInputRow = (withForward: boolean) => {
    if (zaBuf.length === 0) return;
    rows.push({
      key: `t${turnIdx}-in`,
      zm: [],
      showForward: withForward,
      forwardMessages: withForward ? [...zaBuf] : [],
      zc: null,
      zcr: [],
      za: [...zaBuf],
    });
    zaBuf = [];
  };

  const flushOutputRow = () => {
    if (zmBuf.length === 0 && zcrBuf.length === 0) return;
    rows.push({
      key: `t${turnIdx}-out`,
      zm: [...zmBuf],
      showForward: false,
      forwardMessages: [],
      zc: null,
      zcr: [...zcrBuf],
      za: [],
    });
    zmBuf = [];
    zcrBuf = [];
  };

  const flushAll = (withForward = false) => {
    flushInputRow(withForward);
    flushOutputRow();
    turnIdx++;
  };

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    const stage = msg.pipelineStage;
    const nextStage = i + 1 < messages.length ? messages[i + 1].pipelineStage : null;

    // 基础设施噪音 → 跳过，不生成行（CCR 中轴列已决定不显示这些）
    if (stage === null || stage === undefined) {
      flushAll(false);  // 先 flush 掉之前累积的通信消息
      continue;
    }

    // Stage 1: Agent→CCR 输入
    if (stage === 1) {
      if (zmBuf.length > 0 || zcrBuf.length > 0) {
        flushOutputRow();
        turnIdx++;
      }
      zaBuf.push(msg);
      if (nextStage === 3) {
        flushInputRow(true);
      }
      continue;
    }

    // Stage 3: Model→CCR 输出
    if (stage === 3) {
      if (zaBuf.length > 0) {
        flushInputRow(false);
      }
      zmBuf.push(msg);
      continue;
    }

    // Stage 4: CCR→Agent SSE 转发
    if (stage === 4) {
      zcrBuf.push(msg);
      continue;
    }

    // Stage 2: CCR→Model（兜底）
    if (stage === 2) {
      if (zaBuf.length > 0) {
        flushInputRow(true);
      } else {
        rows.push({
          key: `t${turnIdx}-fwd`,
          zm: [],
          showForward: true,
          forwardMessages: [],
          zc: null,
          zcr: [],
          za: [],
        });
      }
      continue;
    }
  }

  flushAll(false);
  return rows;
}

export default function TimelineView({ messages, session, commOnlyMode, msgRefs, highlightedMsgId }: Props) {
  const rows = groupMessages(messages);

  return (
    <div style={{ minWidth: 800 }}>
      <ColumnHeader />

      {rows.map((row) => {
        const msgIdsInRow = [
          ...row.zm,
          ...(row.zc ? [row.zc] : []),
          ...row.zcr,
          ...row.za,
        ].map(m => m.id);

        const isHighlighted = msgIdsInRow.some(id => id === highlightedMsgId);

        return (
          <div
            key={row.key}
            ref={(el: HTMLDivElement | null) => {
              if (!el || !msgRefs) return;
              msgIdsInRow.forEach(id => msgRefs.current.set(id, el));
            }}
            data-row-key={row.key}
            className={isHighlighted ? 'ring-2 ring-blue-400 rounded-xl transition-all duration-300' : ''}
          >
            <TimelineRow row={row} session={session} commOnlyMode={commOnlyMode} />
          </div>
        );
      })}
    </div>
  );
}
