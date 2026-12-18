<div align="center">
  <img src="assets/logo.svg" alt="Antigravity DocView Logo" width="84" height="84" />
  <h1>Antigravity DocView</h1>
  <p>
    <strong>面向 Google Antigravity 的极轻量 Codex 风格交付文件卡片与本地端口预览插件</strong><br/>
    Lightweight Codex-style deliverable file cards &amp; instant local HTTP port preview for Google Antigravity
  </p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=node.js&logoColor=white" alt="Node >= 20" />
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-555" alt="Cross Platform" />
    <img src="https://img.shields.io/badge/Antigravity-MCP%20Apps-4285F4" alt="Antigravity MCP Apps" />
  </p>
</div>

---

当 Agent 完成代码、文档、图表或网页开发后，**Antigravity DocView** 会直接在对话流中生成极简的 Codex 风格文件卡片：普通文件一键/双击直达 Antigravity 原生侧栏预览；本地 HTML 自动挂载至本机 HTTP 端口，与外部网站一致通过原生直链秒开侧栏内置浏览器——**零常驻 Sidecar、零多余浏览器面板、零子 Agent 等待**。

![Antigravity DocView 总览示意](docs/images/overview.png)

---

## 核心特性

- **Codex 风格独立文件卡片**：无外框、无多余描述性文案；左侧自动匹配文件类型彩色图标（图片自动加载缩略图），右侧为 `[ 打开 | ⌄ ]` 分体胶囊按钮，自适应 Antigravity 浅色/深色主题。
- **紧凑悬浮操作菜单**：点击 `⌄` 在按钮旁就地展开圆角菜单，悬停高亮反馈清晰，鼠标离开按钮与菜单区域后自动平滑收起（支持 `Esc` 与外部点击关闭）。
- **文档 / 图片 / 代码直达侧栏预览**：Markdown、代码、图片、PDF 点击「打开」或双击卡片直接唤起 Antigravity 原生侧栏 `fileView`。
- **Office 文档双引擎侧栏预览（PPT / Word / Excel）**：
  - 全面支持 `.pptx` / `.ppt` / `.docx` / `.doc` / `.rtf` / `.xlsx` / `.xls` / `.xlsm`，不再误跳入无法显示的二进制 `fileView`。
  - **第一层 · 高保真 PDF 转换缓存**：自动探测本机 **WPS Office**（`KWPP`/`KWPS`/`KET`）、**Microsoft Office** 或 **LibreOffice (`soffice`)**，后台缓存转为高保真 PDF（存放在插件数据目录，按文件大小与修改时间缓存，不污染工作区），通过本机 HTTP 端口在侧栏原生浏览器 100% 还原原版排版、图表与旧版 `.ppt/.doc/.xls` 格式。
  - **第二层 · 零依赖内置 HTML5 渲染器**：在未安装 Office / WPS / LibreOffice 的电脑上自动无感降级为内置纯 Node.js 预览器——支持 `.pptx` 幻灯片坐标排版/图片/表格/演讲者备注/翻页、`.docx` 标题/正文/表格/图片、`.xlsx` 多 Sheet 切换与实时搜索筛选。
- **本地 HTML 与网页零延迟侧栏预览**：
  - 交付本地 `.html` / `.htm` 时，插件内置的 `LazyHtmlHost` 按需启动回环 HTTP 服务（默认 `http://127.0.0.1:47831/html/...`，冲突自动顺延），支持同工作区相对路径 CSS / JS / 图片、ES Module 与 `Cache-Control: no-store` 实时刷新，服务重载后自动恢复挂载。
  - 回复正文附带对应的原生直链，点击即在 Antigravity 原生侧栏浏览器 0 延迟打开（不触发笨重的 `browser` 子代理）。
- **对话结束智能兜底（`Stop` Hook）**：若本轮实际生成/更新了文档、HTML、图片或压缩包却遗漏调用卡片，自动提醒补发；纯问答、未完成回合及内部 Artifact 零打扰。
- **开箱即用的跨平台兼容**：支持 Windows / macOS / Linux，仓库内置编译好的 `dist/` 运行时单文件产物，其他电脑无需 `npm install` 即可直接克隆启用。

---

## 界面示意图

### 浅色主题 · 文件卡片与悬浮菜单

点击文档、图片、代码卡片的「打开」或双击卡片即可唤起侧栏 `fileView` 预览；点击右侧 `⌄` 展开悬浮操作菜单：

