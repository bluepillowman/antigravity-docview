import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import mammoth from 'mammoth';
import { decodeTextBuffer } from './fileInspect.js';

const MAX_DOC_BYTES = 50 * 1024 * 1024;
const MAX_INLINE_IMG_BYTES = 6 * 1024 * 1024;
const MAX_SHEET_ROWS = 2000;
const MAX_SHEET_COLS = 100;
const MAX_SHEETS = 25;

export interface DocTocItem {
  id: string;
  level: number;
  text: string;
}

export interface WordFlowData {
  ok: boolean;
  fileName: string;
  html: string;
  toc: DocTocItem[];
  wordCount: number;
  error?: string;
}

export interface SheetMerge {
  r: number;
  c: number;
  rs: number;
  cs: number;
}

export interface SheetCell {
  v: string;
  t?: 'n' | 'b' | 'd';
}

export interface SpreadsheetSheetData {
  name: string;
  rowsCount: number;
  colsCount: number;
  truncated: boolean;
  merges: SheetMerge[];
  colWidths: number[];
  rows: Array<Array<string | SheetCell>>;
}

export interface SpreadsheetWorkbookData {
  ok: boolean;
  fileName: string;
  sheets: SpreadsheetSheetData[];
  error?: string;
}

function escHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function decodeXmlEntities(xml: string): string {
  return xml
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const cp = Number(num);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    });
}

