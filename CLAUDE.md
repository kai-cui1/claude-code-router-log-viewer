# 项目进展记录 (2026-04-22)

## 已完成
- [x] pnpm monorepo 初始化 (shared + server + web)
- [x] 共享类型定义 (Session, SessionMessage, LogLine, Stats 等)
- [x] Express 后端：日志文件读取/按 reqId 分组/构建会话/导出 API
- [x] Express 后端：统计概览、分页、模型/状态码筛选
- [x] Next.js 前端：Dashboard 首页 + 日志查看页面
- [x] 对话式消息展示 (user/assistant/route/metadata)
- [x] SSE 实时推送骨架（后端路由未实现）
- [x] API Key 脱敏显示
- [x] TypeScript strict 全量通过
- [x] 递归日志文件查找（支持子目录结构）
- [x] 子目录文件路径传递修复（validateFile + 前端 toRelativePath）
- [x] assistant 消息去重（只取 send data，忽略 recieved data）
- [x] duration 单位修正（responseTime 毫秒→秒）
- [x] VS Code 风格 Minimap（色块 + 视口指示器 + 橙色滚动条）

## 当前状态
- 两个服务都已启动运行：前端 :15000, 后端 :15001
- Minimap 色块可见性已修复（offsetTop 链式计算 + 归一化），待用户最终验证
- SSE `/api/logs/stream` 接口尚未实现（前端 EventSource 已连但是后端无此路由）
- 日志目录路径通过 `LOG_DIR` 环境变量配置，默认 `router-logs/`

## 待办（详见 memory/todo-session-list-redesign.md）
- [ ] **会话列表重新设计**：当前按 reqId 分组导致一次对话被拆成几十个碎片，需要聚合为有意义的对话单元

## 下一步（低优先级）
- [ ] 实现 SSE `/api/logs/stream` 实时推送（后端）
- [ ] 前端筛选框动态填充模型列表
- [ ] 前端自动滚动功能

## 注意事项
- 项目需 Node.js + pnpm
- 运行命令：`LOG_DIR=/path/to/logs pnpm dev`
- 日志文件格式为 JSON Lines (NDJSON)，按 `reqId` 分组
- **所有 UI 原型设计文件统一存放于 `docs/` 目录**，不要放在 `public/` 或其他位置。命名规则：`docs/prototype-<功能名>.html`

## 项目目录结构规范

```
claude-code-router-manager/
├── CLAUDE.md                  # 项目指令文件（本文件）
├── package.json               # 根 package.json（workspace 配置）
├── pnpm-workspace.yaml        # workspace 定义
├── packages/
│   ├── shared/                # 共享类型定义 (@router-manager/models)
│   │   └── src/index.ts       # Session, SessionMessage, LogLine 等接口
│   ├── server/                # Express 后端 (:15001)
│   │   └── src/
│   │       ├── routes/        # API 路由（logs.ts）
│   │       └── services/      # 业务逻辑（log-reader.ts, log-parser.ts）
│   └── web/                   # Next.js 前端 (:15000)
│       └── src/app/
│           └── logs/page.tsx  # 日志查看主页面（含 Minimap 组件）
├── docs/                      # 项目文档
│   ├── log-structure-analysis.md  # 日志结构分析文档
│   └── superpowers/           # 技能配置
└── logs/                      # 日志数据（gitignored）
    └── router-logs/           # CCR 输出的日志文件
```

## 待办/记忆文件位置
- Claude Code 的持久化记忆存放在：
  `.claude/projects/-Users-kaicui-Documents-work-project-claude-code-router-manager/memory/`
- 待办事项以 `todo-*.md` 命名，项目上下文以 `project-*.md` 命名
- 索引文件：同目录下的 `MEMORY.md`
