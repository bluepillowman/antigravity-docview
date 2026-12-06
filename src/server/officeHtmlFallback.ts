import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { decodeTextBuffer } from './fileInspect.js';
import { getOfficeDocKind } from './officeConverter.js';

const MAX_OFFICE_ZIP_BYTES = 50 * 1024 * 1024;
const MAX_XLSX_ROWS = 500;
const MAX_XLSX_COLS = 80;
const MAX_XLSX_SHEETS = 20;

const MEDIA_MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.emf': 'image/emf',
  '.wmf': 'image/wmf',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
};

interface RawZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function escHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

function normalizeZipPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

function resolveRelTarget(baseDir: string, target: string): string {
  const cleanTarget = target.replace(/\\/g, '/');
  if (cleanTarget.startsWith('/')) {
    return cleanTarget.replace(/^\/+/, '');
  }
  const parts = [...baseDir.split('/').filter(Boolean), ...cleanTarget.split('/').filter(Boolean)];
  const out: string[] = [];
  for (const seg of parts) {
    if (seg === '.') continue;
    if (seg === '..') {
      out.pop();
    } else {
      out.push(seg);
    }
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

    map.set(name, {
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return map;
}

function readZipEntryBuffer(zipBuf: Buffer, entry: RawZipEntry | undefined): Buffer | null {
  if (!entry) return null;
  try {
    const off = entry.localHeaderOffset;
    if (off + 30 > zipBuf.length || zipBuf.readUInt32LE(off) !== 0x04034b50) return null;
    const nameLen = zipBuf.readUInt16LE(off + 26);
    const extraLen = zipBuf.readUInt16LE(off + 28);
    const dataStart = off + 30 + nameLen + extraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > zipBuf.length) return null;
    const compressed = zipBuf.subarray(dataStart, dataEnd);
    if (entry.method === 0) return compressed;
    if (entry.method === 8) return zlib.inflateRawSync(compressed);
    return null;
  } catch {
    return null;
  }
}

function readZipText(zipBuf: Buffer, entries: Map<string, RawZipEntry>, entryPath: string): string | null {
  const key = normalizeZipPath(entryPath);
  const entry = entries.get(key);
  const raw = readZipEntryBuffer(zipBuf, entry);
  return raw ? raw.toString('utf8') : null;
}

function parseRelsXml(xml: string | null): Map<string, { target: string; type: string }> {
  const map = new Map<string, { target: string; type: string }>();
  if (!xml) return map;
  for (const m of xml.matchAll(/<Relationship\b([^>]+)\/?>/g)) {
    const attrs = m[1];
    const id = attrs.match(/\bId="([^"]+)"/)?.[1];
    const target = attrs.match(/\bTarget="([^"]+)"/)?.[1];
    const type = attrs.match(/\bType="([^"]+)"/)?.[1] || '';
    if (id && target) {
      map.set(id, { target: decodeXmlEntities(target), type });
    }
  }
  return map;
}

function getAttr(tagAttrs: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}="([^"]*)"`);
  return tagAttrs.match(re)?.[1];
}

function extractColorFromBlock(block: string, themeColors: Map<string, string>): string | undefined {
  const srgb = block.match(/<a:srgbClr\b[^>]*\bval="([0-9A-Fa-f]{6})"/);
  if (srgb) return `#${srgb[1]}`;
  const scheme = block.match(/<a:schemeClr\b[^>]*\bval="([^"]+)"/);
  if (scheme) {
    const mapped = themeColors.get(scheme[1]);
    if (mapped) return mapped;
  }
  return undefined;
}

function parsePptxThemeColors(themeXml: string | null): Map<string, string> {
  const colors = new Map<string, string>([
    ['dk1', '#111827'],
    ['tx1', '#111827'],
    ['lt1', '#ffffff'],
    ['bg1', '#ffffff'],
    ['dk2', '#374151'],
    ['tx2', '#374151'],
    ['lt2', '#f3f4f6'],
    ['bg2', '#f3f4f6'],
    ['accent1', '#2563eb'],
    ['accent2', '#ea580c'],
    ['accent3', '#64748b'],
    ['accent4', '#eab308'],
    ['accent5', '#0ea5e9'],
    ['accent6', '#16a34a'],
  ]);
  if (!themeXml) return colors;
  const schemeBlock = themeXml.match(/<a:clrScheme\b[\s\S]*?<\/a:clrScheme>/)?.[0];
  if (!schemeBlock) return colors;

  const keys = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
  for (const k of keys) {
    const seg = schemeBlock.match(new RegExp(`<a:${k}\\b[^>]*>([\\s\\S]*?)<\\/a:${k}>`))?.[1];
    if (!seg) continue;
    const srgb = seg.match(/<a:srgbClr\b[^>]*\bval="([0-9A-Fa-f]{6})"/);
    const sys = seg.match(/<a:sysClr\b[^>]*\blastClr="([0-9A-Fa-f]{6})"/);
    const val = srgb?.[1] || sys?.[1];
    if (val) colors.set(k, `#${val}`);
  }
  colors.set('tx1', colors.get('dk1') || '#111827');
  colors.set('bg1', colors.get('lt1') || '#ffffff');
  colors.set('tx2', colors.get('dk2') || '#374151');
  colors.set('bg2', colors.get('lt2') || '#f3f4f6');
  return colors;
}

function buildMediaUrl(zipEntryPath: string): string {
  return './media/' + normalizeZipPath(zipEntryPath).split('/').map(encodeURIComponent).join('/');
}

interface SlideElementHtml {
  positioned: boolean;
  html: string;
}

