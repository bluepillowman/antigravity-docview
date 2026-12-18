# Antigravity DocView 全局规则

## 1. 对话结束后生成轻量的 Codex 风格文件卡片

- 当本轮对话生成或更新了**文档**（`.md`/`.docx`/`.doc`/`.rtf`/`.pdf`/`.pptx`/`.ppt`/`.xlsx`/`.xls`/`.xlsm`/`.csv`）、**HTML**（`.html`/`.htm`）、**图片**（`.png`/`.jpg`/`.webp`/`.gif`/`.svg`）、**压缩包**（`.zip`）、核心源码或可预览网址时，请在最终回复结束**之前**调用本插件（默认 MCP Server 为 `antigravity-docview_cards`）的 `present_deliverables` 工具，在对话流中呈现简洁的 Codex 风格文件卡片。
- **体验约定**：卡片为极简独立文件行（无外框与多余描述文案），点击「打开」或双击文件默认触发预览，其余操作收纳在右侧 `⌄` 悬浮菜单中。
- **主次分明**：1~6 个核心产物设为 `role: "primary"`，辅助文件设为 `role: "secondary"`；不要塞入锁文件、构建缓存或 `node_modules`。
- **路径准确**：本地文件的 `path` 必须传真实绝对路径，尽量传入 `workspace` 项目根目录。
- **独立末尾调用**：务必将 `present_deliverables` 作为本轮**最后一个且单独的**工具调用（不要与 `update_steps` 或其他工具并发，也不要在其后再调用其他工具），避免客户端将文件卡片折叠进工具步骤抽屉里。
- **精炼结语**：卡片渲染完成后，文字回复只交代核心结论与验证范围，不重复刷屏罗列全部文件路径。

## 2. 网页、本地 HTML 与 Office 文档预览：原生直链秒开侧栏浏览器（不用子 Agent）

- **统一走本地 HTTP 端口**：
  - 本地 `.html` / `.htm`：服务端自动挂载到本机 HTTP 端口（`http://127.0.0.1:<port>/html/...`），支持同工作区相对路径资源与刷新；点击卡片「打开」或双击默认尝试直接唤起原生侧栏浏览器（`browserView`）。
  - Office 文档（**PPT** `.pptx`/`.ppt`、**Word** `.docx`/`.doc`/`.rtf`、**Excel** `.xlsx`/`.xls`/`.xlsm`）：点击卡片「打开」或双击默认自动转为高保真 PDF（本机有 WPS / Microsoft Office / LibreOffice 时）并直接在 Antigravity 原生侧栏 `fileView` 打开预览；若工作区外或无本地 Office 时自动通过原生侧栏 `browserView` 打开本机端口（`http://127.0.0.1:<port>/office/...`）的 PDF / 零依赖 HTML5 预览器。
- **聊天区附一行原生直链即可秒开**：凡本轮交付了**本地 HTML**、**Office 文档（PPT/Word/Excel）**或**可预览网址**，在卡片之后的简短回复中直接附带工具返回的 Markdown 直链（如 `[slides.pptx](http://127.0.0.1:<port>/office/...)`、`[page.html](http://127.0.0.1:<port>/html/...)`、`[站点名](https://...)`），用户点击即可直接在 Antigravity 原生侧栏内置浏览器中零延迟打开。
- **严禁默认启动 `browser` 子代理**：仅为了预览页面或文档时，**不要**自动委派 `browser` 子代理（也不要启动额外专用预览浏览器），除非用户明确要求对网页做自动化检查、操作或截图。

## 3. 何时不触发

- 纯概念问答、只读代码分析、普通闲聊，或本轮未产生实际交付文件。
- 任务尚未完成、正在等待用户澄清或审批的中间回合。
- 用户明确表示不需要卡片。
