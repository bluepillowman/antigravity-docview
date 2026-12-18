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
    assert.equal(cardRead.contents[0]._meta?.['com.google.antigravity/ui']?.scrollable, false);
    assert.ok(cardRead.contents[0].text.includes('<!DOCTYPE html>'));
    assert.ok(cardRead.contents[0].text.includes('browserView'));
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
      // Verify background warm-start reopens preferredPort for historical HTML links without re-calling present_deliverables
      const expectedHistoricalUrl = htmlItem.previewUrl.replace(/127\.0\.0\.1:\d+/, `127.0.0.1:${busyPort}`);
      let warmOk = false;
      for (let attempt = 0; attempt < 15; attempt++) {
        try {
          const r = await fetch(expectedHistoricalUrl);
          if (r.status === 200 && (await r.text()).includes('演示页面')) {
            warmOk = true;
            break;
          }
        } catch {
          // Wait briefly for background warm-start
        }
        await new Promise((r) => setTimeout(r, 80));
      }
      assert.equal(warmOk, true, 'Expected historical HTML link to recover automatically after restart');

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

// Minimal valid Store-method ZIP builder for deterministic OOXML unit tests
function buildZip(entries) {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const bodyBuf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const crc = crc32(bodyBuf);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(0, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(bodyBuf.length, 18);
    lh.writeUInt32LE(bodyBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lh, nameBuf, bodyBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(bodyBuf.length, 20);
    cd.writeUInt32LE(bodyBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    centralParts.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + bodyBuf.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('Unified DocView Reader: PPTX/DOCX/XLSX/CSV/PDF routes, flow JSON, grid JSON, offline pdf.js assets, and media streaming', async () => {
  const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'ag-docview-office-'));
  const dataDir = path.join(tmpBase, 'data');
  const workspaceDir = path.join(tmpBase, 'office-demo');
  await fs.mkdir(workspaceDir, { recursive: true });

  const pptxPath = path.join(workspaceDir, 'deck.pptx');
  const docxPath = path.join(workspaceDir, 'spec.docx');
  const xlsxPath = path.join(workspaceDir, 'budget.xlsx');
  const csvPath = path.join(workspaceDir, 'metrics.csv');
  const pdfPath = path.join(workspaceDir, 'sample.pdf');

  await fs.writeFile(
    pptxPath,
    buildZip([
      {
        name: 'ppt/presentation.xml',
        data: '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/></p:presentation>',
      },
      {
        name: 'ppt/_rels/presentation.xml.rels',
        data: '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>',
      },
      {
        name: 'ppt/slides/slide1.xml',
        data: '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="300000"/><a:ext cx="8229600" cy="1143000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr sz="3600" b="1"/><a:t>季度技术方案汇报</a:t></a:r></a:p></p:txBody></p:sp><p:pic><p:blipFill><a:blip r:embed="rId2"/></p:blipFill><p:spPr><a:xfrm><a:off x="457200" y="1600000"/><a:ext cx="2000000" cy="1500000"/></a:xfrm></p:spPr></p:pic></p:spTree></p:cSld></p:sld>',
      },
      {
        name: 'ppt/slides/_rels/slide1.xml.rels',
        data: '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>',
      },
      {
        name: 'ppt/notesSlides/notesSlide1.xml',
        data: '<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>开场强调性能提升 3 倍</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>',
      },
      { name: 'ppt/media/image1.png', data: TINY_PNG },
    ]),
  );

  await fs.writeFile(
    docxPath,
    buildZip([
      {
        name: 'word/document.xml',
        data: '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>架构设计说明</w:t></w:r></w:p><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>核心模块已通过验证。</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>模块</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>状态</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>DocView</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>完成</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>',
      },
    ]),
  );

  await fs.writeFile(
    xlsxPath,
    buildZip([
      {
        name: 'xl/workbook.xml',
        data: '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="汇总" sheetId="1" r:id="rId1"/></sheets></workbook>',
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data: '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
      },
      {
        name: 'xl/styles.xml',
        data: '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="10"/></cellXfs></styleSheet>',
      },
      {
        name: 'xl/sharedStrings.xml',
        data: '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>项目名称</t></si><si><t>预算金额</t></si><si><t>日期</t></si><si><t>完成率</t></si><si><t>DocView</t></si></sst>',
      },
      {
        name: 'xl/worksheets/sheet1.xml',
        data: '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row><row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2"><v>12800</v></c><c r="C2" s="1"><v>46375</v></c><c r="D2" s="2"><v>0.875</v></c></row></sheetData></worksheet>',
      },
    ]),
  );

  await fs.writeFile(csvPath, '指标,数值,备注\n吞吐量,1250,"Q4, 稳定"\n延迟,18.5,ms\n', 'utf8');
  await fs.writeFile(pdfPath, '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8');

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry, '--data-dir', dataDir],
    env: { ...process.env, DELIVERABLE_CARDS_PORT: '0', DOCVIEW_OFFICE_ENGINE: 'builtin' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'test-office', version: '1.8.0' }, { capabilities: {} });

  try {
    await client.connect(transport);
    const res = await client.callTool({
      name: 'present_deliverables',
      arguments: {
        title: '统一文档阅读器测试',
        workspace: workspaceDir,
        items: [
          { path: pptxPath, role: 'primary' },
          { path: docxPath, role: 'primary' },
          { path: xlsxPath, role: 'primary' },
          { path: csvPath, role: 'primary' },
          { path: pdfPath, role: 'primary' },
        ],
      },
    });

    const record = res.structuredContent;
    assert.equal(record.items.length, 5);
    const summary = res.content[0].text;
    assert.ok(summary.includes('文档阅读器端口直链'));

    const [pptItem, docItem, xlsItem, csvItem, pdfItem] = record.items;
    assert.equal(pptItem.canOpenInSidePane, false);
    assert.equal(docItem.canOpenInSidePane, false);
    assert.equal(xlsItem.canOpenInSidePane, false);
    assert.equal(csvItem.category, 'spreadsheet');
    assert.equal(csvItem.canOpenInSidePane, true);
    assert.equal(pdfItem.category, 'pdf');
    assert.ok(pptItem.previewUrl.includes('/office/'));
    assert.ok(docItem.previewUrl.includes('/office/'));
    assert.ok(xlsItem.previewUrl.includes('/office/'));
    assert.ok(csvItem.previewUrl.includes('/office/'));
    assert.ok(pdfItem.previewUrl.includes('/pdf/'));

    // 1. Unified viewer shell + offline pdf.js runtime asset serving
    const pdfShellResp = await fetch(pdfItem.previewUrl);
    assert.equal(pdfShellResp.status, 200);
    const pdfShellHtml = await pdfShellResp.text();
    assert.ok(pdfShellHtml.includes('__DOCVIEW_BOOT__'));
    assert.ok(pdfShellHtml.includes('/_assets/pdfjs/pdf.min.mjs'));

    const origin = new URL(pdfItem.previewUrl).origin;
    const pdfJsResp = await fetch(`${origin}/_assets/pdfjs/pdf.min.mjs`);
    assert.equal(pdfJsResp.status, 200);
    assert.ok(pdfJsResp.headers.get('content-type').includes('javascript'));

    const pdfBinResp = await fetch(new URL('./source.pdf', pdfItem.previewUrl).href);
    assert.equal(pdfBinResp.status, 200);
    assert.equal(pdfBinResp.headers.get('content-type'), 'application/pdf');
    assert.ok((await pdfBinResp.text()).startsWith('%PDF-1.4'));

    // 2. PPTX built-in HTML5 slide viewer + embedded PNG media + traversal guard
    const pptHtmlViewResp = await fetch(new URL('./html-view', pptItem.previewUrl).href);
    assert.equal(pptHtmlViewResp.status, 200);
    const pptHtml = await pptHtmlViewResp.text();
    assert.ok(pptHtml.includes('季度技术方案汇报'));
    assert.ok(pptHtml.includes('开场强调性能提升 3 倍'));
    assert.ok(pptHtml.includes('./media/ppt/media/image1.png'));

    const mediaUrl = new URL('./media/ppt/media/image1.png', pptItem.previewUrl).href;
    const mediaResp = await fetch(mediaUrl);
    assert.equal(mediaResp.status, 200);
    assert.equal(mediaResp.headers.get('content-type'), 'image/png');

    const badMediaUrl = new URL('./media/ppt/presentation.xml', pptItem.previewUrl).href;
    const badMediaResp = await fetch(badMediaUrl);
    assert.equal(badMediaResp.status, 404);

    // 3. DOCX structured flow JSON (headings + TOC + table wrapper)
    const docFlowResp = await fetch(new URL('./flow.json', docItem.previewUrl).href);
    assert.equal(docFlowResp.status, 200);
    const docFlow = await docFlowResp.json();
    assert.equal(docFlow.ok, true);
    assert.ok(docFlow.html.includes('架构设计说明'));
    assert.ok(docFlow.html.includes('核心模块已通过验证。'));
    assert.ok(docFlow.html.includes('dv-table-scroll'));
    assert.equal(docFlow.toc.length, 1);
    assert.equal(docFlow.toc[0].text, '架构设计说明');

    // 4. XLSX structured sheet JSON with date & percentage formatting
    const xlsJsonResp = await fetch(new URL('./sheet.json', xlsItem.previewUrl).href);
    assert.equal(xlsJsonResp.status, 200);
    const xlsData = await xlsJsonResp.json();
    assert.equal(xlsData.ok, true);
    assert.equal(xlsData.sheets.length, 1);
    assert.equal(xlsData.sheets[0].name, '汇总');
    assert.equal(xlsData.sheets[0].rows[1][0], 'DocView');
    assert.equal(xlsData.sheets[0].rows[1][1].v, '12800');
    assert.equal(xlsData.sheets[0].rows[1][2].v, '2026-12-19');
    assert.equal(xlsData.sheets[0].rows[1][3].v, '87.50%');

    // 5. CSV structured sheet JSON with quoted commas
    const csvJsonResp = await fetch(new URL('./sheet.json', csvItem.previewUrl).href);
    assert.equal(csvJsonResp.status, 200);
    const csvData = await csvJsonResp.json();
    assert.equal(csvData.ok, true);
    assert.equal(csvData.sheets[0].rows[1][0], '吞吐量');
    assert.equal(csvData.sheets[0].rows[1][2], 'Q4, 稳定');
  } finally {
    await client.close().catch(() => {});
    await fs.rm(tmpBase, { recursive: true, force: true });
  }
});

test('Windows systemOpen launcher avoids invalid Start-Process -LiteralPath and validates ProcessStartInfo', async () => {
  const bundleSrc = await fs.readFile(serverEntry, 'utf8');
  assert.equal(bundleSrc.includes('Start-Process -LiteralPath'), false);
  assert.ok(bundleSrc.includes('System.Diagnostics.ProcessStartInfo'));
  assert.ok(bundleSrc.includes('UseShellExecute = $true'));
});
