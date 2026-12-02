#!/usr/bin/env node
// Сборщик пакета приложения «Ядра» (04-apps.md, Пр-03; 06-ui-shell.md, решение 1.4А): без зависимостей, Node 22+.
// Берёт manifest.json, ui/ и functions/index.js из папки приложения и пишет <код>-<версия>.yadro — тот же tar.gz,
// что собирает ядро (src/apps/package.ts, packFiles): порядок по пути, время — ноль, одинаковые файлы — одинаковый
// отпечаток. Манифест целиком проверяет ядро при загрузке; здесь — только состав пакета.
//
//   npx yadro-pack [папка=.] [--out dist]
//
// Рядом с пакетом — <файл>.sha256: отпечаток для каталога и установки по ссылке.

import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const BLOCK = 512;

function header(path, size) {
  const h = new Uint8Array(BLOCK);
  const enc = new TextEncoder();
  const put = (s, at, len) => h.set(enc.encode(s).subarray(0, len), at);
  let name = path;
  let prefix = '';
  if (enc.encode(name).length > 100) {
    const cut = path.lastIndexOf('/', 154);
    if (cut <= 0 || enc.encode(path.slice(cut + 1)).length > 100) throw new Error(`Слишком длинный путь для tar: ${path}`);
    prefix = path.slice(0, cut);
    name = path.slice(cut + 1);
  }
  put(name, 0, 100);
  put('0000444\0', 100, 8);
  put('0000000\0', 108, 8);
  put('0000000\0', 116, 8);
  put(`${size.toString(8).padStart(11, '0')}\0`, 124, 12);
  put('00000000000\0', 136, 12);
  put('        ', 148, 8);
  put('0', 156, 1);
  put('ustar\0', 257, 6);
  put('00', 263, 2);
  put(prefix, 345, 155);
  let sum = 0;
  for (const b of h) sum += b;
  put(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8);
  return h;
}

/** Архив из файлов {path, bytes}: как packFiles ядра. */
export function packFiles(files) {
  const parts = [];
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    parts.push(header(f.path, f.bytes.byteLength), f.bytes);
    const pad = (BLOCK - (f.bytes.byteLength % BLOCK)) % BLOCK;
    if (pad) parts.push(new Uint8Array(pad));
  }
  parts.push(new Uint8Array(BLOCK * 2));
  return new Uint8Array(gzipSync(Buffer.concat(parts), { level: 9 }));
}

/** Файлы пакета из папки приложения: manifest.json, ui/**, functions/index.js. Скрытые файлы ui/ (.DS_Store и т. п.) не берутся. */
export async function packageFiles(dir) {
  const root = resolve(dir);
  const out = [{ path: 'manifest.json', bytes: new Uint8Array(await readFile(join(root, 'manifest.json'))) }];
  const walk = async (d) => {
    for (const name of (await readdir(d)).sort()) {
      if (name.startsWith('.')) continue;
      const p = join(d, name);
      const st = await stat(p);
      if (st.isDirectory()) await walk(p);
      else if (st.isFile()) out.push({ path: relative(root, p).split('\\').join('/'), bytes: new Uint8Array(await readFile(p)) });
    }
  };
  if ((await stat(join(root, 'ui')).catch(() => null))?.isDirectory()) await walk(join(root, 'ui'));
  const fn = await readFile(join(root, 'functions', 'index.js')).catch(() => null);
  if (fn) out.push({ path: 'functions/index.js', bytes: new Uint8Array(fn) });
  return out;
}

/** Собрать пакет папки: байты, код, версия, отпечаток. */
export async function packDir(dir) {
  const files = await packageFiles(dir);
  let m;
  try {
    m = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(files[0].bytes));
  } catch {
    throw new Error('manifest.json — не JSON в UTF-8');
  }
  if (typeof m?.app !== 'string' || !/^[a-z][a-z0-9]{1,15}$/.test(m.app)) throw new Error('manifest.json: app — код приложения, a-z и 0-9, 2–16 знаков');
  if (typeof m.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(m.version)) throw new Error('manifest.json: version — 1.2.3');
  const bytes = packFiles(files);
  return { bytes, app: m.app, version: m.version, files: files.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

const isMain = import.meta.url === new URL(`file://${resolve(process.argv[1] ?? '')}`).href || process.argv[1]?.endsWith('yadro-pack');
if (isMain) {
  const args = process.argv.slice(2);
  const o = args.indexOf('--out');
  const outDir = resolve(o >= 0 ? (args[o + 1] ?? 'dist') : 'dist');
  const dir = args.find((a, i) => !a.startsWith('--') && (o < 0 || i !== o + 1)) ?? '.';
  try {
    const p = await packDir(dir);
    await mkdir(outDir, { recursive: true });
    const file = join(outDir, `${p.app}-${p.version}.yadro`);
    await writeFile(file, p.bytes);
    await writeFile(`${file}.sha256`, `${p.sha256}  ${p.app}-${p.version}.yadro\n`);
    console.log(`${file}\n${p.app} ${p.version}, ${p.files} файлов, ${p.bytes.byteLength} байт, sha256 ${p.sha256}`);
  } catch (e) {
    console.error(`yadro-pack: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
