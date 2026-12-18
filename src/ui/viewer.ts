export {};

interface DocViewerBootConfig {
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

interface DocTocItem {
  id: string;
  level: number;
  text: string;
}

interface WordFlowData {
  ok: boolean;
  fileName: string;
  html: string;
  toc: DocTocItem[];
  wordCount: number;
  error?: string;
}

interface SheetMerge {
  r: number;
  c: number;
  rs: number;
  cs: number;
}

interface SheetCell {
  v: string;
  t?: 'n' | 'b' | 'd';
}

interface SpreadsheetSheetData {
  name: string;
  rowsCount: number;
  colsCount: number;
  truncated: boolean;
  merges: SheetMerge[];
  colWidths: number[];
  rows: Array<Array<string | SheetCell>>;
}

interface SpreadsheetWorkbookData {
  ok: boolean;
  fileName: string;
  sheets: SpreadsheetSheetData[];
  error?: string;
}

declare global {
  interface Window {
    __DOCVIEW_BOOT__?: DocViewerBootConfig;
  }
}

const ICONS = {
  sidebar: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/></svg>`,
  prev: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>`,
  next: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`,
  minus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
  search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.2" y2="16.2"/></svg>`,
  film: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="15" x2="9" y2="20"/><line x1="15" y1="15" x2="15" y2="20"/></svg>`,
  refresh: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>`,
  sun: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2v2.2M12 19.8V22M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2 12h2.2M19.8 12H22M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/></svg>`,
  moon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a6.8 6.8 0 0 0 11 11z"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"/></svg>`,
  close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
};

function esc(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

function badgeLabel(docType: DocViewerBootConfig['docType'], ext: string): string {
  if (docType === 'presentation') return 'PPT';
  if (docType === 'document') return 'Word';
  if (docType === 'spreadsheet') return ext === '.csv' ? 'CSV' : ext === '.tsv' ? 'TSV' : 'Excel';
  return 'PDF';
}

async function copyText(text: string): Promise<boolean> {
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

const rawBoot = window.__DOCVIEW_BOOT__;
const root = document.getElementById('app')!;

if (!rawBoot) {
  root.innerHTML = `<div class="dv-center-card"><div class="dv-status-box"><h1 class="dv-status-title">未加载文档配置</h1></div></div>`;
  throw new Error('Missing __DOCVIEW_BOOT__');
}
const boot: DocViewerBootConfig = rawBoot;

// Theme initialization (?theme=light|dark > prefers-color-scheme)
const urlParams = new URLSearchParams(window.location.search);
const paramTheme = urlParams.get('theme');
let currentTheme: 'light' | 'dark' =
  paramTheme === 'dark' || paramTheme === 'light'
    ? paramTheme
    : window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';

function applyTheme() {
  document.documentElement.setAttribute('data-theme', currentTheme);
  const btn = document.getElementById('dv-theme-btn');
  if (btn) {
    btn.innerHTML = currentTheme === 'dark' ? ICONS.sun : ICONS.moon;
    btn.title = currentTheme === 'dark' ? '切换浅色主题' : '切换深色主题';
  }
}

// Toast helper
const toastEl = document.createElement('div');
toastEl.className = 'dv-toast';
document.body.appendChild(toastEl);
let toastTimer: number | null = null;

function showToast(msg: string) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('show');
    toastTimer = null;
  }, 1500);
}

// Lightbox for Word images
const lightboxEl = document.createElement('div');
lightboxEl.className = 'dv-lightbox';
lightboxEl.innerHTML = `<img alt="" />`;
lightboxEl.addEventListener('click', () => lightboxEl.classList.remove('open'));
document.body.appendChild(lightboxEl);

// Viewer state
type ViewMode = 'pdf' | 'slide' | 'flow' | 'sheet' | 'html';
let currentMode: ViewMode = boot.defaultMode;
let drawerOpen = false;
let drawerTab: 'toc' | 'thumbs' = 'toc';
let filmstripVisible = boot.docType === 'presentation';
let docFontSize = 15;

// PDF.js state
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pdfjsLib: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pdfDoc: any = null;
let pdfPageCount = 0;
let currentPage = 1;
let zoomMode: 'fit-width' | 'fit-page' | 'custom' = boot.docType === 'presentation' ? 'fit-page' : 'fit-width';
let zoomScale = 1;
let pdfPageObserver: IntersectionObserver | null = null;
let pdfRenderEpoch = 0;
const renderedPages = new Set<number>();
const pageTextCache = new Map<number, string>();
let pdfOutlineItems: Array<{ title: string; page: number; level: number }> = [];

// Search state (PDF/PPT)
let findOpen = false;
let findQuery = '';
let findMatchedPages: number[] = [];
let findCursor = -1;

// Word Flow state
let flowCache: WordFlowData | null = null;

// Spreadsheet state
let sheetCache: SpreadsheetWorkbookData | null = null;
let activeSheetIdx = 0;
let sheetSearchQuery = '';

// Base Shell HTML
root.innerHTML = `
<div class="dv-shell">
  <header class="dv-topbar">
    <div class="dv-top-left">
      <button id="dv-drawer-btn" class="dv-icon-btn" title="目录 / 缩略图" style="display:none">${ICONS.sidebar}</button>
      <span class="dv-type-badge" data-type="${esc(boot.docType)}">${esc(badgeLabel(boot.docType, boot.ext))}</span>
      <span class="dv-filename" title="${esc(boot.fileName)}">${esc(boot.fileName)}</span>
    </div>
    <div id="dv-top-center" class="dv-top-center"></div>
    <div class="dv-top-right">
      <button id="dv-refresh-btn" class="dv-icon-btn" title="重新加载">${ICONS.refresh}</button>
      <button id="dv-theme-btn" class="dv-icon-btn" title="切换主题"></button>
    </div>
  </header>
  <div id="dv-find-bar" class="dv-find-bar">
    <input id="dv-find-input" type="search" placeholder="搜索文档内容…" />
    <span id="dv-find-count" class="dv-find-count"></span>
    <button id="dv-find-prev" class="dv-icon-btn" title="上一处">${ICONS.prev}</button>
    <button id="dv-find-next" class="dv-icon-btn" title="下一处">${ICONS.next}</button>
    <button id="dv-find-close" class="dv-icon-btn" title="关闭">${ICONS.close}</button>
  </div>
  <div class="dv-body">
    <aside id="dv-drawer" class="dv-drawer"></aside>
    <div class="dv-stage-wrap">
      <main id="dv-stage" class="dv-stage"></main>
    </div>
  </div>
</div>
`;

