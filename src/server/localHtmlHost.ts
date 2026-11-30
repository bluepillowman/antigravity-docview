import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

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

export function computeRootToken(rootDir: string): string {
  return crypto.createHash('sha256').update(normCompare(rootDir)).digest('hex').slice(0, 16);
}

export interface LazyHtmlHostOptions {
  preferredPort?: number;
  resolveRootByToken?: (token: string) => Promise<string | undefined>;
}

/**
 * Ultra-lightweight lazy loopback HTTP server started ONLY when a local .html
 * file needs to be previewed. Exposes local HTML over a real HTTP port so it
 * behaves identically to a regular website inside Antigravity's native browser
 * (relative CSS/JS/assets, ES modules, fetch, live refresh with no-store).
 */
export class LazyHtmlHost {
  private readonly preferredPort: number;
  private readonly resolveRootByToken?: (token: string) => Promise<string | undefined>;
  private server: http.Server | null = null;
  private port: number | null = null;
  private starting: Promise<number> | null = null;
  private mounts = new Map<string, { rootDir: string; defaultEntry?: string }>();

  constructor(options: LazyHtmlHostOptions = {}) {
    const envPort = process.env.DELIVERABLE_CARDS_PORT ? Number(process.env.DELIVERABLE_CARDS_PORT) : NaN;
    if (typeof options.preferredPort === 'number' && Number.isInteger(options.preferredPort) && options.preferredPort >= 0) {
      this.preferredPort = options.preferredPort;
    } else if (Number.isInteger(envPort) && envPort >= 0 && envPort <= 65535) {
      this.preferredPort = envPort;
    } else {
      this.preferredPort = DEFAULT_PREFERRED_PORT;
    }
    this.resolveRootByToken = options.resolveRootByToken;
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

  private createRequestHandler(): http.RequestListener {
    return async (req, res) => {
      try {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405);
          res.end('Method Not Allowed');
          return;
        }
        const url = new URL(req.url || '/', `http://${BIND_HOST}`);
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
        res.writeHead(500);
        res.end('Internal Error');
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

  private ensureStarted(): Promise<number> {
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
