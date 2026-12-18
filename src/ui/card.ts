import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';
import type {
  DeliverableItemView,
  DeliverableRecord,
} from '../shared/types.js';

const ToggleAuxPaneResultSchema = z
  .object({
    isError: z.boolean().optional(),
  })
  .passthrough();

const CHEVRON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;

// Colored crisp icons matching the Codex card & dropdown aesthetic
const MENU_ICONS = {
  sidepane: `<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="18" height="18" rx="3" stroke="#2563EB" stroke-width="2"/><path d="M14 3v18" stroke="#2563EB" stroke-width="2"/><rect x="15" y="4" width="5" height="16" rx="1" fill="#DBEAFE"/></svg>`,
  browser: `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="#0EA5E9" stroke-width="2" fill="#E0F2FE"/><path d="M3 12h18M12 3a13 13 0 0 1 3.2 9A13 13 0 0 1 12 21a13 13 0 0 1-3.2-9A13 13 0 0 1 12 3z" stroke="#0284C7" stroke-width="1.6"/></svg>`,
  defaultApp: `<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="4" width="18" height="16" rx="3" fill="#EFF6FF" stroke="#3B82F6" stroke-width="1.8"/><path d="M3 9h18" stroke="#3B82F6" stroke-width="1.6"/><circle cx="7" cy="6.6" r="1" fill="#F59E0B"/><circle cx="10" cy="6.6" r="1" fill="#10B981"/></svg>`,
  explorer: `<svg viewBox="0 0 24 24" fill="none"><path d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" fill="#FBBF24" stroke="#D97706" stroke-width="1.4"/><path d="M3 10h18" stroke="#F59E0B" stroke-width="1.2"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" fill="none"><rect x="9" y="9" width="11" height="11" rx="2" stroke="#64748B" stroke-width="1.8"/><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1" stroke="#64748B" stroke-width="1.8"/></svg>`,
  attach: `<svg viewBox="0 0 24 24" fill="none"><path d="M21 11.2l-9 9a5.5 5.5 0 0 1-7.8-7.8l9-9a3.7 3.7 0 0 1 5.2 5.2l-9 9a1.8 1.8 0 0 1-2.6-2.6l8.3-8.3" stroke="#6366F1" stroke-width="1.8" stroke-linecap="round"/></svg>`,
};