applyTheme();

const topCenterEl = document.getElementById('dv-top-center')!;
const drawerBtnEl = document.getElementById('dv-drawer-btn')!;
const drawerEl = document.getElementById('dv-drawer')!;
const stageEl = document.getElementById('dv-stage')!;
const findBarEl = document.getElementById('dv-find-bar')!;
const findInputEl = document.getElementById('dv-find-input') as HTMLInputElement;
const findCountEl = document.getElementById('dv-find-count')!;

document.getElementById('dv-theme-btn')!.addEventListener('click', () => {
  currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
  applyTheme();
});

document.getElementById('dv-refresh-btn')!.addEventListener('click', () => {
  void reloadCurrentMode(true);
});

drawerBtnEl.addEventListener('click', () => {
  drawerOpen = !drawerOpen;
  drawerEl.classList.toggle('open', drawerOpen);
  drawerBtnEl.classList.toggle('active', drawerOpen);
  if (drawerOpen) {
    renderDrawerContent();
  }
  if (currentMode === 'pdf' || currentMode === 'slide') {
    schedulePdfRelayout();
  }
});

/* ---------- Mode Switcher & Toolbar Rendering ---------- */

function buildModeSwitcherHtml(): string {
  const btns: Array<{ mode: ViewMode; label: string }> = [];
  if (boot.docType === 'presentation' && boot.hasPdfBackend) {
    btns.push({ mode: 'slide', label: '放映' });
    btns.push({ mode: 'pdf', label: '滚屏' });
  } else if (boot.docType === 'document' && boot.hasFlow && boot.hasPdfBackend) {
    btns.push({ mode: 'flow', label: '流式' });
    btns.push({ mode: 'pdf', label: '原版 PDF' });
  } else if (boot.docType === 'spreadsheet' && boot.hasSheet && boot.hasPdfBackend) {
    btns.push({ mode: 'sheet', label: '表格' });
    btns.push({ mode: 'pdf', label: '原版 PDF' });
  } else if (boot.docType === 'pdf') {
    btns.push({ mode: 'pdf', label: '滚屏' });
    btns.push({ mode: 'slide', label: '单页' });
  }
  if (btns.length < 2) return '';
  return `<div class="dv-seg">${btns
    .map(
      (b) =>
        `<button class="dv-seg-btn${currentMode === b.mode ? ' active' : ''}" data-switch-mode="${b.mode}">${b.label}</button>`,
    )
    .join('')}</div>`;
}

function updateToolbar() {
  const switcher = buildModeSwitcherHtml();
  const isPdfLike = currentMode === 'pdf' || currentMode === 'slide';

  if (isPdfLike) {
    drawerBtnEl.style.display = 'inline-flex';
    const zoomText =
      zoomMode === 'fit-width'
        ? '适应宽'
        : zoomMode === 'fit-page'
          ? '适应页'
          : `${Math.round(zoomScale * 100)}%`;

    topCenterEl.innerHTML = `
      ${switcher}
      ${switcher ? '<span class="dv-sep"></span>' : ''}
      <div class="dv-page-ctrl">
        <button class="dv-icon-btn" id="dv-prev-page" title="上一页" ${currentPage <= 1 ? 'disabled' : ''}>${ICONS.prev}</button>
        <input class="dv-page-input" id="dv-page-input" type="text" inputmode="numeric" value="${pdfPageCount ? currentPage : ''}" />
        <span>/ ${pdfPageCount || '-'}</span>
        <button class="dv-icon-btn" id="dv-next-page" title="下一页" ${currentPage >= pdfPageCount ? 'disabled' : ''}>${ICONS.next}</button>
      </div>
      <span class="dv-sep"></span>
      <button class="dv-icon-btn" id="dv-zoom-out" title="缩小">${ICONS.minus}</button>
      <button class="dv-pill-btn" id="dv-zoom-fit" title="切换适应宽度 / 适应整页">${zoomText}</button>
      <button class="dv-icon-btn" id="dv-zoom-in" title="放大">${ICONS.plus}</button>
      ${
        currentMode === 'slide'
          ? `<button class="dv-icon-btn${filmstripVisible ? ' active' : ''}" id="dv-film-btn" title="底部缩略图条">${ICONS.film}</button>`
          : ''
      }
      <button class="dv-icon-btn${findOpen ? ' active' : ''}" id="dv-search-btn" title="搜索 (Ctrl+F)">${ICONS.search}</button>
    `;

    document.getElementById('dv-prev-page')?.addEventListener('click', () => goToPage(currentPage - 1));
    document.getElementById('dv-next-page')?.addEventListener('click', () => goToPage(currentPage + 1));
    const pageInput = document.getElementById('dv-page-input') as HTMLInputElement | null;
    pageInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const n = parseInt(pageInput.value, 10);
        if (Number.isFinite(n)) goToPage(n);
        pageInput.blur();
      }
    });
    document.getElementById('dv-zoom-out')?.addEventListener('click', () => adjustZoom(-0.15));
    document.getElementById('dv-zoom-in')?.addEventListener('click', () => adjustZoom(0.15));
    document.getElementById('dv-zoom-fit')?.addEventListener('click', () => {
      zoomMode = zoomMode === 'fit-width' ? 'fit-page' : 'fit-width';
      void relayoutPdfView();
    });
    document.getElementById('dv-film-btn')?.addEventListener('click', () => {
      filmstripVisible = !filmstripVisible;
      const strip = document.querySelector('.dv-filmstrip');
      strip?.classList.toggle('hidden', !filmstripVisible);
      document.getElementById('dv-film-btn')?.classList.toggle('active', filmstripVisible);
      schedulePdfRelayout();
    });
    document.getElementById('dv-search-btn')?.addEventListener('click', () => toggleFindBar());
  } else if (currentMode === 'flow') {
    const hasToc = Boolean(flowCache && flowCache.toc.length > 0);
    drawerBtnEl.style.display = hasToc ? 'inline-flex' : 'none';
    if (!hasToc && drawerOpen) {
      drawerOpen = false;
      drawerEl.classList.remove('open');
      drawerBtnEl.classList.remove('active');
    }
    const words = flowCache?.wordCount ? `${flowCache.wordCount.toLocaleString()} 字` : '';
    topCenterEl.innerHTML = `
      ${switcher}
      ${switcher ? '<span class="dv-sep"></span>' : ''}
      <button class="dv-pill-btn" id="dv-font-dec" title="减小字号">A−</button>
      <button class="dv-pill-btn" id="dv-font-inc" title="增大字号">A+</button>
      ${words ? `<span class="dv-stat-chip">${words}</span>` : ''}
    `;
    document.getElementById('dv-font-dec')?.addEventListener('click', () => setDocFontSize(docFontSize - 1));
    document.getElementById('dv-font-inc')?.addEventListener('click', () => setDocFontSize(docFontSize + 1));
  } else if (currentMode === 'sheet') {
    drawerBtnEl.style.display = 'none';
    if (drawerOpen) {
      drawerOpen = false;
      drawerEl.classList.remove('open');
      drawerBtnEl.classList.remove('active');
    }
    topCenterEl.innerHTML = `
      ${switcher}
      ${switcher ? '<span class="dv-sep"></span>' : ''}
      <input id="dv-sheet-search" class="dv-search-input" type="search" placeholder="筛选行内容…" value="${esc(sheetSearchQuery)}" />
      <span id="dv-sheet-stat" class="dv-stat-chip"></span>
    `;
    const searchEl = document.getElementById('dv-sheet-search') as HTMLInputElement | null;
    searchEl?.addEventListener('input', () => {
      sheetSearchQuery = searchEl.value;
      applySheetFilter();
    });
    updateSheetStat();
  } else {
    drawerBtnEl.style.display = 'none';
    topCenterEl.innerHTML = switcher;
  }

  topCenterEl.querySelectorAll<HTMLElement>('[data-switch-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.getAttribute('data-switch-mode') as ViewMode | null;
      if (next && next !== currentMode) {
        void switchMode(next);
      }
    });
  });
}

