---
name: antigravity-docview
description: >-
  在对话流中以轻量的 Codex 风格文件卡片呈现交付产物（PPT/Word/Excel/PDF/Markdown/HTML/图片/代码/目录/ZIP/网址）。代码、Markdown、图片、PDF 双击默认在侧栏 fileView 预览；本地 HTML 与 Office 文档（PPT/Word/Excel）通过本机 HTTP 端口生成原生直链，点击即在反重力原生侧栏浏览器预览（无需子代理）。
---

# Antigravity DocView

本插件提供极轻量的对话流交付预览体验（单 MCP Server + 对话结束兜底 Hook，零常驻 Sidecar、零额外专用浏览器、零子代理等待）：

1. **对话流极简 Codex 风格文件卡片（`present_deliverables`）**
   - 直接嵌入对话流呈现本次完成的核心产物，无外框与多余描述文案，右侧为 `[ 打开 | ⌄ ]` 分体胶囊按钮：
     - **Markdown / 图片 / 代码**：点击「打开」或双击直接唤起 Antigravity 原生侧栏 `fileView` 预览。
     - **PPT / Word / Excel / CSV / PDF**：点击「打开」或双击卡片直接唤起原生侧栏专属精排 Web 阅读器（100% 离线 `pdf.js` + 自绘排版引擎，跟随宿主浅/深色主题）：
       - **PPT（`.pptx`/`.ppt`）**：本机 WPS / Office / LibreOffice 转高保真 PDF，由离线 HiDPI `pdf.js` 提供单页沉浸放映（`←/→` 翻页 + 底部缩略图条）与连续滚屏一键切换；无 Office 时自动降级内置 HTML5 渲染器。
       - **Word（`.docx`/`.doc`/`.rtf`）**：`.docx` 默认提供适配窄侧栏的流式排版阅读（目录大纲 TOC、字号调节、表格横向滚动、点击大图灯箱），顶部一键切至原版 PDF。
       - **Excel / CSV（`.xlsx`/`.xlsm`/`.xls`/`.csv`/`.tsv`）**：交互式电子表格阅读器（多 Sheet 切换、冻结表头与行号、单元格预览条与双击复制、实时筛选、日期/百分比格式化），支持一键切原版 PDF。
       - **PDF（`.pdf`）**：离线 HiDPI `pdf.js` 阅读器，支持滚屏/单页切换、自适应宽度/缩放、文本选中复制、`Ctrl+F` 全文搜索、大纲目录与缩略图抽屉。
     - **本地 HTML 与外部网址**：本地 `.html` 按需挂载到本机 HTTP 端口（`http://127.0.0.1:<port>/html/...`），点击「打开」优先直开原生侧栏 `browserView`。
     - **调用时机**：将 `present_deliverables` 作为本轮最后一个且单独的工具调用，避免卡片被折叠进步骤抽屉。
2. **原生直链秒开侧栏浏览器**
   - `present_deliverables` 会直接返回本地 HTML、Office 文档与外部网址的 Markdown 直链；回复里附带该直链，用户点击即在 Antigravity 原生侧栏浏览器直接预览，不启动 `browser` 子代理。
3. **对话结束自动兜底（`hooks.json` 的 `Stop` Hook）**
   - 若本轮产出文档、PPT、Excel、HTML、图片、压缩包等真实文件却遗漏调用 `present_deliverables`，自动提醒补出卡片；纯问答零打扰。