function esc(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fileTileIconSvg(item: DeliverableItemView): string {
  switch (item.category) {
    case 'document':
      // Classic Codex blue Word document icon
      return `<svg viewBox="0 0 24 24" fill="none"><rect x="5" y="3" width="14" height="18" rx="2.5" stroke="#1D70F5" stroke-width="1.9" fill="#EFF6FF"/><path d="M9 8h6M9 12h6M9 16h4" stroke="#1D70F5" stroke-width="1.7" stroke-linecap="round"/><rect x="2.5" y="8.5" width="8.5" height="7" rx="1.6" fill="#1D70F5"/><path d="M4.6 10.6l.9 3 1.1-2.4 1.1 2.4.9-3" stroke="#fff" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    case 'pdf':
      return `<svg viewBox="0 0 24 24" fill="none"><rect x="5" y="3" width="14" height="18" rx="2.5" stroke="#DC2626" stroke-width="1.9" fill="#FEF2F2"/><path d="M9 9h6M9 13h6M9 17h4" stroke="#DC2626" stroke-width="1.7" stroke-linecap="round"/></svg>`;
    case 'spreadsheet':
      return `<svg viewBox="0 0 24 24" fill="none"><rect x="4" y="4" width="16" height="16" rx="2.5" stroke="#16A34A" stroke-width="1.9" fill="#F0FDF4"/><path d="M4 9.5h16M4 14.5h16M10 4v16" stroke="#16A34A" stroke-width="1.5"/></svg>`;
    case 'presentation':
      return `<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="4" width="18" height="13" rx="2.5" stroke="#EA580C" stroke-width="1.9" fill="#FFF7ED"/><path d="M9 20h6M12 17v3" stroke="#EA580C" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    case 'html':
      return `<svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="4.5" width="17" height="15" rx="3" stroke="#F97316" stroke-width="1.8" fill="#FFF7ED"/><path d="M9.5 10l-2.5 2.5 2.5 2.5M14.5 10l2.5 2.5-2.5 2.5" stroke="#EA580C" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    case 'url':
      return `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8.5" stroke="#0284C7" stroke-width="1.8" fill="#F0F9FF"/><path d="M3.5 12h17M12 3.5a12 12 0 0 1 3 8.5 12 12 0 0 1-3 8.5 12 12 0 0 1-3-8.5 12 12 0 0 1 3-8.5z" stroke="#0284C7" stroke-width="1.5"/></svg>`;
    case 'markdown':
    case 'text':
      return `<svg viewBox="0 0 24 24" fill="none"><rect x="5" y="3" width="14" height="18" rx="2.5" stroke="#7C3AED" stroke-width="1.8" fill="#F5F3FF"/><path d="M8.5 9h7M8.5 12.5h7M8.5 16h4.5" stroke="#7C3AED" stroke-width="1.6" stroke-linecap="round"/></svg>`;
    case 'image':
      return `<svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" stroke="#DB2777" stroke-width="1.8" fill="#FDF2F8"/><circle cx="9" cy="9.5" r="1.6" fill="#DB2777"/><path d="M5 17.5l4.5-4.5 3.5 3.5 2.5-2.5 3.5 3.5" stroke="#DB2777" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    case 'directory':
      return `<svg viewBox="0 0 24 24" fill="none"><path d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" fill="#FCD34D" stroke="#D97706" stroke-width="1.5"/></svg>`;
    case 'archive':
      return `<svg viewBox="0 0 24 24" fill="none"><rect x="4" y="4" width="16" height="16" rx="2.5" stroke="#D97706" stroke-width="1.8" fill="#FFFBEB"/><path d="M4 9h16M10 13h4" stroke="#D97706" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    case 'code':
    case 'data':
      return `<svg viewBox="0 0 24 24" fill="none"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" stroke="#2563EB" stroke-width="1.8" fill="#EFF6FF"/><path d="M9.5 10l-2.5 2.5 2.5 2.5M14.5 10l2.5 2.5-2.5 2.5" stroke="#2563EB" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    default:
      return `<svg viewBox="0 0 24 24" fill="none"><rect x="5" y="3" width="14" height="18" rx="2.5" stroke="#64748B" stroke-width="1.8" fill="#F8FAFC"/><path d="M9 10h6M9 14h4" stroke="#64748B" stroke-width="1.6" stroke-linecap="round"/></svg>`;
  }
}

function humanTypeLabel(item: DeliverableItemView): string {
  if (item.kind === 'url') {
    if (item.url) {
      try {
        return new URL(item.url).host;
      } catch {
        return '网页';
      }
    }
    return '网页';
  }
  if (item.kind === 'directory') return '文件夹';
  if (item.kind === 'snippet') return '文本';

  const ext = (item.extension || '').toLowerCase();
  const map: Record<string, string> = {
    '.docx': 'Word',
    '.doc': 'Word',
    '.rtf': 'Word',
    '.odt': 'Word',
    '.pdf': 'PDF',
    '.xlsx': 'Excel',
    '.xls': 'Excel',
    '.xlsm': 'Excel',
    '.ods': 'Excel',
    '.pptx': 'PowerPoint',
    '.ppt': 'PowerPoint',
    '.ppsx': 'PowerPoint',
    '.pps': 'PowerPoint',
    '.odp': 'PowerPoint',
    '.html': 'HTML',
    '.htm': 'HTML',
    '.md': 'Markdown',
    '.mdx': 'Markdown',
    '.png': 'PNG',
    '.jpg': 'JPEG',
    '.jpeg': 'JPEG',
    '.webp': 'WebP',
    '.gif': 'GIF',
    '.svg': 'SVG',
    '.zip': 'ZIP',
    '.7z': '7Z',
    '.csv': 'CSV',
    '.json': 'JSON',
    '.ts': 'TypeScript',
    '.tsx': 'TypeScript',
    '.js': 'JavaScript',
    '.mjs': 'JavaScript',
    '.py': 'Python',
    '.cpp': 'C++',
    '.c': 'C',
    '.css': 'CSS',
    '.txt': '文本',
  };
  if (map[ext]) return map[ext];
  if (ext) return ext.slice(1).toUpperCase();
  return '文件';
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const rootEl = document.getElementById('app')!;
const toastEl = document.createElement('div');
toastEl.className = 'dc-toast';
document.body.appendChild(toastEl);
let toastTimer: number | null = null;

function showToast(msg: string) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('show');
    toastTimer = null;
  }, 1600);
}

