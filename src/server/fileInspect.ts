import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  DeliverableCategory,
  DeliverableItemInput,
  DeliverableItemView,
  DeliverableKind,
  ImageThumbnailResult,
} from '../shared/types.js';

const MAX_IMAGE_THUMBNAIL_BYTES = 4 * 1024 * 1024;

const CODE_LANG_MAP: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'tsx',
  '.js': 'javascript',
  '.jsx': 'jsx',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.cs': 'csharp',
  '.java': 'java',
  '.kt': 'kotlin',
  '.go': 'go',
  '.rs': 'rust',
  '.rb': 'ruby',
  '.php': 'php',
  '.swift': 'swift',
  '.v': 'verilog',
  '.sv': 'systemverilog',
  '.vh': 'verilog',
  '.vhd': 'vhdl',
  '.xdc': 'tcl',
  '.tcl': 'tcl',
  '.css': 'css',
  '.scss': 'scss',
  '.less': 'less',
  '.sql': 'sql',
  '.sh': 'bash',
  '.bash': 'bash',
  '.zsh': 'bash',
  '.ps1': 'powershell',
  '.bat': 'batch',
  '.cmd': 'batch',
  '.vue': 'vue',
  '.svelte': 'svelte',
  '.astro': 'astro',
  '.dockerfile': 'dockerfile',
  '.makefile': 'makefile',
  '.cmake': 'cmake',
};

