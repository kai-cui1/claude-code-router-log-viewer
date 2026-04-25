'use client';

import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { Session, SessionMessage } from '@router-manager/models';
import { toRelativePath, formatTime } from '@/lib/utils';
import './timeline-prototype.css';

// Shell components
import TopBar from './components/TopBar';
import DirBar from './components/DirBar';
import FileNameBar from './components/FileNameBar';
import FilterBar from './components/FilterBar';
import FileSidebar from './components/FileSidebar';
import SessionArea from './components/SessionArea';
import RawDrawer from './components/RawDrawer';

export default function V2LogsPage() {
  // ===== 状态 =====
  const [logDir, setLogDir] = useState('');
  const [logFiles, setLogFiles] = useState<Array<{ name: string; path: string; birthtime: number; mtime: number; size: number }>>([]);
  const [activeFile, setActiveFile] = useState<string>('');
  const [showRawPanel, setShowRawPanel] = useState(false);
  const [selectedSession, setSelectedSession] = useState<Session | null>(null);
  const [modelFilter, setModelFilter] = useState('');
  const [codeFilter, setCodeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [commOnlyMode, setCommOnlyMode] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [dirError, setDirError] = useState('');
  const [models, setModels] = useState<string[]>([]);

  // Raw 数据
  const [rawLines, setRawLines] = useState<any[]>([]);
  const [rawTotal, setRawTotal] = useState(0);
  const [rawPage, setRawPage] = useState(1);
  const [loadingRaw, setLoadingRaw] = useState(false);
  const [rawPageSize, setRawPageSize] = useState(20000);

  // 强制刷新 key
  const [refreshKey, setRefreshKey] = useState(0);

  // 高亮 & 跳转
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const msgRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const detailRef = useRef<HTMLDivElement>(null);

  // ===== 工具函数 =====
  const relPath = useCallback((fullPath: string) => toRelativePath(fullPath, logDir), [logDir]);

  // ===== API 调用：加载文件列表 =====
  const loadFiles = useCallback(async (dir: string) => {
    if (!dir.trim()) return;
    setLoadingFiles(true);
    setDirError('');
    try {
      const res = await fetch(`/api/logs/files?dir=${encodeURIComponent(dir)}`);
      const data = await res.json();
      if (data.error) { setDirError(data.error); setLogFiles([]); }
      else { setLogFiles(data.files); fetchModels(dir); }
    } catch (err) { setDirError((err as Error).message); setLogFiles([]); }
    finally { setLoadingFiles(false); }
  }, []);

  const fetchModels = async (dir: string) => {
    try {
      const res = await fetch(`/api/logs/stats?dir=${encodeURIComponent(dir)}`);
      const data = await res.json();
      if (data.modelDistribution) setModels(Object.keys(data.modelDistribution).sort());
    } catch { /* ignore */ }
  };

  // ===== API 调用：加载会话数据 =====
  useEffect(() => {
    if (!activeFile || !logDir.trim()) { setSelectedSession(null); return; }
    const params = new URLSearchParams();
    params.set('dir', logDir);
    params.set('file', relPath(activeFile));
    const timer = setTimeout(() => {
      fetch(`/api/logs/session?${params}`)
        .then(r => r.json())
        .then(data => { setSelectedSession(data.error ? null : data); })
        .catch(() => setSelectedSession(null));
    }, 200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile, logDir, refreshKey]);

  // ===== API 调用：加载原始日志 =====
  const fetchRaw = useCallback(async (page: number) => {
    if (!activeFile || !logDir.trim()) return;
    setLoadingRaw(true);
    const params = new URLSearchParams();
    params.set('dir', logDir);
    params.set('file', relPath(activeFile));
    params.set('page', String(page));
    params.set('pageSize', String(rawPageSize));
    try {
      const res = await fetch(`/api/logs/raw?${params}`);
      const data = await res.json();
      setRawLines(data.lines || []);
      setRawTotal(data.total || 0);
      setRawPage(data.page || page);
    } catch { /* ignore */ }
    finally { setLoadingRaw(false); }
  }, [activeFile, logDir, rawPageSize, relPath]);

  useEffect(() => {
    if (activeFile && logDir.trim()) fetchRaw(1);
  }, [activeFile, logDir, fetchRaw]);

  // ===== 文件选择 =====
  const handleSelectFile = (filePath: string) => {
    if (filePath === activeFile) {
      setRefreshKey(k => k + 1);
      fetchRaw(1);
      return;
    }
    setActiveFile(filePath);
    setSelectedSession(null);
    setRawLines([]);
    setRawTotal(0);
    setRawPage(1);
  };

  // ===== Raw ↔ 会话 跳转映射 =====
  const rawToMsgMap = useMemo(() => {
    const map = new Map<number, string>();
    if (!selectedSession?.messages) return map;
    for (const msg of selectedSession.messages) {
      if (msg.rawLineIndices) {
        for (const idx of msg.rawLineIndices) map.set(idx, msg.id);
      }
    }
    return map;
  }, [selectedSession]);

  const highlightAndScroll = useCallback((msgId: string) => {
    setHighlightedMsgId(msgId);
    const el = msgRefs.current.get(msgId);
    if (el && detailRef.current) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => setHighlightedMsgId(null), 3000);
  }, []);

  // ===== 仅通信日志筛选 =====
  const displayMessages = useMemo(() => {
    const msgs = selectedSession?.messages ?? [];
    if (!commOnlyMode) return msgs;
    return msgs.filter(m => m.pipelineStage !== null && m.pipelineStage !== undefined);
  }, [selectedSession, commOnlyMode]);

  // ===== 滚动重置 =====
  useEffect(() => {
    if (detailRef.current && selectedSession) detailRef.current.scrollTop = 0;
  }, [selectedSession]);

  // ===== 渲染 =====
  const fileName = activeFile.split('/').pop() || '';

  return (
    <div className="app-shell" style={{ background: '#0f0f0f', color: '#e0e0e0' }}>
      <TopBar />
      <DirBar logDir={logDir} setLogDir={setLogDir} onLoad={() => loadFiles(logDir)} loading={loadingFiles} error={dirError} />

      {dirError && (
        <div className="px-4 py-1 text-xs border-b" style={{ color: '#f87171', background: 'rgba(248,113,113,0.08)', borderColor: 'rgba(248,113,113,0.2)' }}>{dirError}</div>
      )}

      <FileNameBar fileName={fileName} messageCount={displayMessages.length} reqCount={selectedSession?.reqIds?.length} />

      {activeFile && (
        <FilterBar
          modelFilter={modelFilter} setModelFilter={setModelFilter}
          codeFilter={codeFilter} setCodeFilter={setCodeFilter}
          search={search} setSearch={setSearch}
          showRawPanel={showRawPanel} setShowRawPanel={setShowRawPanel}
          commOnlyMode={commOnlyMode} setCommOnlyMode={setCommOnlyMode}
          models={models}
          messageCount={displayMessages.length}
          reqCount={selectedSession?.reqIds?.length}
        />
      )}

      {/* 主内容区 */}
      <div className="main-content">
        {/* 左侧文件列表 */}
        <FileSidebar
          files={logFiles}
          activeFile={activeFile}
          onSelect={handleSelectFile}
          loading={loadingFiles}
          hasDir={!!logDir.trim()}
        />

        {/* 中间 + 右侧区域 */}
        {!activeFile ? (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
            &larr; 选择左侧文件
          </div>
        ) : (
          <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
            {/* 会话面板 */}
            {selectedSession ? (
              <SessionArea
                session={selectedSession}
                logDir={logDir}
                activeFile={activeFile}
                displayMessages={displayMessages}
                commOnlyMode={commOnlyMode}
                toRelativePath={relPath}
                msgRefs={msgRefs}
                highlightedMsgId={highlightedMsgId}
                detailRef={detailRef}
              />
            ) : (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                {loadingFiles ? '加载中...' : '暂无会话数据'}
              </div>
            )}

            {/* Raw 数据抽屉 */}
            <RawDrawer
              show={showRawPanel}
              lines={rawLines}
              total={rawTotal}
              page={rawPage}
              pageSize={rawPageSize}
              setPage={setRawPage}
              setPageSize={setRawPageSize}
              loading={loadingRaw}
              rawToMsgMap={rawToMsgMap}
              onJumpToMessage={highlightAndScroll}
              fetchRaw={fetchRaw}
            />
          </div>
        )}
      </div>
    </div>
  );
}