![浅色主题卡片与悬浮菜单](docs/images/cards-light.png)

### 深色主题 · 本地 HTML 菜单与暗黑自适应

自动跟随 Antigravity 宿主主题切换；本地 HTML 卡片主按钮「打开」直开本地端口渲染页，`⌄` 菜单提供「侧栏查看源码」「复制预览链接」「在文件资源管理器中显示」等完整操作：

![深色主题卡片与 HTML 菜单](docs/images/cards-dark.png)

---

## 快速安装（其他电脑 10 秒上手）

### 前置要求
- 已安装 **Google Antigravity**（Antigravity App 2.0 / IDE）
- 系统已安装 **Node.js ≥ 20**（命令行可直接执行 `node -v`）

> 仓库已内置打包好的运行时文件（`dist/server.mjs`、`dist/stop-hook.mjs`、`dist/card.html`），**无需安装 `node_modules` 或手动编译**。

### 方式一：直接克隆到 Antigravity 插件目录（推荐）

**Windows (PowerShell)：**
```powershell
git clone https://github.com/bluepillowman/antigravity-docview.git "$env:USERPROFILE\.gemini\config\plugins\antigravity-docview"
```

**macOS / Linux：**
```bash
git clone https://github.com/bluepillowman/antigravity-docview.git ~/.gemini/config/plugins/antigravity-docview
```

克隆完成后，Antigravity 会自动发现并启用 `Antigravity DocView`（如当前应用正在运行，开启新对话即可生效；若需要立即重载 MCP，可在 **Settings → MCP Servers** 刷新 `antigravity-docview_cards`）。

### 方式二：从源码构建并部署

适合需要二次开发或自定义样式的开发者：

```bash
git clone https://github.com/bluepillowman/antigravity-docview.git
cd antigravity-docview
npm install
npm run typecheck
npm run build
npm test
npm run deploy
```

### 更新与卸载

- **更新（方式一）**：
  ```bash
  cd ~/.gemini/config/plugins/antigravity-docview
  git pull
  ```
- **卸载**：
  - 在 Antigravity 的 **自定义扩展 / Plugins** 页面卸载或禁用 `Antigravity DocView`，或直接删除插件目录：
    ```bash
    # macOS / Linux
    rm -rf ~/.gemini/config/plugins/antigravity-docview
    ```
    ```powershell
    # Windows (PowerShell)
    Remove-Item -Recurse -Force "$env:USERPROFILE\.gemini\config\plugins\antigravity-docview"
    ```

### 快速验证是否生效

1. 打开 Antigravity 的 **自定义扩展（Plugins）**，确认 **Antigravity DocView** 处于启用状态。
2. （可选）确保 Antigravity 设置中网页链接默认在 **Built-in browser（内置浏览器）** 打开，点击聊天区直链即可直接在侧栏原生浏览器秒开。
3. 在对话中输入测试指令：
   > 请使用 Antigravity DocView 展示示例页面 `examples/sample-page.html`

---

## 交互说明

| 产物类型 | 点击「打开」/ 双击卡片 | `⌄` 悬浮菜单操作 |
| --- | --- | --- |
| **Markdown / PDF / 代码 / 图片** | 唤起 Antigravity 侧栏 `fileView` 预览 | 侧栏预览、默认应用、在文件资源管理器中显示、复制路径、附加上下文 |
| **PPT / Word / Excel（`.pptx`/`.ppt`/`.docx`/`.doc`/`.xlsx`/`.xls`）** | 优先缓存转为高保真 PDF 并**直接在 Antigravity 原生侧栏 `fileView` 预览**；工作区外或无 Office 环境时通过原生侧栏 `browserView` 打开本地端口预览 | 侧栏预览、外部浏览器、默认应用（WPS / Office）、在文件资源管理器中显示、复制预览链接、复制文件路径、附加上下文 |
| **本地 HTML（`.html` / `.htm`）** | 通过本地 HTTP 端口优先在 Antigravity 原生侧栏 `browserView` 打开渲染页（聊天区同时附原生直链） | 侧栏预览、侧栏查看源码、外部浏览器、在文件资源管理器中显示、复制预览链接、复制文件路径、附加上下文 |
| **外部 / 本地服务网址（`http(s)://`）** | 优先在 Antigravity 原生侧栏 `browserView` 打开（不支持时回退外部浏览器） | 侧栏预览、默认浏览器、复制网址、附加上下文 |
| **文件夹** | 在系统文件管理器中定位打开 | 在文件资源管理器中显示、复制路径、附加上下文 |

