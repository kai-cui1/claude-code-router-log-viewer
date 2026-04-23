import express from 'express';
import cors from 'cors';
import path from 'path';

console.log('Starting Claude Code Router Manager...');

const app = express();
const PORT = parseInt(process.env.PORT || '15001');

app.use(cors());
app.use(express.json());

// 挂载日志路由
import { logsRouter } from './routes/logs.js';
app.use('/api/logs', logsRouter);

// 静态文件服务（开发时 Next.js 自带 dev server）
app.use(express.static(path.join(process.cwd(), 'public')));

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
