import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const PLUGIN_DIR_NAME = 'antigravity-docview';
const MCP_SERVER_NAME = `${PLUGIN_DIR_NAME}_cards`;
const targetDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', PLUGIN_DIR_NAME);

const FILES_TO_COPY = [
  'plugin.json',
  'mcp_config.json',
  'hooks.json',
  'README.md',
  'LICENSE',
  'assets/logo.svg',
  'rules/AGENTS.md',
  'skills/antigravity-docview/SKILL.md',
  'dist/server.mjs',
  'dist/stop-hook.mjs',
  'dist/card.html',
  'dist/viewer.html',
];

const DIRS_TO_COPY = ['dist/vendor/pdfjs'];

async function copyFileEnsureDir(relPath) {
  const src = path.join(rootDir, relPath);
  const dst = path.join(targetDir, relPath);
  await fs.mkdir(path.dirname(dst), { recursive: true });
  await fs.copyFile(src, dst);
}

async function refreshMcpServer(serverName) {
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!csrf) return;
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS || 'localhost:5387';
  try {
    const res = await fetch(
      `http://${addr}/exa.language_server_pb.LanguageServerService/RefreshMcpServers`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-codeium-csrf-token': csrf,
        },
        body: JSON.stringify({ serverName }),
      },
    );
    if (res.ok) {
      console.log(`[deploy] Requested Language Server to refresh ${serverName}.`);
    } else {
      console.log(`[deploy] RefreshMcpServers returned HTTP ${res.status}.`);
    }
  } catch (err) {
    console.log(`[deploy] Skipped live MCP refresh: ${err.message}`);
  }
}

async function uninstall() {
  await fs.rm(targetDir, { recursive: true, force: true });
  console.log(`[deploy] Removed plugin directory: ${targetDir}`);
}

async function main() {
  if (process.argv.includes('--uninstall')) {
    await uninstall();
    return;
  }

  await fs.mkdir(targetDir, { recursive: true });
  for (const relPath of FILES_TO_COPY) {
    await copyFileEnsureDir(relPath);
  }
  for (const relDir of DIRS_TO_COPY) {
    const src = path.join(rootDir, relDir);
    const dst = path.join(targetDir, relDir);
    await fs.mkdir(path.dirname(dst), { recursive: true });
    await fs.cp(src, dst, { recursive: true, force: true });
  }
  console.log(`[deploy] Installed ${FILES_TO_COPY.length} files + ${DIRS_TO_COPY.length} vendor dir(s) to ${targetDir}`);
  await refreshMcpServer(MCP_SERVER_NAME);
}

main().catch((err) => {
  console.error('[deploy] Failed:', err);
  process.exit(1);
});