function renderPptxParagraphs(
  txBodyXml: string,
  themeColors: Map<string, string>,
  defaultFontPx: number,
  scaleFactor: number,
): string {
  const parts: string[] = [];
  for (const pMatch of txBodyXml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)) {
    const pXml = pMatch[1];
    const pPr = pXml.match(/<a:pPr\b([^>]*)>([\s\S]*?)<\/a:pPr>/) || pXml.match(/<a:pPr\b([^>]*)\/>/);
    const pAttrs = pPr?.[1] || '';
    const pInner = pPr?.[2] || '';
    const algn = getAttr(pAttrs, 'algn');
    const lvl = Number(getAttr(pAttrs, 'lvl') || 0);
    const textAlign = algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : algn === 'just' ? 'justify' : 'left';
    const hasBullet =
      (/<a:buChar\b/.test(pInner) || /<a:buAutoNum\b/.test(pInner)) && !/<a:buNone\b/.test(pInner);
    const bulletChar = pInner.match(/<a:buChar\b[^>]*\bchar="([^"]+)"/)?.[1] || '•';

    const runs: string[] = [];
    for (const rMatch of pXml.matchAll(/<a:r\b[^>]*>([\s\S]*?)<\/a:r>|<a:br\b[^>]*\/>/g)) {
      const full = rMatch[0];
      if (full.startsWith('<a:br')) {
        runs.push('<br/>');
        continue;
      }
      const rXml = rMatch[1];
      const tText = Array.from(rXml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g))
        .map((m) => decodeXmlEntities(m[1]))
        .join('');
      if (!tText) continue;

      const rPr = rXml.match(/<a:rPr\b([^>]*)>([\s\S]*?)<\/a:rPr>/) || rXml.match(/<a:rPr\b([^>]*)\/>/);
      const rAttrs = rPr?.[1] || '';
      const rInner = rPr?.[2] || '';
      const szRaw = getAttr(rAttrs, 'sz');
      const fontPt = szRaw ? Number(szRaw) / 100 : undefined;
      const fontPx = fontPt ? Math.max(10, Math.round(fontPt * 1.333 * scaleFactor)) : defaultFontPx;
      const bold = getAttr(rAttrs, 'b') === '1';
      const italic = getAttr(rAttrs, 'i') === '1';
      const underline = getAttr(rAttrs, 'u') && getAttr(rAttrs, 'u') !== 'none';
      const color = rInner ? extractColorFromBlock(rInner, themeColors) : undefined;

      const styles = [`font-size:${fontPx}px`];
      if (bold) styles.push('font-weight:700');
      if (italic) styles.push('font-style:italic');
      if (underline) styles.push('text-decoration:underline');
      if (color) styles.push(`color:${color}`);
      runs.push(`<span style="${styles.join(';')}">${escHtml(tText)}</span>`);
    }

    if (runs.length === 0) continue;
    const indentPx = Math.max(0, lvl) * 18;
    const bulletHtml = hasBullet ? `<span class="ppt-bullet">${escHtml(decodeXmlEntities(bulletChar))}</span>` : '';
    parts.push(
      `<p class="ppt-p" style="text-align:${textAlign};padding-left:${indentPx}px">${bulletHtml}${runs.join('')}</p>`,
    );
  }
  return parts.join('');
}

function renderPptxTable(tblXml: string, themeColors: Map<string, string>, scaleFactor: number): string {
  const rows: string[] = [];
  for (const trMatch of tblXml.matchAll(/<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g)) {
    const cells: string[] = [];
    for (const tcMatch of trMatch[1].matchAll(/<a:tc\b([^>]*)>([\s\S]*?)<\/a:tc>/g)) {
      const attrs = tcMatch[1];
      const inner = tcMatch[2];
      if (getAttr(attrs, 'hMerge') === '1' || getAttr(attrs, 'vMerge') === '1') continue;
      const colSpan = Number(getAttr(attrs, 'gridSpan') || 1);
      const rowSpan = Number(getAttr(attrs, 'rowSpan') || 1);
      const tcPr = inner.match(/<a:tcPr\b[^>]*>([\s\S]*?)<\/a:tcPr>/)?.[1] || '';
      const bg = extractColorFromBlock(tcPr, themeColors);
      const textHtml = renderPptxParagraphs(inner, themeColors, Math.max(11, Math.round(13 * scaleFactor)), scaleFactor);
      const spanAttrs =
        (colSpan > 1 ? ` colspan="${colSpan}"` : '') + (rowSpan > 1 ? ` rowspan="${rowSpan}"` : '');
      const style = bg ? ` style="background:${bg}"` : '';
      cells.push(`<td${spanAttrs}${style}>${textHtml || '&nbsp;'}</td>`);
    }
    if (cells.length > 0) rows.push(`<tr>${cells.join('')}</tr>`);
  }
  return rows.length > 0 ? `<table class="ppt-table">${rows.join('')}</table>` : '';
}

