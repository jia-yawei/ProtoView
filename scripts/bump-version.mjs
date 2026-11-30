#!/usr/bin/env node
/**
 * 统一刷新 index.html 与 css/style.css 中本地静态资源的 ?v= 缓存穿透版本号。
 * 用法:
 *   node scripts/bump-version.mjs [custom_version]
 * 示例:
 *   node scripts/bump-version.mjs 20261128_02
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function formatDefaultVersion(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}`;
}

const nextVersion = (process.argv[2] && process.argv[2].trim()) || formatDefaultVersion();

const targets = [
    {
        relPath: 'index.html',
        pattern: /((?:href|src)=["'](?:css|js)\/[^"']+\?v=)([0-9A-Za-z._-]+)(["'])/g
    },
    {
        relPath: 'css/style.css',
        pattern: /(@import\s+url\(["'][^"']+\?v=)([0-9A-Za-z._-]+)(["']\))/g
    }
];

for (const { relPath, pattern } of targets) {
    const absPath = path.join(rootDir, relPath);
    const original = fs.readFileSync(absPath, 'utf8');
    let count = 0;
    const updated = original.replace(pattern, (_, prefix, _oldVer, suffix) => {
        count += 1;
        return `${prefix}${nextVersion}${suffix}`;
    });
    if (updated !== original) {
        fs.writeFileSync(absPath, updated, 'utf8');
    }
    console.log(`[bump-version] ${relPath}: updated ${count} reference(s) -> v=${nextVersion}`);
}
