# Design: Raw ↔ 会话双向关联功能

**Date:** 2026-04-23
**Status:** Approved

## 背景
用户需要在右侧 Raw 数据面板和左侧会话面板之间建立双向关联：
1. Raw 数据分页参数可自定义（默认 20000）
2. 点击 Raw 某行 → 自动定位并高亮左侧对应会话消息
3. 支持聚合消息（如 thinking 由数千行 tppe 组成）的精确反向映射

## 改动范围

### 1. 后端：SessionMessage 新增 rawLineIndices

**文件：** `packages/server/src/services/log-parser.ts`

SessionMessage 类型新增可选字段 `rawLineIndices?: number[]`，记录聚合此消息的所有原始日志行索引。

**实现方式：** 给 LogLine 追加 `_lineIndex` 属性（运行时注入，不改类型定义），在构建消息时记录。

各消息类型的记录规则：

| 消息类型 | rawLineIndices 来源 |
|---------|-------------------|
| request | incoming request 行的 _lineIndex |
| user/system | request body 行的 _lineIndex |
| thinking | 所有 tppe/send data 被聚合行的 _lineIndex 数组 |
| assistant | 所有 send data 被聚合行的 _lineIndex 数组 |
| route | final request 行的 _lineIndex |
| metadata | request completed 行的 _lineIndex |

### 2. 前端：可配置分页 + 点击跳转 + 高亮

**文件：** `packages/web/src/app/logs/page.tsx`

#### 2a. 分页参数可配置
- RAW_PAGE_SIZE 默认值从 50 改为 20000
- 分页栏新增数字输入框，用户可自定义每页行数（min=10, max=50000）
- 回车/失焦触发重新加载

#### 2b. 反向映射 Map
- 从 session 数据构建 `Map<rawLineIndex, messageId>`
- 无 reqId 的行用时间戳就近匹配作为 fallback

#### 2c. UI 交互
- 每个 Raw summary header 增加 🔗 图标按钮
- 点击 → 查找目标 msgId → scrollIntoView → 添加 ring 高亮 → 3s 后自动消失
- 高亮状态用 `highlightedMsgId` state 管理

## 文件变更清单

| 文件 | 改动 |
|------|------|
| `packages/server/src/services/log-parser.ts` | 新增 rawLineIndices 记录逻辑 |
| `packages/web/src/app/logs/page.tsx` | 分页输入框 + 反向映射 + 点击跳转 + 高亮效果 |
