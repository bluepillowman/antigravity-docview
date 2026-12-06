import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DeliverableCategory } from '../shared/types.js';

export type OfficeDocKind = 'presentation' | 'document' | 'spreadsheet';

const PRESENTATION_EXTS = new Set(['.pptx', '.ppt', '.ppsx', '.pps', '.odp']);
const DOCUMENT_EXTS = new Set(['.docx', '.doc', '.rtf', '.odt']);
const SPREADSHEET_EXTS = new Set(['.xlsx', '.xls', '.xlsm', '.ods']);

const MAX_CACHED_PDFS = 40;
const CONVERT_TIMEOUT_MS = 35_000;

export function getOfficeDocKind(filePath: string, category?: DeliverableCategory): OfficeDocKind | null {
  const ext = path.extname(filePath).toLowerCase();
  if (PRESENTATION_EXTS.has(ext) || category === 'presentation') return 'presentation';
  if (DOCUMENT_EXTS.has(ext) || category === 'document') return 'document';
  if (SPREADSHEET_EXTS.has(ext) || category === 'spreadsheet') return 'spreadsheet';
  return null;
}

export function isOfficePreviewable(filePath: string, category?: DeliverableCategory): boolean {
  return getOfficeDocKind(filePath, category) !== null;
}

export interface OfficePdfResult {
  ok: boolean;
  pdfPath?: string;
  engine?: 'libreoffice' | 'wps' | 'office' | 'cache';
  error?: string;
}

function execFileAsync(
  command: string,
  args: string[],
  options: { timeout: number; env?: NodeJS.ProcessEnv },
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        timeout: options.timeout,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
        env: options.env ? { ...process.env, ...options.env } : process.env,
      },
      (err, stdout, stderr) => {
        if (err) {
          const detail = (stderr || stdout || err.message || '').trim();
          reject(new Error(detail || err.message));
          return;
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      },
    );
  });
}

function findLibreOfficeBinary(): string | null {
  const candidates: string[] = [];
  if (process.env.DOCVIEW_SOFFICE_PATH) {
    candidates.push(process.env.DOCVIEW_SOFFICE_PATH);
  }
  if (process.platform === 'darwin') {
    candidates.push('/Applications/LibreOffice.app/Contents/MacOS/soffice');
    candidates.push('/opt/homebrew/bin/soffice');
    candidates.push('/usr/local/bin/soffice');
  } else if (process.platform === 'win32') {
    candidates.push('C:\\Program Files\\LibreOffice\\program\\soffice.exe');
    candidates.push('C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe');
  } else {
    candidates.push('/usr/bin/soffice');
    candidates.push('/usr/local/bin/soffice');
    candidates.push('/snap/bin/libreoffice');
  }

  for (const c of candidates) {
    if (fsSync.existsSync(c)) return c;
  }

  // Probe PATH entries
  const pathEnv = process.env.PATH || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const binNames = process.platform === 'win32' ? ['soffice.exe', 'soffice.com'] : ['soffice', 'libreoffice'];
  for (const dir of dirs) {
    for (const bin of binNames) {
      const full = path.join(dir, bin);
      if (fsSync.existsSync(full)) return full;
    }
  }
  return null;
}

const WIN_COM_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$inPath = $env:DC_INPUT_PATH
$outPdf = $env:DC_OUTPUT_PDF
$kind = $env:DC_KIND
$prefer = $env:DC_PREFER

if (-not (Test-Path -LiteralPath $inPath)) {
  throw "Input file not found: $inPath"
}

$outDir = Split-Path -Parent $outPdf
if ($outDir -and -not (Test-Path -LiteralPath $outDir)) {
  New-Item -ItemType Directory -Force -Path $outDir | Out-Null
}
if (Test-Path -LiteralPath $outPdf) {
  Remove-Item -LiteralPath $outPdf -Force -ErrorAction SilentlyContinue
}

function Test-ProgId([string]$id) {
  return ($null -ne [Type]::GetTypeFromProgID($id))
}