function renderPptxHtml(fileName: string, zipBuf: Buffer, entries: Map<string, RawZipEntry>): string {
  const presXml = readZipText(zipBuf, entries, 'ppt/presentation.xml');
  const presRels = parseRelsXml(readZipText(zipBuf, entries, 'ppt/_rels/presentation.xml.rels'));
  const themeColors = parsePptxThemeColors(readZipText(zipBuf, entries, 'ppt/theme/theme1.xml'));

  let slideCx = 9144000;
  let slideCy = 5143500;
  const szMatch = presXml?.match(/<p:sldSz\b([^>]+)\/?>/);
  if (szMatch) {
    const cx = Number(getAttr(szMatch[1], 'cx'));
    const cy = Number(getAttr(szMatch[1], 'cy'));
    if (cx > 0 && cy > 0) {
      slideCx = cx;
      slideCy = cy;
    }
  }

  const virtualW = 960;
  const virtualH = Math.max(360, Math.round((virtualW * slideCy) / slideCx));
  // Standard PowerPoint 96 DPI width: 914400 EMU = 1 inch = 96 CSS px
  const nominalPxW = slideCx / 9525;
  const scaleFactor = nominalPxW > 0 ? virtualW / nominalPxW : 1;

  // Ordered slide paths
  const slidePaths: string[] = [];
  if (presXml) {
    for (const m of presXml.matchAll(/<p:sldId\b([^>]+)\/?>/g)) {
      const rId = getAttr(m[1], 'r:id');
      const rel = rId ? presRels.get(rId) : undefined;
      if (rel) {
        slidePaths.push(resolveRelTarget('ppt', rel.target));
      }
    }
  }
  if (slidePaths.length === 0) {
    for (const key of entries.keys()) {
      if (/^ppt\/slides\/slide\d+\.xml$/i.test(key)) slidePaths.push(key);
    }
    slidePaths.sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      return na - nb;
    });
  }

  const renderedSlides: Array<{ index: number; html: string; notes: string }> = [];

  for (let i = 0; i < slidePaths.length; i++) {
    const slidePath = slidePaths[i];
    const slideXml = readZipText(zipBuf, entries, slidePath);
    if (!slideXml) continue;

    const slideDir = path.posix.dirname(slidePath);
    const slideBase = path.posix.basename(slidePath);
    const slideRels = parseRelsXml(readZipText(zipBuf, entries, `${slideDir}/_rels/${slideBase}.rels`));

    // Background color
    const bgBlock = slideXml.match(/<p:bg\b[^>]*>([\s\S]*?)<\/p:bg>/)?.[1] || '';
    const bgColor = extractColorFromBlock(bgBlock, themeColors) || '#ffffff';

    const elements: SlideElementHtml[] = [];
    const spTree = slideXml.match(/<p:spTree\b[^>]*>([\s\S]*?)<\/p:spTree>/)?.[1] || slideXml;

    // 1. Shapes & text boxes (<p:sp>)
    for (const spMatch of spTree.matchAll(/<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/g)) {
      const spXml = spMatch[1];
      const phType = spXml.match(/<p:ph\b[^>]*\btype="([^"]+)"/)?.[1] || '';
      const isTitle = phType === 'title' || phType === 'ctrTitle';
      const defaultFontPx = isTitle ? Math.round(34 * scaleFactor) : Math.round(18 * scaleFactor);

      const xfrm = spXml.match(/<a:xfrm\b[^>]*>([\s\S]*?)<\/a:xfrm>/)?.[1];
      const off = xfrm?.match(/<a:off\b([^>]+)\/?>/);
      const ext = xfrm?.match(/<a:ext\b([^>]+)\/?>/);
      const x = off ? Number(getAttr(off[1], 'x')) : NaN;
      const y = off ? Number(getAttr(off[1], 'y')) : NaN;
      const cx = ext ? Number(getAttr(ext[1], 'cx')) : NaN;
      const cy = ext ? Number(getAttr(ext[1], 'cy')) : NaN;

      const spPr = spXml.match(/<p:spPr\b[^>]*>([\s\S]*?)<\/p:spPr>/)?.[1] || '';
      const fillMatch = spPr.match(/<a:solidFill\b[^>]*>([\s\S]*?)<\/a:solidFill>/)?.[1];
      const fillColor = fillMatch ? extractColorFromBlock(fillMatch, themeColors) : undefined;
      const lnMatch = spPr.match(/<a:ln\b[^>]*>([\s\S]*?)<\/a:ln>/)?.[1];
      const borderColor = lnMatch ? extractColorFromBlock(lnMatch, themeColors) : undefined;

      const txBody = spXml.match(/<p:txBody\b[^>]*>([\s\S]*?)<\/p:txBody>/)?.[1] || '';
      const contentHtml = txBody ? renderPptxParagraphs(txBody, themeColors, defaultFontPx, scaleFactor) : '';

      if (!contentHtml && !fillColor) continue;

      const styles: string[] = [];
      if (fillColor) styles.push(`background:${fillColor}`);
      if (borderColor) styles.push(`border:1px solid ${borderColor}`);
      if (isTitle) styles.push('font-weight:700');

      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(cx) && Number.isFinite(cy) && cx > 0 && cy > 0) {
        const leftPct = ((x / slideCx) * 100).toFixed(3);
        const topPct = ((y / slideCy) * 100).toFixed(3);
        const wPct = ((cx / slideCx) * 100).toFixed(3);
        const hPct = ((cy / slideCy) * 100).toFixed(3);
        styles.push(`left:${leftPct}%`, `top:${topPct}%`, `width:${wPct}%`, `min-height:${hPct}%`);
        elements.push({
          positioned: true,
          html: `<div class="ppt-box" style="${styles.join(';')}">${contentHtml}</div>`,
        });
      } else if (contentHtml) {
        elements.push({
          positioned: false,
          html: `<div class="ppt-flow-box${isTitle ? ' is-title' : ''}" style="${styles.join(';')}">${contentHtml}</div>`,
        });
      }
    }

    // 2. Embedded pictures (<p:pic>)
    for (const picMatch of spTree.matchAll(/<p:pic\b[^>]*>([\s\S]*?)<\/p:pic>/g)) {
      const picXml = picMatch[1];
      const rId = picXml.match(/<a:blip\b[^>]*\br:embed="([^"]+)"/)?.[1];
      const rel = rId ? slideRels.get(rId) : undefined;
      if (!rel) continue;
      const mediaEntry = resolveRelTarget(slideDir, rel.target);
      if (!entries.has(mediaEntry)) continue;

      const xfrm = picXml.match(/<a:xfrm\b[^>]*>([\s\S]*?)<\/a:xfrm>/)?.[1];
      const off = xfrm?.match(/<a:off\b([^>]+)\/?>/);
      const ext = xfrm?.match(/<a:ext\b([^>]+)\/?>/);
      const x = off ? Number(getAttr(off[1], 'x')) : NaN;
      const y = off ? Number(getAttr(off[1], 'y')) : NaN;
      const cx = ext ? Number(getAttr(ext[1], 'cx')) : NaN;
      const cy = ext ? Number(getAttr(ext[1], 'cy')) : NaN;
      const src = buildMediaUrl(mediaEntry);

      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(cx) && Number.isFinite(cy) && cx > 0 && cy > 0) {
        const leftPct = ((x / slideCx) * 100).toFixed(3);
        const topPct = ((y / slideCy) * 100).toFixed(3);
        const wPct = ((cx / slideCx) * 100).toFixed(3);
        const hPct = ((cy / slideCy) * 100).toFixed(3);
        elements.push({
          positioned: true,
          html: `<img class="ppt-img" src="${src}" style="left:${leftPct}%;top:${topPct}%;width:${wPct}%;height:${hPct}%" alt="" />`,
        });
      } else {
        elements.push({
          positioned: false,
          html: `<div class="ppt-flow-img"><img src="${src}" alt="" /></div>`,
        });
      }
    }

    // 3. Graphic frames (tables)
    for (const gfMatch of spTree.matchAll(/<p:graphicFrame\b[^>]*>([\s\S]*?)<\/p:graphicFrame>/g)) {
      const gfXml = gfMatch[1];
      const tblXml = gfXml.match(/<a:tbl\b[^>]*>([\s\S]*?)<\/a:tbl>/)?.[0];
      if (!tblXml) continue;
      const tableHtml = renderPptxTable(tblXml, themeColors, scaleFactor);
      if (!tableHtml) continue;

      const xfrm = gfXml.match(/<p:xfrm\b[^>]*>([\s\S]*?)<\/p:xfrm>/)?.[1];
      const off = xfrm?.match(/<a:off\b([^>]+)\/?>/);
      const ext = xfrm?.match(/<a:ext\b([^>]+)\/?>/);
      const x = off ? Number(getAttr(off[1], 'x')) : NaN;
      const y = off ? Number(getAttr(off[1], 'y')) : NaN;
      const cx = ext ? Number(getAttr(ext[1], 'cx')) : NaN;
      const cy = ext ? Number(getAttr(ext[1], 'cy')) : NaN;

      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(cx) && Number.isFinite(cy) && cx > 0 && cy > 0) {
        const leftPct = ((x / slideCx) * 100).toFixed(3);
        const topPct = ((y / slideCy) * 100).toFixed(3);
        const wPct = ((cx / slideCx) * 100).toFixed(3);
        elements.push({
          positioned: true,
          html: `<div class="ppt-box ppt-table-wrap" style="left:${leftPct}%;top:${topPct}%;width:${wPct}%">${tableHtml}</div>`,
        });
      } else {
        elements.push({
          positioned: false,
          html: `<div class="ppt-flow-box">${tableHtml}</div>`,
        });
      }
    }

    // Speaker notes
    let notesText = '';
    for (const rel of slideRels.values()) {
      if (rel.type.includes('notesSlide')) {
        const notesPath = resolveRelTarget(slideDir, rel.target);
        const notesXml = readZipText(zipBuf, entries, notesPath);
        if (notesXml) {
          notesText = Array.from(notesXml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g))
            .map((m) => decodeXmlEntities(m[1]).trim())
            .filter(Boolean)
            .join('\n');
        }
        break;
      }
    }

    const positionedHtml = elements.filter((e) => e.positioned).map((e) => e.html).join('');
    const flowHtml = elements.filter((e) => !e.positioned).map((e) => e.html).join('');

    renderedSlides.push({
      index: i + 1,
      notes: notesText,
      html: `
        <section class="slide-item" data-slide="${i + 1}">
          <div class="slide-shell" data-vw="${virtualW}" data-vh="${virtualH}">
            <div class="slide-canvas" style="width:${virtualW}px;height:${virtualH}px;background:${bgColor}">
              ${positionedHtml}
              ${flowHtml ? `<div class="ppt-flow-layer">${flowHtml}</div>` : ''}
            </div>
          </div>
          <div class="slide-footer">
            <span>第 ${i + 1} / ${slidePaths.length} 页</span>
            ${notesText ? `<span class="notes-badge">含演讲者备注</span>` : ''}
          </div>
          ${notesText ? `<div class="slide-notes">${escHtml(notesText)}</div>` : ''}
        </section>`,
    });
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(fileName)} · PPT 预览</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f3f4f6;
      --bar: #ffffff;
      --fg: #181a1f;
      --muted: #6b7280;
      --border: #e5e7eb;
      --accent: #2563eb;
      --btn-bg: #f3f4f6;
      --btn-hover: #e5e7eb;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #11141a;
        --bar: #1a1e26;
        --fg: #eef1f7;
        --muted: #9ca3af;
        --border: #2a303d;
        --accent: #60a5fa;
        --btn-bg: #252a35;
        --btn-hover: #303746;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--fg);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    }
    .topbar {
      position: sticky;
      top: 0;
      z-index: 50;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 16px;
      background: var(--bar);
      border-bottom: 1px solid var(--border);
      flex-wrap: wrap;
    }
    .title {
      font-size: 13.5px;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .pill-tag {
      font-size: 11px;
      font-weight: 500;
      padding: 2px 8px;
      border-radius: 999px;
      background: rgba(37, 99, 235, 0.12);
      color: var(--accent);
      white-space: nowrap;
    }
    .controls { display: flex; align-items: center; gap: 6px; }
    .btn {
      border: 1px solid var(--border);
      background: var(--btn-bg);
      color: var(--fg);
      border-radius: 8px;
      padding: 5px 10px;
      font-size: 12.5px;
      cursor: pointer;
    }
    .btn:hover { background: var(--btn-hover); }
    .btn.active { border-color: var(--accent); color: var(--accent); }
    .counter { font-size: 12.5px; color: var(--muted); min-width: 58px; text-align: center; }
    .stage {
      max-width: 1020px;
      margin: 0 auto;
      padding: 20px 18px 40px;
      display: flex;
      flex-direction: column;
      gap: 24px;
    }
    .stage.single-mode .slide-item { display: none; }
    .stage.single-mode .slide-item.active { display: block; }
    .slide-shell {
      position: relative;
      width: 100%;
      overflow: hidden;
      border-radius: 12px;
      border: 1px solid var(--border);
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.1);
      background: #ffffff;
    }
    .slide-canvas {
      position: absolute;
      top: 0;
      left: 0;
      transform-origin: top left;
      overflow: hidden;
      color: #111827;
    }
    .ppt-box {
      position: absolute;
      padding: 4px 8px;
      overflow-wrap: break-word;
      word-break: break-word;
    }
    .ppt-img {
      position: absolute;
      object-fit: contain;
    }
    .ppt-flow-layer {
      position: relative;
      padding: 36px 44px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .ppt-flow-box.is-title { margin-bottom: 6px; }
    .ppt-flow-img img { max-width: 100%; max-height: 280px; object-fit: contain; }
    .ppt-p { margin: 0 0 6px; line-height: 1.38; }
    .ppt-p:last-child { margin-bottom: 0; }
    .ppt-bullet { margin-right: 6px; opacity: 0.78; }
    .ppt-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
      background: rgba(255, 255, 255, 0.94);
    }
    .ppt-table td {
      border: 1px solid #cbd5e1;
      padding: 5px 8px;
      vertical-align: top;
    }
    .slide-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 8px;
      font-size: 12px;
      color: var(--muted);
      padding: 0 4px;
    }
    .notes-badge {
      font-size: 11px;
      padding: 1px 7px;
      border-radius: 999px;
      border: 1px solid var(--border);
    }
    .slide-notes {
      display: none;
      margin-top: 8px;
      padding: 10px 14px;
      border-radius: 10px;
      background: var(--bar);
      border: 1px solid var(--border);
      font-size: 12.5px;
      line-height: 1.6;
      white-space: pre-wrap;
      color: var(--muted);
    }
    body.show-notes .slide-notes { display: block; }
    .empty { text-align: center; padding: 60px 20px; color: var(--muted); }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="title">
      <span>${escHtml(fileName)}</span>
      <span class="pill-tag">内置幻灯片预览 · ${renderedSlides.length} 页</span>
    </div>
    <div class="controls">
      <button class="btn" id="prevBtn">上一页</button>
      <span class="counter" id="counter">1 / ${Math.max(1, renderedSlides.length)}</span>
      <button class="btn" id="nextBtn">下一页</button>
      <button class="btn" id="modeBtn">单页模式</button>
      <button class="btn" id="notesBtn">备注</button>
    </div>
  </header>
  <main class="stage" id="stage">
    ${renderedSlides.length > 0 ? renderedSlides.map((s) => s.html).join('\n') : '<div class="empty">未在演示文稿中解析到可渲染的幻灯片内容。</div>'}
  </main>
  <script>
    const stage = document.getElementById('stage');
    const items = Array.from(document.querySelectorAll('.slide-item'));
    const counter = document.getElementById('counter');
    const modeBtn = document.getElementById('modeBtn');
    const notesBtn = document.getElementById('notesBtn');
    let cur = 0;
    let single = false;

    function fitSlides() {
      document.querySelectorAll('.slide-shell').forEach((shell) => {
        const vw = Number(shell.dataset.vw) || 960;
        const vh = Number(shell.dataset.vh) || 540;
        const w = shell.clientWidth;
        if (!w) return;
        const scale = w / vw;
        shell.style.height = Math.round(vh * scale) + 'px';
        const canvas = shell.querySelector('.slide-canvas');
        if (canvas) canvas.style.transform = 'scale(' + scale + ')';
      });
    }

    function go(idx) {
      if (!items.length) return;
      cur = Math.max(0, Math.min(items.length - 1, idx));
      items.forEach((el, i) => el.classList.toggle('active', i === cur));
      counter.textContent = (cur + 1) + ' / ' + items.length;
      fitSlides();
      if (!single) items[cur].scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    document.getElementById('prevBtn').addEventListener('click', () => go(cur - 1));
    document.getElementById('nextBtn').addEventListener('click', () => go(cur + 1));
    modeBtn.addEventListener('click', () => {
      single = !single;
      stage.classList.toggle('single-mode', single);
      modeBtn.classList.toggle('active', single);
      modeBtn.textContent = single ? '滚动浏览' : '单页模式';
      go(cur);
    });
    notesBtn.addEventListener('click', () => {
      const on = document.body.classList.toggle('show-notes');
      notesBtn.classList.toggle('active', on);
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); go(cur + 1); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(cur - 1); }
      else if (e.key === 'Home') { e.preventDefault(); go(0); }
      else if (e.key === 'End') { e.preventDefault(); go(items.length - 1); }
    });
    window.addEventListener('resize', fitSlides);
    if (items.length) items[0].classList.add('active');
    fitSlides();
  </script>