const app = new App({ name: 'AntigravityDocView', version: '1.8.0' }, {});

function isOfficeCategory(category: DeliverableItemView['category']): boolean {
  return category === 'presentation' || category === 'document' || category === 'spreadsheet';
}

function isDocReaderCategory(category: DeliverableItemView['category']): boolean {
  return isOfficeCategory(category) || category === 'pdf';
}

function withHostThemeParam(url: string): string {
  const theme = app.getHostContext()?.theme;
  if (theme !== 'dark' && theme !== 'light') return url;
  try {
    const parsed = new URL(url);
    parsed.searchParams.set('theme', theme);
    return parsed.href;
  } catch {
    return url;
  }
}

let record: DeliverableRecord | null = null;
let openMenuKey: string | null = null;
let showAllSecondary = false;
const imageThumbs = new Map<string, string>();
let thumbsLoadedForRecordId = '';
let popoverEl: HTMLDivElement | null = null;
let popoverAnchorEl: HTMLElement | null = null;
let leaveCloseTimer: number | null = null;
let detachAnchorHover: (() => void) | null = null;

const canUpdateContext = () => Boolean(app.getHostCapabilities()?.updateModelContext);
const canOpenLinks = () => Boolean(app.getHostCapabilities()?.openLinks);

function applyTheme(ctx: McpUiHostContext | undefined) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.setAttribute('data-theme', ctx.theme);
    document.documentElement.classList.toggle('dark', ctx.theme === 'dark');
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

function getItemById(id: string): DeliverableItemView | undefined {
  return record?.items.find((it) => it.id === id);
}

function flashCard(id: string) {
  const card = rootEl.querySelector<HTMLElement>(`.dc-card[data-card-id="${CSS.escape(id)}"]`);
  if (!card) return;
  card.classList.add('flash');
  window.setTimeout(() => card.classList.remove('flash'), 200);
}

function cancelScheduledClose() {
  if (leaveCloseTimer !== null) {
    window.clearTimeout(leaveCloseTimer);
    leaveCloseTimer = null;
  }
}

function scheduleClosePopover(delayMs = 260) {
  cancelScheduledClose();
  leaveCloseTimer = window.setTimeout(() => {
    leaveCloseTimer = null;
    closePopover();
  }, delayMs);
}

function closePopover() {
  cancelScheduledClose();
  if (detachAnchorHover) {
    detachAnchorHover();
    detachAnchorHover = null;
  }
  if (popoverEl) {
    popoverEl.remove();
    popoverEl = null;
  }
  popoverAnchorEl = null;
  rootEl.style.minHeight = '';
  if (openMenuKey !== null) {
    openMenuKey = null;
    updateCaretClasses();
  }
}

function updateCaretClasses() {
  rootEl.querySelectorAll<HTMLElement>('[data-toggle-menu]').forEach((btn) => {
    const key = btn.getAttribute('data-toggle-menu');
    const isOpen = key !== null && key === openMenuKey;
    btn.classList.toggle('open', isOpen);
    btn.setAttribute('aria-expanded', String(isOpen));
  });
}

