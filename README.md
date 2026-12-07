# @yadro/sdk 0.21.0

SDK приложений и шаблонов интерфейса «Ядра». Версия SDK — версия ядра, под которое он выпущен. Исходник живёт в репозитории ядра (`yadro_base/sdk/`), сюда выпускается командой `npm run sdk:release` ядра — не правьте файлы здесь.

## Установка

```bash
npm i -D https://github.com/PluusOdin/yadro_sdk/archive/refs/tags/v0.21.0.tar.gz
```

Архив тега, а не `github:…`: lock-файл не зависит от SSH-ключей, и `npm ci` в GitHub Actions проходит без доступа к git.

## Что внутри

| Файл | Что это |
|---|---|
| `index.ts` | Типы манифеста и функций приложения: `ctx`, операции, HTTP-входы, хуки (04-apps-code.md) |
| `bridge.ts` | Типы и исходник библиотеки моста: `connectScreen` для экранов, `connectShell` для шаблонов (06-ui-shell.md, Ин-76) |
| `pack.mjs` | Сборщик пакета: `npx yadro-pack [папка] [--out dist]` → `dist/<код>-<версия>.yadro` и `.sha256` |

## Библиотека моста — с ядра

Во время работы экраны и шаблоны грузят библиотеку с ядра, а не из этого пакета:

```js
import { connectScreen } from '/core/yadro.js';
```

Так протокол всегда совпадает с ядром, на котором приложение стоит. `bridge.ts` здесь — для типов и чтения.

Для проверки типов в своём `app.js` (`// @ts-check`) объявите модуль:

```ts
// yadro.d.ts
declare module '/core/yadro.js' { export * from '@yadro/sdk/bridge'; }
```
