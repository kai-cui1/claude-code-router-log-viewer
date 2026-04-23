# 日志目录 & 文件选择功能 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让用户能选择日志目录 → 列出文件 → 选择单个文件 → 加载展示会话数据

**Architecture:** 查询参数驱动。后端所有 `/api/logs/*` 路由增加可选 `dir` 和 `file` 查询参数；前端在日志页面顶部增加目录输入框和文件下拉框，所有 API 请求携带当前选择的参数。

**Tech Stack:** Express 5, Next.js 15, React 19, TypeScript, pnpm monorepo

---

### Task 1: 后端 Service 层 — readLogs 和 getSession 支持单文件读取

**Files:**
- Modify: `packages/server/src/services/log-reader.ts`

- [ ] **Step 1: 给 `readLogs` 加可选 `file` 参数**

将 `readLogs(dir)` 签名改为 `readLogs(dir, file?)`，当传入 `file` 时只解析该文件：

```typescript
export async function* readLogs(dir: string, file?: string): AsyncIterable<Session> {
  const files = file ? [file] : await listLogFiles(dir);

  for (const f of files) {
    const reqMap = new Map<string, import('./log-parser.js').LogLine[]>();

    for await (const line of parseLogStream(f)) {
      const reqId = line.reqId;
      if (!reqMap.has(reqId)) reqMap.set(reqId, []);
      reqMap.get(reqId)!.push(line);
    }

    for (const [reqId, lines] of reqMap) {
      const session = buildSession(lines);
      if (session) yield session;
    }
  }
}
```

- [ ] **Step 2: 给 `getSession` 加可选 `file` 参数**

将 `getSession(reqId, dir)` 签名改为 `getSession(reqId, dir, file?)`，当传入 `file` 时只在该文件中查找：

```typescript
export async function getSession(reqId: string, dir: string, file?: string): Promise<Session | null> {
  const files = file ? [file] : await listLogFiles(dir);
  // ... 其余逻辑不变，只是 files 来源变了
```

具体改动：将 `const files = await listLogFiles(dir);` 替换为 `const files = file ? [file] : await listLogFiles(dir);`

- [ ] **Step 3: 验证 TypeScript 编译通过**

Run: `cd packages/server && npx tsc --noEmit`
Expected: 无错误

- [ ] **Step 4: Commit**

```bash
git add packages/server/src/services/log-reader.ts
git commit -m "feat(server): support single file reading in log-reader service"
```

---

### Task 2: 后端路由层 — 所有接口支持 dir/file 查询参数

**Files:**
- Modify: `packages/server/src/routes/logs.ts`

- [ ] **Step 1: 提取公共的 resolveDir 辅助函数**

在文件顶部（`logsRouter` 声明之后）添加辅助函数，统一处理 `dir` 参数解析：

```typescript
function resolveDir(reqDir: string | undefined): string {
  if (reqDir) return reqDir;
  return DEFAULT_LOG_DIR;
}
```

- [ ] **Step 2: 修改 GET /api/logs/files 路由**

```typescript
logsRouter.get('/files', async (req: Request, res: Response) => {
  try {
    const dir = resolveDir(req.query.dir as string | undefined);
    const files = await listLogFiles(dir);
    res.json({ files });
  } catch (err) {
    res.json({ files: [], error: (err as Error).message });
  }
});
```

- [ ] **Step 3: 修改 GET /api/logs/sessions 路由**

```typescript
logsRouter.get('/sessions', async (req: Request, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const pageSize = parseInt(req.query.pageSize as string) || 50;
    const modelFilter = req.query.model as string | undefined;
    const codeFilter = req.query.status as string | undefined;
    const dir = resolveDir(req.query.dir as string | undefined);
    const file = req.query.file as string | undefined;

    const sessions: any[] = [];
    for await (const session of readLogs(dir, file)) {
      if (modelFilter && session.model !== modelFilter) continue;
      if (codeFilter && session.statusCode !== parseInt(codeFilter)) continue;
      sessions.push(session);
    }

    const total = sessions.length;
    const start = (page - 1) * pageSize;
    const paged = sessions.slice(start, start + pageSize).sort((a, b) => b.startTime - a.startTime);

    res.json({ sessions: paged, total, page, pageSize });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});
```

