import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const serverEntry = path.join(rootDir, 'dist', 'server.mjs');
const stopHookEntry = path.join(rootDir, 'dist', 'stop-hook.mjs');

// Minimal 1x1 transparent PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test('Antigravity DocView MCP server: inline card, local HTML HTTP port, thumbnail, path guard, and reload recovery', async () => {
  const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-docview-'));
  const dataDir = path.join(tmpBase, 'data');
  const workspaceDir = path.join(tmpBase, 'demo-project');
  const outsideFile = path.join(tmpBase, 'secret.html');

  await fs.mkdir(path.join(workspaceDir, 'assets'), { recursive: true });
  await fs.mkdir(path.join(workspaceDir, 'pages'), { recursive: true });
  await fs.writeFile(outsideFile, '<h1>secret</h1>', 'utf8');

  const htmlPath = path.join(workspaceDir, 'pages', 'demo.html');
  const cssPath = path.join(workspaceDir, 'assets', 'style.css');
  const mdPath = path.join(workspaceDir, 'REPORT.md');
  const pngPath = path.join(workspaceDir, 'preview.png');

  await fs.writeFile(
    htmlPath,
    '<!doctype html><html><head><title>演示页面</title><link rel="stylesheet" href="../assets/style.css"></head><body>Hi</body></html>',
    'utf8',
  );
  await fs.writeFile(cssPath, 'body { color: #2563eb; }', 'utf8');
  await fs.writeFile(mdPath, '# 项目交付报告\n\n已完成全部核心模块。', 'utf8');
  await fs.writeFile(pngPath, TINY_PNG);

  // Occupy a port to verify graceful fallback when preferred port is busy
  const blocker = http.createServer((_req, res) => res.end('busy'));
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const busyPort = blocker.address().port;

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry, '--data-dir', dataDir],
    env: { ...process.env, DELIVERABLE_CARDS_PORT: String(busyPort) },
    stderr: 'pipe',
  });

  const client = new Client({ name: 'test-client', version: '1.6.0' }, { capabilities: {} });

  try {
    await client.connect(transport);

    // 1. Single UI resource only
    const resourcesRes = await client.listResources();
    assert.equal(resourcesRes.resources.length, 1);
    assert.equal(resourcesRes.resources[0].uri, 'ui://antigravity-docview/card.html');
    assert.equal(resourcesRes.resources[0].mimeType, 'text/html;profile=mcp-app');

    const cardRead = await client.readResource({ uri: 'ui://antigravity-docview/card.html' });
    assert.equal(cardRead.contents[0].mimeType, 'text/html;profile=mcp-app');
    assert.ok(cardRead.contents[0].text.includes('<!DOCTYPE html>'));
    assert.ok(cardRead.contents[0].text.length < 10 * 1024 * 1024);

    // 2. Tools list: only present_deliverables visible to model; app_* hidden to app-only
    const toolsRes = await client.listTools();
    const presentTool = toolsRes.tools.find((t) => t.name === 'present_deliverables');
    const thumbTool = toolsRes.tools.find((t) => t.name === 'app_load_thumbnail');
    const htmlPrepTool = toolsRes.tools.find((t) => t.name === 'app_prepare_html_preview');
    const openTool = toolsRes.tools.find((t) => t.name === 'app_open_system');

    assert.equal(toolsRes.tools.length, 4);
    assert.ok(presentTool);
    assert.equal(presentTool._meta?.ui?.resourceUri, 'ui://antigravity-docview/card.html');
    assert.equal(presentTool._meta?.['com.google.antigravity/ui'], undefined);
    assert.deepEqual(thumbTool._meta?.ui?.visibility, ['app']);
    assert.deepEqual(htmlPrepTool._meta?.ui?.visibility, ['app']);
    assert.deepEqual(openTool._meta?.ui?.visibility, ['app']);

    // 3. Call present_deliverables with nested HTML, image, doc, and URL
    const presentRes = await client.callTool({
      name: 'present_deliverables',
      arguments: {
        title: '项目交付完成',
        summary: '含本地 HTML、效果图、说明文档与预览网址',
        workspace: workspaceDir,
        items: [
          { path: htmlPath, role: 'primary' },
          { path: pngPath, role: 'primary' },
          { path: mdPath, role: 'primary' },
          { title: '本地开发服务', url: 'http://localhost:5173', role: 'primary' },
        ],
      },
    });

    const record = presentRes.structuredContent;
    assert.equal(record.items.length, 4);
    const summaryText = presentRes.content[0].text;
    assert.ok(summaryText.includes('无需启动子代理'));
    assert.ok(summaryText.includes('](http://127.0.0.1:'));
    assert.ok(summaryText.includes('[本地开发服务](http://localhost:5173)'));

    // HTML item fell back from busyPort and serves workspace-relative ../assets/style.css
    const htmlItem = record.items[0];
    assert.equal(htmlItem.category, 'html');
    assert.equal(htmlItem.htmlTitle, '演示页面');
    assert.ok(htmlItem.previewUrl.startsWith('http://127.0.0.1:'));
    assert.ok(!htmlItem.previewUrl.includes(`:${busyPort}/`));
    assert.ok(htmlItem.previewUrl.endsWith('/pages/demo.html'));

    const pageResp = await fetch(htmlItem.previewUrl);
    assert.equal(pageResp.status, 200);
    assert.ok((await pageResp.text()).includes('演示页面'));

    const cssUrl = new URL('../assets/style.css', htmlItem.previewUrl).href;
    const cssResp = await fetch(cssUrl);
    assert.equal(cssResp.status, 200);
    assert.ok((await cssResp.text()).includes('#2563eb'));

    // Path traversal outside workspace blocked
    const tokenPrefix = htmlItem.previewUrl.split('/').slice(0, 5).join('/');
    const traversalResp = await fetch(`${tokenPrefix}/..%2Fsecret.html`);
    assert.equal(traversalResp.status, 403);

    // 4. Image thumbnail loader works for authorized image
    const thumbRes = await client.callTool({
      name: 'app_load_thumbnail',
      arguments: { path: pngPath },
    });
    assert.equal(thumbRes.structuredContent.ok, true);
    assert.equal(thumbRes.structuredContent.imageWidth, 1);
    assert.equal(thumbRes.structuredContent.imageHeight, 1);
    assert.ok(thumbRes.structuredContent.imageDataUri.startsWith('data:image/png;base64,'));

    // 5. Unauthorized path outside workspace/deliverables is rejected
    const blockedPrep = await client.callTool({
      name: 'app_prepare_html_preview',
      arguments: { path: outsideFile },
    });
    assert.equal(blockedPrep.isError, true);

    const blockedOpen = await client.callTool({
      name: 'app_open_system',
      arguments: { path: outsideFile, mode: 'reveal' },
    });
    assert.equal(blockedOpen.isError, true);

    // 6. Restart recovery: close server 1 & blocker, start server 2 with same dataDir & preferredPort
    await client.close();
    await new Promise((resolve) => blocker.close(resolve));

    const transport2 = new StdioClientTransport({
      command: process.execPath,
      args: [serverEntry, '--data-dir', dataDir],
      env: { ...process.env, DELIVERABLE_CARDS_PORT: String(busyPort) },
      stderr: 'pipe',
    });
    const client2 = new Client({ name: 'test-client-2', version: '1.6.0' }, { capabilities: {} });
    try {
      await client2.connect(transport2);
      const prep2 = await client2.callTool({
        name: 'app_prepare_html_preview',
        arguments: { path: htmlPath },
      });
      assert.equal(prep2.structuredContent.ok, true);
      const url2 = prep2.structuredContent.previewUrl;
      assert.ok(url2.startsWith(`http://127.0.0.1:${busyPort}/html/`));
      const resp2 = await fetch(url2);
      assert.equal(resp2.status, 200);
      assert.ok((await resp2.text()).includes('演示页面'));
    } finally {
      await client2.close();
    }
  } finally {
    await client.close().catch(() => {});
    await new Promise((resolve) => blocker.close(() => resolve()));
    await fs.rm(tmpBase, { recursive: true, force: true });
  }
});

