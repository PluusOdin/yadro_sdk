#!/usr/bin/env node
// Публикация версии приложения в хабе «Плюс один» (docs/04-apps-distribution.md, Х-45): без зависимостей, Node 22+.
// Берёт готовый пакет .yadro (тот же файл, что прикладывается к релизу GitHub — те же байты, иначе стоящий у клиентов
// пакет останется «не проверен хабом»), читает из него манифест и через API ядра хаба:
//   1) создаёт черновик «Версии приложений» (ключ API-сотрудника «Выпуски» — только черновики и файлы),
//   2) прикрепляет файл пакета,
//   3) вызывает операцию «Опубликовать версию» с ключом публикации кода (его выдаёт администратор хаба операцией
//      «Ключ публикации кода»; у каждого кода свой).
//
//   YADRO_HUB_SITE=https://hub.plusodin24.ru YADRO_HUB_TOKEN=<ключ API «Выпусков»> YADRO_HUB_CODE_KEY=<ключ кода> \
//     npx yadro-publish dist/<код>-<версия>.yadro [--notes "что нового"] [--core-below 1.0.0] [--unlisted]
//
// Выпуск ядра (Х-44; печатает npm run open:release ядра): черновик «Выпуски ядра» и «Опубликовать выпуск ядра» с ключом
// публикации ядра (операция «Ключ публикации кода», код core) в YADRO_HUB_CODE_KEY:
//     node sdk/publish.mjs --core 0.37.1 [--notes "кратко"] [--url <страница заметок, если она открыта клиентам>]
//
// Код выхода: 0 — опубликовано; 1 — ошибка (текст хаба или ядра — в выводе).

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { gunzipSync } from 'node:zlib';

const USAGE = 'Использование: yadro-publish <пакет.yadro> [--notes <текст>] [--core-below <версия>] [--unlisted]\n'
  + '               yadro-publish --core <версия ядра> [--url <заметки выпуска>] [--notes <текст>]\n'
  + 'Переменные: YADRO_HUB_SITE (адрес установки хаба), YADRO_HUB_TOKEN (ключ API «Выпусков»), YADRO_HUB_CODE_KEY (ключ публикации кода; для --core — ключ кода core)';

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