- [ ] **Step 4: 修改 GET /api/logs/sessions/:reqId 路由**

```typescript
logsRouter.get('/sessions/:reqId', async (req: Request, res: Response) => {
  try {
    const dir = resolveDir(req.query.dir as string | undefined);
    const file = req.query.file as string | undefined;
    const session = await getSession(req.params.reqId, dir, file);
    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    res.json(session);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});
```

- [ ] **Step 5: 修改 GET /api/logs/stats 路由**

将 `readLogs(DEFAULT_LOG_DIR)` 改为 `readLogs(resolveDir(req.query.dir as string | undefined), req.query.file as string | undefined)`

- [ ] **Step 6: 修改 GET /api/logs/export 路由**

将 `getSession(reqId as string, DEFAULT_LOG_DIR)` 改为 `getSession(reqId as string, resolveDir(req.query.dir as string | undefined), req.query.file as string | undefined)`

- [ ] **Step 7: 验证 TypeScript 编译通过**

Run: `cd packages/server && npx tsc --noEmit`
Expected: 无错误

- [ ] **Step 8: Commit**

```bash
git add packages/server/src/routes/logs.ts
git commit -m "feat(server): add dir and file query params to all log routes"
```

---

### Task 3: 前端 — 日志页面增加目录输入框和文件选择器

**Files:**
- Modify: `packages/web/src/app/logs/page.tsx`

- [ ] **Step 1: 新增状态变量**

在现有状态声明区域添加：

```typescript
const [logDir, setLogDir] = useState('');
const [logFiles, setLogFiles] = useState<Array<{ name: string; path: string }>>([]);
const [selectedFile, setSelectedFile] = useState('');
const [dirError, setDirError] = useState('');
const [loadingFiles, setLoadingFiles] = useState(false);
```

- [ ] **Step 2: 新增加载文件列表函数**

```typescript
const loadFiles = async (dir: string) => {
  if (!dir.trim()) return;
  setLoadingFiles(true);
  setDirError('');
  try {
    const res = await fetch(`/api/logs/files?dir=${encodeURIComponent(dir)}`);
    const data = await res.json();
    if (data.error) {
      setDirError(data.error);
      setLogFiles([]);
    } else {
      setLogFiles(data.files.map((f: string) => ({
        name: f.split('/').pop() || f,
        path: f,
      })));
      // 自动选中第一个文件
      if (data.files.length > 0 && !selectedFile) {
        setSelectedFile(data.files[0]);
      }
    }
  } catch (err) {
    setDirError((err as Error).message);
    setLogFiles([]);
  } finally {
    setLoadingFiles(false);
  }
};
```

- [ ] **Step 3: 修改 fetchSessions 函数，加上 dir 和 file 参数**

在现有的 `fetchSessions` 函数中，params 构建部分添加：

```typescript
if (logDir) params.set('dir', logDir);
if (selectedFile) params.set('file', selectedFile);
```

完整函数：

```typescript
const fetchSessions = () => {
  if (!logDir.trim()) return; // 未选目录时不请求
  const params = new URLSearchParams();
  if (logDir) params.set('dir', logDir);
  if (selectedFile) params.set('file', selectedFile);
  if (modelFilter) params.set('model', modelFilter);
  if (codeFilter) params.set('status', codeFilter);
  if (search) params.set('search', search);
  params.set('page', '1');
  params.set('pageSize', '100');

  fetch(`/api/logs/sessions?${params}`)
    .then(r => r.json())
    .then(data => {
      setSessions(data.sessions || []);
      if (!selectedSession && data.sessions?.length) {
        setSelectedSession(data.sessions[0]);
      }
    })
    .finally(() => setLoading(false));
};
```

- [ ] **Step 4: 修改 fetchDetail 函数，加上 dir 和 file 参数**

