import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import type { DeliverableRecord } from '../shared/types.js';
import { inspectDeliverableItem, loadImageThumbnail, toSafeFileUri } from './fileInspect.js';
import { computeRootToken, LazyHtmlHost } from './localHtmlHost.js';
import { isOfficePreviewable, OfficePdfConverter } from './officeConverter.js';
import { DeliverableStore } from './storage.js';
import { openWithSystemDefault, revealInFileManager } from './systemOpen.js';

export const CARD_APP_URI = 'ui://antigravity-docview/card.html';
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';

const DeliverableItemSchema = z.object({
  title: z.string().max(160).optional().describe('展示标题，缺省自动使用文件名或网址'),
  path: z.string().max(1024).optional().describe('本地文件或目录的绝对路径'),
  url: z.string().max(2048).optional().describe('http:// 或 https:// 预览链接'),
  kind: z.enum(['file', 'directory', 'url', 'snippet']).optional().describe('产物类型，可自动推断'),
  role: z.enum(['primary', 'secondary']).optional().describe('primary 为主交付文件卡，secondary 为折叠次要文件'),
  description: z.string().max(400).optional().describe('简短说明该产物的作用或核心改动'),
  badge: z.string().max(40).optional().describe('可选状态标识'),
  snippet: z.string().max(12000).optional().describe('当 kind=snippet 时直接保存的文本片段'),
  language: z.string().max(40).optional().describe('代码或片段的语言标识'),
});

const NextActionSchema = z.object({
  label: z.string().min(1).max(40).describe('可选后续动作名称'),
  prompt: z.string().min(1).max(600).describe('可选后续指令'),
});

const PresentDeliverablesInputSchema = z.object({
  title: z.string().min(1).max(160).describe('本次交付记录标题'),
  summary: z.string().max(600).optional().describe('一句话成果摘要'),
  status: z.enum(['completed', 'partial', 'ready_for_review']).optional().describe('完成状态'),
  workspace: z.string().max(1024).optional().describe('项目/工作区根目录绝对路径'),
  items: z.array(DeliverableItemSchema).min(1).max(20).describe('交付产物列表（建议 1~6 个主产物）'),
  nextActions: z.array(NextActionSchema).max(4).optional().describe('可选后续动作'),
});

const AppThumbnailInputSchema = z.object({
  path: z.string().min(1).max(1024),
});

const AppPrepareHtmlPreviewInputSchema = z.object({
  path: z.string().min(1).max(1024),
});

const AppOpenSystemInputSchema = z.object({
  path: z.string().min(1).max(1024),
  mode: z.enum(['open', 'reveal']),
});

export interface ServerFactoryOptions {
  dataDir: string;
  distDir: string;
}

async function loadHtmlAsset(distDir: string, envOverride: string, fallbackFile: string): Promise<string> {
  const customPath = process.env[envOverride];
  const filePath = customPath ? path.resolve(customPath) : path.join(distDir, fallbackFile);
  return fs.readFile(filePath, 'utf8');
}