---

## 架构与目录结构

```text
antigravity-docview/
├── plugin.json                        # Antigravity 插件清单
├── mcp_config.json                    # MCP Server 入口配置（使用 ${PLUGIN_ROOT} 与 ${PLUGIN_DATA}）
├── hooks.json                         # Stop 生命周期兜底钩子配置
├── assets/logo.svg                    # 插件图标
├── rules/AGENTS.md                    # 插件全局行为规则（卡片呈现 + 原生直链预览规范）
├── skills/antigravity-docview/
│   └── SKILL.md                       # 插件技能说明
├── src/
│   ├── server/
│   │   ├── index.ts                   # MCP Server（present_deliverables + 3 个 app-only 工具）
│   │   ├── localHtmlHost.ts           # 按需启动的本地回环 HTTP 服务（托管 /html/ 与 /office/ 预览）
│   │   ├── officeConverter.ts         # WPS / MS Office / LibreOffice 高保真转 PDF 与磁盘缓存
│   │   ├── officeHtmlFallback.ts      # 零依赖纯 Node 内置 PPTX / DOCX / XLSX HTML5 渲染器
│   │   ├── storage.ts                 # 交付记录持久化与路径访问白名单校验
│   │   ├── fileInspect.ts             # 文件分类、元数据读取、图片尺寸与缩略图编码
│   │   └── systemOpen.ts              # 跨平台默认应用打开与文件管理器定位（含危险脚本拦截）
│   ├── ui/
│   │   ├── card.ts                    # MCP App 前端逻辑（Codex 卡片与悬浮菜单）
│   │   └── styles.css                 # 浅色/深色自适应主题样式
│   ├── hooks/stopHook.ts              # 对话结束兜底检查脚本
│   └── shared/types.ts                # 共享类型定义
├── dist/                              # 预编译单文件运行时产物（零 node_modules 依赖）
│   ├── server.mjs
│   ├── stop-hook.mjs
│   └── card.html
├── scripts/
│   ├── build.mjs                      # esbuild 打包脚本
│   └── deploy.mjs                     # 跨平台安装 / 卸载脚本
├── tests/server.test.mjs              # 端到端 MCP 协议、端口服务、安全拦截与 Hook 单测
├── examples/sample-page.html          # 本地 HTML 预览测试示例页
└── docs/images/                       # README 示意图素材
```

---

## 可选环境变量

| 变量名 | 说明 | 默认值 |
| --- | --- | --- |
| `DELIVERABLE_CARDS_PORT` | 本地 HTML / Office 预览服务优先绑定的回环端口（设为 `0` 使用随机端口，冲突时自动顺延） | `47831` |
| `DOCVIEW_OFFICE_ENGINE` | Office 高保真预览引擎策略：`auto`（自动探测 LibreOffice / WPS / MS Office）、`libreoffice`、`wps`、`office`、`builtin`（强制仅用内置零依赖 HTML5 渲染） | `auto` |
| `DOCVIEW_SOFFICE_PATH` | 自定义 LibreOffice `soffice` 可执行文件路径 | 自动探测 |
| `DOCVIEW_CARD_HTML` | 开发调试时指定自定义 `card.html` 路径，修改 UI 后无需重新打包即可刷新生效 | `dist/card.html` |

---

## 安全设计

- **仅绑定本地回环**：本地 HTML 静态服务严格监听 `127.0.0.1`，不向局域网或公网暴露端口。
- **路径授权与穿越拦截**：所有缩略图读取、HTML 端口挂载和系统打开请求均须通过 `DeliverableStore` 已登记路径/工作区白名单校验，静态服务拦截 `../` 越界访问（返回 `403 Forbidden`）。
- **危险脚本防误执行**：调用系统默认应用打开文件时，自动拦截 `.exe` / `.bat` / `.cmd` / `.ps1` / `.vbs` / `.js` / `.msi` / `.sh` / `.command` / `.appimage` 等可执行/脚本后缀，降级为在文件管理器中定位选中。

---

## License

[MIT](LICENSE) © [bluepillowman](https://github.com/bluepillowman)