function setDocFontSize(next: number) {
  docFontSize = Math.max(12, Math.min(21, next));
  document.documentElement.style.setProperty('--dv-doc-font-size', `${docFontSize}px`);
  showToast(`字号 ${docFontSize}px`);
}

/* ---------- Loading / Error Views ---------- */

function showLoading(title: string, subtitle: string, fallbackBtn?: { label: string; onClick: () => void }) {
  stageEl.innerHTML = `
    <div class="dv-center-card">
      <div class="dv-status-box">
        <div class="dv-spinner"></div>
        <h2 class="dv-status-title">${esc(title)}</h2>
        <p class="dv-status-sub">${esc(subtitle)}</p>
        ${fallbackBtn ? `<button id="dv-fallback-btn" class="dv-link-btn">${esc(fallbackBtn.label)}</button>` : ''}
      </div>
    </div>
  `;
  if (fallbackBtn) {
    document.getElementById('dv-fallback-btn')?.addEventListener('click', fallbackBtn.onClick);
  }
}

function showError(title: string, detail: string) {
  stageEl.innerHTML = `
    <div class="dv-center-card">
      <div class="dv-status-box">
        <h2 class="dv-status-title">${esc(title)}</h2>
        <p class="dv-status-sub">${esc(detail)}</p>
      </div>
    </div>
  `;
}

/* ---------- PDF.js Engine (PDF, PPT, Word Original PDF) ---------- */

async function loadPdfJsLib() {
  if (pdfjsLib) return pdfjsLib;
  // Runtime ESM import served from loopback /_assets/pdfjs/pdf.min.mjs
  const dynamicImport = new Function('u', 'return import(u)') as (u: string) => Promise<unknown>;
  pdfjsLib = await dynamicImport(boot!.urls.pdfJsLib);
  pdfjsLib.GlobalWorkerOptions.workerSrc = boot!.urls.pdfJsWorker;
  return pdfjsLib;
}