function positionPopover() {
  if (!popoverEl || !popoverAnchorEl || !popoverAnchorEl.isConnected) return;
  const listEl = rootEl.querySelector<HTMLElement>('.dc-card-list');
  const rootRect = rootEl.getBoundingClientRect();
  const baseHeight = listEl ? listEl.getBoundingClientRect().height + 4 : rootRect.height;
  const pill = popoverAnchorEl.closest<HTMLElement>('.dc-split-pill') || popoverAnchorEl;
  const pillRect = pill.getBoundingClientRect();
  const popRect = popoverEl.getBoundingClientRect();

  const gap = 6;
  const relRight = pillRect.right - rootRect.left;
  const relTop = pillRect.top - rootRect.top;
  const relBottom = pillRect.bottom - rootRect.top;
  const maxWidth = rootRect.width || document.documentElement.clientWidth || 360;

  const left = Math.max(6, Math.min(relRight - popRect.width, maxWidth - popRect.width - 6));
  const spaceBelow = baseHeight - relBottom;
  const spaceAbove = relTop;

  let top: number;
  let requiredMinHeight = 0;
  let openAbove = false;

  if (spaceBelow >= popRect.height + gap + 6) {
    top = relBottom + gap;
  } else if (spaceAbove >= popRect.height + gap + 6) {
    top = relTop - popRect.height - gap;
    openAbove = true;
  } else {
    top = relBottom + gap;
    requiredMinHeight = Math.ceil(top + popRect.height + 10);
  }

  const nextMinHeight = requiredMinHeight > 0 ? `${requiredMinHeight}px` : '';
  if (rootEl.style.minHeight !== nextMinHeight) {
    rootEl.style.minHeight = nextMinHeight;
  }
  popoverEl.classList.toggle('open-above', openAbove);
  popoverEl.classList.toggle('open-below', !openAbove);
  popoverEl.style.left = `${Math.round(left)}px`;
  popoverEl.style.top = `${Math.round(Math.max(4, top))}px`;
  popoverEl.style.visibility = 'visible';
}

async function preparePreview(item: DeliverableItemView): Promise<{ previewUrl: string; pdfFileUri?: string }> {
  let previewUrl = item.previewUrl || '';
  let pdfFileUri = item.pdfFileUri;
  if (item.path) {
    try {
      const prep = await app.callServerTool({
        name: 'app_prepare_html_preview',
        arguments: { path: item.path },
      });
      const sc = prep.structuredContent as
        | { ok?: boolean; previewUrl?: string; pdfFileUri?: string }
        | undefined;
      if (sc?.ok) {
        if (sc.previewUrl) {
          previewUrl = sc.previewUrl;
          item.previewUrl = sc.previewUrl;
        }
        if (sc.pdfFileUri) {
          pdfFileUri = sc.pdfFileUri;
          item.pdfFileUri = sc.pdfFileUri;
        }
      }
    } catch {
      // Fallback to cached values if available
    }
  }
  return { previewUrl, pdfFileUri };
}

async function ensureHtmlPreviewUrl(item: DeliverableItemView): Promise<string> {
  const { previewUrl } = await preparePreview(item);
  return previewUrl;
}

async function tryOpenInSidePaneFile(fileUri: string): Promise<boolean> {
  try {
    const res = await app.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri: fileUri },
      },
      ToggleAuxPaneResultSchema,
    );
    return !res || !res.isError;
  } catch {
    return false;
  }
}

async function tryOpenInSidePaneBrowser(url: string): Promise<boolean> {
  if (!/^https?:\/\//i.test(url)) return false;
  try {
    const res = await app.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'browserView', uri: url },
      },
      ToggleAuxPaneResultSchema,
    );
    return !res || !res.isError;
  } catch {
    return false;
  }
}

async function openUrlPreferred(url: string): Promise<void> {
  if (await tryOpenInSidePaneBrowser(url)) return;
  await openExternalUrl(url);
}

async function openInSidePaneFile(fileUri: string, fallbackPath?: string): Promise<void> {
  if (await tryOpenInSidePaneFile(fileUri)) return;
  if (fallbackPath) {
    await openSystemPath(fallbackPath, 'open');
  }
}

async function openDocReaderInSidePane(item: DeliverableItemView): Promise<void> {
  const { previewUrl, pdfFileUri } = await preparePreview(item);

  if (previewUrl && /^https?:\/\//i.test(previewUrl)) {
    const themedUrl = withHostThemeParam(previewUrl);
    if (await tryOpenInSidePaneBrowser(themedUrl)) {
      return;
    }
  }

  // Graceful fallback if host doesn't support browserView
  if (item.category === 'pdf' && item.fileUri && (await tryOpenInSidePaneFile(item.fileUri))) {
    return;
  }
  if (pdfFileUri && (await tryOpenInSidePaneFile(pdfFileUri))) {
    return;
  }
  if (previewUrl && /^https?:\/\//i.test(previewUrl)) {
    await openExternalUrl(withHostThemeParam(previewUrl));
    return;
  }
  if (item.path) {
    await openSystemPath(item.path, 'open');
  }
}