$candidates = @()
if ($kind -eq 'presentation') {
  if ($prefer -eq 'office') {
    $candidates = @(
      @{ prog = 'PowerPoint.Application'; engine = 'office' },
      @{ prog = 'KWPP.Application'; engine = 'wps' },
      @{ prog = 'WPP.Application'; engine = 'wps' }
    )
  } elseif ($prefer -eq 'wps') {
    $candidates = @(
      @{ prog = 'KWPP.Application'; engine = 'wps' },
      @{ prog = 'WPP.Application'; engine = 'wps' }
    )
  } else {
    $candidates = @(
      @{ prog = 'KWPP.Application'; engine = 'wps' },
      @{ prog = 'WPP.Application'; engine = 'wps' },
      @{ prog = 'PowerPoint.Application'; engine = 'office' }
    )
  }
} elseif ($kind -eq 'document') {
  if ($prefer -eq 'office') {
    $candidates = @(
      @{ prog = 'Word.Application'; engine = 'office' },
      @{ prog = 'KWPS.Application'; engine = 'wps' },
      @{ prog = 'WPS.Application'; engine = 'wps' }
    )
  } elseif ($prefer -eq 'wps') {
    $candidates = @(
      @{ prog = 'KWPS.Application'; engine = 'wps' },
      @{ prog = 'WPS.Application'; engine = 'wps' }
    )
  } else {
    $candidates = @(
      @{ prog = 'KWPS.Application'; engine = 'wps' },
      @{ prog = 'WPS.Application'; engine = 'wps' },
      @{ prog = 'Word.Application'; engine = 'office' }
    )
  }
} elseif ($kind -eq 'spreadsheet') {
  if ($prefer -eq 'office') {
    $candidates = @(
      @{ prog = 'Excel.Application'; engine = 'office' },
      @{ prog = 'KET.Application'; engine = 'wps' },
      @{ prog = 'ET.Application'; engine = 'wps' }
    )
  } elseif ($prefer -eq 'wps') {
    $candidates = @(
      @{ prog = 'KET.Application'; engine = 'wps' },
      @{ prog = 'ET.Application'; engine = 'wps' }
    )
  } else {
    $candidates = @(
      @{ prog = 'KET.Application'; engine = 'wps' },
      @{ prog = 'ET.Application'; engine = 'wps' },
      @{ prog = 'Excel.Application'; engine = 'office' }
    )
  }
}