async function ensurePdfDocumentLoaded(forceReload = false): Promise<boolean> {
  if (pdfDoc && !forceReload) return true;
  if (forceReload && pdfDoc) {
    try {
      await pdfDoc.destroy();
    } catch {
      // Ignore
    }
    pdfDoc = null;
    pdfPageCount = 0;
    pageTextCache.clear();
    pdfOutlineItems = [];
  }

  let pdfUrl = boot!.urls.pdf || '';

  // For Office documents, ensure conversion is complete via ./prepare when not cached
  if (boot!.docType !== 'pdf' && (!boot!.pdfReady || forceReload) && boot!.urls.prepare) {
    showLoading(
      boot!.fileName,
      '正在通过本机 Office / WPS 生成高保真页面…',
      boot!.hasHtmlFallback
        ? {
            label: '先看内置快速预览',
            onClick: () => void switchMode('html'),
          }
        : undefined,
    );
    try {
      const resp = await fetch(`${boot!.urls.prepare}?t=${Date.now()}`, { cache: 'no-store' });
      const prep = (await resp.json()) as { mode?: string; url?: string; error?: string };
      if (prep.mode === 'pdf' && prep.url) {
        pdfUrl = prep.url;
        boot!.pdfReady = true;
      } else {
        // Fallback to HTML viewer if converter failed
        await switchMode('html');
        return false;
      }
    } catch {
      if (boot!.hasHtmlFallback) {
        await switchMode('html');
        return false;
      }
      showError('转换预览失败', '请尝试刷新或通过卡片菜单使用默认应用打开。');
      return false;
    }
  } else {
    showLoading(boot!.fileName, '正在载入高清文档…');
  }

  try {
    const lib = await loadPdfJsLib();
    const cacheBusted = `${pdfUrl}${pdfUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;
    const loadingTask = lib.getDocument({
      url: cacheBusted,
      cMapUrl: boot!.urls.cMapUrl,
      cMapPacked: true,
      standardFontDataUrl: boot!.urls.standardFontDataUrl,
    });
    pdfDoc = await loadingTask.promise;
    pdfPageCount = pdfDoc.numPages || 0;
    currentPage = Math.max(1, Math.min(currentPage, pdfPageCount || 1));
    void loadPdfOutline();
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showError('无法加载 PDF 文档', msg);
    return false;
  }
}

async function loadPdfOutline() {
  if (!pdfDoc) return;
  pdfOutlineItems = [];
  try {
    const raw = await pdfDoc.getOutline();
    if (!Array.isArray(raw) || raw.length === 0) return;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const walk = async (nodes: any[], level: number) => {
      for (const node of nodes) {
        let pageNum = 1;
        try {
          let dest = node.dest;
          if (typeof dest === 'string') {
            dest = await pdfDoc.getDestination(dest);
          }
          if (Array.isArray(dest) && dest[0]) {
            const idx = await pdfDoc.getPageIndex(dest[0]);
            pageNum = idx + 1;
          }
        } catch {
          // Keep page 1
        }
        if (node.title) {
          pdfOutlineItems.push({ title: String(node.title).trim(), page: pageNum, level });
        }
        if (Array.isArray(node.items) && node.items.length > 0 && level < 4) {
          await walk(node.items, level + 1);
        }
      }
    };
    await walk(raw, 1);
    if (drawerOpen) renderDrawerContent();
  } catch {
    // No outline available
  }
}

function computePageScale(pageWidth: number, pageHeight: number, isSlide: boolean): number {
  const rect = stageEl.getBoundingClientRect();
  const availW = Math.max(240, rect.width - (isSlide ? 68 : 34));
  const filmH = isSlide && filmstripVisible ? 86 : 0;
  const availH = Math.max(200, rect.height - filmH - 36);

  if (zoomMode === 'fit-width') {
    return Math.max(0.35, Math.min(2.6, availW / pageWidth));
  }
  if (zoomMode === 'fit-page') {
    return Math.max(0.35, Math.min(2.6, Math.min(availW / pageWidth, availH / pageHeight)));
  }
  return Math.max(0.4, Math.min(3.0, zoomScale));
}

async function renderSinglePdfCanvas(pageNum: number, container: HTMLElement, scale: number, epoch: number) {
  if (!pdfDoc || epoch !== pdfRenderEpoch) return;
  const page = await pdfDoc.getPage(pageNum);
  if (epoch !== pdfRenderEpoch) return;

  const viewport = page.getViewport({ scale });
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const cssW = Math.floor(viewport.width);
  const cssH = Math.floor(viewport.height);

  container.style.width = `${cssW}px`;
  container.style.height = `${cssH}px`;
  container.innerHTML = '';

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
  canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  container.appendChild(canvas);

  const textLayerDiv = document.createElement('div');
  textLayerDiv.className = 'dv-text-layer';
  textLayerDiv.style.setProperty('--scale-factor', String(scale));
  container.appendChild(textLayerDiv);

  const badge = document.createElement('span');
  badge.className = 'dv-pdf-page-num';
  badge.textContent = `${pageNum} / ${pdfPageCount}`;
  container.appendChild(badge);

  const ctx = canvas.getContext('2d');
  if (ctx) {
    const renderTask = page.render({
      canvasContext: ctx,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
    });
    await renderTask.promise;
  }

  if (epoch !== pdfRenderEpoch) return;

  // Render transparent selectable text layer
  try {
    if (pdfjsLib?.TextLayer) {
      const textLayer = new pdfjsLib.TextLayer({
        textContentSource: page.streamTextContent(),
        container: textLayerDiv,
        viewport,
      });
      await textLayer.render();
      if (findQuery.trim()) {
        highlightTextLayerMatches(textLayerDiv, findQuery.trim());
      }
    }
  } catch {
    // Text layer is optional enhancement; canvas remains sharp
  }
}

function highlightTextLayerMatches(layerEl: HTMLElement, query: string) {
  const q = query.toLowerCase();
  layerEl.querySelectorAll('span').forEach((span) => {
    const txt = (span.textContent || '').toLowerCase();
    span.classList.toggle('dv-hit', Boolean(q) && txt.includes(q));
  });
}

async function renderPdfContinuous() {
  if (!pdfDoc) return;
  if (pdfPageObserver) {
    pdfPageObserver.disconnect();
    pdfPageObserver = null;
  }
  pdfRenderEpoch++;
  const epoch = pdfRenderEpoch;
  renderedPages.clear();

  const firstPage = await pdfDoc.getPage(1);
  const baseVp = firstPage.getViewport({ scale: 1 });
  const scale = computePageScale(baseVp.width, baseVp.height, false);
  zoomScale = scale;

  updateToolbar();

  const scrollWrap = document.createElement('div');
  scrollWrap.className = 'dv-pdf-scroll';
  stageEl.innerHTML = '';
  stageEl.appendChild(scrollWrap);

  const estW = Math.floor(baseVp.width * scale);
  const estH = Math.floor(baseVp.height * scale);

  for (let i = 1; i <= pdfPageCount; i++) {
    const pageBox = document.createElement('div');
    pageBox.className = 'dv-pdf-page';
    pageBox.dataset.page = String(i);
    pageBox.style.width = `${estW}px`;
    pageBox.style.height = `${estH}px`;
    scrollWrap.appendChild(pageBox);
  }

  pdfPageObserver = new IntersectionObserver(
    (entries) => {
      if (epoch !== pdfRenderEpoch) return;
      let bestVisiblePage = currentPage;
      let bestRatio = 0;

      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const p = Number(el.dataset.page);
        if (entry.isIntersecting) {
          if (!renderedPages.has(p)) {
            renderedPages.add(p);
            void renderSinglePdfCanvas(p, el, scale, epoch);
          }
          if (entry.intersectionRatio > bestRatio) {
            bestRatio = entry.intersectionRatio;
            bestVisiblePage = p;
          }
        }
      }

      if (bestRatio > 0 && bestVisiblePage !== currentPage) {
        currentPage = bestVisiblePage;
        syncPageIndicator();
      }
    },
    { root: stageEl, rootMargin: '450px 0px', threshold: [0.05, 0.4, 0.75] },
  );

  scrollWrap.querySelectorAll('.dv-pdf-page').forEach((el) => pdfPageObserver!.observe(el));

  if (currentPage > 1) {
    const target = scrollWrap.querySelector<HTMLElement>(`.dv-pdf-page[data-page="${currentPage}"]`);
    target?.scrollIntoView({ block: 'start' });
  }
}

async function renderSlideStage() {
  if (!pdfDoc) return;
  if (pdfPageObserver) {
    pdfPageObserver.disconnect();
    pdfPageObserver = null;
  }
  pdfRenderEpoch++;
  const epoch = pdfRenderEpoch;

  stageEl.innerHTML = `
    <div class="dv-slide-stage">
      <div class="dv-slide-viewport" id="dv-slide-vp">
        <button class="dv-slide-nav prev" id="dv-slide-prev" title="上一页 (←)">${ICONS.prev}</button>
        <div class="dv-pdf-page" id="dv-active-slide"></div>
        <button class="dv-slide-nav next" id="dv-slide-next" title="下一页 (→)">${ICONS.next}</button>
      </div>
      <div class="dv-filmstrip${filmstripVisible ? '' : ' hidden'}" id="dv-filmstrip"></div>
    </div>
  `;

  document.getElementById('dv-slide-prev')?.addEventListener('click', () => goToPage(currentPage - 1));
  document.getElementById('dv-slide-next')?.addEventListener('click', () => goToPage(currentPage + 1));

  await renderActiveSlide(epoch);
  void populateFilmstrip(epoch);
}

async function renderActiveSlide(epoch = pdfRenderEpoch) {
  if (!pdfDoc || epoch !== pdfRenderEpoch) return;
  const slideBox = document.getElementById('dv-active-slide');
  if (!slideBox) return;

  const page = await pdfDoc.getPage(currentPage);
  if (epoch !== pdfRenderEpoch) return;
  const baseVp = page.getViewport({ scale: 1 });
  const scale = computePageScale(baseVp.width, baseVp.height, true);
  zoomScale = scale;

  updateToolbar();
  await renderSinglePdfCanvas(currentPage, slideBox, scale, epoch);

  const prevBtn = document.getElementById('dv-slide-prev') as HTMLButtonElement | null;
  const nextBtn = document.getElementById('dv-slide-next') as HTMLButtonElement | null;
  if (prevBtn) prevBtn.disabled = currentPage <= 1;
  if (nextBtn) nextBtn.disabled = currentPage >= pdfPageCount;

  // Highlight active filmstrip tile
  const strip = document.getElementById('dv-filmstrip');
  if (strip) {
    strip.querySelectorAll<HTMLElement>('.dv-film-item').forEach((item) => {
      const isCur = Number(item.dataset.page) === currentPage;
      item.classList.toggle('active', isCur);
      if (isCur) item.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    });
  }
  syncDrawerActivePage();
}

async function populateFilmstrip(epoch: number) {
  const strip = document.getElementById('dv-filmstrip');
  if (!strip || !pdfDoc) return;
  strip.innerHTML = '';

  const maxThumbs = Math.min(pdfPageCount, 60);
  for (let i = 1; i <= maxThumbs; i++) {
    const btn = document.createElement('button');
    btn.className = `dv-film-item${i === currentPage ? ' active' : ''}`;
    btn.dataset.page = String(i);
    btn.innerHTML = `<span class="dv-film-idx">${i}</span>`;
    btn.addEventListener('click', () => goToPage(i));
    strip.appendChild(btn);
  }

  for (let i = 1; i <= maxThumbs; i++) {
    if (epoch !== pdfRenderEpoch) return;
    const btn = strip.querySelector<HTMLElement>(`.dv-film-item[data-page="${i}"]`);
    if (!btn) continue;
    try {
      const page = await pdfDoc.getPage(i);
      if (epoch !== pdfRenderEpoch) return;
      const vp0 = page.getViewport({ scale: 1 });
      const thumbScale = (62 / vp0.height) * Math.min(window.devicePixelRatio || 1, 2);
      const vp = page.getViewport({ scale: thumbScale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(vp.width));
      canvas.height = Math.max(1, Math.floor(vp.height));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
      }
      if (epoch !== pdfRenderEpoch) return;
      btn.insertBefore(canvas, btn.firstChild);
    } catch {
      // Ignore individual thumb failure
    }
  }
}

function syncPageIndicator() {
  const input = document.getElementById('dv-page-input') as HTMLInputElement | null;
  if (input && document.activeElement !== input) {
    input.value = String(currentPage);
  }
  const prev = document.getElementById('dv-prev-page') as HTMLButtonElement | null;
  const next = document.getElementById('dv-next-page') as HTMLButtonElement | null;
  if (prev) prev.disabled = currentPage <= 1;
  if (next) next.disabled = currentPage >= pdfPageCount;
  syncDrawerActivePage();
}

function syncDrawerActivePage() {
  if (!drawerOpen) return;
  drawerEl.querySelectorAll<HTMLElement>('.dv-thumb-card').forEach((card) => {
    card.classList.toggle('active', Number(card.dataset.page) === currentPage);
  });
}

function goToPage(target: number) {
  if (!pdfPageCount) return;
  const clamped = Math.max(1, Math.min(pdfPageCount, target));
  currentPage = clamped;
  syncPageIndicator();

  if (currentMode === 'slide') {
    void renderActiveSlide();
  } else if (currentMode === 'pdf') {
    const el = stageEl.querySelector<HTMLElement>(`.dv-pdf-page[data-page="${clamped}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function adjustZoom(delta: number) {
  zoomMode = 'custom';
  zoomScale = Math.max(0.45, Math.min(2.8, Math.round((zoomScale + delta) * 20) / 20));
  void relayoutPdfView();
}

async function relayoutPdfView() {
  if (!pdfDoc) return;
  if (currentMode === 'slide') {
    await renderActiveSlide();
  } else if (currentMode === 'pdf') {
    await renderPdfContinuous();
  }
}

let resizeTimer: number | null = null;
function schedulePdfRelayout() {
  if (zoomMode === 'custom') return;
  if (resizeTimer !== null) window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    resizeTimer = null;
    if (currentMode === 'pdf' || currentMode === 'slide') {
      void relayoutPdfView();
    }
  }, 160);
}