```typescript
const fetchDetail = async (reqId: string) => {
  if (!reqId) return;
  const params = new URLSearchParams();
  if (logDir) params.set('dir', logDir);
  if (selectedFile) params.set('file', selectedFile);
  const res = await fetch(`/api/logs/sessions/${reqId}?${params}`);
  const session = await res.json();
  setSelectedSession(session);
};
```

- [ ] **Step 5: 修改 useEffect 依赖，加入 logDir 和 selectedFile**

将现有 `useEffect` 的依赖数组从 `[modelFilter, codeFilter, search]` 改为 `[modelFilter, codeFilter, search, logDir, selectedFile]`。

同时在 effect 内部开头加守卫：`if (!logDir.trim()) return;`

- [ ] **Step 6: 在 Top bar 下方添加目录输入行 UI**

在 `<div className="flex items-center justify-between px-4 py-2 border-b ...">` （Top bar）之后、筛选栏之前插入：

```tsx
{/* 目录输入行 */}
<div className="flex items-center gap-2 px-4 py-2 border-b border-[var(--border)]">
  <span className="text-xs text-[var(--text-muted)] whitespace-nowrap">日志目录:</span>
  <input
    type="text"
    value={logDir}
    onChange={e => setLogDir(e.target.value)}
    onKeyDown={e => { if (e.key === 'Enter') loadFiles(logDir); }}
    placeholder="输入日志目录绝对路径，回车加载"
    className="flex-1 px-2 py-1 text-sm rounded bg-[var(--card-bg)] border border-[var(--border)] text-[var(--foreground)] placeholder-[var(--text-muted)] font-mono"
  />
  <button
    onClick={() => loadFiles(logDir)}
    disabled={loadingFiles}
    className="px-3 py-1 text-sm rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white whitespace-nowrap"
  >
    {loadingFiles ? '加载中...' : '加载'}
  </button>
</div>
{dirError && (
  <div className="px-4 py-1 text-xs text-red-400 border-b border-[var(--border)]">
    {dirError}
  </div>
)}
```

- [ ] **Step 7: 在筛选栏内添加文件选择下拉框**

在筛选栏 `<select>` （模型选择）之前插入文件选择下拉框：

```tsx
<select
  value={selectedFile}
  onChange={e => { setSelectedFile(e.target.value); }}
  className="px-2 py-1 text-sm rounded bg-[var(--card-bg)] border border-[var(--border)] text-[var(--foreground)]"
  disabled={logFiles.length === 0}
>
  <option value="">全部文件</option>
  {logFiles.map(f => (
    <option key={f.path} value={f.path}>{f.name}</option>
  ))}
</select>
```

- [ ] **Step 8: 处理初始空状态 — 未选目录时显示提示**

将左侧会话列表的空状态判断改为：当 `!logDir.trim()` 时显示"请先输入日志目录并加载"，当有目录但无数据时显示"暂无数据"：

```tsx
{!logDir.trim() ? (
  <div className="p-4 text-center text-[var(--text-muted)]">请先输入日志目录并加载</div>
) : loading ? (
  <div className="p-4 text-center text-[var(--text-muted)]">加载中...</div>
) : sessions.length === 0 ? (
  <div className="p-4 text-center text-[var(--text-muted)]">暂无数据</div>
) : (
  /* existing session list */
)}
```

右侧详情区同理加一个未选目录时的提示。

- [ ] **Step 9: 验证前端编译通过**

Run: `cd packages/web && npx next build` 或确认 dev server 无报错
Expected: 编译成功，无 TS 错误

- [ ] **Step 10: 手动验证流程**

1. 打开 http://localhost:15000/logs
2. 在目录输入框输入日志路径（如项目根目录下的 router-logs），回车或点加载
3. 文件下拉框应出现文件列表
4. 选择文件后，左侧应显示该文件的会话列表
5. 点击会话，右侧显示详情
6. 切换文件，数据应更新

- [ ] **Step 11: Commit**

```bash
git add packages/web/src/app/logs/page.tsx
git commit -m "feat(web): add log directory input and file selector to logs page"
```
