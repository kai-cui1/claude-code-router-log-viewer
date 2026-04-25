'use client';

import { Session, SessionMessage } from '@router-manager/models';
import SessionHeader from './SessionHeader';
import TimelineView from './TimelineView';

interface Props {
  session: Session;
  logDir: string;
  activeFile: string;
  displayMessages: SessionMessage[];
  commOnlyMode: boolean;
  toRelativePath: (fullPath: string) => string;
  msgRefs?: React.MutableRefObject<Map<string, HTMLDivElement>>;
  highlightedMsgId?: string | null;
  detailRef?: React.RefObject<HTMLDivElement | null>;
}

export default function SessionArea({
  session, logDir, activeFile, displayMessages, commOnlyMode,
  toRelativePath, msgRefs, highlightedMsgId, detailRef,
}: Props) {
  return (
    <div ref={detailRef} className="session-area">
      <div className="timeline-scroll">
        <div className="timeline-container">
          <SessionHeader
            session={session}
            logDir={logDir}
            activeFile={activeFile}
            toRelativePath={toRelativePath}
          />
          <TimelineView
            messages={displayMessages}
            session={session}
            commOnlyMode={commOnlyMode}
            msgRefs={msgRefs}
            highlightedMsgId={highlightedMsgId}
          />
        </div>
      </div>
    </div>
  );
}