new ResizeObserver(() => {
  if (currentMode === 'pdf' || currentMode === 'slide') {
    schedulePdfRelayout();
  }
}).observe(stageEl);

/* ---------- In-Page Search (PDF / PPT) ---------- */

function toggleFindBar(forceState?: boolean) {
  findOpen = forceState !== undefined ? forceState : !findOpen;
  findBarEl.classList.toggle('open', findOpen);
  document.getElementById('dv-search-btn')?.classList.toggle('active', findOpen);
  if (findOpen) {
    findInputEl.focus();
    findInputEl.select();
  } else {
    findQuery = '';
    findInputEl.value = '';
    findMatchedPages = [];
    findCursor = -1;
    findCountEl.textContent = '';
    stageEl.querySelectorAll('.dv-text-layer .dv-hit').forEach((el) => el.classList.remove('dv-hit'));
  }
}

async function runPdfSearch(q: string) {
  findQuery = q;
  findMatchedPages = [];
  findCursor = -1;
  const trimmed = q.trim().toLowerCase();

  stageEl.querySelectorAll<HTMLElement>('.dv-text-layer').forEach((layer) => {
    highlightTextLayerMatches(layer, trimmed);
  });

  if (!trimmed || !pdfDoc) {
    findCountEl.textContent = '';
    return;
  }

  findCountEl.textContent = '…';
  for (let p = 1; p <= pdfPageCount; p++) {
    let text = pageTextCache.get(p);
    if (text === undefined) {
      try {
        const page = await pdfDoc.getPage(p);
        const tc = await page.getTextContent();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const extracted = String(tc.items.map((it: any) => it.str || '').join(' ')).toLowerCase();
        text = extracted;
        pageTextCache.set(p, extracted);
      } catch {
        text = '';
      }
    }
    if (text && text.includes(trimmed)) {
      findMatchedPages.push(p);
    }
  }

  if (findMatchedPages.length === 0) {
    findCountEl.textContent = '0 / 0';
  } else {
    findCursor = 0;
    findCountEl.textContent = `1 / ${findMatchedPages.length} 页`;
    goToPage(findMatchedPages[0]);
  }
}