$errors = @()
foreach ($cand in $candidates) {
  $prog = $cand.prog
  $engine = $cand.engine
  if (-not (Test-ProgId $prog)) { continue }

  $app = $null
  $doc = $null
  $hadExisting = $false
  try {
    $app = New-Object -ComObject $prog

    if ($kind -eq 'presentation') {
      try { $hadExisting = ($app.Presentations.Count -gt 0) } catch {}
      try { $app.DisplayAlerts = 1 } catch {}
      try {
        # ReadOnly=msoTrue(-1), Untitled=msoFalse(0), WithWindow=msoFalse(0)
        $doc = $app.Presentations.Open($inPath, -1, 0, 0)
      } catch {
        $doc = $app.Presentations.Open($inPath)
      }
      $saved = $false
      try {
        # ppSaveAsPDF = 32
        $doc.SaveAs($outPdf, 32)
        $saved = (Test-Path -LiteralPath $outPdf) -and ((Get-Item -LiteralPath $outPdf).Length -gt 0)
      } catch {}
      if (-not $saved) {
        # ppFixedFormatTypePDF = 2
        $doc.ExportAsFixedFormat($outPdf, 2)
      }
      try { $doc.Close() } catch {}
      $doc = $null
      if (-not $hadExisting) {
        try {
          if ($app.Presentations.Count -eq 0) { $app.Quit() }
        } catch {
          try { $app.Quit() } catch {}
        }
      }
    } elseif ($kind -eq 'document') {
      try { $hadExisting = ($app.Documents.Count -gt 0) } catch {}
      try { $app.Visible = $false } catch {}
      try { $app.DisplayAlerts = 0 } catch {}
      try {
        # FileName, ConfirmConversions=false, ReadOnly=true
        $doc = $app.Documents.Open($inPath, $false, $true)
      } catch {
        $doc = $app.Documents.Open($inPath)
      }
      $saved = $false
      try {
        # wdExportFormatPDF = 17
        $doc.ExportAsFixedFormat($outPdf, 17)
        $saved = (Test-Path -LiteralPath $outPdf) -and ((Get-Item -LiteralPath $outPdf).Length -gt 0)
      } catch {}
      if (-not $saved) {
        try {
          $doc.SaveAs2($outPdf, 17)
          $saved = (Test-Path -LiteralPath $outPdf) -and ((Get-Item -LiteralPath $outPdf).Length -gt 0)
        } catch {}
      }
      if (-not $saved) {
        $doc.SaveAs($outPdf, 17)
      }
      try { $doc.Close(0) } catch {}
      $doc = $null
      if (-not $hadExisting) {
        try {
          if ($app.Documents.Count -eq 0) { $app.Quit(0) }
        } catch {
          try { $app.Quit() } catch {}
        }
      }
    } elseif ($kind -eq 'spreadsheet') {
      try { $hadExisting = ($app.Workbooks.Count -gt 0) } catch {}
      try { $app.Visible = $false } catch {}
      try { $app.DisplayAlerts = $false } catch {}
      try { $app.ScreenUpdating = $false } catch {}
      try {
        # FileName, UpdateLinks=0, ReadOnly=true
        $doc = $app.Workbooks.Open($inPath, 0, $true)
      } catch {
        $doc = $app.Workbooks.Open($inPath)
      }
      try {
        foreach ($ws in $doc.Worksheets) {
          try {
            $ws.PageSetup.Zoom = $false
            $ws.PageSetup.FitToPagesWide = 1
            $ws.PageSetup.FitToPagesTall = $false
          } catch {}
        }
      } catch {}
      # xlTypePDF = 0
      $doc.ExportAsFixedFormat(0, $outPdf)
      try { $doc.Close($false) } catch {}
      $doc = $null
      if (-not $hadExisting) {
        try {
          if ($app.Workbooks.Count -eq 0) { $app.Quit() }
        } catch {
          try { $app.Quit() } catch {}
        }
      }
    }

    if ((Test-Path -LiteralPath $outPdf) -and ((Get-Item -LiteralPath $outPdf).Length -gt 0)) {
      Write-Output "OK:$engine"
      exit 0
    } else {
      $errors += ($prog + ': output PDF was empty')
    }
  } catch {
    $errors += ($prog + ': ' + $_.Exception.Message)
  } finally {
    if ($null -ne $doc) {
      try { $doc.Close(0) } catch { try { $doc.Close() } catch {} }
      try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($doc) } catch {}
    }
    if ($null -ne $app) {
      if (-not $hadExisting) {
        try { $app.Quit() } catch {}
      }
      try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($app) } catch {}
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
  }
}

