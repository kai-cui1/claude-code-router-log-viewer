# CCR Log Viewer

> Claude Code Router (CCR) 日志可视化分析工具 — 将 CCR 代理层日志还原为 **Agent 工作轨迹序列图**

## 目标

CCR 作为 Claude Code 和大模型之间的代理，会记录所有通信流量（JSON Lines 格式）。本工具将这些日志以**三区时间线**形式完整呈现：

| 区域 | 代表方 | 内容 |
|------|--------|------|
| 左侧 (42%) | 大模型 | 文本回复、工具调用(tool_use)、思维链(thinking) |
| 中间 (16%) | CCR 路由器 | 路由决策、状态码、耗时、Token 用量、SSE 转发记录 |
| 右侧 (42%) | Agent/用户 | 用户消息、System Prompt、工具结果(tool_result) |

支持的角色类型：`user` / `assistant` / `system` / `thinking` / `tool_use` / `tool_result` / `request` / `route` / `metadata`

## 技术栈

- **Monorepo**: pnpm workspace
- **后端**: Express + TypeScript (`:15001`)
- **前端**: Next.js + Tailwind CSS (`:15000`)
- **共享类型**: `@router-manager/models`

## 快速开始

```bash
# 安装依赖
pnpm install

# 启动开发服务（前端 :15000 + 后端 :15001）
LOG_DIR=/path/to/ccr/logs pnpm dev
```

打开 http://localhost:15000/logs ，输入日志目录路径即可浏览。

## 使用方式

1. 在输入框填入 CCR 日志所在目录的绝对路径，点击「加载」
2. 从左侧文件列表选择日志文件
3. 主区域展示三区时间线视图：
   - 消息按时间戳对齐（500ms 容差分组）
   - tool_use / tool_result / thinking 默认折叠，点击展开
   - 右侧 Minimap 支持快速定位和视口追踪
4. 点击「Raw 数据」可查看原始 JSON 日志，支持双向跳转

## 项目结构

```
├── packages/
│   ├── shared/src/types.ts     # 共享类型定义 (Session, SessionMessage, LogLine)
│   ├── server/src/
│   │   ├── services/
│   │   │   ├── log-reader.ts   # 日志文件读取与 reqId 分组
│   │   │   └── log-parser.ts   # 五通道数据提取（核心 ~930 行）
│   │   └── routes/logs.ts      # REST API 路由
│   └── web/src/app/
│       └── logs/page.tsx       # 三区时间线 + Minimap + Raw 面板
├── docs/                       # 分析文档与设计规格
└── logs/router-logs/           # 日志数据（gitignored）
```

## API 接口

| 端点 | 说明 |
|------|------|
| `GET /api/logs/files?dir=xxx` | 列出日志文件 |
| `GET /api/logs/session?dir=xxx&file=yyy` | 解析并返回合并会话（含全部角色） |
| `GET /api/logs/raw?dir=xxx&file=yyy&page=1` | 原始日志分页 |
| `GET /api/logs/stats?dir=xxx` | 统计概览（模型分布等） |
| `GET /api/logs/export?format=json\|text` | 导出会话数据 |

## License

MIT