function stepPdfSearch(dir: 1 | -1) {
  if (findMatchedPages.length === 0) return;
  findCursor = (findCursor + dir + findMatchedPages.length) % findMatchedPages.length;
  findCountEl.textContent = `${findCursor + 1} / ${findMatchedPages.length} 页`;
  goToPage(findMatchedPages[findCursor]);
}

let findDebounce: number | null = null;
findInputEl.addEventListener('input', () => {
  if (findDebounce !== null) window.clearTimeout(findDebounce);
  findDebounce = window.setTimeout(() => {
    findDebounce = null;
    void runPdfSearch(findInputEl.value);
  }, 180);
});
findInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') stepPdfSearch(e.shiftKey ? -1 : 1);
  if (e.key === 'Escape') toggleFindBar(false);
});
document.getElementById('dv-find-prev')!.addEventListener('click', () => stepPdfSearch(-1));
document.getElementById('dv-find-next')!.addEventListener('click', () => stepPdfSearch(1));
document.getElementById('dv-find-close')!.addEventListener('click', () => toggleFindBar(false));

/* ---------- Left Drawer (Outline TOC + Page Thumbnails) ---------- */

function renderDrawerContent() {
  if (!drawerOpen) return;

  if (currentMode === 'flow') {
    const toc = flowCache?.toc || [];
    drawerEl.innerHTML = `
      <div class="dv-drawer-tabs"><button class="dv-drawer-tab active">文档目录</button></div>
      <div class="dv-drawer-list">
        ${
          toc.length > 0
            ? toc
                .map(
                  (item) =>
                    `<button class="dv-toc-item" data-level="${item.level}" data-toc-id="${esc(item.id)}" title="${esc(item.text)}">${esc(item.text)}</button>`,
                )
                .join('')
            : '<div class="dv-empty-note" style="font-size:12px">当前文档无标题目录</div>'
        }
      </div>
    `;
    drawerEl.querySelectorAll<HTMLElement>('[data-toc-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-toc-id');
        if (!id) return;
        const target = document.getElementById(id);
        target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        drawerEl.querySelectorAll('.dv-toc-item').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    return;
  }

  // PDF / PPT Drawer: Outline & Thumbnails tabs
  const hasOutline = pdfOutlineItems.length > 0;
  if (!hasOutline && drawerTab === 'toc') drawerTab = 'thumbs';

  drawerEl.innerHTML = `
    <div class="dv-drawer-tabs">
      ${hasOutline ? `<button class="dv-drawer-tab${drawerTab === 'toc' ? ' active' : ''}" data-dtab="toc">目录</button>` : ''}
      <button class="dv-drawer-tab${drawerTab === 'thumbs' ? ' active' : ''}" data-dtab="thumbs">缩略图 (${pdfPageCount})</button>
    </div>
    <div class="dv-drawer-list" id="dv-drawer-list"></div>
  `;

  drawerEl.querySelectorAll<HTMLElement>('[data-dtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      drawerTab = (btn.getAttribute('data-dtab') as 'toc' | 'thumbs') || 'thumbs';
      renderDrawerContent();
    });
  });

  const listEl = document.getElementById('dv-drawer-list')!;
  if (drawerTab === 'toc' && hasOutline) {
    listEl.innerHTML = pdfOutlineItems
      .map(
        (it) =>
          `<button class="dv-toc-item" data-level="${it.level}" data-jump-page="${it.page}" title="${esc(it.title)}">${esc(it.title)}</button>`,
      )
      .join('');
    listEl.querySelectorAll<HTMLElement>('[data-jump-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = Number(btn.getAttribute('data-jump-page'));
        if (Number.isFinite(p)) goToPage(p);
      });
    });
  } else {
    void renderDrawerThumbnails(listEl, pdfRenderEpoch);
  }
}

async function renderDrawerThumbnails(listEl: HTMLElement, epoch: number) {
  if (!pdfDoc) return;
  listEl.innerHTML = '';
  const limit = Math.min(pdfPageCount, 60);

  for (let i = 1; i <= limit; i++) {
    const card = document.createElement('button');
    card.className = `dv-thumb-card${i === currentPage ? ' active' : ''}`;
    card.dataset.page = String(i);
    card.innerHTML = `<span class="dv-thumb-label">${i}</span>`;
    card.addEventListener('click', () => goToPage(i));
    listEl.appendChild(card);
  }

  for (let i = 1; i <= limit; i++) {
    if (epoch !== pdfRenderEpoch || !drawerOpen || drawerTab !== 'thumbs') return;
    const card = listEl.querySelector<HTMLElement>(`.dv-thumb-card[data-page="${i}"]`);
    if (!card) continue;
    try {
      const page = await pdfDoc.getPage(i);
      if (epoch !== pdfRenderEpoch) return;
      const vp0 = page.getViewport({ scale: 1 });
      const s = 172 / vp0.width;
      const vp = page.getViewport({ scale: s });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(vp.width));
      canvas.height = Math.max(1, Math.floor(vp.height));
      const ctx = canvas.getContext('2d');
      if (ctx) await page.render({ canvasContext: ctx, viewport: vp }).promise;
      if (epoch !== pdfRenderEpoch) return;
      card.insertBefore(canvas, card.firstChild);
    } catch {
      // Ignore
    }
  }
}

/* ---------- Word Flow View ---------- */

