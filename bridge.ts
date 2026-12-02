/// <reference lib="dom" />
// Библиотека моста «Ядра» (06-ui-shell.md, Ин-76): экраны приложений (Ин-13, Ин-68, Ин-69) и шаблоны интерфейса
// (Ин-66, Ин-67). Один файл без зависимостей; ядро отдаёт его собранным как ES-модуль по адресу /core/yadro.js:
//
//   <script type="module">
//     import { connectScreen } from '/core/yadro.js';
//     const y = connectScreen();
//     const deals = await y.json('POST', '/objects/deal/records/query', {});
//   </script>
//
// Пользоваться ею не обязательно: протокол описан в 06-ui-shell.md и 06-ui.md (Ин-13).

type Msg = { type?: unknown; [k: string]: unknown };
interface Session { token: string; expiresAt: string; api: string; nonce: string }

const isMsg = (d: unknown): d is Msg & { type: string } => !!d && typeof d === 'object' && typeof (d as Msg).type === 'string';
const setDark = (dark: boolean) => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; };

/** Ошибка API ядра: код и подробности из ответа (03-api.md, А-06). */
export class YadroError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Вызовы API с сессией и одной повторной попыткой после 401 (сессия обновилась). */
function client(getSession: () => Promise<Session>, renew: () => Promise<Session>) {
  const api = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const go = async (s: Session) => {
      const headers = new Headers(init.headers);
      headers.set('authorization', `Bearer ${s.token}`);
      return fetch(`${s.api}${path}`, { ...init, credentials: 'omit', headers });
    };
    let r = await go(await getSession());
    if (r.status === 401) r = await go(await renew());
    return r;
  };
  const json = async <T = unknown>(method: string, path: string, body?: unknown): Promise<T> => {
    const r = await api(path, { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) });
    const text = await r.text();
    const data = text ? JSON.parse(text) : null;
    if (!r.ok) {
      const e = (data?.error ?? {}) as { code?: string; message?: string; details?: Record<string, unknown> };
      throw new YadroError(r.status, e.code ?? 'internal', e.message ?? `HTTP ${r.status}`, e.details ?? {});
    }
    return data as T;
  };
  return { api, json };
}

/** Сессия, которую присылает хозяин сообщением; просьба о новой — с меткой последней (Ин-13). */
function sessionHolder(ask: (nonce: string) => void) {
  let cur: Session | null = null;
  let waiters: ((s: Session) => void)[] = [];
  return {
    set(s: Session) { cur = s; const w = waiters; waiters = []; for (const f of w) f(s); },
    get: (): Promise<Session> => (cur ? Promise.resolve(cur) : new Promise((r) => waiters.push(r))),
    renew: (): Promise<Session> => {
      const p = new Promise<Session>((r) => waiters.push(r));
      if (cur) ask(cur.nonce);
      return p;
    },
    get current() { return cur; },
  };
}

// ── Экран приложения ─────────────────────────────────────────────────────────

export interface ScreenOptions {
  /** Тема хозяина: библиотека сама ставит data-theme на <html>. */
  onTheme?(dark: boolean): void;
  /** «Назад»/«Вперёд» на шаг внутри экрана (Ин-68): перейти на path. */
  onPath?(path: string): void;
  /** Высота рамки по содержимому (режим auto, Ин-69); по умолчанию — да. */
  autoHeight?: boolean;
}

export interface Screen {
  /** Пришла первая сессия. */
  readonly ready: Promise<void>;
  api(path: string, init?: RequestInit): Promise<Response>;
  json<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
  /** Перейти: /r/<запись>, /o/<объект>?view=&rec=, /a/<код>/<путь> (Ин-13, Ин-68). */
  navigate(path: string): void;
  open(record: string): void;
  toast(text: string, kind?: 'info' | 'error'): void;
  /** Экран перешёл внутри себя: путь — в адресную строку хозяина (Ин-68). */
  path(path: string): void;
  height(px: number): void;
  /** Начальный внутренний путь — из «#» адреса экрана. */
  readonly startPath: string;
  readonly dark: boolean;
}