async function openSystemPath(filePath: string, mode: 'open' | 'reveal'): Promise<void> {
  try {
    const res = await app.callServerTool({
      name: 'app_open_system',
      arguments: { path: filePath, mode },
    });
    const sc = res.structuredContent as
      | { ok?: boolean; message?: string; fallbackRevealed?: boolean }
      | undefined;
    if (res.isError || sc?.ok === false) {
      showToast('打开失败');
    } else if (sc?.fallbackRevealed) {
      showToast('已在资源管理器中定位');
    }
  } catch {
    showToast('打开失败');
  }
}

async function openExternalUrl(url: string): Promise<void> {
  if (canOpenLinks()) {
    try {
      await app.openLink({ url });
      return;
    } catch {
      // Fallback
    }
  }
  if (await copyToClipboard(url)) showToast('已复制');
}

async function openPrimaryDefault(item: DeliverableItemView): Promise<void> {
  if (!item.exists) return;
  flashCard(item.id);

  if (item.kind === 'url') {
    const url = item.url || item.previewUrl || '';
    if (!url) return;
    await openUrlPreferred(url);
    return;
  }

  if (isDocReaderCategory(item.category)) {
    await openDocReaderInSidePane(item);
    return;
  }

  if (item.category === 'html') {
    const targetUrl = await ensureHtmlPreviewUrl(item);
    if (targetUrl && /^https?:\/\//i.test(targetUrl)) {
      await openUrlPreferred(targetUrl);
      return;
    }
    if (item.path) await openSystemPath(item.path, 'open');
    return;
  }

  if (item.kind === 'directory' && item.path) {
    await openSystemPath(item.path, 'reveal');
    return;
  }

  if (item.kind === 'snippet') {
    if (await copyToClipboard(item.snippet || '')) showToast('已复制');
    return;
  }

  if (item.canOpenInSidePane && item.fileUri) {
    await openInSidePaneFile(item.fileUri, item.path);
    return;
  }
  if (item.path) {
    await openSystemPath(item.path, 'open');
  }
}

async function attachItemToContext(item: DeliverableItemView): Promise<void> {
  if (!canUpdateContext()) return;
  const target = item.path || item.url || item.title;
  try {
    await app.updateModelContext({
      content: [{ type: 'text', text: `${item.title}: ${target}` }],
    });
    showToast('已附加');
  } catch {
    showToast('附加失败');
  }
}

function patchThumbnailInPlace(itemId: string, dataUri: string, alt: string) {
  const tile = rootEl.querySelector<HTMLElement>(`.dc-icon-tile[data-icon-id="${CSS.escape(itemId)}"]`);
  if (!tile) return;
  tile.className = 'dc-icon-tile has-thumb';
  tile.innerHTML = `<img src="${dataUri}" alt="${esc(alt)}" />`;
}

async function loadImageThumbnails(rec: DeliverableRecord) {
  if (thumbsLoadedForRecordId === rec.id) return;
  thumbsLoadedForRecordId = rec.id;

  const imgs = rec.items
    .filter((it) => it.exists && it.category === 'image' && it.path && (it.sizeBytes ?? 0) <= 3 * 1024 * 1024)
    .slice(0, 6);

  for (const item of imgs) {
    try {
      const res = await app.callServerTool({
        name: 'app_load_thumbnail',
        arguments: { path: item.path! },
      });
      const sc = res.structuredContent as { ok?: boolean; imageDataUri?: string } | undefined;
      if (sc?.ok && sc.imageDataUri) {
        imageThumbs.set(item.id, sc.imageDataUri);
        patchThumbnailInPlace(item.id, sc.imageDataUri, item.title);
      }
    } catch {
      // Ignore
    }
  }
}

interface MenuOption {
  action: string;
  label: string;
  icon: string;
  dividerBefore?: boolean;
}