async function renderWordFlow(forceReload = false) {
  if (!boot!.urls.flow) {
    showError('不支持流式预览', '请切换到原版 PDF 视图。');
    return;
  }
  if (!flowCache || forceReload) {
    showLoading(boot!.fileName, '正在排版文档…');
    try {
      const resp = await fetch(`${boot!.urls.flow}?t=${Date.now()}`, { cache: 'no-store' });
      flowCache = (await resp.json()) as WordFlowData;
    } catch (err) {
      showError('文档加载失败', err instanceof Error ? err.message : String(err));
      return;
    }
  }

  if (!flowCache.ok) {
    if (boot!.hasPdfBackend) {
      await switchMode('pdf');
      return;
    }
    showError('文档解析失败', flowCache.error || '未知错误');
    return;
  }

  updateToolbar();
  stageEl.innerHTML = `
    <div class="dv-flow-scroll">
      <article class="dv-paper">${flowCache.html}</article>
    </div>
  `;

  // Click any embedded Word image to zoom in lightbox
  stageEl.querySelectorAll<HTMLImageElement>('.dv-paper img').forEach((img) => {
    img.addEventListener('click', () => {
      const lbImg = lightboxEl.querySelector('img')!;
      lbImg.src = img.src;
      lbImg.alt = img.alt;
      lightboxEl.classList.add('open');
    });
  });

  if (drawerOpen) renderDrawerContent();
}

/* ---------- Excel / CSV Interactive Grid ---------- */

function cellText(cell: string | SheetCell | undefined): string {
  if (cell === undefined || cell === null) return '';
  return typeof cell === 'string' ? cell : cell.v;
}

function cellKind(cell: string | SheetCell | undefined): 'n' | 'b' | 'd' | '' {
  if (!cell || typeof cell === 'string') return '';
  return cell.t || '';
}

function updateSheetStat(visibleRows?: number) {
  const el = document.getElementById('dv-sheet-stat');
  if (!el || !sheetCache || !sheetCache.sheets[activeSheetIdx]) return;
  const sh = sheetCache.sheets[activeSheetIdx];
  if (sheetSearchQuery.trim() && visibleRows !== undefined) {
    el.textContent = `匹配 ${visibleRows} / ${sh.rowsCount} 行`;
  } else {
    el.textContent = `${sh.rowsCount} 行 × ${sh.colsCount} 列${sh.truncated ? '（已截断）' : ''}`;
  }
}

function buildActiveSheetTableHtml(sheet: SpreadsheetSheetData): string {
  if (sheet.rowsCount <= 0 || sheet.colsCount <= 0) {
    return `<div class="dv-empty-note">当前工作表为空</div>`;
  }

  const mergeMaster = new Map<string, { rs: number; cs: number }>();
  const mergeCovered = new Set<string>();
  for (const mg of sheet.merges) {
    mergeMaster.set(`${mg.r},${mg.c}`, { rs: mg.rs, cs: mg.cs });
    for (let r = mg.r; r < mg.r + mg.rs; r++) {
      for (let c = mg.c; c < mg.c + mg.cs; c++) {
        if (r !== mg.r || c !== mg.c) mergeCovered.add(`${r},${c}`);
      }
    }
  }

  const colgroup = ['<col style="width:44px">'];
  for (let c = 0; c < sheet.colsCount; c++) {
    const w = sheet.colWidths[c];
    colgroup.push(w ? `<col style="min-width:${w}px">` : '<col>');
  }

  const headCols = ['<th class="rn-col"></th>'];
  for (let c = 0; c < sheet.colsCount; c++) {
    headCols.push(`<th>${indexToColLetters(c)}</th>`);
  }

  const bodyRows: string[] = [];
  for (let r = 0; r < sheet.rowsCount; r++) {
    const row = sheet.rows[r] || [];
    const tds: string[] = [`<td class="rn-col">${r + 1}</td>`];
    for (let c = 0; c < sheet.colsCount; c++) {
      const key = `${r},${c}`;
      if (mergeCovered.has(key)) continue;
      const mg = mergeMaster.get(key);
      const spanAttr =
        (mg && mg.cs > 1 ? ` colspan="${mg.cs}"` : '') +
        (mg && mg.rs > 1 ? ` rowspan="${mg.rs}"` : '');
      const rawCell = row[c];
      const text = cellText(rawCell);
      const kind = cellKind(rawCell);
      const cls = kind === 'n' ? ' class="num"' : kind === 'd' ? ' class="date"' : kind === 'b' ? ' class="bool"' : '';
      const ref = `${indexToColLetters(c)}${r + 1}`;
      tds.push(`<td data-ref="${ref}"${spanAttr}${cls}>${esc(text)}</td>`);
    }
    bodyRows.push(`<tr>${tds.join('')}</tr>`);
  }

  return `<table class="dv-grid"><colgroup>${colgroup.join('')}</colgroup><thead><tr>${headCols.join('')}</tr></thead><tbody>${bodyRows.join('')}</tbody></table>`;
}

function applySheetFilter() {
  const q = sheetSearchQuery.trim().toLowerCase();
  const tbody = stageEl.querySelector('.dv-grid tbody');
  if (!tbody) return;

  let visibleCount = 0;
  tbody.querySelectorAll<HTMLTableRowElement>('tr').forEach((tr) => {
    const rowText = (tr.textContent || '').toLowerCase();
    const match = !q || rowText.includes(q);
    tr.classList.toggle('hidden-row', !match);
    if (match) visibleCount++;
  });
  updateSheetStat(visibleCount);
}

