#!/usr/bin/env node
/**
 * 生成混淆压缩的发布版单文件：
 *   墨阅Markdown阅读器.html
 *
 * 输入仍是 index.html / assets/styles.css / assets/app.js / vendor/marked.min.js。
 * 与 build_single.py 的区别：发布版会对 app.js 做 Terser 压缩混淆、对 CSS 做 CleanCSS 压缩，
 * 并对整页做保守的 HTML 压缩；保留 marked 的 MIT 许可声明。
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { minify as minifyJs } from 'terser';
import CleanCSS from 'clean-css';
import { minify as minifyHtml } from 'html-minifier-terser';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT = path.join(ROOT, '墨阅Markdown阅读器.html');
const CSS_MARKER = '<link rel="stylesheet" href="assets/styles.css">';
const MARKED_MARKER = '<script src="vendor/marked.min.js"></script>';
const APP_MARKER = '<script src="assets/app.js"></script>';

const read = (name) => readFile(path.join(ROOT, name), 'utf8');
const safeScript = (source) => source.replace(/<\/script/gi, '<\\/script');
const safeComment = (source) => source.replace(/--/g, '—');

const [htmlSource, cssSource, appSource, markedSource, licenseText] = await Promise.all([
  read('index.html'),
  read('assets/styles.css'),
  read('assets/app.js'),
  read('vendor/marked.min.js'),
  read('vendor/marked.LICENSE')
]);

for (const [marker, label] of [
  [CSS_MARKER, '样式引用'],
  [MARKED_MARKER, 'marked 引用'],
  [APP_MARKER, 'app.js 引用']
]) {
  if (htmlSource.split(marker).length !== 2) {
    throw new Error(`index.html 中 ${label} 应恰好出现一次：${marker}`);
  }
}

const cssResult = new CleanCSS({ level: 2 }).minify(cssSource);
if (cssResult.errors.length) {
  throw new Error('CSS 压缩失败：' + cssResult.errors.join('; '));
}

const jsResult = await minifyJs(appSource, {
  ecma: 2020,
  compress: {
    passes: 2
  },
  mangle: {
    toplevel: true
  },
  format: {
    comments: /^!/
  }
});
if (!jsResult.code) {
  throw new Error('JavaScript 压缩失败：没有输出');
}

let html = htmlSource;
html = html.replace(CSS_MARKER, '<style>' + cssResult.styles + '</style>');
html = html.replace(MARKED_MARKER, '<script>' + safeScript(markedSource) + '</script>');
html = html.replace(APP_MARKER, '<script>' + safeScript(jsResult.code) + '</script>');

const licenseNotice = [
  '',
  '<!--',
  '  本文件内联了 marked v15.0.12（MIT License）。',
  '  版权与许可全文如下：',
  '',
  safeComment(licenseText),
  '-->',
  ''
].join('\n');
html = html.replace('</body>', licenseNotice + '</body>');

const releaseBanner = [
  '<!--',
  '  墨阅 — Markdown 阅读器 · 发布版（混淆压缩）',
  '  开发者：栋哥 <bundur@163.com>',
  '  Copyright © 2026 栋哥. All rights reserved.',
  '  未经作者许可，不得删除、篡改本版权声明与署名。',
  '  内嵌 marked v15.0.12（MIT License），其版权归 marked 作者所有。',
  '-->'
].join('\n');
html = html.replace('<!doctype html>', '<!doctype html>\n' + releaseBanner);

const minified = await minifyHtml(html, {
  collapseWhitespace: true,
  conservativeCollapse: true,
  removeComments: false,
  removeAttributeQuotes: false,
  removeEmptyAttributes: false,
  minifyCSS: false,
  minifyJS: false,
  keepClosingSlash: true,
  caseSensitive: true
});

await writeFile(OUTPUT, minified, 'utf8');
const bytes = Buffer.byteLength(minified, 'utf8');
console.log('已生成：' + OUTPUT);
console.log('文件大小：' + bytes.toLocaleString('en-US') + ' 字节（' + (bytes / 1024).toFixed(1) + ' KB）');