test('Stop hook triggers only for real deliverables and respects artifacts/opt-out/loop guard', async () => {
  const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-docview-hook-'));
  const htmlPath = path.join(tmpBase, 'landing.html');
  const ideBrainDir = path.join(tmpBase, '.gemini', 'antigravity-ide', 'brain', 'conv-1');
  const ideArtifact = path.join(ideBrainDir, 'plan.md');
  const transcript1 = path.join(tmpBase, 't1.jsonl');
  const transcript2 = path.join(tmpBase, 't2.jsonl');
  const transcriptIde = path.join(tmpBase, 't3.jsonl');

  await fs.mkdir(ideBrainDir, { recursive: true });
  await fs.writeFile(htmlPath, '<h1>Hi</h1>', 'utf8');
  await fs.writeFile(ideArtifact, '# Internal artifact', 'utf8');

  await fs.writeFile(
    transcript1,
    [
      JSON.stringify({ type: 'USER_INPUT', content: '帮我写一个落地页' }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        tool_calls: [{ name: 'write_file', args: { Path: JSON.stringify(htmlPath) } }],
      }),
    ].join('\n'),
    'utf8',
  );

  const runHook = (payload) => {
    const res = spawnSync(process.execPath, [stopHookEntry], {
      input: JSON.stringify(payload),
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout);
  };

  try {
    const out1 = runHook({
      transcriptPath: transcript1,
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
      continuationActive: false,
      lastUserInput: '帮我写一个落地页',
    });
    assert.equal(out1.decision, 'continue');
    assert.ok(out1.reason.includes('landing.html'));
    assert.ok(out1.reason.includes('无需启动 browser 子代理'));

    // continuationActive=true -> never loop
    const outLoop = runHook({
      transcriptPath: transcript1,
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
      continuationActive: true,
      lastUserInput: '帮我写一个落地页',
    });
    assert.equal(outLoop.decision, undefined);

    // Antigravity IDE brain artifact -> ignored
    await fs.writeFile(
      transcriptIde,
      [
        JSON.stringify({ type: 'USER_INPUT', content: '写一个计划' }),
        JSON.stringify({
          type: 'PLANNER_RESPONSE',
          tool_calls: [{ name: 'write_file', args: { Path: JSON.stringify(ideArtifact) } }],
        }),
      ].join('\n'),
      'utf8',
    );
    const outIde = runHook({
      transcriptPath: transcriptIde,
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
      continuationActive: false,
      lastUserInput: '写一个计划',
    });
    assert.equal(outIde.decision, undefined);

    // Already presented -> allow stop
    await fs.writeFile(
      transcript2,
      [
        JSON.stringify({ type: 'USER_INPUT', content: '帮我写一个落地页' }),
        JSON.stringify({
          type: 'PLANNER_RESPONSE',
          tool_calls: [
            { name: 'write_file', args: { Path: JSON.stringify(htmlPath) } },
            {
              name: 'call_mcp_tool',
              args: { ServerName: '"antigravity-docview_cards"', ToolName: '"present_deliverables"' },
            },
          ],
        }),
      ].join('\n'),
      'utf8',
    );
    const outDone = runHook({
      transcriptPath: transcript2,
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
      continuationActive: false,
      lastUserInput: '帮我写一个落地页',
    });
    assert.equal(outDone.decision, undefined);
  } finally {
    await fs.rm(tmpBase, { recursive: true, force: true });
  }
});