function buildMenuOptions(item: DeliverableItemView): MenuOption[] {
  const opts: MenuOption[] = [];

  if (item.kind === 'url' && item.url) {
    opts.push({ action: 'open-url-sidepane', label: '侧栏预览', icon: MENU_ICONS.sidepane });
    opts.push({ action: 'open-url', label: '默认浏览器', icon: MENU_ICONS.browser });
    opts.push({ action: 'copy-target', label: '复制网址', icon: MENU_ICONS.copy, dividerBefore: true });
  } else if (item.category === 'html' && item.path) {
    opts.push({ action: 'primary-open', label: '侧栏预览', icon: MENU_ICONS.browser });
    if (item.fileUri) {
      opts.push({ action: 'open-sidepane', label: '侧栏查看源码', icon: MENU_ICONS.sidepane });
    }
    opts.push({ action: 'open-html-external', label: '外部浏览器', icon: MENU_ICONS.defaultApp });
    opts.push({ action: 'reveal-item', label: '在文件资源管理器中显示', icon: MENU_ICONS.explorer, dividerBefore: true });
    opts.push({ action: 'copy-preview-url', label: '复制预览链接', icon: MENU_ICONS.copy });
    opts.push({ action: 'copy-target', label: '复制文件路径', icon: MENU_ICONS.copy });
  } else if (isDocReaderCategory(item.category) && item.path) {
    opts.push({ action: 'open-doc-reader', label: '侧栏阅读器', icon: MENU_ICONS.sidepane });
    if (item.category === 'pdf' && item.fileUri) {
      opts.push({ action: 'open-sidepane', label: '原始文件视图', icon: MENU_ICONS.sidepane });
    } else if (item.canOpenInSidePane && item.fileUri) {
      opts.push({ action: 'open-sidepane', label: '侧栏查看源码', icon: MENU_ICONS.sidepane });
    }
    opts.push({ action: 'open-office-browser', label: '外部浏览器', icon: MENU_ICONS.browser });
    opts.push({ action: 'open-system', label: '默认应用', icon: MENU_ICONS.defaultApp });
    opts.push({ action: 'reveal-item', label: '在文件资源管理器中显示', icon: MENU_ICONS.explorer, dividerBefore: true });
    opts.push({ action: 'copy-preview-url', label: '复制预览链接', icon: MENU_ICONS.copy });
    opts.push({ action: 'copy-target', label: '复制文件路径', icon: MENU_ICONS.copy });
  } else if (item.kind === 'directory' && item.path) {
    opts.push({ action: 'reveal-item', label: '在文件资源管理器中显示', icon: MENU_ICONS.explorer });
    opts.push({ action: 'copy-target', label: '复制路径', icon: MENU_ICONS.copy, dividerBefore: true });
  } else if (item.kind === 'snippet') {
    opts.push({ action: 'copy-snippet', label: '复制内容', icon: MENU_ICONS.copy });
  } else {
    if (item.canOpenInSidePane && item.fileUri) {
      opts.push({ action: 'open-sidepane', label: '侧栏预览', icon: MENU_ICONS.sidepane });
    }
    if (item.canOpenSystem && item.path) {
      opts.push({ action: 'open-system', label: '默认应用', icon: MENU_ICONS.defaultApp });
    }
    if (item.canReveal && item.path) {
      opts.push({ action: 'reveal-item', label: '在文件资源管理器中显示', icon: MENU_ICONS.explorer, dividerBefore: true });
    }
    if (item.path) {
      opts.push({ action: 'copy-target', label: '复制路径', icon: MENU_ICONS.copy });
    }
  }

  if (canUpdateContext()) {
    opts.push({ action: 'attach-context', label: '附加上下文', icon: MENU_ICONS.attach, dividerBefore: true });
  }

  return opts;
}

