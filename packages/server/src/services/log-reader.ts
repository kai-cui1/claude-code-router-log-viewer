import { parseLogStreamWithIndex, buildSession, buildFileSession, IndexedLogLine } from './log-parser.js';
import { Session } from '@router-manager/models';
import fs from 'fs/promises';
import path from 'path';

export interface FileInfo {
  name: string;
  path: string;
  birthtime: number;   // 创建时间戳
  mtime: number;       // 最近修改时间戳
  size: number;        // 文件大小(bytes)
}

/**
 * 递归列出某个目录下所有日志文件（含创建/修改时间）
 * 支持子目录结构，如 logs/router-logs/完整日志/01-xxx/ccr-xxx.log
 */
export async function listLogFiles(dir: string): Promise<FileInfo[]> {
  const EXTENSIONS = ['.log', '.ndjson', '.jsonl'];
  const results: FileInfo[] = [];

  async function walk(currentDir: string) {
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return; // 无权限或不存在
    }

    for (const entry of entries) {
      // 跳过隐藏文件和系统文件
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;

      const fullPath = path.join(currentDir, entry.name);

      if (entry.isDirectory()) {
        await walk(fullPath); // 递归子目录
      } else if (entry.isFile() && EXTENSIONS.some(ext => entry.name.endsWith(ext))) {
        try {
          const stat = await fs.stat(fullPath);
          // name 显示相对路径（便于区分同名的不同会话日志）
          const relName = path.relative(dir, fullPath);
          results.push({
            name: relName,
            path: fullPath,
            birthtime: stat.birthtimeMs || stat.birthtime.getTime(),
            mtime: stat.mtimeMs || stat.mtime.getTime(),
            size: stat.size,
          });
        } catch {
          // 文件可能已被删除
        }
      }
    }
  }

  await walk(dir);

  // 按创建时间倒序（最新的在最上面）
  results.sort((a, b) => b.birthtime - a.birthtime);
  return results;
}

/**
 * 读取指定目录的所有日志文件（或单个/多个文件），按 reqId 分组构建会话
 * 返回流式生成器，边读边产出会话
 */
export async function* readLogs(dir: string, file?: string, files?: string[]): AsyncIterable<Session> {
  const raw = files ? null : (!file ? await listLogFiles(dir) : null);
  const targetFiles: string[] = files ?? (file ? [path.join(dir, file)] : (raw?.map(f => f.path) ?? []));

  for (const filePath of targetFiles) {
    const reqMap = new Map<string, IndexedLogLine[]>();

    for await (const line of parseLogStreamWithIndex(filePath)) {
      const reqId = line.reqId;
      if (!reqMap.has(reqId)) reqMap.set(reqId, []);
      reqMap.get(reqId)!.push(line);
    }

    for (const [reqId, lines] of reqMap) {
      const session = buildSession(lines, filePath);
      if (session) yield session;
    }
  }
}

/**
 * 获取单个 reqId 的完整会话
 */
export async function getSession(reqId: string, dir: string, file?: string, files?: string[]): Promise<Session | null> {
  const raw = files ? null : (!file ? await listLogFiles(dir) : null);
  const targetFiles: string[] = files ?? (file ? [path.join(dir, file)] : (raw?.map(f => f.path) ?? []));
  const reqMap = new Map<string, IndexedLogLine[]>();

  for (const filePath of targetFiles) {
    for await (const line of parseLogStreamWithIndex(filePath)) {
      if (line.reqId === reqId) {
        if (!reqMap.has(reqId)) reqMap.set(reqId, []);
        reqMap.get(reqId)!.push(line);
      }
    }
  }

  const lines = reqMap.get(reqId);
  if (!lines) return null;

  return buildSession(lines, file || '');
}

/**
 * 获取单个文件的合并会话（文件级视图：所有 reqId 合并为一个对话流）
 */
export async function getFileSession(filePath: string, dir: string): Promise<Session | null> {
  const fullPath = path.isAbsolute(filePath) ? filePath : path.join(dir, filePath);
  const allLines: IndexedLogLine[] = [];

  for await (const line of parseLogStreamWithIndex(fullPath)) {
    allLines.push(line);
  }

  if (allLines.length < 2) return null;

  const relName = path.relative(dir, fullPath);
  return buildFileSession(allLines, relName);
}