function sanitizeAndIndexDocHtml(rawHtml: string): { html: string; toc: DocTocItem[]; wordCount: number } {
  let clean = rawHtml
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/href\s*=\s*"javascript:[^"]*"/gi, 'href="#"')
    .replace(/href\s*=\s*'javascript:[^']*'/gi, "href='#'");

  const toc: DocTocItem[] = [];
  let headingIdx = 0;

  clean = clean.replace(/<h([1-4])(\b[^>]*)>([\s\S]*?)<\/h\1>/gi, (match, lvlStr, attrs, inner) => {
    const text = stripTags(inner);
    if (!text) return match;
    headingIdx++;
    const id = `dv-h-${headingIdx}`;
    const level = Number(lvlStr);
    toc.push({ id, level, text });
    const hasId = /\bid\s*=/.test(attrs);
    const nextAttrs = hasId ? attrs : `${attrs} id="${id}"`;
    return `<h${level}${nextAttrs}>${inner}</h${level}>`;
  });

  // Wrap tables in horizontal scroll container so narrow side panes never clip wide tables
  clean = clean.replace(/<table\b([\s\S]*?)<\/table>/gi, '<div class="dv-table-scroll"><table$1</table></div>');

  // Count CJK characters + Latin words
  const plain = stripTags(clean);
  const cjkCount = (plain.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const latinWords = (plain.replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;

  return { html: clean, toc, wordCount: cjkCount + latinWords };
}

/* ---------- Minimal OOXML ZIP reader (shared by Word fallback & Excel parser) ---------- */

interface RawZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function normalizeZipPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

function resolveRelTarget(baseDir: string, target: string): string {
  const cleanTarget = target.replace(/\\/g, '/');
  if (cleanTarget.startsWith('/')) return cleanTarget.replace(/^\/+/, '');
  const parts = [...baseDir.split('/').filter(Boolean), ...cleanTarget.split('/').filter(Boolean)];
  const out: string[] = [];
  for (const seg of parts) {
    if (seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

function parseZipCentralDirectory(buf: Buffer): Map<string, RawZipEntry> {
  const map = new Map<string, RawZipEntry>();
  const minPos = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return map;

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > buf.length) return map;

  let cursor = cdOffset;
  const maxLoop = Math.min(totalEntries, 4000);
  for (let idx = 0; idx < maxLoop && cursor + 46 <= buf.length; idx++) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) break;
    const flags = buf.readUInt16LE(cursor + 8);
    const method = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    const nameBuf = buf.subarray(cursor + 46, cursor + 46 + nameLen);
    const isUtf8 = (flags & 0x0800) !== 0;
    const rawName = isUtf8 ? nameBuf.toString('utf8') : decodeTextBuffer(nameBuf).text;
    const name = normalizeZipPath(rawName);
    map.set(name, { name, method, compressedSize, uncompressedSize, localHeaderOffset });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return map;
}

function readZipEntryBuffer(buf: Buffer, entry: RawZipEntry | undefined): Buffer | null {
  if (!entry) return null;
  const off = entry.localHeaderOffset;
  if (off + 30 > buf.length || buf.readUInt32LE(off) !== 0x04034b50) return null;
  const nameLen = buf.readUInt16LE(off + 26);
  const extraLen = buf.readUInt16LE(off + 28);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) return null;
  const slice = buf.subarray(dataStart, dataEnd);
  try {
    if (entry.method === 0) return Buffer.from(slice);
    if (entry.method === 8) return zlib.inflateRawSync(slice);
    return null;
  } catch {
    return null;
  }
}

function readZipText(buf: Buffer, entries: Map<string, RawZipEntry>, name: string): string | null {
  const data = readZipEntryBuffer(buf, entries.get(normalizeZipPath(name)));
  return data ? data.toString('utf8') : null;
}

function getAttr(tag: string, name: string): string | undefined {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`, 'i');
  const m = tag.match(re);
  return m ? m[1] : undefined;
}

function parseRelsXml(xml: string | null): Map<string, { target: string; type: string }> {
  const map = new Map<string, { target: string; type: string }>();
  if (!xml) return map;
  for (const m of xml.matchAll(/<Relationship\b([^>]+)\/?>/g)) {
    const id = getAttr(m[1], 'Id');
    const target = getAttr(m[1], 'Target');
    const type = getAttr(m[1], 'Type') || '';
    if (id && target) map.set(id, { target, type });
  }
  return map;
}

/* ---------- Word (.docx) Flow Parser (mammoth + XML fallback) ---------- */

const MAMMOTH_STYLE_MAP = [
  "p[style-name='Title'] => h1.doc-title:fresh",
  "p[style-name='标题'] => h1.doc-title:fresh",
  "p[style-name='Subtitle'] => p.doc-subtitle:fresh",
  "p[style-name='副标题'] => p.doc-subtitle:fresh",
  "p[style-name='Heading 1'] => h1:fresh",
  "p[style-name='Heading 2'] => h2:fresh",
  "p[style-name='Heading 3'] => h3:fresh",
  "p[style-name='Heading 4'] => h4:fresh",
  "p[style-name='标题 1'] => h1:fresh",
  "p[style-name='标题 2'] => h2:fresh",
  "p[style-name='标题 3'] => h3:fresh",
  "p[style-name='标题 4'] => h4:fresh",
  "p[style-name='Quote'] => blockquote:fresh",
  "p[style-name='Intense Quote'] => blockquote:fresh",
  "p[style-name='引用'] => blockquote:fresh",
  "p[style-name='Code'] => pre:fresh",
  "r[style-name='Code Char'] => code",
  'u => u',
  'strike => s',
];

function fallbackDocxXmlToHtml(zipBuf: Buffer): string {
  const entries = parseZipCentralDirectory(zipBuf);
  const docXml = readZipText(zipBuf, entries, 'word/document.xml') || '';
  const bodyXml = docXml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/)?.[1] || docXml;
  const blocks: string[] = [];

  const parsePara = (pXml: string): string => {
    const styleVal = pXml.match(/<w:pStyle\b[^>]*\bw:val="([^"]+)"/)?.[1] || '';
    const runs: string[] = [];
    for (const rMatch of pXml.matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)) {
      const rXml = rMatch[1];
      const text = Array.from(rXml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g))
        .map((m) => decodeXmlEntities(m[1]))
        .join('');
      if (!text) continue;
      let piece = escHtml(text);
      if (/<w:b(?:\s|\/|>)/.test(rXml) && !/<w:b\b[^>]*w:val="0"/.test(rXml)) piece = `<strong>${piece}</strong>`;
      if (/<w:i(?:\s|\/|>)/.test(rXml) && !/<w:i\b[^>]*w:val="0"/.test(rXml)) piece = `<em>${piece}</em>`;
      runs.push(piece);
    }
    const content = runs.join('');
    if (!content.trim()) return '';
    const hMatch = styleVal.match(/^(?:Heading|标题\s*)([1-4])$/i);
    if (hMatch) return `<h${hMatch[1]}>${content}</h${hMatch[1]}>`;
    return `<p>${content}</p>`;
  };

  let cursor = 0;
  while (cursor < bodyXml.length) {
    const nextP = bodyXml.indexOf('<w:p', cursor);
    const nextT = bodyXml.indexOf('<w:tbl', cursor);
    if (nextP === -1 && nextT === -1) break;
    if (nextT !== -1 && (nextP === -1 || nextT < nextP)) {
      const endT = bodyXml.indexOf('</w:tbl>', nextT);
      if (endT === -1) break;
      const tblXml = bodyXml.slice(nextT, endT + 8);
      const rows: string[] = [];
      for (const tr of tblXml.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)) {
        const tds: string[] = [];
        for (const tc of tr[1].matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)) {
          const span = Number(tc[1].match(/<w:gridSpan\b[^>]*\bw:val="(\d+)"/)?.[1] || 1);
          const inner = Array.from(tc[1].matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g))
            .map((m) => parsePara(m[1]))
            .filter(Boolean)
            .join('');
          tds.push(`<td${span > 1 ? ` colspan="${span}"` : ''}>${inner || '&nbsp;'}</td>`);
        }
        if (tds.length) rows.push(`<tr>${tds.join('')}</tr>`);
      }
      if (rows.length) blocks.push(`<table>${rows.join('')}</table>`);
      cursor = endT + 8;
    } else {
      const ch = bodyXml[nextP + 4];
      if (ch !== '>' && ch !== ' ' && ch !== '/') {
        cursor = nextP + 4;
        continue;
      }
      const openEnd = bodyXml.indexOf('>', nextP);
      const endP = bodyXml.indexOf('</w:p>', openEnd);
      if (endP === -1) break;
      const html = parsePara(bodyXml.slice(openEnd + 1, endP));
      if (html) blocks.push(html);
      cursor = endP + 6;
    }
  }
  return blocks.join('\n');
}

export async function parseDocxForFlow(absPath: string): Promise<WordFlowData> {
  const resolved = path.resolve(absPath);
  const fileName = path.basename(resolved);

  try {
    const stat = await fs.stat(resolved);
    if (stat.size > MAX_DOC_BYTES) {
      return { ok: false, fileName, html: '', toc: [], wordCount: 0, error: '文档体积超过 50 MB 预览上限' };
    }

    let rawHtml = '';
    try {
      const res = await mammoth.convertToHtml(
        { path: resolved },
        {
          styleMap: MAMMOTH_STYLE_MAP,
          convertImage: mammoth.images.imgElement(async (image) => {
            const buf = await image.readAsBuffer();
            if (buf.length > MAX_INLINE_IMG_BYTES) {
              return { src: '', alt: '[图片体积过大已省略]' };
            }
            const mime = image.contentType || 'image/png';
            return { src: `data:${mime};base64,${buf.toString('base64')}` };
          }),
        },
      );
      rawHtml = res.value || '';
    } catch {
      rawHtml = '';
    }

    if (!rawHtml.trim()) {
      const zipBuf = await fs.readFile(resolved);
      rawHtml = fallbackDocxXmlToHtml(zipBuf);
    }

    const { html, toc, wordCount } = sanitizeAndIndexDocHtml(rawHtml);
    return {
      ok: true,
      fileName,
      html: html || '<p class="dv-empty-note">未解析到可显示的文档正文内容。</p>',
      toc,
      wordCount,
    };
  } catch (err) {
    return {
      ok: false,
      fileName,
      html: '',
      toc: [],
      wordCount: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/* ---------- Spreadsheet (.xlsx / .xlsm / .csv / .tsv) Parser ---------- */

function colLettersToIndex(letters: string): number {
  let num = 0;
  for (let i = 0; i < letters.length; i++) {
    num = num * 26 + (letters.charCodeAt(i) - 64);
  }
  return num - 1;
}

function parseSharedStrings(xml: string | null): string[] {
  if (!xml) return [];
  const list: string[] = [];
  for (const si of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    const text = Array.from(si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g))
      .map((m) => decodeXmlEntities(m[1]))
      .join('');
    list.push(text);
  }
  return list;
}

// Built-in OOXML numFmtId categories
const BUILTIN_DATE_FMTS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const BUILTIN_PCT_FMTS = new Set([9, 10]);

interface StyleFormatInfo {
  xfNumFmtIds: number[];
  customFmtCodes: Map<number, string>;
}

function parseStylesXml(xml: string | null): StyleFormatInfo {
  const customFmtCodes = new Map<number, string>();
  const xfNumFmtIds: number[] = [];
  if (!xml) return { xfNumFmtIds, customFmtCodes };

  for (const m of xml.matchAll(/<numFmt\b([^>]+)\/?>/g)) {
    const id = Number(getAttr(m[1], 'numFmtId'));
    const code = getAttr(m[1], 'formatCode');
    if (Number.isFinite(id) && code) {
      customFmtCodes.set(id, decodeXmlEntities(code));
    }
  }

  const cellXfsBlock = xml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] || '';
  for (const m of cellXfsBlock.matchAll(/<xf\b([^>]*)(?:\/>|>[\s\S]*?<\/xf>)/g)) {
    const id = Number(getAttr(m[1], 'numFmtId') ?? 0);
    xfNumFmtIds.push(Number.isFinite(id) ? id : 0);
  }
  return { xfNumFmtIds, customFmtCodes };
}

function isDateFormatCode(code: string): boolean {
  const cleaned = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '');
  return /[ymdhis]/i.test(cleaned) && !/[#0]/.test(cleaned.replace(/0+/g, ''));
}

function formatExcelDateSerial(serial: number, includeTime: boolean): string {
  // Excel 1900 epoch (adjusting for Lotus 1-2-3 leap year bug for serial >= 60)
  const adjusted = serial >= 60 ? serial - 1 : serial;
  const epochMs = Date.UTC(1899, 11, 31) + Math.round(adjusted * 86400 * 1000);
  const dt = new Date(epochMs);
  if (Number.isNaN(dt.getTime())) return String(serial);
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  if (!includeTime && Math.abs(serial - Math.round(serial)) < 1e-6) {
    return `${y}-${mo}-${d}`;
  }
  const h = String(dt.getUTCHours()).padStart(2, '0');
  const mi = String(dt.getUTCMinutes()).padStart(2, '0');
  return `${y}-${mo}-${d} ${h}:${mi}`;
}

function formatNumericCell(rawVal: string, styleIdx: number, styles: StyleFormatInfo): SheetCell {
  const num = Number(rawVal);
  if (!Number.isFinite(num)) return { v: rawVal };

  const numFmtId = styleIdx >= 0 && styleIdx < styles.xfNumFmtIds.length ? styles.xfNumFmtIds[styleIdx] : 0;
  const customCode = styles.customFmtCodes.get(numFmtId) || '';

  if (BUILTIN_DATE_FMTS.has(numFmtId) || (customCode && isDateFormatCode(customCode))) {
    const includeTime = numFmtId === 22 || /[hs]/i.test(customCode.replace(/"[^"]*"/g, ''));
    return { v: formatExcelDateSerial(num, includeTime), t: 'd' };
  }

  if (BUILTIN_PCT_FMTS.has(numFmtId) || customCode.includes('%')) {
    const decimals = numFmtId === 9 ? 0 : (customCode.match(/\.([0#]+)%/)?.[1]?.length ?? 2);
    return { v: `${(num * 100).toFixed(decimals)}%`, t: 'n' };
  }

  if (numFmtId === 3 || numFmtId === 37 || numFmtId === 38) {
    return { v: Math.round(num).toLocaleString('en-US'), t: 'n' };
  }
  if (numFmtId === 4 || numFmtId === 39 || numFmtId === 40) {
    return { v: num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), t: 'n' };
  }
  if (customCode && /#,##0/.test(customCode)) {
    const dec = customCode.match(/\.([0]+)/)?.[1]?.length ?? 0;
    return {
      v: num.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: Math.max(dec, 2) }),
      t: 'n',
    };
  }

  // Clean floating point noise (e.g. 0.30000000000000004)
  if (!Number.isInteger(num) && rawVal.length > 12) {
    return { v: String(Number(num.toPrecision(12))), t: 'n' };
  }
  return { v: rawVal, t: 'n' };
}

function parseDelimitedText(text: string, delimiter: string): SpreadsheetSheetData {
  const rows: Array<Array<string | SheetCell>> = [];
  let row: Array<string | SheetCell> = [];
  let field = '';
  let inQuotes = false;
  let truncated = false;

  const pushCell = () => {
    if (row.length < MAX_SHEET_COLS) {
      const trimmed = field.trim();
      if (trimmed !== '' && /^-?\d+(?:\.\d+)?%?$/.test(trimmed)) {
        row.push({ v: field, t: 'n' });
      } else {
        row.push(field);
      }
    } else {
      truncated = true;
    }
    field = '';
  };

  const pushRow = () => {
    if (rows.length < MAX_SHEET_ROWS) {
      rows.push(row);
    } else {
      truncated = true;
    }
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === delimiter) {
      pushCell();
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      pushCell();
      pushRow();
      if (rows.length >= MAX_SHEET_ROWS) {
        truncated = true;
        break;
      }
    } else if (ch === '\n') {
      pushCell();
      pushRow();
      if (rows.length >= MAX_SHEET_ROWS) {
        truncated = true;
        break;
      }
    } else {
      field += ch;
    }
  }

  if (field !== '' || row.length > 0) {
    pushCell();
    pushRow();
  }

  // Trim trailing completely empty row
  while (rows.length > 0 && rows[rows.length - 1].every((c) => (typeof c === 'string' ? c === '' : c.v === ''))) {
    rows.pop();
  }

  let maxCols = 0;
  for (const r of rows) {
    if (r.length > maxCols) maxCols = r.length;
  }
  for (const r of rows) {
    while (r.length < maxCols) r.push('');
  }

  return {
    name: delimiter === '\t' ? 'TSV 数据' : 'CSV 数据',
    rowsCount: rows.length,
    colsCount: maxCols,
    truncated,
    merges: [],
    colWidths: [],
    rows,
  };
}

export async function parseSpreadsheetForGrid(absPath: string): Promise<SpreadsheetWorkbookData> {
  const resolved = path.resolve(absPath);
  const fileName = path.basename(resolved);
  const ext = path.extname(resolved).toLowerCase();

  try {
    const stat = await fs.stat(resolved);
    if (stat.size > MAX_DOC_BYTES) {
      return { ok: false, fileName, sheets: [], error: '表格体积超过 50 MB 预览上限' };
    }

    if (ext === '.csv' || ext === '.tsv') {
      const buf = await fs.readFile(resolved);
      const { text } = decodeTextBuffer(buf);
      const delimiter = ext === '.tsv' ? '\t' : ',';
      const sheet = parseDelimitedText(text, delimiter);
      return { ok: true, fileName, sheets: [sheet] };
    }

    if (ext !== '.xlsx' && ext !== '.xlsm') {
      return { ok: false, fileName, sheets: [], error: `格式 ${ext} 不支持直接表格解析` };
    }

    const zipBuf = await fs.readFile(resolved);
    const entries = parseZipCentralDirectory(zipBuf);
    if (entries.size === 0) {
      return { ok: false, fileName, sheets: [], error: '无法解析工作簿压缩结构' };
    }

    const wbXml = readZipText(zipBuf, entries, 'xl/workbook.xml') || '';
    const wbRels = parseRelsXml(readZipText(zipBuf, entries, 'xl/_rels/workbook.xml.rels'));
    const sharedStrings = parseSharedStrings(readZipText(zipBuf, entries, 'xl/sharedStrings.xml'));
    const styles = parseStylesXml(readZipText(zipBuf, entries, 'xl/styles.xml'));

    const sheetSpecs: Array<{ name: string; path: string }> = [];
    for (const m of wbXml.matchAll(/<sheet\b([^>]+)\/?>/g)) {
      const name = decodeXmlEntities(getAttr(m[1], 'name') || `Sheet ${sheetSpecs.length + 1}`);
      const rId = getAttr(m[1], 'r:id');
      const rel = rId ? wbRels.get(rId) : undefined;
      if (rel) {
        sheetSpecs.push({ name, path: resolveRelTarget('xl', rel.target) });
      }
      if (sheetSpecs.length >= MAX_SHEETS) break;
    }

    const sheets: SpreadsheetSheetData[] = [];

    for (const spec of sheetSpecs) {
      const sheetXml = readZipText(zipBuf, entries, spec.path);
      if (!sheetXml) continue;

      // Column width hints
      const colWidths: number[] = [];
      for (const cm of sheetXml.matchAll(/<col\b([^>]+)\/?>/g)) {
        const minC = Number(getAttr(cm[1], 'min')) - 1;
        const maxC = Number(getAttr(cm[1], 'max')) - 1;
        const w = Number(getAttr(cm[1], 'width'));
        if (Number.isFinite(minC) && Number.isFinite(maxC) && Number.isFinite(w) && w > 0) {
          const px = Math.max(64, Math.min(360, Math.round(w * 7.8 + 14)));
          for (let c = Math.max(0, minC); c <= Math.min(MAX_SHEET_COLS - 1, maxC); c++) {
            colWidths[c] = px;
          }
        }
      }

      // Merged cell ranges
      const merges: SheetMerge[] = [];
      for (const mm of sheetXml.matchAll(/<mergeCell\b[^>]*\bref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)) {
        const c1 = colLettersToIndex(mm[1]);
        const r1 = Number(mm[2]) - 1;
        const c2 = colLettersToIndex(mm[3]);
        const r2 = Number(mm[4]) - 1;
        if (r1 >= MAX_SHEET_ROWS || c1 >= MAX_SHEET_COLS) continue;
        const effR2 = Math.min(r2, MAX_SHEET_ROWS - 1);
        const effC2 = Math.min(c2, MAX_SHEET_COLS - 1);
        if (effR2 >= r1 && effC2 >= c1) {
          merges.push({ r: r1, c: c1, rs: effR2 - r1 + 1, cs: effC2 - c1 + 1 });
        }
      }

      const grid = new Map<number, Map<number, string | SheetCell>>();
      let maxRow = -1;
      let maxCol = -1;
      let truncated = false;

      for (const rowMatch of sheetXml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
        const rAttr = Number(getAttr(rowMatch[1], 'r'));
        const rowIdx = Number.isFinite(rAttr) && rAttr > 0 ? rAttr - 1 : maxRow + 1;
        if (rowIdx >= MAX_SHEET_ROWS) {
          truncated = true;
          continue;
        }

        let colCursor = 0;
        for (const cellMatch of rowMatch[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>|<c\b([^>]*)\/>/g)) {
          const attrs = cellMatch[1] || cellMatch[3] || '';
          const inner = cellMatch[2] || '';
          const ref = getAttr(attrs, 'r');
          const colLetters = ref?.match(/^([A-Z]+)/)?.[1];
          const colIdx = colLetters ? colLettersToIndex(colLetters) : colCursor;
          colCursor = colIdx + 1;
          if (colIdx >= MAX_SHEET_COLS) {
            truncated = true;
            continue;
          }

          const type = getAttr(attrs, 't') || '';
          const styleIdx = Number(getAttr(attrs, 's') ?? -1);
          let cellVal: string | SheetCell = '';

          if (type === 's') {
            const idx = Number(inner.match(/<v>(\d+)<\/v>/)?.[1]);
            cellVal = Number.isFinite(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : '';
          } else if (type === 'inlineStr') {
            cellVal = Array.from(inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g))
              .map((m) => decodeXmlEntities(m[1]))
              .join('');
          } else if (type === 'b') {
            cellVal = { v: inner.includes('<v>1</v>') ? 'TRUE' : 'FALSE', t: 'b' };
          } else if (type === 'str' || type === 'e') {
            const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
            cellVal = v !== undefined ? decodeXmlEntities(v) : '';
          } else {
            const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
            if (v !== undefined && v !== '') {
              cellVal = formatNumericCell(decodeXmlEntities(v), styleIdx, styles);
            }
          }

          const hasText = typeof cellVal === 'string' ? cellVal !== '' : cellVal.v !== '';
          if (hasText) {
            let rowMap = grid.get(rowIdx);
            if (!rowMap) {
              rowMap = new Map();
              grid.set(rowIdx, rowMap);
            }
            rowMap.set(colIdx, cellVal);
            if (rowIdx > maxRow) maxRow = rowIdx;
            if (colIdx > maxCol) maxCol = colIdx;
          }
        }
      }

      // Include merge bounds in dimensions
      for (const mg of merges) {
        if (mg.r + mg.rs - 1 > maxRow) maxRow = mg.r + mg.rs - 1;
        if (mg.c + mg.cs - 1 > maxCol) maxCol = mg.c + mg.cs - 1;
      }

      const rowsCount = maxRow + 1;
      const colsCount = maxCol + 1;
      const rows: Array<Array<string | SheetCell>> = [];
      for (let r = 0; r < rowsCount; r++) {
        const rowMap = grid.get(r);
        const arr: Array<string | SheetCell> = [];
        for (let c = 0; c < colsCount; c++) {
          arr.push(rowMap?.get(c) ?? '');
        }
        rows.push(arr);
      }

      sheets.push({
        name: spec.name,
        rowsCount: Math.max(0, rowsCount),
        colsCount: Math.max(0, colsCount),
        truncated,
        merges,
        colWidths,
        rows,
      });
    }

    return { ok: true, fileName, sheets };
  } catch (err) {
    return {
      ok: false,
      fileName,
      sheets: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
