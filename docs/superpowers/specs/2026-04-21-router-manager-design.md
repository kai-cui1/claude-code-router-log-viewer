# Claude Code Router Manager — 设计文档

## 概述

B/S 架构管理工具，用于管理本地 Claude Code Router 的配置，并提供日志查看、分析和监控能力。

**优先级：先做日志查看功能。**

## 技术架构

### 整体架构：前后端分离

```
┌──────────────┐      HTTP/SSE      ┌──────────────────┐
│   前端 Web    │ ←─────────────→  │   后端 Server     │
│  (Next.js)   │                  │  (Express)        │
│              │                  │                    │
│  Dashboard   │                  │  GET  /api/logs    │
│  日志查看     │                  │  GET  /api/logs/stream (SSE)
│  配置管理     │                  │  CRUD /api/config  │
│              │                  │        ↓ 文件系统    │
└──────────────┘                  │  Config 文件        │
                                  │  Log 文件           │
                                  └────────────────────┘
```

### 技术选型

| 层面 | 选择 | 说明 |
|------|------|------|
| 前端框架 | Next.js (App Router) | SSR 支持、路由内置 |
| 后端框架 | Express | 生态成熟、上手快 |
| UI 组件库 | shadcn/ui + TailwindCSS | 可定制、美观 |
| 语言 | TypeScript (strict) | 全栈类型安全 |
| 包管理 | pnpm workspaces | monorepo 管理前后端 |
| 实时推送 | SSE (Server-Sent Events) | 单向日志流，比 WS 轻量 |
| 状态管理 | React useState + URL params | 工具级项目够用 |

### 项目结构

```
claude-code-router-manager/
├── packages/
│   ├── web/                        # 前端 Next.js
│   │   ├── src/
│   │   │   ├── app/
│   │   │   │   ├── layout.tsx      # 全局布局（侧边栏导航）
│   │   │   │   ├── page.tsx        # Dashboard 首页
│   │   │   │   └── logs/           # 日志模块（优先）
│   │   │   │       └── page.tsx    # 日志查看页面
│   │   │   ├── components/
│   │   │   │   └── logs/           # 日志组件
│   │   │   │       ├── LogViewer.tsx
│   │   │   │       ├── SessionList.tsx
│   │   │   │       ├── ChatBubble.tsx
│   │   │   │       ├── RouteInfoCard.tsx
│   │   │   │       └── LogStats.tsx
│   │   │   ├── hooks/              # 自定义 Hooks
│   │   │   ├── lib/                # API 客户端、工具函数
│   │   │   └── types/              # 共享类型定义
│   │   ├── tailwind.config.ts
│   │   └── next.config.ts
│   │
│   └── server/                     # 后端 Express 服务
│       ├── src/
│       │   ├── index.ts            # 服务入口
│       │   ├── routes/
│       │   │   └── logs.ts         # 日志路由
│       │   ├── services/
│       │   │   ├── log-reader.ts   # 日志文件读取与解析
│       │   │   ├── log-parser.ts   # JSON Lines 解析 + reqId 分组
│       │   │   ├── session-builder.ts # 按 reqId 构建会话对象
│       │   │   └── log-stream.ts   # SSE 实时推送
│       │   ├── types/              # 类型定义
│       │   └── utils/              # 工具函数
│       └── tsconfig.json
├── shared/                         # 共享类型和常量
├── package.json                    # 根 workspace
├── pnpm-workspace.yaml
├── router-config/                  # 路由器配置文件目录
└── router-logs/                    # 路由器日志文件目录
```

---

## 日志模块设计（第一阶段 MVP）

### 日志格式分析

路由器日志为 **JSON Lines (NDJSON)** 格式：

```json
{"level":30,"time":1776755301894,"pid":5564,"hostname":"...","reqId":"req-5","req":{"method":"POST","url":"/v1/messages?beta=true",...},"msg":"incoming request"}
{"level":30,"time":177675530xxxx,"pid":5564,...,"type":"request body","data":{"model":"glm-5v-turbo","messages":[...]},"msg":""}
{"level":20,"time":177675530xxxx,"pid":5564,...,"msg":"final request","requestUrl":"https://open.bigmodel.cn/..."}
{"level":20,"time":177675530xxxx,"pid":5564,...,"type":"recieved data","data":{"id":"...","choices":[{"delta":{"content":"..."}}]},"msg":""}
{"level":20,"time":177675530xxxx,"pid":5564,...,"type":"send data","data":"event: message_start\ndata: {...}","msg":""}
{"level":30,"time":1776755310433,"pid":5564,...,"res":{"statusCode":200},"responseTime":8539.52,"msg":"request completed"}
```

关键字段：
- **`reqId`**: 关联一次完整请求的所有日志行（核心分组键）
- **`level`**: 20=DEBUG, 30=INFO, 40=WARN, 50=ERROR
- **`msg`**: `incoming request`, `final request`, `request completed` 等
- **`type`**: `request body`(用户请求), `recieved data`(上游响应), `send data`(返回给客户端的数据)
- **`data/request/response/headers/requestUrl`**: 具体数据内容

