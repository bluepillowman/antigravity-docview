import fs from 'node:fs/promises';
import path from 'node:path';
import type { DeliverableRecord } from '../shared/types.js';

const MAX_HISTORY_RECORDS = 300;
const STORE_FILENAME = 'deliverables.json';

interface StoreSchema {
  version: 1;
  records: DeliverableRecord[];
}

function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isSameOrInsidePath(candidate: string, allowedRoot: string): boolean {
  const normCandidate = normalizePathForCompare(candidate);
  const normRoot = normalizePathForCompare(allowedRoot);
  if (normCandidate === normRoot) return true;
  const withSep = normRoot.endsWith(path.sep) ? normRoot : normRoot + path.sep;
  return normCandidate.startsWith(withSep);
}

async function atomicWriteJson(filePath: string, payload: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
  try {
    await fs.rename(tmpPath, filePath);
  } catch {
    await fs.copyFile(tmpPath, filePath);
    await fs.unlink(tmpPath).catch(() => {});
  }
}

export class DeliverableStore {
  private readonly dataDir: string;
  private readonly filePath: string;
  private cache: DeliverableRecord[] | null = null;
  private cacheMtimeMs = -1;
  private cacheSize = -1;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    this.filePath = path.join(this.dataDir, STORE_FILENAME);
  }

  private async ensureLoaded(): Promise<DeliverableRecord[]> {
    try {
      const st = await fs.stat(this.filePath);
      if (this.cache && st.mtimeMs === this.cacheMtimeMs && st.size === this.cacheSize) {
        return this.cache;
      }
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoreSchema>;
      if (Array.isArray(parsed.records)) {
        this.cache = parsed.records;
        this.cacheMtimeMs = st.mtimeMs;
        this.cacheSize = st.size;
        return this.cache;
      }
    } catch {
      if (this.cache) return this.cache;
    }
    this.cache = [];
    this.cacheMtimeMs = -1;
    this.cacheSize = -1;
    return this.cache;
  }

  async addRecord(record: DeliverableRecord): Promise<DeliverableRecord> {
    const records = await this.ensureLoaded();
    const next = [record, ...records.filter((r) => r.id !== record.id)].slice(0, MAX_HISTORY_RECORDS);
    this.cache = next;
    await atomicWriteJson(this.filePath, { version: 1, records: next } satisfies StoreSchema);
    try {
      const st = await fs.stat(this.filePath);
      this.cacheMtimeMs = st.mtimeMs;
      this.cacheSize = st.size;
    } catch {
      this.cacheMtimeMs = -1;
      this.cacheSize = -1;
    }
    return record;
  }

  async isAuthorizedPath(targetPath: string): Promise<boolean> {
    if (!targetPath || !path.isAbsolute(targetPath)) return false;
    const records = await this.ensureLoaded();
    const normTarget = normalizePathForCompare(targetPath);

    for (const record of records) {
      if (record.workspace && isSameOrInsidePath(normTarget, record.workspace)) {
        return true;
      }
      for (const item of record.items) {
        if (!item.path) continue;
        if (normalizePathForCompare(item.path) === normTarget) return true;
        if (item.kind === 'directory' && isSameOrInsidePath(normTarget, item.path)) return true;
        if (item.category === 'html' && isSameOrInsidePath(normTarget, path.dirname(item.path))) return true;
      }
    }
    return false;
  }

  async findAllowedRootForPath(targetPath: string): Promise<string | undefined> {
    if (!targetPath || !path.isAbsolute(targetPath)) return undefined;
    const records = await this.ensureLoaded();
    const normTarget = normalizePathForCompare(targetPath);

    for (const record of records) {
      if (record.workspace && isSameOrInsidePath(normTarget, record.workspace)) {
        return path.resolve(record.workspace);
      }
      for (const item of record.items) {
        if (item.kind === 'directory' && item.path && isSameOrInsidePath(normTarget, item.path)) {
          return path.resolve(item.path);
        }
      }
    }
    return undefined;
  }

  async listAuthorizedHtmlRoots(): Promise<string[]> {
    const records = await this.ensureLoaded();
    const seen = new Set<string>();
    const roots: string[] = [];

    const add = (dirPath: string | undefined) => {
      if (!dirPath) return;
      const resolved = path.resolve(dirPath);
      const key = normalizePathForCompare(resolved);
      if (!seen.has(key)) {
        seen.add(key);
        roots.push(resolved);
      }
    };

    for (const record of records) {
      if (record.workspace) add(record.workspace);
      for (const item of record.items) {
        if (item.path && item.category === 'html') {
          add(path.dirname(item.path));
        }
      }
    }
    return roots;
  }

  async listAuthorizedOfficeFiles(): Promise<string[]> {
    const records = await this.ensureLoaded();
    const seen = new Set<string>();
    const files: string[] = [];

    for (const record of records) {
      for (const item of record.items) {
        const ext = item.path ? path.extname(item.path).toLowerCase() : '';
        if (
          item.path &&
          (item.category === 'presentation' ||
            item.category === 'document' ||
            item.category === 'spreadsheet' ||
            ext === '.csv' ||
            ext === '.tsv')
        ) {
          const resolved = path.resolve(item.path);
          const key = normalizePathForCompare(resolved);
          if (!seen.has(key)) {
            seen.add(key);
            files.push(resolved);
          }
        }
      }
    }
    return files;
  }

  async listAuthorizedPdfFiles(): Promise<string[]> {
    const records = await this.ensureLoaded();
    const seen = new Set<string>();
    const files: string[] = [];

    for (const record of records) {
      for (const item of record.items) {
        const ext = item.path ? path.extname(item.path).toLowerCase() : '';
        if (item.path && (item.category === 'pdf' || ext === '.pdf')) {
          const resolved = path.resolve(item.path);
          const key = normalizePathForCompare(resolved);
          if (!seen.has(key)) {
            seen.add(key);
            files.push(resolved);
          }
        }
      }
    }
    return files;
  }
}
