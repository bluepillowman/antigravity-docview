import { createRequire as __dcCreateRequire } from 'node:module';
const require = __dcCreateRequire(import.meta.url);

// src/hooks/stopHook.ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
var PRIORITY_DELIVERABLE_EXTS = /* @__PURE__ */ new Set([
  // Documents
  ".md",
  ".mdx",
  ".docx",
  ".doc",
  ".pdf",
  ".pptx",
  ".ppt",
  ".xlsx",
  ".xls",
  ".xlsm",
  ".csv",
  ".rtf",
  // HTML
  ".html",
  ".htm",
  // Images
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".svg",
  ".bmp",
  // Archives
  ".zip",
  ".7z",
  ".tar",
  ".gz"
]);
var IGNORED_BASENAMES = /* @__PURE__ */ new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "cargo.lock",
  "poetry.lock",
  "thumbs.db",
  ".ds_store"
]);
var OPT_OUT_RE = /(不用|不要|别|无需|不需要|skip|no).{0,8}(卡片|预览卡|deliverable|docview)/i;
function unquoteArg(val) {
  if (typeof val !== "string") return "";
  const trimmed = val.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === "string") return parsed;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}
function isIgnoredPath(filePath, artifactDir) {
  const norm = path.resolve(filePath).replace(/\\/g, "/").toLowerCase();
  if (artifactDir) {
    const normArt = path.resolve(artifactDir).replace(/\\/g, "/").toLowerCase();
    if (norm === normArt || norm.startsWith(normArt + "/")) {
      return true;
    }
  }
  if (norm.includes("/.gemini/antigravity/brain/") || norm.includes("/.gemini/antigravity-ide/brain/") || norm.includes("/.gemini/antigravity-cli/brain/") || norm.includes("/node_modules/") || norm.includes("/.git/") || norm.endsWith(".tmp")) {
    return true;
  }
  const base = path.basename(norm);
  if (IGNORED_BASENAMES.has(base)) return true;
  return false;
}
function evaluateStopHook(input) {
  if (input.terminationReason && input.terminationReason !== "NO_TOOL_CALL") {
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
  let raw = "";
  try {
    raw = fs.readFileSync(input.transcriptPath, "utf8");
  } catch {
    return {};
  }
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const entries = [];
  for (const line of lines) {
    try {
      entries.push(JSON.parse(line));
    } catch {
    }
  }
  let lastUserIdx = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].type === "USER_INPUT") {
      lastUserIdx = i;
      break;
    }
  }
  const turnEntries = lastUserIdx >= 0 ? entries.slice(lastUserIdx + 1) : entries;
  let alreadyPresented = false;
  const touchedFiles = /* @__PURE__ */ new Map();
  for (const entry of turnEntries) {
    const calls = entry.tool_calls;
    if (!Array.isArray(calls)) continue;
    for (const tc of calls) {
      const name = tc.name || "";
      const args = tc.args || {};
      if (name === "present_deliverables") {
        alreadyPresented = true;
        continue;
      }
      if (name === "call_mcp_tool") {
        const toolName = unquoteArg(args.ToolName);
        if (toolName === "present_deliverables") {
          alreadyPresented = true;
          continue;
        }
      }
      if (name === "write_file" || name === "edit_file") {
        if (args.ArtifactMetadata) continue;
        const p = unquoteArg(args.Path);
        if (p && path.isAbsolute(p) && !isIgnoredPath(p, input.artifactDirectoryPath)) {
          const resolved = path.resolve(p);
          const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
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
    return ext === ".html" || ext === ".htm" || ext === ".pptx" || ext === ".ppt" || ext === ".docx" || ext === ".doc" || ext === ".xlsx" || ext === ".xls" || ext === ".xlsm" || ext === ".rtf";
  });
  if (priorityFiles.length === 0) {
    return {};
  }
  const fileNames = priorityFiles.slice(0, 5).map((f) => path.basename(f)).join("\u3001");
  return {
    decision: "continue",
    reason: `\u68C0\u6D4B\u5230\u672C\u8F6E\u5BF9\u8BDD\u751F\u6210\u6216\u66F4\u65B0\u4E86\u4EA4\u4ED8\u6587\u4EF6\uFF08${fileNames}${priorityFiles.length > 5 ? ` \u7B49\u5171 ${priorityFiles.length} \u4E2A` : ""}\uFF09\uFF0C\u4F46\u5C1A\u672A\u5C55\u793A\u5BF9\u8BDD\u6D41\u6587\u4EF6\u5361\u7247\u3002\u8BF7\u5148\u8C03\u7528 Antigravity DocView \u63D2\u4EF6\uFF08\u5982 antigravity-docview_cards\uFF09\u7684 present_deliverables \u5DE5\u5177\u4EE5\u8F7B\u91CF\u7684 Codex \u98CE\u683C\u6587\u4EF6\u5361\u7247\u5448\u73B0\u8FD9\u4E9B\u6838\u5FC3\u4EA7\u7269${hasPortPreviewable ? "\uFF0C\u5E76\u5728\u7B80\u77ED\u56DE\u590D\u4E2D\u9644\u5E26\u8FD4\u56DE\u7684\u672C\u5730\u7AEF\u53E3\u76F4\u94FE\uFF08\u70B9\u51FB\u5373\u5728\u4FA7\u680F\u539F\u751F\u6D4F\u89C8\u5668\u79D2\u5F00\uFF0C\u65E0\u9700\u542F\u52A8 browser \u5B50\u4EE3\u7406\uFF09" : ""}\u3002`
  };
}
function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    const timer = setTimeout(() => resolve(data), 1500);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => {
      clearTimeout(timer);
      resolve(data);
    });
    process.stdin.on("error", () => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}
async function main() {
  const raw = await readStdin();
  let input = {};
  if (raw.trim()) {
    try {
      input = JSON.parse(raw);
    } catch {
      input = {};
    }
  }
  const output = evaluateStopHook(input);
  process.stdout.write(JSON.stringify(output));
}
function canonicalPath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}
function isSamePath(a, b) {
  const ra = canonicalPath(a);
  const rb = canonicalPath(b);
  return process.platform === "win32" ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}
if (process.argv[1] && isSamePath(process.argv[1], fileURLToPath(import.meta.url))) {
  void main();
}
export {
  evaluateStopHook
};