</body>
</html>`;
}

function renderDocxParagraph(
  pXml: string,
  rels: Map<string, { target: string; type: string }>,
  entries: Map<string, RawZipEntry>,
): string {
  const pStyle = pXml.match(/<w:pStyle\b[^>]*\bw:val="([^"]+)"/)?.[1] || '';
  const alignVal = pXml.match(/<w:jc\b[^>]*\bw:val="([^"]+)"/)?.[1];
  const isList = /<w:numPr\b/.test(pXml);

  const runs: string[] = [];
  for (const m of pXml.matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)) {
    const rXml = m[1];
    const rPr = rXml.match(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/)?.[1] || '';
    const bold = /<w:b\b(?![^>]*w:val="0")/.test(rPr);
    const italic = /<w:i\b(?![^>]*w:val="0")/.test(rPr);
    const underline = /<w:u\b(?![^>]*w:val="none")/.test(rPr);
    const strike = /<w:strike\b(?![^>]*w:val="0")/.test(rPr);
    const color = rPr.match(/<w:color\b[^>]*\bw:val="([0-9A-Fa-f]{6})"/)?.[1];
    const szHalfPt = Number(rPr.match(/<w:sz\b[^>]*\bw:val="(\d+)"/)?.[1] || 0);

    // Inline images inside run
    for (const blip of rXml.matchAll(/<a:blip\b[^>]*\br:embed="([^"]+)"/g)) {
      const rel = rels.get(blip[1]);
      if (rel) {
        const mediaEntry = resolveRelTarget('word', rel.target);
        if (entries.has(mediaEntry)) {
          runs.push(`<img class="doc-img" src="${buildMediaUrl(mediaEntry)}" alt="" />`);
        }
      }
    }

    const pieces: string[] = [];
    for (const part of rXml.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>|<w:br\b[^>]*\/>|<w:tab\b[^>]*\/>/g)) {
      if (part[0].startsWith('<w:br')) pieces.push('<br/>');
      else if (part[0].startsWith('<w:tab')) pieces.push('&emsp;');
      else pieces.push(escHtml(decodeXmlEntities(part[1])));
    }
    const text = pieces.join('');
    if (!text) continue;

    const styles: string[] = [];
    if (bold) styles.push('font-weight:700');
    if (italic) styles.push('font-style:italic');
    if (underline) styles.push('text-decoration:underline');
    if (strike) styles.push('text-decoration:line-through');
    if (color && color.toLowerCase() !== '000000') styles.push(`color:#${color}`);
    if (szHalfPt >= 16) styles.push(`font-size:${Math.round((szHalfPt / 2) * 1.25)}px`);
    runs.push(styles.length ? `<span style="${styles.join(';')}">${text}</span>` : text);
  }

  const inner = runs.join('');
  if (!inner.trim()) return '';

  const textAlign =
    alignVal === 'center' ? 'center' : alignVal === 'right' ? 'right' : alignVal === 'both' ? 'justify' : '';
  const alignStyle = textAlign ? ` style="text-align:${textAlign}"` : '';

  if (/^(Heading1|标题\s*1|Title)$/i.test(pStyle)) return `<h1${alignStyle}>${inner}</h1>`;
  if (/^(Heading2|标题\s*2|Subtitle)$/i.test(pStyle)) return `<h2${alignStyle}>${inner}</h2>`;
  if (/^(Heading3|标题\s*3)$/i.test(pStyle)) return `<h3${alignStyle}>${inner}</h3>`;
  if (/^(Heading4|标题\s*4)$/i.test(pStyle)) return `<h4${alignStyle}>${inner}</h4>`;
  if (isList) return `<p class="doc-li"${alignStyle}><span class="doc-dot">•</span><span>${inner}</span></p>`;
  return `<p${alignStyle}>${inner}</p>`;
}