function renderActiveSheetDom() {
  if (!sheetCache || sheetCache.sheets.length === 0) return;
  const sheet = sheetCache.sheets[activeSheetIdx] || sheetCache.sheets[0];

  stageEl.innerHTML = `
    <div class="dv-sheet-container">
      <div class="dv-formula-bar">
        <span id="dv-cell-ref" class="dv-cell-ref">A1</span>
        <span id="dv-cell-preview" class="dv-cell-preview placeholder">点击任意单元格查看完整内容，双击或点击右侧复制</span>
        <button id="dv-cell-copy" class="dv-icon-btn" title="复制单元格内容" disabled>${ICONS.copy}</button>
      </div>
      <div class="dv-grid-scroll">${buildActiveSheetTableHtml(sheet)}</div>
      <footer class="dv-sheet-tabs">
        <div class="dv-sheet-tab-list">
          ${sheetCache.sheets
            .map(
              (s, idx) =>
                `<button class="dv-sheet-tab${idx === activeSheetIdx ? ' active' : ''}" data-sheet-idx="${idx}">${esc(s.name)}</button>`,
            )
            .join('')}
        </div>
        <span class="dv-stat-chip">${sheetCache.sheets.length} 个工作表</span>
      </footer>
    </div>
  `;

  let selectedValue = '';
  const refEl = document.getElementById('dv-cell-ref')!;
  const previewEl = document.getElementById('dv-cell-preview')!;
  const copyBtn = document.getElementById('dv-cell-copy') as HTMLButtonElement;

  const gridEl = stageEl.querySelector('.dv-grid');
  gridEl?.addEventListener('click', (ev) => {
    const td = (ev.target as HTMLElement | null)?.closest<HTMLTableCellElement>('td[data-ref]');
    if (!td) return;
    gridEl.querySelectorAll('td.selected').forEach((c) => c.classList.remove('selected'));
    td.classList.add('selected');
    selectedValue = td.textContent || '';
    refEl.textContent = td.dataset.ref || '';
    previewEl.textContent = selectedValue || '（空单元格）';
    previewEl.classList.toggle('placeholder', !selectedValue);
    copyBtn.disabled = !selectedValue;
  });

  gridEl?.addEventListener('dblclick', async (ev) => {
    const td = (ev.target as HTMLElement | null)?.closest<HTMLTableCellElement>('td[data-ref]');
    if (!td) return;
    const text = td.textContent || '';
    if (text && (await copyText(text))) {
      showToast(`已复制 ${td.dataset.ref}`);
    }
  });

  copyBtn.addEventListener('click', async () => {
    if (selectedValue && (await copyText(selectedValue))) {
      showToast('已复制单元格');
    }
  });

  stageEl.querySelectorAll<HTMLElement>('[data-sheet-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-sheet-idx'));
      if (Number.isFinite(idx) && idx !== activeSheetIdx) {
        activeSheetIdx = idx;
        renderActiveSheetDom();
        applySheetFilter();
      }
    });
  });

  applySheetFilter();
}

async function renderSpreadsheet(forceReload = false) {
  if (!boot!.urls.sheet) {
    showError('不支持交互表格预览', '请切换到原版 PDF 视图。');
    return;
  }
  if (!sheetCache || forceReload) {
    showLoading(boot!.fileName, '正在解析工作表数据…');
    try {
      const resp = await fetch(`${boot!.urls.sheet}?t=${Date.now()}`, { cache: 'no-store' });
      sheetCache = (await resp.json()) as SpreadsheetWorkbookData;
    } catch (err) {
      showError('表格加载失败', err instanceof Error ? err.message : String(err));
      return;
    }
  }

  if (!sheetCache.ok || sheetCache.sheets.length === 0) {
    if (boot!.hasPdfBackend) {
      await switchMode('pdf');
      return;
    }
    showError('表格解析失败', sheetCache.error || '工作簿中未找到有效工作表');
    return;
  }

  activeSheetIdx = Math.min(activeSheetIdx, sheetCache.sheets.length - 1);
  updateToolbar();
  renderActiveSheetDom();
}

/* ---------- HTML Fallback Mode ---------- */

function renderHtmlFallback() {
  updateToolbar();
  const src = `${boot!.urls.htmlFallback || './html-view'}?t=${Date.now()}`;
  stageEl.innerHTML = `<iframe class="dv-fallback-frame" src="${esc(src)}"></iframe>`;
}

/* ---------- Mode Orchestration ---------- */

async function switchMode(mode: ViewMode, forceReload = false) {
  currentMode = mode;
  if (mode !== 'pdf' && mode !== 'slide' && findOpen) {
    toggleFindBar(false);
  }
  if (mode === 'slide') {
    zoomMode = 'fit-page';
  } else if (mode === 'pdf') {
    zoomMode = 'fit-width';
  }

  updateToolbar();

  if (mode === 'flow') {
    await renderWordFlow(forceReload);
  } else if (mode === 'sheet') {
    await renderSpreadsheet(forceReload);
  } else if (mode === 'html') {
    renderHtmlFallback();
  } else if (mode === 'slide') {
    const ok = await ensurePdfDocumentLoaded(forceReload);
    if (ok) await renderSlideStage();
  } else if (mode === 'pdf') {
    const ok = await ensurePdfDocumentLoaded(forceReload);
    if (ok) await renderPdfContinuous();
  }
}

async function reloadCurrentMode(force = true) {
  await switchMode(currentMode, force);
  showToast('已刷新');
}

/* ---------- Keyboard & Wheel Shortcuts ---------- */

window.addEventListener('keydown', (e) => {
  const activeTag = (document.activeElement?.tagName || '').toLowerCase();
  const isTyping = activeTag === 'input' || activeTag === 'textarea';

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    if (currentMode === 'pdf' || currentMode === 'slide') {
      e.preventDefault();
      toggleFindBar(true);
    } else if (currentMode === 'sheet') {
      e.preventDefault();
      const input = document.getElementById('dv-sheet-search') as HTMLInputElement | null;
      input?.focus();
      input?.select();
    }
    return;
  }

  if (e.key === 'Escape') {
    if (lightboxEl.classList.contains('open')) {
      lightboxEl.classList.remove('open');
      return;
    }
    if (findOpen) {
      toggleFindBar(false);
      return;
    }
  }

  if (isTyping) return;

  if (currentMode === 'slide') {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') {
      e.preventDefault();
      goToPage(currentPage + 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
      e.preventDefault();
      goToPage(currentPage - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      goToPage(1);
    } else if (e.key === 'End') {
      e.preventDefault();
      goToPage(pdfPageCount);
    }
  }

  if (currentMode === 'pdf' || currentMode === 'slide') {
    if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      adjustZoom(0.15);
    } else if ((e.ctrlKey || e.metaKey) && e.key === '-') {
      e.preventDefault();
      adjustZoom(-0.15);
    } else if ((e.ctrlKey || e.metaKey) && e.key === '0') {
      e.preventDefault();
      zoomMode = currentMode === 'slide' ? 'fit-page' : 'fit-width';
      void relayoutPdfView();
    }
  }
});

stageEl.addEventListener(
  'wheel',
  (e) => {
    if ((e.ctrlKey || e.metaKey) && (currentMode === 'pdf' || currentMode === 'slide')) {
      e.preventDefault();
      adjustZoom(e.deltaY < 0 ? 0.12 : -0.12);
    }
  },
  { passive: false },
);

void switchMode(currentMode, false);