function openPopoverForButton(itemId: string, anchorBtn: HTMLElement) {
  const isSame = openMenuKey === itemId && popoverEl !== null;
  closePopover();
  if (isSame) return;

  const item = getItemById(itemId);
  if (!item || !item.exists) return;
  const options = buildMenuOptions(item);
  if (options.length === 0) return;

  openMenuKey = itemId;
  popoverAnchorEl = anchorBtn;
  updateCaretClasses();

  const pop = document.createElement('div');
  pop.className = 'dc-popover';
  pop.setAttribute('role', 'menu');
  pop.innerHTML = options
    .map((opt) => {
      const div = opt.dividerBefore ? '<div class="dc-popover-divider"></div>' : '';
      return `${div}<button class="dc-popover-item" data-menu-action="${esc(opt.action)}" data-id="${esc(itemId)}"><span class="dc-popover-icon">${opt.icon}</span><span>${esc(opt.label)}</span></button>`;
    })
    .join('');

  pop.style.visibility = 'hidden';
  pop.style.top = '0px';
  pop.style.left = '0px';
  rootEl.appendChild(pop);
  popoverEl = pop;

  positionPopover();

  const pillContainer = anchorBtn.closest<HTMLElement>('.dc-split-pill') || anchorBtn;
  const onEnter = () => cancelScheduledClose();
  const onLeave = (e: MouseEvent) => {
    const next = e.relatedTarget as Node | null;
    if (next && (pop.contains(next) || pillContainer.contains(next))) return;
    scheduleClosePopover(260);
  };

  pillContainer.addEventListener('mouseenter', onEnter);
  pillContainer.addEventListener('mouseleave', onLeave);
  detachAnchorHover = () => {
    pillContainer.removeEventListener('mouseenter', onEnter);
    pillContainer.removeEventListener('mouseleave', onLeave);
  };

  pop.addEventListener('mouseenter', onEnter);
  pop.addEventListener('mouseleave', onLeave);
  pop.addEventListener('click', (e) => {
    e.stopPropagation();
    void handlePopoverClick(e);
  });
}

async function handlePopoverClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null;
  if (!target) return;

  const itemBtn = target.closest<HTMLElement>('[data-menu-action]');
  if (!itemBtn) return;
  const action = itemBtn.getAttribute('data-menu-action');
  const id = itemBtn.getAttribute('data-id');
  closePopover();
  if (!id) return;
  const item = getItemById(id);
  if (!item) return;

  if (action === 'primary-open') {
    await openPrimaryDefault(item);
  } else if (action === 'open-doc-reader' || action === 'open-office-sidepane') {
    await openDocReaderInSidePane(item);
  } else if (action === 'open-office-browser' || action === 'open-html-external') {
    const url = await ensureHtmlPreviewUrl(item);
    if (url && /^https?:\/\//i.test(url)) await openExternalUrl(withHostThemeParam(url));
  } else if (action === 'open-url-sidepane' && item.url) {
    await openUrlPreferred(item.url);
  } else if (action === 'open-sidepane' && item.fileUri) {
    await openInSidePaneFile(item.fileUri, item.path);
  } else if (action === 'reveal-item' && item.path) {
    await openSystemPath(item.path, 'reveal');
  } else if (action === 'open-system' && item.path) {
    await openSystemPath(item.path, 'open');
  } else if (action === 'open-url' && item.url) {
    await openExternalUrl(item.url);
  } else if (action === 'copy-preview-url') {
    const url = await ensureHtmlPreviewUrl(item);
    if (url && (await copyToClipboard(url))) showToast('已复制');
  } else if (action === 'copy-target') {
    const val = item.path || item.url || '';
    if (val && (await copyToClipboard(val))) showToast('已复制');
  } else if (action === 'copy-snippet') {
    if (await copyToClipboard(item.snippet || '')) showToast('已复制');
  } else if (action === 'attach-context') {
    await attachItemToContext(item);
  }
}

function renderCard(item: DeliverableItemView): string {
  const thumbUri = imageThumbs.get(item.id);
  const iconHtml = thumbUri
    ? `<div class="dc-icon-tile has-thumb" data-icon-id="${esc(item.id)}"><img src="${thumbUri}" alt="${esc(item.title)}" /></div>`
    : `<div class="dc-icon-tile" data-icon-id="${esc(item.id)}">${fileTileIconSvg(item)}</div>`;

  const isOpen = openMenuKey === item.id;
  const disabledAttr = item.exists ? '' : ' disabled';

  return `
    <div class="dc-card${item.exists ? '' : ' missing'}" data-card-id="${esc(item.id)}">
      <div class="dc-card-main" data-dbl-id="${esc(item.id)}">
        ${iconHtml}
        <div class="dc-meta">
          <div class="dc-name">${esc(item.title)}</div>
          <div class="dc-type">${esc(humanTypeLabel(item))}</div>
        </div>
      </div>
      <div class="dc-split-pill">
        <button class="dc-split-primary" data-primary-open="${esc(item.id)}"${disabledAttr}>打开</button>
        <span class="dc-split-sep"></span>
        <button class="dc-split-caret${isOpen ? ' open' : ''}" data-toggle-menu="${esc(item.id)}"${disabledAttr} aria-expanded="${isOpen}" aria-label="更多操作">${CHEVRON_SVG}</button>
      </div>
    </div>
  `;
}