function renderDocxTable(
  tblXml: string,
  rels: Map<string, { target: string; type: string }>,
  entries: Map<string, RawZipEntry>,
): string {
  const rows: string[] = [];
  for (const trMatch of tblXml.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)) {
    const cells: string[] = [];
    for (const tcMatch of trMatch[1].matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)) {
      const tcXml = tcMatch[1];
      const gridSpan = Number(tcXml.match(/<w:gridSpan\b[^>]*\bw:val="(\d+)"/)?.[1] || 1);
      const paras = Array.from(tcXml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g))
        .map((m) => renderDocxParagraph(m[1], rels, entries))
        .filter(Boolean)
        .join('');
      const spanAttr = gridSpan > 1 ? ` colspan="${gridSpan}"` : '';
      cells.push(`<td${spanAttr}>${paras || '&nbsp;'}</td>`);
    }
    if (cells.length) rows.push(`<tr>${cells.join('')}</tr>`);
  }
  return rows.length ? `<table class="doc-table">${rows.join('')}</table>` : '';
}

function renderDocxHtml(fileName: string, zipBuf: Buffer, entries: Map<string, RawZipEntry>): string {
  const docXml = readZipText(zipBuf, entries, 'word/document.xml') || '';
  const rels = parseRelsXml(readZipText(zipBuf, entries, 'word/_rels/document.xml.rels'));
  const bodyXml = docXml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/)?.[1] || docXml;

  // Walk top-level paragraphs and tables in document order
  const blocks: string[] = [];
  let cursor = 0;
  while (cursor < bodyXml.length) {
    const nextP = bodyXml.indexOf('<w:p', cursor);
    const nextT = bodyXml.indexOf('<w:tbl', cursor);
    if (nextP === -1 && nextT === -1) break;

    const pickTable = nextT !== -1 && (nextP === -1 || nextT < nextP);
    if (pickTable) {
      const endT = bodyXml.indexOf('</w:tbl>', nextT);
      if (endT === -1) break;
      const tblChunk = bodyXml.slice(nextT, endT + 8);
      const html = renderDocxTable(tblChunk, rels, entries);
      if (html) blocks.push(html);
      cursor = endT + 8;
    } else {
      // Ensure tag boundary (<w:p> or <w:p ...>, not <w:pPr> or <w:pStyle>)
      const ch = bodyXml[nextP + 4];
      if (ch !== '>' && ch !== ' ' && ch !== '/') {
        cursor = nextP + 4;
        continue;
      }
      const closeSelf = bodyXml.indexOf('/>', nextP);
      const openEnd = bodyXml.indexOf('>', nextP);
      if (closeSelf !== -1 && closeSelf < openEnd) {
        cursor = closeSelf + 2;
        continue;
      }
      const endP = bodyXml.indexOf('</w:p>', openEnd);
      if (endP === -1) break;
      const pChunk = bodyXml.slice(openEnd + 1, endP);
      const html = renderDocxParagraph(pChunk, rels, entries);
      if (html) blocks.push(html);
      cursor = endP + 6;
    }
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(fileName)} · Word 预览</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f3f4f6;
      --paper: #ffffff;
      --fg: #181a1f;
      --muted: #6b7280;
      --border: #e5e7eb;
      --accent: #2563eb;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #11141a;
        --paper: #1a1e26;
        --fg: #eef1f7;
        --muted: #9ca3af;
        --border: #2a303d;
        --accent: #60a5fa;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--fg);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    }
    .topbar {
      position: sticky;
      top: 0;
      z-index: 20;
      background: var(--paper);
      border-bottom: 1px solid var(--border);
      padding: 10px 18px;
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 13.5px;
      font-weight: 600;
    }
    .tag {
      font-size: 11px;
      font-weight: 500;
      padding: 2px 8px;
      border-radius: 999px;
      background: rgba(37, 99, 235, 0.12);
      color: var(--accent);
    }
    .paper {
      max-width: 820px;
      margin: 22px auto 44px;
      background: var(--paper);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 36px 44px;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.06);
      line-height: 1.72;
      font-size: 14.5px;
    }
    h1 { font-size: 24px; margin: 0 0 16px; line-height: 1.35; }
    h2 { font-size: 19px; margin: 24px 0 10px; line-height: 1.4; }
    h3 { font-size: 16px; margin: 18px 0 8px; }
    h4 { font-size: 14.5px; margin: 14px 0 6px; }
    p { margin: 0 0 10px; }
    .doc-li { display: flex; gap: 8px; padding-left: 12px; }
    .doc-dot { color: var(--muted); }
    .doc-img { max-width: 100%; height: auto; border-radius: 6px; margin: 10px 0; display: block; }
    .doc-table { width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13.5px; }
    .doc-table td { border: 1px solid var(--border); padding: 7px 10px; vertical-align: top; }
    .doc-table tr:first-child td { font-weight: 600; background: rgba(127, 127, 127, 0.08); }
    .doc-table p { margin: 0 0 4px; }
    .doc-table p:last-child { margin: 0; }
    @media (max-width: 640px) { .paper { margin: 12px; padding: 20px; } }
  </style>
