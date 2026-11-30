---
name: antigravity-docview
description: >-
  在对话流中以轻量的 Codex 风格文件卡片呈现交付产物（文档、HTML、图片、代码、目录、ZIP 与预览网址）。文档/图片/代码双击默认在侧栏打开预览；本地 HTML 通过本地 HTTP 端口生成原生直链，与外部网址一样点击即在反重力原生侧栏浏览器秒开（不启动子代理）。
---

# Antigravity DocView

本插件提供极轻量的对话流交付预览体验（单 MCP Server + 对话结束兜底 Hook，零常驻 Sidecar、零额外专用浏览器、零子代理等待）：

1. **对话流极简 Codex 风格文件卡片（`present_deliverables`）**
   - 直接嵌入对话流呈现本次完成的核心产物，无外框与多余描述文案，右侧为 `[ 打开 | ⌄ ]` 分体胶囊按钮：
     - **文档 / 图片 / 代码 / PDF 等文件**：点击「打开」或双击卡片直接唤起 Antigravity 原生侧栏 `fileView` 预览。
     - **本地 HTML 与网址**：本地 `.html` 由服务端按需挂载到本机 HTTP 端口（`http://127.0.0.1:<port>/html/...`），与普通网站完全一致；卡片点击「打开」直开渲染页，`⌄` 悬浮菜单保留「侧栏查看源码」「复制预览链接」「在文件资源管理器中显示」等操作。
2. **网页与 HTML 原生直链秒开侧栏浏览器**
   - `present_deliverables` 会直接返回本地 HTML 的端口 Markdown 链接；回复里附带该直链（或外部网址直链），用户点击即在 Antigravity 原生侧栏浏览器 0 延迟打开，不自动启动 `browser` 子代理。
3. **对话结束自动兜底（`hooks.json` 的 `Stop` Hook）**
   - 若本轮产出文档、HTML、图片、压缩包等真实文件却遗漏调用 `present_deliverables`，自动提醒补出卡片；纯问答零打扰。
