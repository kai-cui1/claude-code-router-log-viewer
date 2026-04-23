import { Router, Request, Response } from 'express';
import { readLogs, listLogFiles, getSession, getFileSession } from '../services/log-reader.js';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 默认日志目录
const DEFAULT_LOG_DIR = process.env.LOG_DIR || path.resolve(__dirname, '../../../..', 'router-logs');

export const logsRouter = Router();

function resolveDir(reqDir: string | undefined): string {
  if (!reqDir) return DEFAULT_LOG_DIR;
  if (!reqDir.trim() || reqDir.includes('..')) {
    throw new Error('Invalid dir parameter');
  }
  return reqDir;
}

function validateFile(file: string | undefined): string | undefined {
  if (!file) return undefined;
  // 允许子目录路径（如 "01-xxx/ccr-xxx.log"），但禁止路径遍历攻击
  const normalized = file.replace(/\\/g, '/');
  if (normalized.includes('..')) {
    throw new Error('Invalid file path: path traversal not allowed');
  }
  return normalized;
}

function validateFiles(files: string | undefined): string[] | undefined {
  if (!files) return undefined;
  return files.split(',').map(f => {
    f = f.trim().replace(/\\/g, '/');
    if (f.includes('..')) {
      throw new Error('Invalid file path: path traversal not allowed');
    }
    return f;
  }).filter(Boolean);
}

// 列出可用的日志文件
logsRouter.get('/files', async (req: Request, res: Response) => {
  try {
    const dir = resolveDir(req.query.dir as string | undefined);
    const files = await listLogFiles(dir);
    res.json({ files });
  } catch (err) {
    res.json({ files: [], error: (err as Error).message });
  }
});

// 获取会话列表（分页 + 筛选）
logsRouter.get('/sessions', async (req: Request, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const pageSize = parseInt(req.query.pageSize as string) || 50;
    const modelFilter = req.query.model as string | undefined;
    const codeFilter = req.query.status as string | undefined;
    const dir = resolveDir(req.query.dir as string | undefined);
    const file = validateFile(req.query.file as string | undefined);
    const files = validateFiles(req.query.files as string | undefined);

    const sessions: any[] = [];
    for await (const session of readLogs(dir, file, files)) {
      if (modelFilter && session.model !== modelFilter) continue;
      if (codeFilter && session.statusCode !== parseInt(codeFilter)) continue;
      sessions.push(session);
    }

    const total = sessions.length;
    const start = (page - 1) * pageSize;
    const paged = sessions.slice(start, start + pageSize).sort((a, b) => a.startTime - b.startTime);

    res.json({ sessions: paged, total, page, pageSize });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// 获取单个会话
logsRouter.get('/sessions/:reqId', async (req: Request, res: Response) => {
  try {
    const dir = resolveDir(req.query.dir as string | undefined);
    const file = validateFile(req.query.file as string | undefined);
    const files = validateFiles(req.query.files as string | undefined);
    const session = await getSession(req.params.reqId as string, dir, file, files);
    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    res.json(session);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// 获取单个文件的合并会话（文件级视图：所有 reqId 合并为一个对话流）
logsRouter.get('/session', async (req: Request, res: Response) => {
  try {
    const dir = resolveDir(req.query.dir as string | undefined);
    const file = validateFile(req.query.file as string | undefined);
    if (!file) {
      res.status(400).json({ error: 'file parameter is required' });
      return;
    }

    const session = await getFileSession(file, dir);
    if (!session) {
      res.status(404).json({ error: 'No session data found in this file' });
      return;
    }
    res.json(session);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// 统计概览
logsRouter.get('/stats', async (req: Request, res: Response) => {
  try {
    const dir = resolveDir(req.query.dir as string | undefined);
    const file = validateFile(req.query.file as string | undefined);
    const files = validateFiles(req.query.files as string | undefined);
    let sessions: any[] = [];
    for await (const session of readLogs(dir, file, files)) {
      sessions.push(session);
    }

    const totalSessions = sessions.length;
    const errors = sessions.filter(s => s.statusCode >= 400).length;
    const avgResponseTime = sessions.reduce((sum, s) => sum + s.duration, 0) / Math.max(sessions.length, 1);
    const modelDistribution: Record<string, number> = {};
    for (const s of sessions) {
      if (s.model) modelDistribution[s.model] = (modelDistribution[s.model] || 0) + 1;
    }

    res.json({
      totalSessions,
      errorRate: totalSessions ? (errors / totalSessions * 100).toFixed(2) : 0,
      avgResponseTime: avgResponseTime.toFixed(2),
      modelDistribution,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// 原始日志（按行返回，支持分页）
logsRouter.get('/raw', async (req: Request, res: Response) => {
  try {
    const dir = resolveDir(req.query.dir as string | undefined);
    const file = validateFile(req.query.file as string | undefined);
    if (!file) {
      res.status(400).json({ error: 'file parameter is required' });
      return;
    }

    const filePath = path.join(dir, file);
    const fs = await import('fs/promises');
    const readline = (await import('readline')).default;

    // 安全检查：文件必须在目录内
    if (!filePath.startsWith(dir)) {
      res.status(400).json({ error: 'Invalid file path' });
      return;
    }

    const page = parseInt(req.query.page as string) || 1;
    const pageSize = Math.min(parseInt(req.query.pageSize as string) || 100, 500);

    const fileHandle = await fs.open(filePath, 'r');
    const rl = readline.createInterface({ input: fileHandle.createReadStream(), crlfDelay: Infinity });

    const lines: any[] = [];
    let lineNum = 0;
    const startLine = (page - 1) * pageSize;

    for await (const line of rl) {
      if (lineNum >= startLine && lineNum < startLine + pageSize) {
        try {
          lines.push(JSON.parse(line));
        } catch {
          lines.push({ _raw: line });
        }
      }
      lineNum++;
    }
    await fileHandle.close();

    res.json({
      lines,
      total: lineNum,
      page,
      pageSize,
      file,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// 导出（支持按 reqId 或按文件导出）
logsRouter.get('/export', async (req: Request, res: Response) => {
  const { reqId, format } = req.query;

  try {
    const dir = resolveDir(req.query.dir as string | undefined);
    const file = validateFile(req.query.file as string | undefined);
    const files = validateFiles(req.query.files as string | undefined);

    let session;
    if (reqId && !file) {
      // 按 reqId 导出（原有逻辑）
      session = await getSession(reqId as string, dir, file, files);
    } else if (file) {
      // 按文件导出（文件级合并会话）
      session = await getFileSession(file, dir);
    } else {
      res.status(400).json({ error: 'reqId or file parameter required' });
      return;
    }

    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json');

      const exportContent = {
        reqId: session.reqId,
        startTime: new Date(session.startTime).toISOString(),
        model: session.model,
        targetUrl: session.targetUrl,
        statusCode: session.statusCode,
        duration: session.duration,
        messages: session.messages,
      };
      res.json(exportContent);
    } else if (format === 'text') {
      const text = session.messages.map(m =>
        `[${new Date(m.timestamp).toLocaleTimeString()}] [${m.role}] ${m.content}`
      ).join('\n');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.send(text);
    } else {
      res.status(400).json({ error: 'Valid format: json | text' });
    }
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});