</head>
<body>
  <header class="topbar">
    <span>${escHtml(fileName)}</span>
    <span class="tag">内置文档预览</span>
  </header>
  <article class="paper">
    ${blocks.length ? blocks.join('\n') : '<p style="color:var(--muted)">未解析到可显示的文档正文内容。</p>'}
  </article>
</body>
</html>`;
}

function colLettersToIndex(letters: string): number {
  let num = 0;
  for (let i = 0; i < letters.length; i++) {
    num = num * 26 + (letters.charCodeAt(i) - 64);
  }
  return num - 1;
}

function indexToColLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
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

function renderXlsxHtml(fileName: string, zipBuf: Buffer, entries: Map<string, RawZipEntry>): string {
  const wbXml = readZipText(zipBuf, entries, 'xl/workbook.xml') || '';
  const wbRels = parseRelsXml(readZipText(zipBuf, entries, 'xl/_rels/workbook.xml.rels'));
  const sharedStrings = parseSharedStrings(readZipText(zipBuf, entries, 'xl/sharedStrings.xml'));

  const sheetSpecs: Array<{ name: string; path: string }> = [];
  for (const m of wbXml.matchAll(/<sheet\b([^>]+)\/?>/g)) {
    const name = decodeXmlEntities(getAttr(m[1], 'name') || `Sheet ${sheetSpecs.length + 1}`);
    const rId = getAttr(m[1], 'r:id');
    const rel = rId ? wbRels.get(rId) : undefined;
    if (rel) {
      sheetSpecs.push({ name, path: resolveRelTarget('xl', rel.target) });
    }
    if (sheetSpecs.length >= MAX_XLSX_SHEETS) break;
  }

  const sheetViews: Array<{ name: string; rowsCount: number; colsCount: number; truncated: boolean; tableHtml: string }> = [];

  for (const spec of sheetSpecs) {
    const sheetXml = readZipText(zipBuf, entries, spec.path);
    if (!sheetXml) continue;

    // Parse merged cell ranges
    const mergeMaster = new Map<string, { rowspan: number; colspan: number }>();
    const mergeCovered = new Set<string>();
    for (const mm of sheetXml.matchAll(/<mergeCell\b[^>]*\bref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)) {
      const c1 = colLettersToIndex(mm[1]);
      const r1 = Number(mm[2]) - 1;
      const c2 = colLettersToIndex(mm[3]);
      const r2 = Number(mm[4]) - 1;
      if (r1 >= MAX_XLSX_ROWS || c1 >= MAX_XLSX_COLS) continue;
      const effR2 = Math.min(r2, MAX_XLSX_ROWS - 1);
      const effC2 = Math.min(c2, MAX_XLSX_COLS - 1);
      mergeMaster.set(`${r1},${c1}`, { rowspan: effR2 - r1 + 1, colspan: effC2 - c1 + 1 });
      for (let r = r1; r <= effR2; r++) {
        for (let c = c1; c <= effC2; c++) {
          if (r !== r1 || c !== c1) mergeCovered.add(`${r},${c}`);
        }
      }
    }

    const grid = new Map<number, Map<number, string>>();
    let maxRow = -1;
    let maxCol = -1;
    let truncated = false;

    for (const rowMatch of sheetXml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const rAttr = Number(getAttr(rowMatch[1], 'r'));
      const rowIdx = Number.isFinite(rAttr) && rAttr > 0 ? rAttr - 1 : maxRow + 1;
      if (rowIdx >= MAX_XLSX_ROWS) {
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
        if (colIdx >= MAX_XLSX_COLS) {
          truncated = true;
          continue;
        }

        const type = getAttr(attrs, 't') || '';
        let val = '';
        if (type === 's') {
          const idx = Number(inner.match(/<v>(\d+)<\/v>/)?.[1]);
          val = Number.isFinite(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : '';
        } else if (type === 'inlineStr') {
          val = Array.from(inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g))
            .map((m) => decodeXmlEntities(m[1]))
            .join('');
        } else if (type === 'b') {
          val = inner.includes('<v>1</v>') ? 'TRUE' : 'FALSE';
        } else {
          const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
          val = v !== undefined ? decodeXmlEntities(v) : '';
        }

        if (val !== '') {
          let rowMap = grid.get(rowIdx);
          if (!rowMap) {
            rowMap = new Map();
            grid.set(rowIdx, rowMap);
          }
          rowMap.set(colIdx, val);
          if (rowIdx > maxRow) maxRow = rowIdx;
          if (colIdx > maxCol) maxCol = colIdx;
        }
      }
    }

    const rowsCount = maxRow + 1;
    const colsCount = maxCol + 1;

    if (rowsCount <= 0 || colsCount <= 0) {
      sheetViews.push({
        name: spec.name,
        rowsCount: 0,
        colsCount: 0,
        truncated: false,
        tableHtml: '<div class="empty-sheet">当前工作表为空</div>',
      });
      continue;
    }

    const headCols = ['<th class="rn-col"></th>'];
    for (let c = 0; c < colsCount; c++) {
      headCols.push(`<th>${indexToColLetters(c)}</th>`);
    }

    const bodyRows: string[] = [];
    for (let r = 0; r < rowsCount; r++) {
      const rowMap = grid.get(r);
      const tds: string[] = [`<td class="rn-col">${r + 1}</td>`];
      for (let c = 0; c < colsCount; c++) {
        const key = `${r},${c}`;
        if (mergeCovered.has(key)) continue;
        const merge = mergeMaster.get(key);
        const spanAttr =
          (merge && merge.colspan > 1 ? ` colspan="${merge.colspan}"` : '') +
          (merge && merge.rowspan > 1 ? ` rowspan="${merge.rowspan}"` : '');
        const text = rowMap?.get(c) ?? '';
        const isNum = text !== '' && /^-?\d+(\.\d+)?%?$/.test(text.trim());
        tds.push(`<td${spanAttr}${isNum ? ' class="num"' : ''}>${escHtml(text)}</td>`);
      }
      bodyRows.push(`<tr>${tds.join('')}</tr>`);
    }

    sheetViews.push({
      name: spec.name,
      rowsCount,
      colsCount,
      truncated,
      tableHtml: `<table class="xl-table"><thead><tr>${headCols.join('')}</tr></thead><tbody>${bodyRows.join('')}</tbody></table>`,
    });
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(fileName)} · 表格预览</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #ffffff;
      --bar: #f8f9fb;
      --fg: #181a1f;
      --muted: #6b7280;
      --border: #e5e7eb;
      --hdr: #f3f4f6;
      --accent: #16a34a;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #14171e;
        --bar: #1a1e26;
        --fg: #eef1f7;
        --muted: #9ca3af;
        --border: #2a303d;
        --hdr: #202531;
        --accent: #4ade80;
      }
    }
    * { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; background: var(--bg); color: var(--fg); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif; }
    body { display: flex; flex-direction: column; }
    .topbar {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 9px 14px; background: var(--bar); border-bottom: 1px solid var(--border); flex-shrink: 0;
    }
    .title { font-size: 13.5px; font-weight: 600; display: flex; align-items: center; gap: 8px; }
    .tag { font-size: 11px; font-weight: 500; padding: 2px 8px; border-radius: 999px; background: rgba(22, 163, 74, 0.14); color: var(--accent); }
    .search {
      border: 1px solid var(--border); background: var(--bg); color: var(--fg);
      border-radius: 8px; padding: 4px 10px; font-size: 12.5px; width: 200px; outline: none;
    }
    .sheet-wrap { flex: 1; overflow: auto; display: none; }
    .sheet-wrap.active { display: block; }
    .xl-table { border-collapse: separate; border-spacing: 0; font-size: 12.5px; width: max-content; min-width: 100%; }
    .xl-table th, .xl-table td {
      border-right: 1px solid var(--border); border-bottom: 1px solid var(--border);
      padding: 5px 10px; max-width: 340px; white-space: pre-wrap; word-break: break-word;
    }
    .xl-table thead th {
      position: sticky; top: 0; z-index: 5; background: var(--hdr); color: var(--muted);
      font-weight: 600; text-align: center;
    }
    .xl-table .rn-col {
      position: sticky; left: 0; z-index: 4; background: var(--hdr); color: var(--muted);
      text-align: center; min-width: 40px; font-size: 11.5px;
    }
    .xl-table thead th.rn-col { z-index: 6; }
    .xl-table td.num { text-align: right; font-variant-numeric: tabular-nums; }
    .xl-table tr.hidden-row { display: none; }
    .tabs {
      display: flex; align-items: center; gap: 4px; padding: 6px 10px;
      background: var(--bar); border-top: 1px solid var(--border); overflow-x: auto; flex-shrink: 0;
    }
    .tab {
      border: 1px solid transparent; background: transparent; color: var(--muted);
      padding: 5px 12px; border-radius: 8px; font-size: 12.5px; cursor: pointer; white-space: nowrap;
    }
    .tab:hover { background: var(--hdr); color: var(--fg); }
    .tab.active { background: var(--bg); border-color: var(--border); color: var(--fg); font-weight: 600; }
    .empty-sheet { padding: 48px; text-align: center; color: var(--muted); font-size: 13px; }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="title">
      <span>${escHtml(fileName)}</span>
      <span class="tag">内置表格预览 · ${sheetViews.length} 个工作表</span>
    </div>
    <input id="filter" class="search" type="search" placeholder="筛选行内容…" />
  </header>
  ${sheetViews
    .map(
      (sv, idx) =>
        `<section class="sheet-wrap${idx === 0 ? ' active' : ''}" data-sheet="${idx}">${sv.tableHtml}</section>`,
    )
    .join('\n')}
  <footer class="tabs">
    ${sheetViews
      .map(
        (sv, idx) =>
          `<button class="tab${idx === 0 ? ' active' : ''}" data-tab="${idx}">${escHtml(sv.name)}</button>`,
      )
      .join('')}
  </footer>
  <script>
    const wraps = Array.from(document.querySelectorAll('.sheet-wrap'));
    const tabs = Array.from(document.querySelectorAll('.tab'));
    const filter = document.getElementById('filter');
    function applyFilter() {
      const q = filter.value.trim().toLowerCase();
      const active = document.querySelector('.sheet-wrap.active');
      if (!active) return;
      active.querySelectorAll('tbody tr').forEach((tr) => {
        tr.classList.toggle('hidden-row', Boolean(q) && !tr.textContent.toLowerCase().includes(q));
      });
    }
    tabs.forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = btn.dataset.tab;
        tabs.forEach((b) => b.classList.toggle('active', b.dataset.tab === idx));
        wraps.forEach((w) => w.classList.toggle('active', w.dataset.sheet === idx));
        applyFilter();
      });
    });
    filter.addEventListener('input', applyFilter);
  </script>
</body>
</html>`;
}