function render() {
  closePopover();
  if (!record) {
    rootEl.innerHTML = `<div class="dc-loading"><span class="dc-spinner"></span></div>`;
    return;
  }

  const primaries = record.items.filter((i) => i.role !== 'secondary');
  const secondaries = record.items.filter((i) => i.role === 'secondary');
  const effectivePrimaries = primaries.length > 0 ? primaries : secondaries;
  const effectiveSecondaries = primaries.length > 0 ? secondaries : [];
  const visibleItems = showAllSecondary
    ? [...effectivePrimaries, ...effectiveSecondaries]
    : effectivePrimaries;

  rootEl.innerHTML = `
    <div class="dc-card-list">
      ${visibleItems.map(renderCard).join('')}
      ${
        effectiveSecondaries.length > 0
          ? `<div class="dc-more-bar"><button class="dc-more-btn" data-action="toggle-secondary">${showAllSecondary ? '收起' : `+${effectiveSecondaries.length}`}</button></div>`
          : ''
      }
    </div>
  `;
}

rootEl.addEventListener('dblclick', async (event) => {
  const target = event.target as HTMLElement | null;
  if (!target || target.closest('button')) return;
  const mainEl = target.closest<HTMLElement>('[data-dbl-id]');
  if (!mainEl) return;
  const id = mainEl.getAttribute('data-dbl-id');
  if (!id) return;
  const item = getItemById(id);
  if (item) {
    closePopover();
    await openPrimaryDefault(item);
  }
});

rootEl.addEventListener('click', async (event) => {
  const target = event.target as HTMLElement | null;
  if (!target) return;

  const primaryBtn = target.closest<HTMLElement>('[data-primary-open]');
  if (primaryBtn) {
    event.stopPropagation();
    closePopover();
    const id = primaryBtn.getAttribute('data-primary-open');
    if (id) {
      const item = getItemById(id);
      if (item) await openPrimaryDefault(item);
    }
    return;
  }

  const toggleBtn = target.closest<HTMLElement>('[data-toggle-menu]');
  if (toggleBtn) {
    event.stopPropagation();
    const key = toggleBtn.getAttribute('data-toggle-menu');
    if (key) openPopoverForButton(key, toggleBtn);
    return;
  }

  const toggleSec = target.closest<HTMLElement>('[data-action="toggle-secondary"]');
  if (toggleSec) {
    closePopover();
    showAllSecondary = !showAllSecondary;
    render();
  }
});

document.addEventListener('click', (event) => {
  const target = event.target as HTMLElement | null;
  if (!popoverEl || !target) return;
  if (popoverEl.contains(target)) return;
  if (target.closest('[data-toggle-menu]')) return;
  closePopover();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closePopover();
});

document.documentElement.addEventListener('mouseleave', () => {
  if (popoverEl) scheduleClosePopover(180);
});

window.addEventListener('blur', () => {
  if (popoverEl) closePopover();
});

window.addEventListener('resize', () => {
  if (popoverEl) positionPopover();
});

// Register handlers BEFORE connect()
app.ontoolinput = () => {
  if (!record) render();
};

app.ontoolresult = (result) => {
  const sc = result.structuredContent as unknown as DeliverableRecord | undefined;
  if (sc && Array.isArray(sc.items)) {
    record = sc;
    render();
    void loadImageThumbnails(sc);
  }
};

app.ontoolcancelled = () => {
  closePopover();
};

app.onhostcontextchanged = (ctx) => {
  applyTheme(ctx);
};

async function init() {
  render();
  try {
    await app.connect();
    applyTheme(app.getHostContext());
    if (record && !popoverEl) {
      render();
      void loadImageThumbnails(record);
    }
  } catch {
    rootEl.innerHTML = '';
  }
}

void init();