Write-Error ("All COM converters failed: " + ($errors -join '; '))
exit 1
`;

export class OfficePdfConverter {
  private readonly cacheDir: string;
  private readonly inFlight = new Map<string, Promise<OfficePdfResult>>();
  private sofficePath: string | null | undefined = undefined;
  private winComAvailable: boolean | undefined = undefined;

  constructor(dataDir: string) {
    this.cacheDir = path.join(path.resolve(dataDir), 'office-cache');
  }

  private getEnginePreference(): 'auto' | 'libreoffice' | 'wps' | 'office' | 'builtin' {
    const raw = (process.env.DOCVIEW_OFFICE_ENGINE || 'auto').trim().toLowerCase();
    if (raw === 'libreoffice' || raw === 'wps' || raw === 'office' || raw === 'builtin') {
      return raw;
    }
    return 'auto';
  }

  private getSofficePath(): string | null {
    if (this.sofficePath === undefined) {
      this.sofficePath = findLibreOfficeBinary();
    }
    return this.sofficePath;
  }

  hasHighFidelityBackend(): boolean {
    const pref = this.getEnginePreference();
    if (pref === 'builtin') return false;
    if (pref === 'libreoffice') return this.getSofficePath() !== null;
    if (this.getSofficePath() !== null) return true;
    if (process.platform === 'win32') {
      if (this.winComAvailable === undefined) {
        this.winComAvailable = true; // Verified lazily on first conversion
      }
      return this.winComAvailable;
    }
    return false;
  }

  private async computeCacheKey(absPath: string): Promise<{ key: string; pdfDir: string; pdfPath: string }> {
    const stat = await fs.stat(absPath);
    const norm = process.platform === 'win32' ? absPath.toLowerCase() : absPath;
    const key = crypto
      .createHash('sha256')
      .update(`${norm}|${stat.size}|${Math.round(stat.mtimeMs)}`)
      .digest('hex')
      .slice(0, 24);
    const rawBase = path.basename(absPath, path.extname(absPath)) || 'preview';
    const safeBase = rawBase.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80) || 'preview';
    const pdfDir = path.join(this.cacheDir, key);
    return {
      key,
      pdfDir,
      pdfPath: path.join(pdfDir, `${safeBase}.pdf`),
    };
  }

  async getCachedPdf(absPath: string): Promise<string | null> {
    if (this.getEnginePreference() === 'builtin') return null;
    try {
      const { pdfPath } = await this.computeCacheKey(path.resolve(absPath));
      const st = await fs.stat(pdfPath);
      if (st.isFile() && st.size > 0) return pdfPath;
    } catch {
      // Cache miss
    }
    return null;
  }

  warmUp(absPath: string, category?: DeliverableCategory): void {
    if (!this.hasHighFidelityBackend()) return;
    const kind = getOfficeDocKind(absPath, category);
    if (!kind) return;
    void this.convertToPdf(absPath, category).catch(() => {});
  }

  async convertToPdf(absPath: string, category?: DeliverableCategory): Promise<OfficePdfResult> {
    const resolved = path.resolve(absPath);
    const kind = getOfficeDocKind(resolved, category);
    if (!kind) {
      return { ok: false, error: 'Unsupported office format' };
    }

    const pref = this.getEnginePreference();
    if (pref === 'builtin') {
      return { ok: false, error: 'Builtin HTML engine forced' };
    }

    let keyInfo: { key: string; pdfDir: string; pdfPath: string };
    try {
      keyInfo = await this.computeCacheKey(resolved);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    // Fast path: cache hit
    try {
      const st = await fs.stat(keyInfo.pdfPath);
      if (st.isFile() && st.size > 0) {
        return { ok: true, pdfPath: keyInfo.pdfPath, engine: 'cache' };
      }
    } catch {
      // Cache miss
    }

    const existing = this.inFlight.get(keyInfo.key);
    if (existing) return existing;

    const job = this.runConversion(resolved, kind, keyInfo.pdfDir, keyInfo.pdfPath, pref).finally(() => {
      this.inFlight.delete(keyInfo.key);
    });
    this.inFlight.set(keyInfo.key, job);
    return job;
  }

  private async runConversion(
    absPath: string,
    kind: OfficeDocKind,
    targetPdfDir: string,
    targetPdfPath: string,
    pref: 'auto' | 'libreoffice' | 'wps' | 'office',
  ): Promise<OfficePdfResult> {
    await fs.mkdir(targetPdfDir, { recursive: true });
    const tmpPdf = `${targetPdfPath}.${process.pid}.${Date.now()}.tmp.pdf`;

    try {
      const soffice = this.getSofficePath();

      // 1. Try LibreOffice when available and not explicitly restricted to wps/office
      if (soffice && (pref === 'auto' || pref === 'libreoffice')) {
        const res = await this.convertViaLibreOffice(soffice, absPath, tmpPdf);
        if (res.ok) {
          await this.finalizePdf(tmpPdf, targetPdfPath);
          void this.pruneCache();
          return { ok: true, pdfPath: targetPdfPath, engine: 'libreoffice' };
        }
        if (pref === 'libreoffice') {
          return res;
        }
      }

      // 2. Try Windows COM (WPS Office / Microsoft Office)
      if (process.platform === 'win32' && pref !== 'libreoffice') {
        const res = await this.convertViaWindowsCom(absPath, kind, tmpPdf, pref);
        if (res.ok) {
          await this.finalizePdf(tmpPdf, targetPdfPath);
          void this.pruneCache();
          return { ok: true, pdfPath: targetPdfPath, engine: res.engine };
        }
        return res;
      }

      return { ok: false, error: 'No local Office/WPS/LibreOffice converter available' };
    } finally {
      await fs.unlink(tmpPdf).catch(() => {});
    }
  }

  private async finalizePdf(tmpPdf: string, targetPdfPath: string): Promise<void> {
    try {
      await fs.rename(tmpPdf, targetPdfPath);
    } catch {
      await fs.copyFile(tmpPdf, targetPdfPath);
      await fs.unlink(tmpPdf).catch(() => {});
    }
  }

  private async convertViaLibreOffice(
    soffice: string,
    absPath: string,
    outPdfPath: string,
  ): Promise<OfficePdfResult> {
    const tmpWork = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-docview-lo-'));
    const profileDir = path.join(tmpWork, 'profile');
    const outDir = path.join(tmpWork, 'out');
    await fs.mkdir(profileDir, { recursive: true });
    await fs.mkdir(outDir, { recursive: true });

    try {
      const profileUri = 'file:///' + profileDir.replace(/\\/g, '/').replace(/^\/+/, '');
      await execFileAsync(
        soffice,
        [
          '--headless',
          '--nologo',
          '--nodefault',
          '--nofirststartwizard',
          `-env:UserInstallation=${profileUri}`,
          '--convert-to',
          'pdf',
          '--outdir',
          outDir,
          absPath,
        ],
        { timeout: CONVERT_TIMEOUT_MS },
      );

      const expectedName = `${path.basename(absPath, path.extname(absPath))}.pdf`;
      let produced = path.join(outDir, expectedName);
      if (!fsSync.existsSync(produced)) {
        const files = await fs.readdir(outDir);
        const anyPdf = files.find((f) => f.toLowerCase().endsWith('.pdf'));
        if (!anyPdf) {
          return { ok: false, error: 'LibreOffice did not produce a PDF file' };
        }
        produced = path.join(outDir, anyPdf);
      }

      const st = await fs.stat(produced);
      if (st.size === 0) {
        return { ok: false, error: 'LibreOffice produced an empty PDF' };
      }
      await fs.copyFile(produced, outPdfPath);
      return { ok: true, pdfPath: outPdfPath, engine: 'libreoffice' };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      await fs.rm(tmpWork, { recursive: true, force: true }).catch(() => {});
    }
  }

  private async convertViaWindowsCom(
    absPath: string,
    kind: OfficeDocKind,
    outPdfPath: string,
    pref: 'auto' | 'wps' | 'office',
  ): Promise<OfficePdfResult> {
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', WIN_COM_SCRIPT],
        {
          timeout: CONVERT_TIMEOUT_MS,
          env: {
            DC_INPUT_PATH: absPath,
            DC_OUTPUT_PDF: outPdfPath,
            DC_KIND: kind,
            DC_PREFER: pref,
          },
        },
      );
      const st = await fs.stat(outPdfPath);
      if (st.size > 0) {
        const engine = stdout.includes('OK:office') ? 'office' : 'wps';
        return { ok: true, pdfPath: outPdfPath, engine };
      }
      return { ok: false, error: 'Windows COM produced an empty PDF' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('All COM converters failed: ')) {
        // Might have no COM engines installed at all if error string after colon is empty
        if (msg.trim().endsWith(':')) {
          this.winComAvailable = false;
        }
      }
      return { ok: false, error: msg };
    }
  }

  private async pruneCache(): Promise<void> {
    try {
      const dirents = await fs.readdir(this.cacheDir, { withFileTypes: true });
      const entries = dirents.filter((d) => !d.name.includes('.tmp.'));
      if (entries.length <= MAX_CACHED_PDFS) return;

      const stats = await Promise.all(
        entries.map(async (d) => {
          const full = path.join(this.cacheDir, d.name);
          try {
            const st = await fs.stat(full);
            return { full, mtimeMs: st.mtimeMs };
          } catch {
            return { full, mtimeMs: 0 };
          }
        }),
      );
      stats.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const old of stats.slice(MAX_CACHED_PDFS)) {
        await fs.rm(old.full, { recursive: true, force: true }).catch(() => {});
      }
    } catch {
      // Ignore cleanup errors
    }
  }
}