function renderUnsupportedLegacyNotice(fileName: string, ext: string, reason?: string): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(fileName)} · 预览提示</title>
  <style>
    :root { color-scheme: light dark; --bg:#f6f7f9; --card:#fff; --fg:#181a1f; --muted:#6b7280; --border:#e5e7eb; }
    @media (prefers-color-scheme: dark) { :root { --bg:#12151c; --card:#1b1f29; --fg:#f1f3f7; --muted:#9aa2b1; --border:#2b3140; } }
    body { margin:0; min-height:100vh; display:grid; place-items:center; padding:24px; background:var(--bg); color:var(--fg); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif; }
    .box { max-width:520px; width:100%; background:var(--card); border:1px solid var(--border); border-radius:16px; padding:26px 28px; }
    h1 { margin:0 0 10px; font-size:17px; }
    p { margin:0 0 10px; font-size:13.5px; line-height:1.65; color:var(--muted); }
    code { padding:1px 6px; border-radius:5px; background:rgba(127,127,127,0.14); font-size:12px; }
  </style>
</head>
<body>
  <main class="box">
    <h1>${escHtml(fileName)}</h1>
    <p>当前环境未检测到可用的高保真文档转换引擎（WPS Office / Microsoft Office / LibreOffice），而 <code>${escHtml(ext || '当前格式')}</code> 无法通过内置零依赖 XML 渲染器直接解析。</p>
    <p>建议在文件卡片的 <code>⌄</code> 菜单中点击「默认应用」打开，或安装 LibreOffice / WPS / Microsoft Office 后刷新即可获得高保真 PDF 预览。</p>
    ${reason ? `<p style="font-size:12px;opacity:0.75">详情：${escHtml(reason)}</p>` : ''}
  </main>
</body>
</html>`;
}

export async function renderOfficeFallbackHtml(absPath: string, convertError?: string): Promise<string> {
  const resolved = path.resolve(absPath);
  const fileName = path.basename(resolved);
  const ext = path.extname(resolved).toLowerCase();
  const kind = getOfficeDocKind(resolved);

  const stat = await fs.stat(resolved);
  if (stat.size > MAX_OFFICE_ZIP_BYTES) {
    return renderUnsupportedLegacyNotice(fileName, ext, '文件体积超过内置预览上限（50 MB）');
  }

  if (ext === '.pptx' || ext === '.ppsx' || ext === '.docx' || ext === '.xlsx' || ext === '.xlsm') {
    const zipBuf = await fs.readFile(resolved);
    const entries = parseZipCentralDirectory(zipBuf);
    if (entries.size > 0) {
      if (ext === '.pptx' || ext === '.ppsx') {
        return renderPptxHtml(fileName, zipBuf, entries);
      }
      if (ext === '.docx') {
        return renderDocxHtml(fileName, zipBuf, entries);
      }
      if (ext === '.xlsx' || ext === '.xlsm') {
        return renderXlsxHtml(fileName, zipBuf, entries);
      }
    }
  }

  // Plain RTF text fallback if no converter
  if (ext === '.rtf' && kind === 'document') {
    return renderUnsupportedLegacyNotice(fileName, ext, convertError);
  }

  return renderUnsupportedLegacyNotice(fileName, ext, convertError);
}

export async function readOfficeMediaEntry(
  absPath: string,
  relEntryPath: string,
): Promise<{ data: Buffer; contentType: string } | null> {
  const cleanEntry = normalizeZipPath(relEntryPath);
  if (!cleanEntry || cleanEntry.includes('..')) return null;
  // Only expose media assets inside OOXML packages
  if (!/^(ppt|word|xl)\/media\//i.test(cleanEntry)) return null;

  const resolved = path.resolve(absPath);
  const stat = await fs.stat(resolved);
  if (stat.size > MAX_OFFICE_ZIP_BYTES) return null;

  const zipBuf = await fs.readFile(resolved);
  const entries = parseZipCentralDirectory(zipBuf);
  const data = readZipEntryBuffer(zipBuf, entries.get(cleanEntry));
  if (!data) return null;
  const ext = path.extname(cleanEntry).toLowerCase();
  return {
    data,
    contentType: MEDIA_MIME_MAP[ext] || 'application/octet-stream',
  };
}
