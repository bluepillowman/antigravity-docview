import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

function escapeInlineScript(js) {
  return js.replace(/<\/script>/gi, '<\\/script>');
}

function buildHtmlShell({ title, css, js }) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <style>
${css}
  </style>
</head>
<body>
  <div id="app"></div>
  <script>
${escapeInlineScript(js)}
  </script>
</body>
</html>
`;
}

async function bundleUi(entryFile, outHtmlFile, title, css) {
  const result = await esbuild.build({
    entryPoints: [path.join(rootDir, entryFile)],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    minify: true,
    sourcemap: false,
  });

  const js = result.outputFiles[0].text;
  const html = buildHtmlShell({ title, css, js });
  const targetPath = path.join(distDir, outHtmlFile);
  await fs.writeFile(targetPath, html, 'utf8');
  const sizeKb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
  console.log(`[build] ${outHtmlFile} -> ${sizeKb} KB`);
}

async function bundleNodeEntry(entryRel, outRel) {
  const outFile = path.join(rootDir, outRel);
  await fs.mkdir(path.dirname(outFile), { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(rootDir, entryRel)],
    bundle: true,
    outfile: outFile,
    format: 'esm',
    platform: 'node',
    target: ['node20'],
    minify: false,
    sourcemap: false,
    banner: {
      js: `import { createRequire as __dcCreateRequire } from 'node:module';
const require = __dcCreateRequire(import.meta.url);`,
    },
  });
  const stat = await fs.stat(outFile);
  console.log(`[build] ${outRel} -> ${(stat.size / 1024).toFixed(1)} KB`);
}

async function copyPdfJsVendor() {
  const srcRoot = path.join(rootDir, 'node_modules', 'pdfjs-dist');
  const dstRoot = path.join(distDir, 'vendor', 'pdfjs');
  await fs.mkdir(dstRoot, { recursive: true });

  await Promise.all([
    fs.copyFile(path.join(srcRoot, 'build', 'pdf.min.mjs'), path.join(dstRoot, 'pdf.min.mjs')),
    fs.copyFile(path.join(srcRoot, 'build', 'pdf.worker.min.mjs'), path.join(dstRoot, 'pdf.worker.min.mjs')),
    fs.cp(path.join(srcRoot, 'cmaps'), path.join(dstRoot, 'cmaps'), { recursive: true, force: true }),
    fs.cp(path.join(srcRoot, 'standard_fonts'), path.join(dstRoot, 'standard_fonts'), { recursive: true, force: true }),
  ]);
  console.log('[build] dist/vendor/pdfjs -> offline runtime (pdf.min.mjs, worker, cmaps, standard_fonts)');
}

async function main() {
  await fs.mkdir(distDir, { recursive: true });
  const [cardCss, viewerCss] = await Promise.all([
    fs.readFile(path.join(rootDir, 'src/ui/styles.css'), 'utf8'),
    fs.readFile(path.join(rootDir, 'src/ui/viewer.css'), 'utf8'),
  ]);

  await Promise.all([
    bundleNodeEntry('src/server/index.ts', 'dist/server.mjs'),
    bundleNodeEntry('src/hooks/stopHook.ts', 'dist/stop-hook.mjs'),
    bundleUi('src/ui/card.ts', 'card.html', '交付文件卡片', cardCss),
    bundleUi('src/ui/viewer.ts', 'viewer.html', 'DocView 文档阅读器', viewerCss),
    copyPdfJsVendor(),
  ]);

  console.log('[build] All lightweight bundles built successfully.');
}

main().catch((err) => {
  console.error('[build] Failed:', err);
  process.exit(1);
});