export function createDeliverableCardsServer(options: ServerFactoryOptions): {
  server: McpServer;
  store: DeliverableStore;
  htmlHost: LazyHtmlHost;
} {
  const store = new DeliverableStore(options.dataDir);
  const officeConverter = new OfficePdfConverter(options.dataDir);
  const htmlHost = new LazyHtmlHost({
    distDir: options.distDir,
    officeConverter,
    resolveRootByToken: async (token) => {
      const roots = await store.listAuthorizedHtmlRoots();
      return roots.find((r) => computeRootToken(r) === token);
    },
    resolveOfficeFileByToken: async (token) => {
      const files = await store.listAuthorizedOfficeFiles();
      return files.find((f) => computeRootToken(f) === token);
    },
    resolvePdfFileByToken: async (token) => {
      const files = await store.listAuthorizedPdfFiles();
      return files.find((f) => computeRootToken(f) === token);
    },
  });
  const server = new McpServer(
    {
      name: 'antigravity-docview',
      version: '1.8.0',
    },
    {
      capabilities: {
        tools: { listChanged: true },
        resources: { listChanged: true },
      },
    },
  );

  // Single lightweight inline UI resource
  server.registerResource(
    'docview-card-ui',
    CARD_APP_URI,
    {
      title: '交付文件卡片',
      description: 'Lightweight Codex-style deliverable file cards rendered directly in the chat stream.',
      mimeType: MCP_APP_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
        'com.google.antigravity/ui': {
          scrollable: false,
        },
      },
    },
    async (uri) => {
      const html = await loadHtmlAsset(options.distDir, 'DOCVIEW_CARD_HTML', 'card.html');
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: MCP_APP_MIME_TYPE,
            text: html,
            _meta: {
              ui: {
                prefersBorder: false,
              },
              'com.google.antigravity/ui': {
                scrollable: false,
              },
            },
          },
        ],
      };
    },
  );

  // Primary inline chat card tool (NO aux_pane entrypoint -> always stays inline in chat)
  server.registerTool(
    'present_deliverables',
    {
      title: '展示交付文件卡片',
      description:
        '在对话流中以轻量的 Codex 风格文件卡片呈现本次完成的核心产物（文档、PPT、Excel、HTML、图片、代码、压缩包、目录或预览网址）。代码/Markdown/图片/PDF 双击或点击「打开」默认在侧栏预览；本地 HTML 与 Office 文档（PPT/Word/Excel）自动挂载本机 HTTP 端口并返回原生直链，附在回复正文中即可点击秒开侧栏原生浏览器（无需子代理）。',
      inputSchema: PresentDeliverablesInputSchema,
      _meta: {
        ui: {
          resourceUri: CARD_APP_URI,
        },
        'ui/resourceUri': CARD_APP_URI,
      },
    },
    async (args) => {
      const workspace = args.workspace?.trim() ? path.resolve(args.workspace.trim()) : undefined;
      const items = await Promise.all(
        args.items.map((item, idx) => inspectDeliverableItem(item, workspace, idx)),
      );

      // Lazily mount local HTML, PDF, and Office/CSV documents on loopback HTTP
      // so Antigravity's native side-pane browser opens them in the tailored DocView Reader.
      let officeWarmCount = 0;
      for (const it of items) {
        if (!it.exists || !it.path) continue;
        const ext = (it.extension || path.extname(it.path)).toLowerCase();
        if (it.category === 'html') {
          try {
            it.previewUrl = await htmlHost.mountHtmlFile(it.path, workspace);
          } catch {
            it.previewUrl = it.fileUri;
          }
        } else if (it.category === 'pdf' || ext === '.pdf') {
          try {
            it.previewUrl = await htmlHost.mountPdfFile(it.path);
          } catch {
            // Keep fileUri fallback
          }
        } else if (isOfficePreviewable(it.path, it.category) || ext === '.csv' || ext === '.tsv') {
          try {
            it.previewUrl = await htmlHost.mountOfficeFile(it.path);
            if (isOfficePreviewable(it.path, it.category)) {
              const cachedPdf = await officeConverter.getCachedPdf(it.path);
              if (cachedPdf) {
                it.pdfFileUri = toSafeFileUri(cachedPdf);
              } else if (
                officeWarmCount < 3 &&
                (it.category === 'presentation' ||
                  ext === '.doc' ||
                  ext === '.rtf' ||
                  ext === '.odt' ||
                  ext === '.xls' ||
                  ext === '.ods')
              ) {
                officeConverter.warmUp(it.path, it.category);
                officeWarmCount++;
              }
            }
          } catch {
            // Keep previewUrl unset; card falls back to OS default app
          }
        }
      }

      const record: DeliverableRecord = {
        id: `dc_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        createdAt: new Date().toISOString(),
        title: args.title.trim(),
        summary: args.summary?.trim() || '',
        status: args.status ?? 'completed',
        workspace,
        workspaceName: workspace ? path.basename(workspace) || workspace : undefined,
        items,
        nextActions: args.nextActions ?? [],
      };

      await store.addRecord(record);

      const existingCount = items.filter((i) => i.exists).length;
      const htmlMounts = items
        .filter((it) => it.category === 'html' && it.previewUrl)
        .map((it) => `- [${it.title}](${it.previewUrl})`);
      const officeMounts = items
        .filter((it) => {
          if (!it.path || !it.previewUrl) return false;
          const ext = (it.extension || path.extname(it.path)).toLowerCase();
          return isOfficePreviewable(it.path, it.category) || ext === '.csv' || ext === '.tsv' || it.category === 'pdf' || ext === '.pdf';
        })
        .map((it) => `- [${it.title}](${it.previewUrl})`);
      const webUrls = items
        .filter((it) => it.kind === 'url' && it.url)
        .map((it) => `- [${it.title}](${it.url})`);
      const summaryLines = [
        `已在对话流渲染交付文件卡片「${record.title}」（共 ${items.length} 项，${existingCount} 项就绪）。`,
        ...items.slice(0, 6).map((it) => `- ${it.title}${it.relativePath ? ` (${it.relativePath})` : it.url ? ` (${it.url})` : ''}`),
        ...(htmlMounts.length > 0
          ? ['', '本地 HTML 端口直链（可直接附在回复正文，点击即在原生侧栏浏览器秒开，无需启动子代理）：', ...htmlMounts]
          : []),
        ...(officeMounts.length > 0
          ? ['', '文档阅读器端口直链（PPT/Word/Excel/PDF，点击即在原生侧栏精排阅读器打开，无需启动子代理）：', ...officeMounts]
          : []),
        ...(webUrls.length > 0
          ? ['', '可预览网址直链（可直接附在回复正文，点击即在原生侧栏浏览器秒开，无需启动子代理）：', ...webUrls]
          : []),
      ];

      return {
        content: [{ type: 'text', text: summaryLines.join('\n') }],
        structuredContent: record as unknown as Record<string, unknown>,
      };
    },
  );

  // App-only: lightweight image thumbnail loader for file cards
  server.registerTool(
    'app_load_thumbnail',
    {
      title: 'Load Image Thumbnail',
      description: 'App-only tool that returns a data URI thumbnail for an authorized image deliverable.',
      inputSchema: AppThumbnailInputSchema,
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      const authorized = await store.isAuthorizedPath(args.path);
      if (!authorized) {
        return {
          content: [{ type: 'text', text: 'Unauthorized path' }],
          structuredContent: { ok: false },
          isError: true,
        };
      }
      const thumb = await loadImageThumbnail(args.path);
      if (!thumb.ok || !thumb.imageDataUri) {
        return {
          content: [{ type: 'text', text: thumb.error || 'Not an image' }],
          structuredContent: { ok: false },
          isError: true,
        };
      }
      return {
        content: [{ type: 'text', text: 'OK' }],
        structuredContent: {
          ok: true,
          imageDataUri: thumb.imageDataUri,
          imageWidth: thumb.imageWidth,
          imageHeight: thumb.imageHeight,
        },
      };
    },
  );

  // App-only: ensure local HTML file is mounted on loopback HTTP port
  server.registerTool(
    'app_prepare_html_preview',
    {
      title: 'Prepare Local HTML HTTP Preview URL',
      description: 'App-only tool that lazily mounts an authorized local HTML file on loopback for browser preview.',
      inputSchema: AppPrepareHtmlPreviewInputSchema,
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      const authorized = await store.isAuthorizedPath(args.path);
      if (!authorized) {
        return {
          content: [{ type: 'text', text: '安全校验未通过：仅允许预览已登记的 HTML 文件。' }],
          structuredContent: { ok: false, message: '安全校验未通过' },
          isError: true,
        };
      }
      const absPath = path.resolve(args.path);
      const ext = path.extname(absPath).toLowerCase();
      try {
        let previewUrl: string;
        let pdfFileUri: string | undefined;
        let engine: string | undefined;
        if (ext === '.pdf') {
          previewUrl = await htmlHost.mountPdfFile(absPath);
        } else if (isOfficePreviewable(absPath) || ext === '.csv' || ext === '.tsv') {
          previewUrl = await htmlHost.mountOfficeFile(absPath);
          if (isOfficePreviewable(absPath)) {
            const cachedPdf = await officeConverter.getCachedPdf(absPath);
            if (cachedPdf) {
              pdfFileUri = toSafeFileUri(cachedPdf);
              engine = 'cache';
            }
          }
        } else {
          const workspaceRoot = await store.findAllowedRootForPath(absPath);
          previewUrl = await htmlHost.mountHtmlFile(absPath, workspaceRoot);
        }
        return {
          content: [{ type: 'text', text: previewUrl }],
          structuredContent: { ok: true, previewUrl, pdfFileUri, engine },
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: 'text', text: message }],
          structuredContent: { ok: false, message },
          isError: true,
        };
      }
    },
  );

  // App-only: reveal in file manager or open with OS default app
  server.registerTool(
    'app_open_system',
    {
      title: 'Open or Reveal Deliverable Locally',
      description: 'App-only tool that opens an authorized deliverable with the OS default app or reveals it in file manager.',
      inputSchema: AppOpenSystemInputSchema,
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      const authorized = await store.isAuthorizedPath(args.path);
      if (!authorized) {
        return {
          content: [{ type: 'text', text: '安全校验未通过：路径不在已登记交付物范围内。' }],
          structuredContent: { ok: false, message: '安全校验未通过：路径不在已登记交付物范围内。' },
          isError: true,
        };
      }
      try {
        const result =
          args.mode === 'reveal'
            ? await revealInFileManager(args.path)
            : await openWithSystemDefault(args.path);
        return {
          content: [{ type: 'text', text: result.message }],
          structuredContent: result as unknown as Record<string, unknown>,
          ...(result.ok ? {} : { isError: true }),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: 'text', text: `打开失败：${message}` }],
          structuredContent: { ok: false, message: `打开失败：${message}` },
          isError: true,
        };
      }
    },
  );

  return { server, store, htmlHost };
}

function parseCliArgs(argv: string[]): { dataDir: string } {
  let dataDir = path.join(os.homedir(), '.gemini', 'antigravity', 'antigravity-docview-data');
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = argv[i + 1];
      i++;
    } else if (arg.startsWith('--data-dir=')) {
      dataDir = arg.slice('--data-dir='.length);
    }
  }
  return { dataDir };
}

function canonicalPath(p: string): string {
  try {
    return fsSync.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

function isSamePath(a: string, b: string): boolean {
  const ra = canonicalPath(a);
  const rb = canonicalPath(b);
  return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

async function runCli() {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const { dataDir } = parseCliArgs(process.argv.slice(2));
  const { server, store, htmlHost } = createDeliverableCardsServer({
    dataDir,
    distDir: __dirname,
  });
  const cleanup = () => {
    void htmlHost.close();
  };
  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);

  const transport = new StdioServerTransport();
  await server.connect(transport);

  // Warm-start local HTTP port in the background only if historical HTML/Office/PDF records exist,
  // so existing preview links in chat history stay alive across Antigravity restarts.
  void (async () => {
    try {
      const [roots, offices, pdfs] = await Promise.all([
        store.listAuthorizedHtmlRoots(),
        store.listAuthorizedOfficeFiles(),
        store.listAuthorizedPdfFiles(),
      ]);
      if (roots.length > 0 || offices.length > 0 || pdfs.length > 0) {
        await htmlHost.ensureStarted();
      }
    } catch {
      // Ignore background warm-start failures; lazy mount will retry on demand
    }
  })();
}

const isDirectEntry = Boolean(
  process.argv[1] && isSamePath(process.argv[1], fileURLToPath(import.meta.url)),
);

if (isDirectEntry) {
  runCli().catch((err) => {
    console.error('[antigravity-docview] Fatal server error:', err);
    process.exit(1);
  });
}