/** Подключить экран приложения к хозяину (интерфейс /config_core или шаблон). */
export function connectScreen(o: ScreenOptions = {}): Screen {
  const parent = window.parent;
  const post = (m: Msg) => parent.postMessage(m, '*');
  const holder = sessionHolder((nonce) => post({ type: 'yadro.screen-session.request', nonce }));
  let dark = false;
  window.addEventListener('message', (e) => {
    if (e.source !== parent || !isMsg(e.data)) return;
    const m = e.data;
    if (m.type === 'yadro.screen-session' && typeof m.token === 'string') holder.set({ token: m.token, expiresAt: String(m.expiresAt), api: String(m.api), nonce: String(m.nonce) });
    else if (m.type === 'yadro.theme') { dark = m.dark === true; setDark(dark); o.onTheme?.(dark); }
    else if (m.type === 'yadro.path' && typeof m.path === 'string') o.onPath?.(m.path);
  });
  if (o.autoHeight !== false && typeof ResizeObserver !== 'undefined') {
    const send = () => post({ type: 'yadro.height', px: Math.ceil(document.documentElement.scrollHeight) });
    new ResizeObserver(send).observe(document.documentElement);
  }
  post({ type: 'yadro.ready' });
  const { api, json } = client(holder.get, holder.renew);
  let start = '';
  try { start = decodeURI(location.hash.replace(/^#/, '')); } catch { start = ''; }
  return {
    ready: holder.get().then(() => undefined), api, json,
    navigate: (path) => post({ type: 'yadro.navigate', path }),
    open: (record) => post({ type: 'yadro.open', record }),
    toast: (text, kind = 'info') => post({ type: 'yadro.toast', text, kind }),
    path: (path) => post({ type: 'yadro.path', path }),
    height: (px) => post({ type: 'yadro.height', px }),
    startPath: start.startsWith('/') ? start : '/',
    get dark() { return dark; },
  };
}

// ── Шаблон интерфейса ────────────────────────────────────────────────────────

export interface ShellOptions {
  /** Адрес в строке браузера: после загрузки и при «Назад»/«Вперёд» (Ин-66). */
  onLocation?(path: string): void;
  onTheme?(dark: boolean): void;
}

export interface MountOptions {
  app: string;
  /** Файл экрана в ui/ приложения (путь пункта меню), по умолчанию — вход. */
  file?: string;
  /** Внутренний путь экрана (после «#»). */
  path?: string;
  mode?: 'auto' | 'fill';
  title?: string;
  onOpen?(record: string): void;
  onNavigate?(path: string): void;
  onToast?(text: string, kind: 'info' | 'error'): void;
  /** Экран перешёл внутри себя (yadro.path): обычно — shell.go(`/a/<код>/<файл>#<путь>`). */
  onPath?(path: string): void;
  /** Ошибка сессии экрана: приложение на паузе (reason: paused) и т. п. */
  onError?(code: string, reason: string | null): void;
}

export interface MountedScreen {
  readonly frame: HTMLIFrameElement;
  /** «Назад»/«Вперёд» внутри экрана: сказать экрану его путь. */
  setPath(path: string): void;
  destroy(): void;
}

export interface Shell {
  readonly ready: Promise<void>;
  api(path: string, init?: RequestInit): Promise<Response>;
  json<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
  /** Сменить адрес в строке без перезагрузки; /config_core и /account — полный переход (Ин-66). */
  go(path: string, replace?: boolean): void;
  title(text: string): void;
  logout(): void;
  readonly location: string;
  readonly dark: boolean;
  /** Открыть экран приложения в рамке внутри el и быть его хозяином (Ин-13, Ин-67…Ин-69). */
  mountScreen(el: HTMLElement, o: MountOptions): MountedScreen;
}

/** Внутренний путь экрана (Ин-68): с «/», до 1000 знаков, без «..», «.» и их кодов. */
const innerOk = (p: string) => p.startsWith('/') && p.length <= 1000 && !/[\u0000-\u001f\\]/.test(p) && !/%2e|%2f|%5c/i.test(p)
  && p.slice(1).split('/').every((x) => x !== '..' && x !== '.');
const APP = /^[a-z][a-z0-9]{1,15}$/;
/** Файл экрана в ui/ приложения (как Пр-60): пусто — вход; без «..», «.», пустых частей и кодов. */
const fileOk = (f: string) => f === '' || (!/[\u0000-\u001f\\%]/.test(f) && f.split('/').every((x, i, a) => (x !== '' || i === a.length - 1) && x !== '..' && x !== '.'));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * Путь из yadro.navigate экрана — как у интерфейса ядра (Ин-13, Ин-68): /r/<запись>, /o/<объект> с view и rec,
 * /a/<код>/<путь>. Остальное — null: экран не откроет сотруднику, например, заполненную форму.
 */
export function screenPath(raw: string): string | null {
  const r = /^\/r\/([0-9a-f-]{36})$/i.exec(raw);
  if (r && UUID.test(r[1] as string)) return `/r/${r[1]}`;
  const a = /^\/a\/([a-z][a-z0-9]{1,15})\/([^?#]*)$/.exec(raw);
  if (a) return innerOk(`/${a[2]}`) || a[2] === '' ? `/a/${a[1]}/${a[2]}` : null;
  const o = /^\/o\/([a-z][a-z0-9_]{0,62})(?:\?([^#]*))?$/.exec(raw);
  if (!o) return null;
  const q = new URLSearchParams(o[2] ?? '');
  const out = new URLSearchParams();
  for (const k of ['view', 'rec']) { const v = q.get(k); if (v && UUID.test(v)) out.set(k, v); }
  const qs = out.toString();
  return `/o/${o[1]}${qs ? `?${qs}` : ''}`;
}

/** Подключить шаблон к странице ядра. */
export function connectShell(o: ShellOptions = {}): Shell {
  const parent = window.parent;
  const post = (m: Msg) => parent.postMessage(m, '*');
  const holder = sessionHolder((nonce) => post({ type: 'yadro.shell-session.request', nonce }));
  let loc = location.pathname;
  let dark = false;
  let seq = 0;
  /** Вложенные рамки по номеру ref: ждут сессию экрана от страницы ядра. */
  const frames = new Map<string, { app: string; deliver(s: Omit<Session, 'nonce'>): void; fail(code: string, reason: string | null): void; theme(d: boolean): void; source(): Window | null; onMsg(m: Msg): void }>();
  window.addEventListener('message', (e) => {
    if (!isMsg(e.data)) return;
    const m = e.data;
    if (e.source === parent) {
      if (m.type === 'yadro.shell-session' && typeof m.token === 'string') holder.set({ token: m.token, expiresAt: String(m.expiresAt), api: String(m.api), nonce: String(m.nonce) });
      else if (m.type === 'yadro.location' && typeof m.path === 'string') { loc = m.path; o.onLocation?.(loc); }
      else if (m.type === 'yadro.theme') { dark = m.dark === true; setDark(dark); o.onTheme?.(dark); for (const f of frames.values()) f.theme(dark); }
      else if (m.type === 'yadro.app-session') {
        const f = frames.get(String(m.ref));
        if (!f || f.app !== m.app) return;
        if (typeof m.token === 'string') f.deliver({ token: m.token, expiresAt: String(m.expiresAt), api: String(m.api) });
        else f.fail(String(m.error ?? 'internal'), typeof m.reason === 'string' ? m.reason : null);
      }
      return;
    }
    // Сообщения вложенных экранов — только из их рамок.
    for (const f of frames.values()) if (e.source && e.source === f.source()) { f.onMsg(m); return; }
  });
  post({ type: 'yadro.ready' });
  const { api, json } = client(holder.get, holder.renew);
  // Просьбы шаблона — с меткой текущей сессии интерфейса (Ин-66): без неё страница ядра их отбрасывает.
  const ask = (m: Msg) => { void holder.get().then((s) => post({ ...m, nonce: holder.current?.nonce ?? s.nonce })); };

  const mountScreen = (el: HTMLElement, mo: MountOptions): MountedScreen => {
    const file = (mo.file ?? '').replace(/^\//, '');
    if (!APP.test(mo.app) || !fileOk(file)) throw new Error(`mountScreen: неверный код приложения или файл экрана: ${mo.app} ${mo.file ?? ''}`);
    const ref = `s${++seq}`;
    let frame: HTMLIFrameElement;
    let loads = 0;
    let nonce = '';
    let session: Omit<Session, 'nonce'> | null = null;
    let issuedAt = 0;
    let dead = false;
    const child = () => frame.contentWindow;
    const toChild = (m: Msg) => child()?.postMessage(m, '*');
    // Сессия — только первому документу рамки (Ин-13): перешедший документ её не получает, рамка пересоздаётся.
    const send = () => {
      if (loads > 1) return;
      if (session) toChild({ type: 'yadro.screen-session', ...session, nonce });
      toChild({ type: 'yadro.theme', dark });
    };
    const request = () => { issuedAt = Date.now(); ask({ type: 'yadro.app-session.request', ref, app: mo.app }); };
    const make = (inner: string) => {
      frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-popups');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.title = mo.title ?? mo.app;
      frame.className = `y-frame${mo.mode === 'fill' ? ' y-frame--fill' : ''}`;
      frame.style.border = '0';
      frame.style.width = '100%';
      frame.style.height = mo.mode === 'fill' ? '100%' : '400px';
      frame.src = `/apps/${mo.app}/ui/${file.split('/').map(encodeURIComponent).join('/')}${inner && innerOk(inner) ? `#${encodeURI(inner)}` : ''}`;
      loads = 0;
      frame.addEventListener('load', () => {
        loads += 1;
        if (loads === 1) send();
        else { el.removeChild(frame); make(''); }
      });
      el.appendChild(frame);
    };
    frames.set(ref, {
      app: mo.app,
      source: () => frame?.contentWindow ?? null,
      // Новая сессия — только по просьбе экрана (ревью 01.12): плановая рассылка ушла бы документу, пришедшему переходом.
      deliver(s) {
        if (dead) return;
        session = s;
        nonce = crypto.randomUUID();
        send();
      },
      fail: (code, reason) => mo.onError?.(code, reason),
      theme: (d) => toChild({ type: 'yadro.theme', dark: d }),
      onMsg(m) {
        if (loads > 1) return;
        if (m.type === 'yadro.ready') { if (loads === 0) send(); }
        else if (m.type === 'yadro.screen-session.request') {
          if (m.nonce !== nonce) return;
          if (Date.now() - issuedAt < 5000) send(); else request();
        } else if (m.type === 'yadro.open' && typeof m.record === 'string') mo.onOpen?.(m.record);
        else if (m.type === 'yadro.navigate' && typeof m.path === 'string') { const p = screenPath(m.path); if (p) mo.onNavigate?.(p); }
        else if (m.type === 'yadro.toast' && typeof m.text === 'string') mo.onToast?.(m.text.slice(0, 300), m.kind === 'error' ? 'error' : 'info');
        else if (m.type === 'yadro.height' && typeof m.px === 'number' && mo.mode !== 'fill') frame.style.height = `${Math.min(10_000, Math.max(100, Math.round(m.px)))}px`;
        else if (m.type === 'yadro.path' && typeof m.path === 'string' && innerOk(m.path)) mo.onPath?.(m.path);
      },
    });
    make(mo.path ?? '');
    request();
    return {
      get frame() { return frame; },
      setPath: (p) => toChild({ type: 'yadro.path', path: p }),
      destroy() { dead = true; frames.delete(ref); frame.remove(); },
    };
  };

  return {
    ready: holder.get().then(() => undefined), api, json,
    go: (path, replace = false) => { loc = path; ask({ type: 'yadro.go', path, replace }); },
    title: (text) => ask({ type: 'yadro.title', text }),
    logout: () => ask({ type: 'yadro.logout' }),
    get location() { return loc; },
    get dark() { return dark; },
    mountScreen,
  };
}