const DATA_EXTS = new Set(['.json', '.jsonc', '.yaml', '.yml', '.toml', '.xml', '.ini', '.env']);
const TEXT_EXTS = new Set(['.txt', '.log', '.cfg', '.conf', '.gitignore', '.editorconfig', '.lock']);
const IMAGE_MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
};

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[idx]}`;
}

export function toSafeFileUri(absPath: string): string {
  const resolved = path.resolve(absPath);
  const normalized =
    process.platform === 'win32' && /^[a-z]:/.test(resolved)
      ? resolved[0].toUpperCase() + resolved.slice(1)
      : resolved;
  return pathToFileURL(normalized).href;
}

export function classifyFileExtension(filePath: string): {
  category: DeliverableCategory;
  language?: string;
  extension: string;
} {
  const base = path.basename(filePath).toLowerCase();
  const ext = path.extname(base);

  if (base === 'dockerfile') return { category: 'code', language: 'dockerfile', extension: '' };
  if (base === 'makefile') return { category: 'code', language: 'makefile', extension: '' };

  if (ext === '.md' || ext === '.mdx' || ext === '.markdown') {
    return { category: 'markdown', language: 'markdown', extension: ext };
  }
  if (ext === '.html' || ext === '.htm') {
    return { category: 'html', language: 'html', extension: ext };
  }
  if (IMAGE_MIME_MAP[ext]) {
    return { category: 'image', extension: ext };
  }
  if (ext === '.pdf') {
    return { category: 'pdf', extension: ext };
  }
  if (ext === '.docx' || ext === '.doc' || ext === '.rtf' || ext === '.odt') {
    return { category: 'document', extension: ext };
  }
  if (ext === '.xlsx' || ext === '.xls' || ext === '.xlsm' || ext === '.ods' || ext === '.csv' || ext === '.tsv') {
    return { category: 'spreadsheet', extension: ext };
  }
  if (ext === '.pptx' || ext === '.ppt' || ext === '.ppsx' || ext === '.pps' || ext === '.odp') {
    return { category: 'presentation', extension: ext };
  }
  if (ext === '.zip' || ext === '.7z' || ext === '.rar' || ext === '.tar' || ext === '.gz' || ext === '.tgz') {
    return { category: 'archive', extension: ext };
  }
  if (CODE_LANG_MAP[ext]) {
    return { category: 'code', language: CODE_LANG_MAP[ext], extension: ext };
  }
  if (DATA_EXTS.has(ext)) {
    return { category: 'data', language: ext.slice(1), extension: ext };
  }
  if (TEXT_EXTS.has(ext)) {
    return { category: 'text', language: 'plaintext', extension: ext };
  }
  return { category: 'binary', extension: ext };
}

export function isLikelyBinaryBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  if (sampleLen === 0) return false;
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) {
    return false;
  }
  let controlCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = buf[i];
    if (b === 0) return true;
    if (b < 7 || (b > 13 && b < 32)) {
      controlCount++;
    }
  }
  return controlCount / sampleLen > 0.25;
}

export function decodeTextBuffer(buf: Buffer): { text: string; encoding: string } {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(buf.subarray(2)), encoding: 'UTF-16LE' };
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(buf.subarray(2)), encoding: 'UTF-16BE' };
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(buf.subarray(3)), encoding: 'UTF-8 (BOM)' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'UTF-8' };
  } catch {
    try {
      return { text: new TextDecoder('gb18030').decode(buf), encoding: 'GB18030' };
    } catch {
      return { text: buf.toString('utf8'), encoding: 'UTF-8 (lossy)' };
    }
  }
}

export function parseImageDimensions(buf: Buffer, ext: string): { width?: number; height?: number } {
  try {
    if (ext === '.png' && buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (ext === '.gif' && buf.length >= 10 && buf.toString('ascii', 0, 3) === 'GIF') {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }
    if ((ext === '.jpg' || ext === '.jpeg') && buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let offset = 2;
      while (offset + 8 < buf.length) {
        if (buf[offset] !== 0xff) {
          offset++;
          continue;
        }
        const marker = buf[offset + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          offset += 2;
          continue;
        }
        if (marker === 0xd9 || marker === 0xda) break;
        const segmentLen = buf.readUInt16BE(offset + 2);
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          if (offset + 9 < buf.length) {
            return {
              height: buf.readUInt16BE(offset + 5),
              width: buf.readUInt16BE(offset + 7),
            };
          }
          break;
        }
        if (segmentLen < 2) break;
        offset += 2 + segmentLen;
      }
    }
    if (ext === '.webp' && buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const chunk = buf.toString('ascii', 12, 16);
      if (chunk === 'VP8X' && buf.length >= 30) {
        const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
        const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
        return { width: w, height: h };
      }
      if (chunk === 'VP8 ' && buf.length >= 30) {
        return {
          width: buf.readUInt16LE(26) & 0x3fff,
          height: buf.readUInt16LE(28) & 0x3fff,
        };
      }
      if (chunk === 'VP8L' && buf.length >= 25) {
        const bits = buf.readUInt32LE(21);
        return {
          width: (bits & 0x3fff) + 1,
          height: ((bits >> 14) & 0x3fff) + 1,
        };
      }
    }
    if (ext === '.svg') {
      const head = buf.subarray(0, 4096).toString('utf8');
      const vbMatch = head.match(/viewBox\s*=\s*["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
      if (vbMatch) {
        return { width: Math.round(Number(vbMatch[1])), height: Math.round(Number(vbMatch[2])) };
      }
      const wMatch = head.match(/\bwidth\s*=\s*["']\s*([\d.]+)/i);
      const hMatch = head.match(/\bheight\s*=\s*["']\s*([\d.]+)/i);
      if (wMatch && hMatch) {
        return { width: Math.round(Number(wMatch[1])), height: Math.round(Number(hMatch[1])) };
      }
    }
  } catch {
    // Ignore malformed image headers
  }
  return {};
}

function normalizeDisplayPath(filePath: string, workspace?: string): string {
  if (!workspace) return filePath;
  const rel = path.relative(path.resolve(workspace), path.resolve(filePath));
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel.replace(/\\/g, '/');
  }
  return filePath;
}

function isSafeHttpUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function inspectDeliverableItem(
  input: DeliverableItemInput,
  workspace: string | undefined,
  index: number,
): Promise<DeliverableItemView> {
  const id = `item-${index + 1}`;
  const role = input.role === 'secondary' ? 'secondary' : 'primary';

  // URL item
  if (input.kind === 'url' || (!input.path && isSafeHttpUrl(input.url))) {
    const validUrl = isSafeHttpUrl(input.url) ? input.url! : undefined;
    let defaultTitle = '网页链接';
    if (validUrl) {
      try {
        const u = new URL(validUrl);
        defaultTitle = `${u.host}${u.pathname === '/' ? '' : u.pathname}`;
      } catch {
        defaultTitle = validUrl;
      }
    }
    return {
      id,
      title: input.title?.trim() || defaultTitle,
      kind: 'url',
      role,
      category: 'url',
      description: input.description?.trim() || '',
      badge: input.badge?.trim(),
      url: validUrl,
      previewUrl: validUrl,
      exists: Boolean(validUrl),
      previewable: true,
      prefersBuiltinBrowser: true,
      canOpenInSidePane: false,
      canOpenSystem: false,
      canReveal: false,
    };
  }

  // Snippet item
  if (input.kind === 'snippet' || (!input.path && typeof input.snippet === 'string')) {
    const snippet = input.snippet ?? '';
    const lineCount = snippet ? snippet.split(/\r?\n/).length : 0;
    return {
      id,
      title: input.title?.trim() || `输出片段 ${index + 1}`,
      kind: 'snippet',
      role,
      category: 'snippet',
      description: input.description?.trim() || '',
      badge: input.badge?.trim(),
      snippet: snippet.slice(0, 12000),
      language: input.language?.trim() || 'plaintext',
      lineCount,
      exists: true,
      previewable: false,
      prefersBuiltinBrowser: false,
      canOpenInSidePane: false,
      canOpenSystem: false,
      canReveal: false,
    };
  }

  // Local file or directory
  const rawPath = input.path ? path.resolve(input.path) : '';
  const defaultTitle = rawPath ? path.basename(rawPath) || rawPath : `交付项 ${index + 1}`;
  const relativePath = rawPath ? normalizeDisplayPath(rawPath, workspace) : undefined;
  const fileUri = rawPath ? toSafeFileUri(rawPath) : undefined;

  if (!rawPath) {
    return {
      id,
      title: input.title?.trim() || defaultTitle,
      kind: input.kind || 'file',
      role,
      category: 'binary',
      description: input.description?.trim() || '',
      badge: input.badge?.trim(),
      exists: false,
      previewable: false,
      prefersBuiltinBrowser: false,
      canOpenInSidePane: false,
      canOpenSystem: false,
      canReveal: false,
    };
  }

  try {
    const stat = await fs.stat(rawPath);
    const modifiedAt = stat.mtime.toISOString();

    if (stat.isDirectory()) {
      let childCount = 0;
      try {
        const entries = await fs.readdir(rawPath);
        childCount = entries.length;
      } catch {
        childCount = 0;
      }
      return {
        id,
        title: input.title?.trim() || defaultTitle,
        kind: 'directory',
        role,
        category: 'directory',
        description: input.description?.trim() || '',
        badge: input.badge?.trim(),
        path: rawPath,
        relativePath,
        fileUri,
        exists: true,
        modifiedAt,
        childCount,
        previewable: false,
        prefersBuiltinBrowser: false,
        canOpenInSidePane: false,
        canOpenSystem: true,
        canReveal: true,
      };
    }

    const classified = classifyFileExtension(rawPath);
    const kind: DeliverableKind = 'file';
    let lineCount: number | undefined;
    let htmlTitle: string | undefined;
    let imageWidth: number | undefined;
    let imageHeight: number | undefined;

    if (
      stat.size <= 512 * 1024 &&
      (classified.category === 'code' ||
        classified.category === 'markdown' ||
        classified.category === 'html' ||
        classified.category === 'data' ||
        classified.category === 'text')
    ) {
      try {
        const buf = await fs.readFile(rawPath);
        if (!isLikelyBinaryBuffer(buf)) {
          let lines = 1;
          for (let i = 0; i < buf.length; i++) {
            if (buf[i] === 0x0a) lines++;
          }
          lineCount = lines;
          if (classified.category === 'html') {
            const headStr = decodeTextBuffer(buf.subarray(0, 8192)).text;
            const m = headStr.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
            if (m && m[1].trim()) {
              htmlTitle = m[1].trim().slice(0, 120);
            }
          }
        }
      } catch {
        // Ignore read failure
      }
    } else if (classified.category === 'image') {
      try {
        const maxHead = Math.min(stat.size, 65536);
        const fh = await fs.open(rawPath, 'r');
        const headBuf = Buffer.alloc(maxHead);
        await fh.read(headBuf, 0, maxHead, 0);
        await fh.close();
        const dims = parseImageDimensions(headBuf, classified.extension);
        imageWidth = dims.width;
        imageHeight = dims.height;
      } catch {
        // Ignore image header probe failure
      }
    }

    const isHtml = classified.category === 'html';
    const isPdf = classified.category === 'pdf';
    const isCsv = classified.extension === '.csv' || classified.extension === '.tsv';
    const isOffice =
      classified.category === 'presentation' ||
      classified.category === 'document' ||
      classified.category === 'spreadsheet';
    const canOpenInSidePane =
      ((!isOffice || isCsv) && classified.category !== 'archive' && classified.category !== 'binary');

    return {
      id,
      title: input.title?.trim() || defaultTitle,
      kind,
      role,
      category: classified.category,
      description: input.description?.trim() || '',
      badge: input.badge?.trim(),
      path: rawPath,
      relativePath,
      fileUri,
      extension: classified.extension,
      exists: true,
      sizeBytes: stat.size,
      sizeText: formatBytes(stat.size),
      modifiedAt,
      lineCount,
      language: input.language?.trim() || classified.language,
      htmlTitle,
      imageWidth,
      imageHeight,
      previewable: true,
      prefersBuiltinBrowser: isHtml || isOffice || isPdf,
      canOpenInSidePane,
      canOpenSystem: true,
      canReveal: true,
    };
  } catch {
    const classified = classifyFileExtension(rawPath);
    return {
      id,
      title: input.title?.trim() || defaultTitle,
      kind: input.kind || 'file',
      role,
      category: classified.category,
      description: input.description?.trim() || '',
      badge: input.badge?.trim(),
      path: rawPath,
      relativePath,
      fileUri,
      extension: classified.extension,
      exists: false,
      previewable: false,
      prefersBuiltinBrowser: false,
      canOpenInSidePane: false,
      canOpenSystem: false,
      canReveal: false,
    };
  }
}

export async function loadImageThumbnail(targetPath: string): Promise<ImageThumbnailResult> {
  const absPath = path.resolve(targetPath);
  let stat;
  try {
    stat = await fs.stat(absPath);
  } catch {
    return { ok: false, error: 'File not found' };
  }
  if (!stat.isFile()) {
    return { ok: false, error: 'Not a file' };
  }

  const classified = classifyFileExtension(absPath);
  if (classified.category !== 'image') {
    return { ok: false, error: 'Not an image' };
  }
  if (stat.size > MAX_IMAGE_THUMBNAIL_BYTES) {
    return { ok: false, error: 'Image exceeds thumbnail size limit' };
  }

  const mime = IMAGE_MIME_MAP[classified.extension] || 'application/octet-stream';
  const buf = await fs.readFile(absPath);
  const dims = parseImageDimensions(buf, classified.extension);
  return {
    ok: true,
    imageDataUri: `data:${mime};base64,${buf.toString('base64')}`,
    imageWidth: dims.width,
    imageHeight: dims.height,
  };
}