### 对话式展示设计

按 `reqId` 分组，以类似微信聊天的形式展示 Agent 与模型的交互过程。

#### 页面布局

```
┌──────────────────────────────────────────────────────┐
│  Claude Code Router Manager                    [设置] │
├──────────┬───────────────────────────────────────────┤
│          │                                           │
│  会话列表  │           对话详情（微信风格）             │
│          │                                           │
│ ● req-5  │  ┌─ 用户消息 ───────────────────┐         │
│   15:08   │  | 请分析这个代码库...           │         │
│   8.5s    │  └──────────────────────────────┘         │
│          │                                           │
│ ○ req-4  │  ┌─ 模型回复 (glm-5v-turbo) ────┐        │
│   15:07   │  | 让我先看看这个项目的结构...   │         │
│   1.7s    │  └──────────────────────────────┘         │
│          │                                           │
│ ○ req-3  │  ┌─ 路由信息 ───────────────────┐         │
│   15:06   │  | → open.bigmodel.cn           │         │
│   0.5s    │  | Key: 0f8377***2cf7           │         │
│          │  └──────────────────────────────┘         │
│ ...      │                                           │
│          │  ┌─ 元数据 ─────────────────────┐         │
│          │  | ⏱ 8.5s | 📊 ~1,200 tokens   │         │
│          │  | ✅ 200                       │         │
│          │  └──────────────────────────────┘         │
├──────────┴───────────────────────────────────────────┤
│  筛选: [全部] [模型▼] [时间范围] [搜索...]            │
└──────────────────────────────────────────────────────┘
```

#### 会话数据结构

```typescript
interface Session {
  reqId: string;
  startTime: number;
  endTime: number;
  duration: number;          // ms
  method: string;
  url: string;
  model: string;
  targetUrl: string;         // 实际转发的目标
  statusCode: number;
  apiKey: string;            // 脱敏显示

  messages: SessionMessage[]; // 有序的消息列表
}

interface SessionMessage {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'route' | 'metadata';
  timestamp: number;
  content: string;           // 渲染后的文本/Markdown
  raw?: any;                 // 原始数据（展开查看用）
}
```

#### 消息类型与渲染规则

| 来源日志 | role | 渲染方式 |
|----------|------|----------|
| `type: "request body"` → `data.messages` | `user` / `system` | 用户消息气泡（左侧），提取 messages 内容 |
| `type: "send data"` → 聚合流式 chunks | `assistant` | 模型回复气泡（右侧），聚合所有 delta content |
| `msg: "final request"` → `requestUrl` + `headers` | `route` | 路由信息卡片（居中），显示目标 URL 和 Key |
| `msg: "request completed"` → `responseTime` + `statusCode` | `metadata` | 元数据面板（底部），耗时/状态/Tokens |

### 后端 API 设计

| 接口 | 方法 | 说明 |
|------|------|------|
| `/api/logs/sessions` | GET | 会话列表（分页、筛选） |
| `/api/logs/sessions/:reqId` | GET | 单个会话的完整对话数据 |
| `/api/logs/stream` | GET (SSE) | 实时日志流，新会话自动推送 |
| `/api/logs/files` | GET | 列出可用日志文件 |
| `/api/logs/stats` | GET | 统计概览（总会话数、错误率、平均延迟） |

### 第一版功能清单

**必须实现：**
1. 日志文件选择器
2. 会话列表（左侧面板）：按 reqId 分组，显示摘要
3. 对话式详情（右侧主区域）：用户消息/模型回复/路由信息/元数据
4. SSE 实时追踪：新请求自动出现
5. 筛选：按模型、状态码、时间范围、关键词搜索
6. 自动滚动 + 锁定

**后续迭代：**
7. 统计图表（时序图、模型分布饼图）
8. 日志导出（JSON/文本）
9. 告警规则（错误率超阈值通知）

---

## 配置管理模块设计（第三阶段）

### 配置内容

| 模块 | 管理项 |
|------|--------|
| API Keys | 密钥列表、轮换策略、权重分配、启用/禁用 |
| 路由规则 | 请求匹配规则（按模型/路径/头信息）、目标端点映射 |
| 模型配置 | 模型别名、默认参数、提供商映射 |

### 功能要点

- JSON/YAML 编辑器 + 表单视图切换
- 变更预览（diff）
- 保存后通知路由器热重载
- 版本历史备份与回滚

---

## 开发阶段规划

### 阶段一：日志查看 MVP（当前）
1. Monorepo 项目初始化（pnpm + Next.js + Express + shadcn/ui）
2. 后端日志服务（读取/解析/分组 JSON Lines）
3. 前端日志页面（会话列表 + 对话式详情）
4. SSE 实时日志流
5. 筛选与搜索

### 阶段二：日志增强
6. 统计面板与图表
7. 日志导出
8. 告警规则

### 阶段三：配置管理
9. 配置读写 API
10. 配置编辑器 UI
11. 变更预览与版本历史