/** manifest.json из tar.gz пакета (ustar, как собирает pack.mjs и ядро). */
function manifestOf(archive) {
  const data = gunzipSync(archive);
  for (let at = 0; at + 512 <= data.length;) {
    const h = data.subarray(at, at + 512);
    if (h.every((b) => b === 0)) break;
    const str = (from, len) => { const r = h.subarray(from, from + len); const z = r.indexOf(0); return new TextDecoder().decode(z === -1 ? r : r.subarray(0, z)); };
    const name = str(0, 100);
    const prefix = str(345, 155);
    const size = parseInt(str(124, 12).trim(), 8);
    at += 512;
    if ((prefix ? `${prefix}/${name}` : name).replace(/^\.\//, '') === 'manifest.json') return JSON.parse(new TextDecoder().decode(data.subarray(at, at + size)));
    at += Math.ceil(size / 512) * 512;
  }
  throw new Error('В пакете нет manifest.json');
}

const VALUED = new Set(['--notes', '--core-below', '--core', '--url']);
const args = process.argv.slice(2);
const opts = {};
const plain = [];
for (let i = 0; i < args.length; i++) {
  if (VALUED.has(args[i])) {
    if (i + 1 >= args.length) fail(`${args[i]}: нет значения\n${USAGE}`);
    opts[args[i]] = args[++i];
  } else if (args[i] === '--unlisted') opts['--unlisted'] = true;
  else if (args[i].startsWith('--')) fail(`Неизвестный ключ ${args[i]}\n${USAGE}`);
  else plain.push(args[i]);
}
const opt = (name) => opts[name];
const coreRelease = opt('--core');
const file = plain[0];
if (coreRelease === undefined ? plain.length !== 1 : plain.length !== 0) fail(USAGE);
const site = String(process.env.YADRO_HUB_SITE ?? '').replace(/\/+$/, '');
const token = process.env.YADRO_HUB_TOKEN;
const codeKey = process.env.YADRO_HUB_CODE_KEY;
// Ключи — только по https (http — разве что хаб на этой же машине).
if (!(/^https:\/\//.test(site) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(site)) || !token || !codeKey) fail(USAGE);
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

// Временные отказы — повтор с паузой: операции реестра хаба идут по очереди, ожидание входит в срок вызова.
const TRANSIENT = new Set(['timeout', 'retry', 'executor_unavailable', 'unavailable']);
const PAUSE = Number(process.env.YADRO_PUBLISH_RETRY_MS ?? 5000);
const set = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));
async function api(method, path, body) {
  let r;
  let text;
  let json = null;
  for (let attempt = 0; ; attempt++) {
    r = await fetch(`${site}/api/v1${path}`, {
      method, headers: { authorization: `Bearer ${token}`, ...(body instanceof FormData ? {} : { 'content-type': 'application/json' }) },
      body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
    });
    text = await r.text();
    json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* не JSON */ }
    const transient = r.status === 503 || TRANSIENT.has(json?.error?.code);
    if (r.ok || !transient || attempt >= 3) break;
    console.error(`${method} ${path}: ${json?.error?.code ?? r.status} — повтор через ${(PAUSE * (attempt + 1)) / 1000} с`);
    await new Promise((ok) => setTimeout(ok, PAUSE * (attempt + 1)));
  }
  if (!r.ok) fail(`${method} ${path}: ${r.status} ${json?.error?.details?.appCode ?? json?.error?.code ?? ''} ${json?.error?.message ?? text.slice(0, 500)}`);
  return json;
}

/** Запись по полю-ключу или null: повтор после сбоя продолжает свой черновик, а не упирается в уникальность. */
async function find(object, field, value, fields) {
  return (await api('POST', `/objects/${object}/records/query`, { where: [{ field, op: 'eq', value }], limit: 1, fields }))?.items?.[0] ?? null;
}
const idOf = (v) => (Array.isArray(v) ? v[0] : v) ?? null;

if (coreRelease !== undefined) {
  if (!SEMVER.test(coreRelease)) fail('--core — версия ядра 1.2.3');
  if (opt('--url') !== undefined && !/^https:\/\//.test(opt('--url'))) fail('--url — ссылка https://');
  const had = await find('hub__releases', 'hub__r_version', coreRelease, ['hub__r_version', 'hub__r_status']);
  if (idOf(had?.values?.hub__r_status) === 'hub__rs_published') {
    console.log(`Выпуск ядра ${coreRelease} уже опубликован`);
    process.exit(0);
  }
  const relValues = {
    hub__r_date: new Date().toISOString().slice(0, 10), hub__r_url: opt('--url') ?? null, hub__r_notes: opt('--notes') ?? null,
  };
  // Свой черновик прошлого запуска — со значениями этого.
  if (had) await api('PATCH', `/records/${had.id}`, { values: relValues });
  const rel = had ?? await api('POST', '/objects/hub__releases/records', { values: { hub__r_version: coreRelease, hub__r_status: 'hub__rs_draft', ...set(relValues) } });
  await api('POST', '/ops/hub/publish_core_release', { input: { release: rel.id, key: codeKey } });
  console.log(`Опубликован выпуск ядра ${coreRelease}`);
  process.exit(0);
}

const bytes = new Uint8Array(await readFile(file).catch((e) => fail(`Пакет ${file} не прочитать: ${e.message}`)));
const sha256 = createHash('sha256').update(bytes).digest('hex');
let mf;
try {
  mf = manifestOf(bytes);
} catch (e) {
  fail(`Пакет ${file} не читается: ${e.message}`);
}
const coreBelow = opt('--core-below');
if (coreBelow !== undefined && !SEMVER.test(coreBelow)) fail('--core-below — версия ядра 1.2.3');

const key = `${mf.app}@${mf.version}`;
const had = await find('hub__versions', 'hub__v_key', key, ['hub__v_key', 'hub__v_status', 'hub__v_sha', 'hub__v_file']);
const hadStatus = idOf(had?.values?.hub__v_status);
if (had && hadStatus === 'hub__vs_published' && had.values.hub__v_sha === sha256) {
  console.log(`Уже опубликовано: ${mf.app} ${mf.version}, sha256 ${sha256}`);
  process.exit(0);
}
if (had && hadStatus !== 'hub__vs_draft' && hadStatus !== 'hub__vs_review') fail(`${key} уже есть в хабе (${hadStatus}) с другим файлом: новая версия — новый номер`);
if (had && had.values.hub__v_sha && had.values.hub__v_sha !== sha256) fail(`Черновик ${key} в хабе — с другим файлом (sha256 ${had.values.hub__v_sha}): уберите его в хабе или поднимите версию`);
const draftValues = {
  hub__v_kind: mf.shell ? 'hub__vk_shell' : 'hub__vk_app', hub__v_core: mf.core, hub__v_sha: sha256,
  hub__v_paid: mf.paid === true, hub__v_listed: opt('--unlisted') !== true, hub__v_core_below: coreBelow ?? null, hub__v_notes: opt('--notes') ?? null,
};
// Свой черновик прошлого запуска — со значениями этого (флаги и заметки не теряются).
if (had) await api('PATCH', `/records/${had.id}`, { values: draftValues });
const rec = had ?? await api('POST', '/objects/hub__versions/records', {
  values: { hub__v_key: key, hub__v_code: mf.app, hub__v_version: mf.version, hub__v_status: 'hub__vs_draft', ...set(draftValues) },
});
const attached = Array.isArray(had?.values?.hub__v_file) ? had.values.hub__v_file[0] : null;
if (attached?.sha256 !== sha256) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'application/octet-stream' }), basename(file));
  await api('POST', `/records/${rec.id}/files/hub__v_file`, form);
}
const out = await api('POST', '/ops/hub/publish_version', { input: { version: rec.id, sha256, key: codeKey } });
console.log(`${out?.output?.already ? 'Уже опубликовано' : 'Опубликовано'}: ${mf.app} ${mf.version}, sha256 ${sha256}`);
