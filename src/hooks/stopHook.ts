import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface StopHookInput {
  conversationId?: string;
  workspacePaths?: string[];
  transcriptPath?: string;
  artifactDirectoryPath?: string;
  lastUserInput?: string;
  terminationReason?: string;
  fullyIdle?: boolean;
  continuationActive?: boolean;
  executionNum?: number;
}

export interface StopHookOutput {
  decision?: 'continue' | 'stop';
  reason?: string;
}

const PRIORITY_DELIVERABLE_EXTS = new Set([
  // Documents
  '.md',
  '.mdx',
  '.docx',
  '.doc',
  '.pdf',
  '.pptx',
  '.ppt',
  '.xlsx',
  '.xls',
  '.xlsm',
  '.csv',
  '.rtf',
  // HTML
  '.html',
  '.htm',
  // Images
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.svg',
  '.bmp',
  // Archives
  '.zip',
  '.7z',
  '.tar',
  '.gz',
]);

const IGNORED_BASENAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'cargo.lock',
  'poetry.lock',
  'thumbs.db',
  '.ds_store',
]);

const OPT_OUT_RE = /(不用|不要|别|无需|不需要|skip|no).{0,8}(卡片|预览卡|deliverable|docview)/i;

function unquoteArg(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'string') return parsed;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function isIgnoredPath(filePath: string, artifactDir?: string): boolean {
  const norm = path.resolve(filePath).replace(/\\/g, '/').toLowerCase();
  if (artifactDir) {
    const normArt = path.resolve(artifactDir).replace(/\\/g, '/').toLowerCase();
    if (norm === normArt || norm.startsWith(normArt + '/')) {
      return true;
    }
  }
  if (
    norm.includes('/.gemini/antigravity/brain/') ||
    norm.includes('/.gemini/antigravity-ide/brain/') ||
    norm.includes('/.gemini/antigravity-cli/brain/') ||
    norm.includes('/node_modules/') ||
    norm.includes('/.git/') ||
    norm.endsWith('.tmp')
  ) {
    return true;
  }
  const base = path.basename(norm);
  if (IGNORED_BASENAMES.has(base)) return true;
  return false;
}

interface TranscriptEntry {
  type?: string;
  tool_calls?: Array<{
    name?: string;
    args?: Record<string, unknown>;
  }>;
}

export function evaluateStopHook(input: StopHookInput): StopHookOutput {
  if (input.terminationReason && input.terminationReason !== 'NO_TOOL_CALL') {
    return {};
  }
  if (input.continuationActive) {
    return {};
  }
  if (input.fullyIdle === false) {
    return {};
  }
  if (input.lastUserInput && OPT_OUT_RE.test(input.lastUserInput)) {
    return {};
  }
  if (!input.transcriptPath || !fs.existsSync(input.transcriptPath)) {
    return {};
  }

  let raw = '';
  try {
    raw = fs.readFileSync(input.transcriptPath, 'utf8');
  } catch {
    return {};
  }

  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const entries: TranscriptEntry[] = [];
  for (const line of lines) {
    try {
      entries.push(JSON.parse(line) as TranscriptEntry);
    } catch {
      // Skip malformed line
    }
  }

  // Locate the start of the current user turn
  let lastUserIdx = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].type === 'USER_INPUT') {
      lastUserIdx = i;
      break;
    }
  }

  const turnEntries = lastUserIdx >= 0 ? entries.slice(lastUserIdx + 1) : entries;
  let alreadyPresented = false;
  const touchedFiles = new Map<string, string>();

  for (const entry of turnEntries) {
    const calls = entry.tool_calls;
    if (!Array.isArray(calls)) continue;
    for (const tc of calls) {
      const name = tc.name || '';
      const args = tc.args || {};

      if (name === 'present_deliverables') {
        alreadyPresented = true;
        continue;
      }
      if (name === 'call_mcp_tool') {
        const toolName = unquoteArg(args.ToolName);
        if (toolName === 'present_deliverables') {
          alreadyPresented = true;
          continue;
        }
      }

      if (name === 'write_file' || name === 'edit_file') {
        if (args.ArtifactMetadata) continue;
        const p = unquoteArg(args.Path);
        if (p && path.isAbsolute(p) && !isIgnoredPath(p, input.artifactDirectoryPath)) {
          const resolved = path.resolve(p);
          const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
          if (fs.existsSync(resolved)) {
            touchedFiles.set(key, resolved);
          }
        }
      }
    }
  }

  if (alreadyPresented || touchedFiles.size === 0) {
    return {};
  }

  const files = Array.from(touchedFiles.values());
  const priorityFiles = files.filter((f) => PRIORITY_DELIVERABLE_EXTS.has(path.extname(f).toLowerCase()));
  const hasPortPreviewable = priorityFiles.some((f) => {
    const ext = path.extname(f).toLowerCase();
    return (
      ext === '.html' ||
      ext === '.htm' ||
      ext === '.pptx' ||
      ext === '.ppt' ||
      ext === '.docx' ||
      ext === '.doc' ||
      ext === '.xlsx' ||
      ext === '.xls' ||
      ext === '.xlsm' ||
      ext === '.rtf'
    );
  });

  if (priorityFiles.length === 0) {
    return {};
  }

  const fileNames = priorityFiles
    .slice(0, 5)
    .map((f) => path.basename(f))
    .join('、');

  return {
    decision: 'continue',
    reason: `检测到本轮对话生成或更新了交付文件（${fileNames}${priorityFiles.length > 5 ? ` 等共 ${priorityFiles.length} 个` : ''}），但尚未展示对话流文件卡片。请先调用 Antigravity DocView 插件（如 antigravity-docview_cards）的 present_deliverables 工具以轻量的 Codex 风格文件卡片呈现这些核心产物${hasPortPreviewable ? '，并在简短回复中附带返回的本地端口直链（点击即在侧栏原生浏览器秒开，无需启动 browser 子代理）' : ''}。`,
  };
}

function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    let data = '';
    const timer = setTimeout(() => resolve(data), 1500);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => {
      clearTimeout(timer);
      resolve(data);
    });
    process.stdin.on('error', () => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

async function main() {
  const raw = await readStdin();
  let input: StopHookInput = {};
  if (raw.trim()) {
    try {
      input = JSON.parse(raw) as StopHookInput;
    } catch {
      input = {};
    }
  }
  const output = evaluateStopHook(input);
  process.stdout.write(JSON.stringify(output));
}

function canonicalPath(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

function isSamePath(a: string, b: string): boolean {
  const ra = canonicalPath(a);
  const rb = canonicalPath(b);
  return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

if (process.argv[1] && isSamePath(process.argv[1], fileURLToPath(import.meta.url))) {
  void main();
}
