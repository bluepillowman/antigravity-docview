import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { parseDocxForFlow, parseSpreadsheetForGrid } from './docParsers.js';
import { getOfficeDocKind, type OfficePdfConverter } from './officeConverter.js';
import { readOfficeMediaEntry, renderOfficeFallbackHtml } from './officeHtmlFallback.js';

const BIND_HOST = '127.0.0.1';
export const DEFAULT_PREFERRED_PORT = 47831;

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.wasm': 'application/wasm',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
};

function normCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isSameOrInside(candidate: string, rootDir: string): boolean {
  const c = normCompare(candidate);
  const r = normCompare(rootDir);
  if (c === r) return true;
  const prefix = r.endsWith(path.sep) ? r : r + path.sep;
  return c.startsWith(prefix);
}

function escHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function computeRootToken(targetPath: string): string {
  return crypto.createHash('sha256').update(normCompare(targetPath)).digest('hex').slice(0, 16);
}

function renderOfficeLoadingPage(fileName: string): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(fileName)} · 预览加载中</title>
  <style>
    :root { color-scheme: light dark; --bg:#f6f7f9; --card:#fff; --fg:#181a1f; --muted:#6b7280; --border:#e5e7eb; --accent:#2563eb; }
    @media (prefers-color-scheme: dark) { :root { --bg:#12151c; --card:#1a1e26; --fg:#f1f3f7; --muted:#9aa2b1; --border:#2a303d; --accent:#60a5fa; } }
    body { margin:0; min-height:100vh; display:grid; place-items:center; padding:24px; background:var(--bg); color:var(--fg); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif; }
    .box { max-width:420px; width:100%; background:var(--card); border:1px solid var(--border); border-radius:16px; padding:28px 26px; text-align:center; box-shadow:0 12px 32px rgba(0,0,0,0.08); }
    .spin { width:28px; height:28px; margin:0 auto 14px; border:3px solid var(--border); border-top-color:var(--accent); border-radius:999px; animation:s 0.75s linear infinite; }
    @keyframes s { to { transform:rotate(360deg); } }
    h1 { margin:0 0 6px; font-size:15px; font-weight:600; word-break:break-all; }
    p { margin:0 0 14px; font-size:13px; color:var(--muted); }
    a { font-size:12.5px; color:var(--accent); text-decoration:none; }
    a:hover { text-decoration:underline; }
  </style>
</head>
<body>
  <main class="box">
    <div class="spin"></div>
    <h1>${escHtml(fileName)}</h1>
    <p id="status">正在生成高保真 PDF 预览…</p>
    <a href="./html-view">直接查看内置快速预览</a>
  </main>
  <script>
    fetch('./prepare', { cache: 'no-store' })
      .then((r) => r.json())
      .then((data) => {
        if (data && data.url) {
          location.replace(data.url);
        } else {
          location.replace('./html-view');
        }
      })
      .catch(() => {
        location.replace('./html-view');
      });
  </script>
</body>
</html>`;
}

export interface LazyHtmlHostOptions {
  preferredPort?: number;
  distDir?: string;
  resolveRootByToken?: (token: string) => Promise<string | undefined>;
  resolveOfficeFileByToken?: (token: string) => Promise<string | undefined>;
  resolvePdfFileByToken?: (token: string) => Promise<string | undefined>;
  officeConverter?: OfficePdfConverter;
}

export interface DocViewerBootConfig {
  docType: 'pdf' | 'presentation' | 'document' | 'spreadsheet';
  fileName: string;
  ext: string;
  defaultMode: 'pdf' | 'slide' | 'flow' | 'sheet' | 'html';
  hasPdfBackend: boolean;
  hasFlow: boolean;
  hasSheet: boolean;
  hasHtmlFallback: boolean;
  pdfReady: boolean;
  urls: {
    pdf?: string;
    prepare?: string;
    flow?: string;
    sheet?: string;
    htmlFallback?: string;
    pdfJsLib: string;
    pdfJsWorker: string;
    cMapUrl: string;
    standardFontDataUrl: string;
  };
}

/**
 * Ultra-lightweight lazy loopback HTTP server started ONLY when a local .html,
 * PDF, or Office document (.pptx/.ppt/.docx/.doc/.xlsx/.xls/.csv) needs preview.
 */
export class LazyHtmlHost {
  private readonly preferredPort: number;
  private readonly distDir?: string;
  private readonly resolveRootByToken?: (token: string) => Promise<string | undefined>;
  private readonly resolveOfficeFileByToken?: (token: string) => Promise<string | undefined>;
  private readonly resolvePdfFileByToken?: (token: string) => Promise<string | undefined>;
  private readonly officeConverter?: OfficePdfConverter;
  private server: http.Server | null = null;
  private port: number | null = null;
  private starting: Promise<number> | null = null;
  private mounts = new Map<string, { rootDir: string; defaultEntry?: string }>();
  private officeMounts = new Map<string, string>();
  private pdfMounts = new Map<string, string>();
  private viewerHtmlCache: string | null = null;

  constructor(options: LazyHtmlHostOptions = {}) {
    const envPort = process.env.DELIVERABLE_CARDS_PORT ? Number(process.env.DELIVERABLE_CARDS_PORT) : NaN;
    if (typeof options.preferredPort === 'number' && Number.isInteger(options.preferredPort) && options.preferredPort >= 0) {
      this.preferredPort = options.preferredPort;
    } else if (Number.isInteger(envPort) && envPort >= 0 && envPort <= 65535) {
      this.preferredPort = envPort;
    } else {
      this.preferredPort = DEFAULT_PREFERRED_PORT;
    }
    this.distDir = options.distDir;
    this.resolveRootByToken = options.resolveRootByToken;
    this.resolveOfficeFileByToken = options.resolveOfficeFileByToken;
    this.resolvePdfFileByToken = options.resolvePdfFileByToken;
    this.officeConverter = options.officeConverter;
  }

  private async loadViewerTemplate(): Promise<string | null> {
    const customPath = process.env.DOCVIEW_VIEWER_HTML;
    if (customPath) {
      try {
        return await fsp.readFile(path.resolve(customPath), 'utf8');
      } catch {
        return null;
      }
    }
    if (this.viewerHtmlCache) return this.viewerHtmlCache;
    if (!this.distDir) return null;
    try {
      const html = await fsp.readFile(path.join(this.distDir, 'viewer.html'), 'utf8');
      this.viewerHtmlCache = html;
      return html;
    } catch {
      return null;
    }
  }

  private async renderUnifiedViewer(boot: DocViewerBootConfig): Promise<string | null> {
    const tpl = await this.loadViewerTemplate();
    if (!tpl) return null;
    const safeJson = JSON.stringify(boot).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
    const bootTag = `<script>window.__DOCVIEW_BOOT__=${safeJson};</script>`;
    const titled = tpl.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escHtml(boot.fileName)} · DocView</title>`);
    if (titled.includes('</head>')) {
      return titled.replace('</head>', `${bootTag}\n</head>`);
    }
    return `${bootTag}\n${titled}`;
  }

  private async handleStaticAssetRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
  ): Promise<void> {
    if (!this.distDir) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const relRaw = pathname.slice('/_assets/'.length);
    let relDecoded: string;
    try {
      relDecoded = decodeURIComponent(relRaw);
    } catch {
      res.writeHead(400);
      res.end('Bad Path');
      return;
    }
    const vendorRoot = path.resolve(this.distDir, 'vendor');
    const targetFile = path.resolve(vendorRoot, relDecoded);
    if (!isSameOrInside(targetFile, vendorRoot)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    let stat: fs.Stats;
    try {
      stat = await fsp.stat(targetFile);
      if (!stat.isFile()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
    } catch {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(targetFile).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'public, max-age=86400',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(targetFile).pipe(res);
  }

  private async getPdfFile(token: string): Promise<string | undefined> {
    const cached = this.pdfMounts.get(token);
    if (cached) return cached;
    if (!this.resolvePdfFileByToken) return undefined;
    const restored = await this.resolvePdfFileByToken(token);
    if (!restored) return undefined;
    const resolved = path.resolve(restored);
    this.pdfMounts.set(token, resolved);
    return resolved;
  }

  private async handlePdfRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
  ): Promise<void> {
    const rest = pathname.slice('/pdf/'.length);
    const slashIdx = rest.indexOf('/');
    const token = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
    const subRaw = slashIdx === -1 ? '' : rest.slice(slashIdx + 1);
    if (!token) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const filePath = await this.getPdfFile(token);
    if (!filePath) {
      res.writeHead(404);
      res.end('Preview Expired');
      return;
    }

    let stat: fs.Stats;
    try {
      stat = await fsp.stat(filePath);
      if (!stat.isFile()) {
        res.writeHead(404);
        res.end('Source File Not Found');
        return;
      }
    } catch {
      res.writeHead(404);
      res.end('Source File Not Found');
      return;
    }

    if (slashIdx === -1) {
      res.writeHead(302, {
        Location: `/pdf/${token}/${encodeURIComponent(path.basename(filePath))}`,
        'Cache-Control': 'no-store',
      });
      res.end();
      return;
    }

    let subPath = subRaw;
    try {
      subPath = decodeURIComponent(subRaw);
    } catch {
      res.writeHead(400);
      res.end('Bad Path');
      return;
    }

    if (subPath === 'source.pdf') {
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Length': stat.size,
        'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(path.basename(filePath))}`,
        'Cache-Control': 'no-store',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    const boot: DocViewerBootConfig = {
      docType: 'pdf',
      fileName: path.basename(filePath),
      ext: '.pdf',
      defaultMode: 'pdf',
      hasPdfBackend: true,
      hasFlow: false,
      hasSheet: false,
      hasHtmlFallback: false,
      pdfReady: true,
      urls: {
        pdf: './source.pdf',
        pdfJsLib: '/_assets/pdfjs/pdf.min.mjs',
        pdfJsWorker: '/_assets/pdfjs/pdf.worker.min.mjs',
        cMapUrl: '/_assets/pdfjs/cmaps/',
        standardFontDataUrl: '/_assets/pdfjs/standard_fonts/',
      },
    };

    const html = await this.renderUnifiedViewer(boot);
    if (html) {
      const buf = Buffer.from(html, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(buf);
      return;
    }

    res.writeHead(302, { Location: './source.pdf', 'Cache-Control': 'no-store' });
    res.end();
  }

  private async getMount(token: string): Promise<{ rootDir: string; defaultEntry?: string } | undefined> {
    const cached = this.mounts.get(token);
    if (cached) return cached;
    if (!this.resolveRootByToken) return undefined;
    const restoredRoot = await this.resolveRootByToken(token);
    if (!restoredRoot) return undefined;
    const mount = { rootDir: path.resolve(restoredRoot) };
    this.mounts.set(token, mount);
    return mount;
  }

  private async getOfficeFile(token: string): Promise<string | undefined> {
    const cached = this.officeMounts.get(token);
    if (cached) return cached;
    if (!this.resolveOfficeFileByToken) return undefined;
    const restored = await this.resolveOfficeFileByToken(token);
    if (!restored) return undefined;
    const resolved = path.resolve(restored);
    this.officeMounts.set(token, resolved);
    return resolved;
  }

  private async handleOfficeRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
  ): Promise<void> {
    const rest = pathname.slice('/office/'.length);
    const slashIdx = rest.indexOf('/');
    const token = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
    const subRaw = slashIdx === -1 ? '' : rest.slice(slashIdx + 1);
    if (!token) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const filePath = await this.getOfficeFile(token);
    if (!filePath) {
      res.writeHead(404);
      res.end('Preview Expired');
      return;
    }

    try {
      await fsp.stat(filePath);
    } catch {
      res.writeHead(404);
      res.end('Source File Not Found');
      return;
    }

    let subPath = subRaw;
    try {
      subPath = decodeURIComponent(subRaw);
    } catch {
      res.writeHead(400);
      res.end('Bad Path');
      return;
    }

    // 1. Embedded OOXML media asset (./media/ppt/media/image1.png)
    if (subPath.startsWith('media/')) {
      const entryPath = subPath.slice('media/'.length);
      const media = await readOfficeMediaEntry(filePath, entryPath);
      if (!media) {
        res.writeHead(404);
        res.end('Media Not Found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': media.contentType,
        'Content-Length': media.data.length,
        'Cache-Control': 'no-store',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(media.data);
      return;
    }

    // 2. Built-in zero-dependency HTML5 viewer (./html-view)
    if (subPath === 'html-view') {
      const html = await renderOfficeFallbackHtml(filePath);
      const buf = Buffer.from(html, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(buf);
      return;
    }

    // 2b. Structured Word flow JSON (./flow.json)
    if (subPath === 'flow.json') {
      const data = await parseDocxForFlow(filePath);
      const body = Buffer.from(JSON.stringify(data), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(body);
      return;
    }

    // 2c. Structured Spreadsheet grid JSON (./sheet.json)
    if (subPath === 'sheet.json') {
      const data = await parseSpreadsheetForGrid(filePath);
      const body = Buffer.from(JSON.stringify(data), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(body);
      return;
    }

    // 3. Prepare endpoint awaited by loader page (./prepare)
    if (subPath === 'prepare') {
      let payload: { mode: 'pdf' | 'html'; url: string; engine?: string; error?: string };
      if (this.officeConverter && this.officeConverter.hasHighFidelityBackend()) {
        const result = await this.officeConverter.convertToPdf(filePath);
        if (result.ok && result.pdfPath) {
          payload = { mode: 'pdf', url: './rendered.pdf', engine: result.engine };
        } else {
          payload = { mode: 'html', url: './html-view', error: result.error };
        }
      } else {
        payload = { mode: 'html', url: './html-view' };
      }
      const body = Buffer.from(JSON.stringify(payload), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
      });
      res.end(body);
      return;
    }

    // 4. High-fidelity converted PDF (./rendered.pdf)
    if (subPath === 'rendered.pdf') {
      if (this.officeConverter && this.officeConverter.hasHighFidelityBackend()) {
        const result = await this.officeConverter.convertToPdf(filePath);
        if (result.ok && result.pdfPath) {
          const st = await fsp.stat(result.pdfPath);
          const pdfTitle = `${path.basename(filePath, path.extname(filePath))}.pdf`;
          res.writeHead(200, {
            'Content-Type': 'application/pdf',
            'Content-Length': st.size,
            'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(pdfTitle)}`,
            'Cache-Control': 'no-store',
          });
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          fs.createReadStream(result.pdfPath).pipe(res);
          return;
        }
      }
      res.writeHead(302, { Location: './html-view', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }

    // 5. Entry URL (/office/<token>/<filename> or /office/<token>)
    if (slashIdx === -1) {
      res.writeHead(302, {
        Location: `/office/${token}/${encodeURIComponent(path.basename(filePath))}`,
        'Cache-Control': 'no-store',
      });
      res.end();
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const isDelimited = ext === '.csv' || ext === '.tsv';
    const docType: DocViewerBootConfig['docType'] = isDelimited
      ? 'spreadsheet'
      : getOfficeDocKind(filePath) || 'document';
    const converterAvailable = !isDelimited && Boolean(this.officeConverter && this.officeConverter.hasHighFidelityBackend());
    const hasFlow = ext === '.docx';
    const hasSheet = ext === '.xlsx' || ext === '.xlsm' || isDelimited;
    const hasHtmlFallback = ext === '.pptx' || ext === '.ppsx' || ext === '.docx' || ext === '.xlsx' || ext === '.xlsm';
    const cachedPdf = converterAvailable && this.officeConverter ? await this.officeConverter.getCachedPdf(filePath) : null;

    let defaultMode: DocViewerBootConfig['defaultMode'] = 'pdf';
    if (docType === 'spreadsheet') {
      defaultMode = hasSheet ? 'sheet' : converterAvailable ? 'pdf' : 'html';
    } else if (docType === 'document') {
      defaultMode = hasFlow ? 'flow' : converterAvailable ? 'pdf' : 'html';
    } else if (docType === 'presentation') {
      defaultMode = converterAvailable ? 'slide' : 'html';
    }

    // Warm up PDF conversion immediately when entry defaults to PDF/Slide view
    if ((defaultMode === 'slide' || defaultMode === 'pdf') && converterAvailable && !cachedPdf && this.officeConverter) {
      this.officeConverter.warmUp(filePath, docType);
    }

    const boot: DocViewerBootConfig = {
      docType,
      fileName: path.basename(filePath),
      ext,
      defaultMode,
      hasPdfBackend: converterAvailable,
      hasFlow,
      hasSheet,
      hasHtmlFallback,
      pdfReady: Boolean(cachedPdf),
      urls: {
        pdf: converterAvailable ? './rendered.pdf' : undefined,
        prepare: converterAvailable ? './prepare' : undefined,
        flow: hasFlow ? './flow.json' : undefined,
        sheet: hasSheet ? './sheet.json' : undefined,
        htmlFallback: './html-view',
        pdfJsLib: '/_assets/pdfjs/pdf.min.mjs',
        pdfJsWorker: '/_assets/pdfjs/pdf.worker.min.mjs',
        cMapUrl: '/_assets/pdfjs/cmaps/',
        standardFontDataUrl: '/_assets/pdfjs/standard_fonts/',
      },
    };

    const unifiedHtml = await this.renderUnifiedViewer(boot);
    if (unifiedHtml) {
      const buf = Buffer.from(unifiedHtml, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(buf);
      return;
    }

    // Legacy fallback if viewer.html is unavailable
    if (converterAvailable) {
      if (cachedPdf) {
        res.writeHead(302, { Location: './rendered.pdf', 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      this.officeConverter?.warmUp(filePath);
      const loaderHtml = renderOfficeLoadingPage(path.basename(filePath));
      const buf = Buffer.from(loaderHtml, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
      });
      res.end(buf);
      return;
    }

    res.writeHead(302, { Location: './html-view', 'Cache-Control': 'no-store' });
    res.end();
  }

  private createRequestHandler(): http.RequestListener {
    return async (req, res) => {
      try {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405);
          res.end('Method Not Allowed');
          return;
        }
        const url = new URL(req.url || '/', `http://${BIND_HOST}`);

        if (url.pathname === '/favicon.ico') {
          res.writeHead(204, { 'Cache-Control': 'public, max-age=86400' });
          res.end();
          return;
        }

        if (url.pathname.startsWith('/_assets/')) {
          await this.handleStaticAssetRequest(req, res, url.pathname);
          return;
        }

        if (url.pathname.startsWith('/pdf/')) {
          await this.handlePdfRequest(req, res, url.pathname);
          return;
        }

        if (url.pathname.startsWith('/office/')) {
          await this.handleOfficeRequest(req, res, url.pathname);
          return;
        }

        if (!url.pathname.startsWith('/html/')) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        const rest = url.pathname.slice('/html/'.length);
        const slashIdx = rest.indexOf('/');
        if (slashIdx <= 0) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        const token = rest.slice(0, slashIdx);
        const mount = await this.getMount(token);
        if (!mount) {
          res.writeHead(404);
          res.end('Preview Expired');
          return;
        }
        let relRaw = rest.slice(slashIdx + 1);
        try {
          relRaw = decodeURIComponent(relRaw);
        } catch {
          res.writeHead(400);
          res.end('Bad Path');
          return;
        }
        const fallbackRel = mount.defaultEntry ? path.relative(mount.rootDir, mount.defaultEntry) : 'index.html';
        const candidate = path.resolve(mount.rootDir, relRaw || fallbackRel);
        if (!isSameOrInside(candidate, mount.rootDir)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        let targetFile = candidate;
        let stat;
        try {
          stat = await fsp.stat(targetFile);
          if (stat.isDirectory()) {
            targetFile = path.join(targetFile, 'index.html');
            stat = await fsp.stat(targetFile);
          }
        } catch {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        const ext = path.extname(targetFile).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
          'Content-Length': stat.size,
          'Cache-Control': 'no-store',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(targetFile).pipe(res);
      } catch {
        if (!res.headersSent) {
          res.writeHead(500);
          res.end('Internal Error');
        }
      }
    };
  }

  private listenOnPort(portToTry: number): Promise<{ server: http.Server; port: number }> {
    return new Promise((resolve, reject) => {
      const srv = http.createServer(this.createRequestHandler());
      srv.once('error', (err) => {
        srv.close(() => {});
        reject(err);
      });
      srv.listen(portToTry, BIND_HOST, () => {
        const addr = srv.address();
        const boundPort = typeof addr === 'object' && addr ? addr.port : 0;
        resolve({ server: srv, port: boundPort });
      });
    });
  }

  ensureStarted(): Promise<number> {
    if (this.port !== null) return Promise.resolve(this.port);
    if (this.starting) return this.starting;

    this.starting = (async () => {
      try {
        let bound: { server: http.Server; port: number };
        if (this.preferredPort > 0) {
          try {
            bound = await this.listenOnPort(this.preferredPort);
          } catch (err) {
            const code = (err as NodeJS.ErrnoException)?.code;
            if (code === 'EADDRINUSE' || code === 'EACCES') {
              bound = await this.listenOnPort(0);
            } else {
              throw err;
            }
          }
        } else {
          bound = await this.listenOnPort(0);
        }
        this.server = bound.server;
        this.port = bound.port;
        return bound.port;
      } catch (err) {
        this.starting = null;
        throw err;
      }
    })();

    return this.starting;
  }

  async mountHtmlFile(absHtmlPath: string, workspaceRoot?: string): Promise<string> {
    const resolved = path.resolve(absHtmlPath);
    const port = await this.ensureStarted();

    let rootDir = path.dirname(resolved);
    if (workspaceRoot) {
      const resolvedWs = path.resolve(workspaceRoot);
      if (isSameOrInside(resolved, resolvedWs)) {
        rootDir = resolvedWs;
      }
    }

    const token = computeRootToken(rootDir);
    this.mounts.set(token, {
      rootDir,
      defaultEntry: resolved,
    });

    const relPath = path.relative(rootDir, resolved).split(path.sep).map(encodeURIComponent).join('/');
    return `http://${BIND_HOST}:${port}/html/${token}/${relPath}`;
  }

  async mountOfficeFile(absOfficePath: string): Promise<string> {
    const resolved = path.resolve(absOfficePath);
    const port = await this.ensureStarted();
    const token = computeRootToken(resolved);
    this.officeMounts.set(token, resolved);
    const encodedName = encodeURIComponent(path.basename(resolved));
    return `http://${BIND_HOST}:${port}/office/${token}/${encodedName}`;
  }

  async mountPdfFile(absPdfPath: string): Promise<string> {
    const resolved = path.resolve(absPdfPath);
    const port = await this.ensureStarted();
    const token = computeRootToken(resolved);
    this.pdfMounts.set(token, resolved);
    const encodedName = encodeURIComponent(path.basename(resolved));
    return `http://${BIND_HOST}:${port}/pdf/${token}/${encodedName}`;
  }

  getPort(): number | null {
    return this.port;
  }

  async close(): Promise<void> {
    const srv = this.server;
    this.server = null;
    this.port = null;
    this.starting = null;
    if (!srv) return;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}
