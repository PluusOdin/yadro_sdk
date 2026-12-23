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
interface Session { opsBridge?: string; token: string; expiresAt: string; api: string; nonce: string }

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
  const api = async (path: string, init: RequestInit = {}, retry = true): Promise<Response> => {
    const go = async (s: Session) => {
      const headers = new Headers(init.headers);
      headers.set('authorization', `Bearer ${s.token}`);
      return fetch(`${s.api}${path}`, { ...init, credentials: 'omit', headers });
    };
    let r = await go(await getSession());
    if (retry && r.status === 401) r = await go(await renew());
    return r;
  };
  const json = async <T = unknown>(method: string, path: string, body?: unknown, retry = true): Promise<T> => {
    const r = await api(path, { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) }, retry);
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
  /** Закрылся слайдер, который открыл этот экран (Ин-107): result — то, что передал y.slider.close(result). */
  onSliderClose?(result: unknown): void;
}

/** Что открыть в слайдере (Ин-107): экран приложения; app и file по умолчанию — этого экрана. */
export interface SliderTarget { app?: string; file?: string; path?: string }

export interface ScreenSlider {
  /** Хозяин умеет слайдеры (прислал yadro.slider.host). Нет — открывайте карточку у себя. */
  readonly supported: boolean;
  /** Глубина: 0 — экран не в слайдере, 1 — в первом слайдере, 2 — во вложенном… */
  readonly depth: number;
  /**
   * Открыть экран в слайдере поверх всего окна: '/a/<код>/<файл>#<путь>', '#<путь>' или {app, file, path}.
   * Промис — когда слайдер закрылся: значение из y.slider.close(result) или undefined (крестик, Escape, фон).
   */
  open(target: string | SliderTarget): Promise<unknown>;
  /** Закрыть слайдер, в котором открыт этот экран (и вложенные в него); result получит открывший. */
  close(result?: unknown): void;
}

/** Ширина модального окна (Ин-108): sm — 400 px, md — 480 px (y-dialog кита), lg — 760 px (y-dialog--lg). */
export interface ModalOptions { width?: 'sm' | 'md' | 'lg' }

export interface ScreenModal {
  /** Хозяин умеет модальные окна (прислал yadro.slider.host с modals). Нет — открывайте окно кита у себя. */
  readonly supported: boolean;
  /** Этот экран открыт в модальном окне. */
  readonly inside: boolean;
  /**
   * Открыть экран в модальном окне по центру всего окна: '/a/<код>/<файл>#<путь>', '#<путь>' или {app, file, path}.
   * Высота — по содержимому экрана. Промис — когда окно закрылось: значение из y.modal.close(result) или undefined
   * (Escape, фон).
   */
  open(target: string | SliderTarget, opts?: ModalOptions): Promise<unknown>;
  /** Закрыть модальное окно, в котором открыт этот экран (и всё над ним); result получит открывший. */
  close(result?: unknown): void;
}

/** Предупреждение поверх документа; второе такое же, пока открыто первое, не появляется. */
function showNotice(id: string, text: string): void {
  if (document.getElementById(id)) return;
  const notice = document.createElement('div');
  notice.id = id;
  notice.setAttribute('role', 'status');
  notice.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:2147483647;background:Canvas;color:CanvasText;border:1px solid currentColor;border-radius:8px;padding:10px;max-width:90%;font:14px system-ui';
  notice.textContent = text;
  const close = document.createElement('button');
  close.textContent = 'Понятно';
  close.onclick = () => notice.remove();
  notice.append(close);
  document.body.append(notice);
}

/** Обработчик watchAccess, не завершившийся за этот срок, считается сбоем: иначе он глушил бы все следующие события. */
const ACCESS_MS = 60_000;

// Обновления не должны перекрывать друг друга или повторять операции записи.
function watchAccess(refresh: () => Promise<void>): () => void {
  let busy = false, pending = false, stopped = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      while (pending && !stopped) {
        pending = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([refresh(), new Promise((_, no) => { timer = setTimeout(() => no(new Error('timeout')), ACCESS_MS); })]);
        } catch {
          if (!stopped) window.dispatchEvent(new Event('yadro:access-error'));
        } finally { clearTimeout(timer); }
      }
    } finally { busy = false; }
  };
  const change = (e: Event) => { e.preventDefault(); pending = true; void run(); };
  window.addEventListener('yadro:ops-changed', change);
  return () => { stopped = true; window.removeEventListener('yadro:ops-changed', change); };
}

export interface Screen {
  /**
   * Права сотрудника могли измениться (06-ui-shell.md, ядро 0.44.0): refresh перечитывает операции, модель, профиль —
   * без записи и без потери черновика. Вызовы не перекрываются; дольше 60 секунд — сбой (сам вызов не отменяется). Возвращает отписку. С обработчиком стандартного
   * предупреждения нет. В /config_core события нет.
   */
  watchAccess: typeof watchAccess;
  /** Пришла первая сессия. */
  readonly ready: Promise<void>;
  api(path: string, init?: RequestInit): Promise<Response>;
  json<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
  /** Перейти: /r/<запись>, /o/<объект>?view=&rec=, /a/<код>/<путь> (Ин-13, Ин-68). */
  navigate(path: string): void;
  open(record: string): void;
  /** Попросить шаблон открыть внешний HTTPS-адрес по нажатию. false — команда недоступна или адрес отклонён. */
  openExternal(url: string): boolean;
  toast(text: string, kind?: 'info' | 'error'): void;
  /**
   * Скачать файл, собранный экраном (Ин-107, Ин-111): у рамки экрана нет allow-downloads, файл сохраняет хозяин.
   * Белый список без макросов, архивов, скриптов и HTML: csv, txt, docx, xlsx, pptx, pdf, odt, ods, xml, json,
   * png, jpg, jpeg, webp, gif; с ядра 0.41.1 — звук и видео: mp3, m4a, aac, amr, ogg, oga, opus, wav, mp4, webm, mov, 3gp (Ин-117).
   * Текст, Blob или байты до 15 МБ.
   */
  download(name: string, data: string | Uint8Array | ArrayBuffer | Blob): void;
  /**
   * Скачать файл записи ядра по его ID (Ин-111): хозяин забирает /api/v1/files/:id сессией этого экрана
   * (проверяются права и сотрудника, и приложения) и сохраняет файл разрешённого формата (как у download).
   * Имя берётся из Content-Disposition ответа; fallbackName используется, если заголовка нет. С ядра 0.41.1
   * без предела 15 МБ: размер файла записи ограничен при загрузке (YADRO_FILES_MAX, Ин-117).
   */
  downloadFile(fileId: string, fallbackName?: string): void;
  /**
   * Печать / сохранение в PDF документа приложения (Ин-111): HTML очищается и печатается
   * в изолированной рамке /core/print.html без скриптов и сетевого доступа (до 2 МБ).
   */
  print(html: string, title?: string): void;
  /** Экран перешёл внутри себя: путь — в адресную строку хозяина (Ин-68). */
  path(path: string): void;
  height(px: number): void;
  /** Начальный внутренний путь — из «#» адреса экрана. */
  readonly startPath: string;
  readonly dark: boolean;
  /** Слайдер поверх всего окна (Ин-107): карточка из списка, вложенная карточка из карточки. */
  readonly slider: ScreenSlider;
  /** Модальное окно по центру всего окна (Ин-108): диалоги приложения — не внутри рамки экрана. */
  readonly modal: ScreenModal;
}

/** Результат слайдера — только данные JSON до 4000 знаков; иначе null (Ин-107). */
const sliderResult = (v: unknown): unknown => {
  if (v === undefined) return undefined;
  try { const s = JSON.stringify(v); return s !== undefined && s.length <= 4000 ? JSON.parse(s) : null; } catch { return null; }
};

/** Ин-116. Внешний HTTPS-адрес. Проверяется повторно у хозяина рамки. */
export function externalHref(raw: unknown, ownOrigin: string): string | null {
  if (typeof raw !== 'string' || raw.length > 8192 || !/^https:\/\//i.test(raw) || /[\u0000-\u0020\\\u007f]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.origin === ownOrigin) return null;
    return url.href;
  } catch { return null; }
}

/** Подключить экран приложения к хозяину (интерфейс /config_core или шаблон). */
export function connectScreen(o: ScreenOptions = {}): Screen {
  const parent = window.parent;
  const post = (m: Msg) => parent.postMessage(m, '*');
  const holder = sessionHolder((nonce) => post({ type: 'yadro.screen-session.request', nonce }));
  window.addEventListener('yadro:access-error', () => post({ type: 'yadro.toast', kind: 'error', text: 'Не удалось обновить права. Сохраните черновик и переоткройте экран.' }));
  let dark = false;
  // Без белой вспышки: хозяин держит рамку скрытой, пока экран не нарисован в своей теме. Тему хозяин кладёт в адрес
  // рамки (?yadro-theme=dark) — экран ставит её сразу, до первой отрисовки; иначе ждёт yadro.theme. После темы и двух
  // кадров — yadro.painted: хозяин показывает рамку.
  let painted = false;
  const paint = () => {
    if (painted) return;
    painted = true;
    // Два кадра; невидимую рамку браузер может не рисовать (rAF стоит) — тогда через 50 мс.
    let sent = false;
    const go = () => { if (!sent) { sent = true; post({ type: 'yadro.painted' }); } };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(go));
    setTimeout(go, 50);
  };
  try {
    const t = new URLSearchParams(location.search).get('yadro-theme');
    if (t === 'dark' || t === 'light') { dark = t === 'dark'; setDark(dark); o.onTheme?.(dark); }
  } catch { /* без подсказки — тема придёт сообщением */ }
  const hinted = document.documentElement.dataset.theme === 'dark' || document.documentElement.dataset.theme === 'light';
  // Слайдеры (Ин-107): хозяин говорит, умеет ли он их и на какой глубине этот экран, — до первой сессии.
  let externalHost = false;
  const openExternal = (url: string) => {
    const href = externalHref(url, location.origin);
    if (!externalHost || !href || !holder.current || !navigator.userActivation?.isActive) return false;
    post({ type: 'yadro.external', href, nonce: holder.current.nonce });
    return true;
  };
  // Обработчики самого приложения на document имеют приоритет. Не меняем обычную
  // навигацию, скачивание, модификаторы или поведение старых хозяев.
  window.addEventListener('click', (e) => {
    if (!e.isTrusted || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const link = e.target instanceof Element ? e.target.closest('a[href][target="_blank"]:not([download])') : null;
    if (link instanceof HTMLAnchorElement && openExternal(link.href)) e.preventDefault();
  });
  let sliderHost = false;
  let modalHost = false;
  let inModal = false;
  let depth = 0;
  let sliderSeq = 0;
  const waiting = new Map<string, (r: unknown) => void>();
  window.addEventListener('message', (e) => {
    if (e.source !== parent || !isMsg(e.data)) return;
    const m = e.data;
    if (m.type === 'yadro.screen-session' && typeof m.token === 'string') holder.set({ opsBridge: typeof m.opsBridge === 'string' ? m.opsBridge : undefined, token: m.token, expiresAt: String(m.expiresAt), api: String(m.api), nonce: String(m.nonce) });
    else if (m.type === 'yadro.ops.changed') {
      // Приложение с собственным обновлением отменяет стандартное предупреждение.
      // silent — изменились права, но не список операций: событие — без предупреждения.
      const operations = m.silent !== true;
      if (window.dispatchEvent(new CustomEvent('yadro:ops-changed', { cancelable: true, detail: { operations } })) && operations) {
        showNotice('yadro-ops-notice', 'Доступные действия изменились. Сохраните изменения и заново откройте экран. ');
      }
    }
    else if (m.type === 'yadro.theme') { dark = m.dark === true; setDark(dark); o.onTheme?.(dark); paint(); }
    else if (m.type === 'yadro.path' && typeof m.path === 'string') o.onPath?.(m.path);
    else if (m.type === 'yadro.slider.host' && typeof m.depth === 'number') {
      externalHost = m.external === true;
      sliderHost = true; depth = Math.max(0, Math.floor(m.depth));
      modalHost = m.modals === true; inModal = m.modal === true && depth > 0;
    } else if ((m.type === 'yadro.slider.closed' || m.type === 'yadro.modal.closed') && typeof m.id === 'string') {
      const done = waiting.get(m.id);
      if (!done) return;
      waiting.delete(m.id);
      const r = sliderResult(m.result);
      done(r);
      if (m.type === 'yadro.slider.closed') o.onSliderClose?.(r);
    }
  });
  // Escape в слайдере или модальном окне закрывает его, если его не забрал экран: открытый список кита, окно <dialog>,
  // своя отмена (preventDefault) — например, отмена правки поля.
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || depth < 1 || e.defaultPrevented || document.querySelector('dialog[open]')) return;
    post({ type: inModal ? 'yadro.modal.close' : 'yadro.slider.close' });
  });
  const here = /^\/apps\/([a-z][a-z0-9]{1,15})\/ui\/(.*)$/.exec(location.pathname);
  /** Просьба открыть слайдер или модальное окно: цель — как у Ин-107, хозяин всё проверит сам. */
  const ask = (kind: 'slider' | 'modal', target: string | SliderTarget, extra: Msg = {}): Promise<unknown> => {
    let t: SliderTarget;
    if (typeof target === 'string') {
      const a = /^\/a\/([a-z][a-z0-9]{1,15})\/([^#]*)(?:#(.*))?$/.exec(target);
      t = a ? { app: a[1], file: a[2], path: a[3] ?? '' } : { path: target.replace(/^#/, '') };
    } else t = target;
    const id = `o${++sliderSeq}`;
    let file = t.file ?? (t.app && t.app !== here?.[1] ? '' : (here?.[2] ?? ''));
    try { file = decodeURIComponent(file); } catch { /* как есть: хозяин проверит */ }
    post({ ...extra, type: `yadro.${kind}.open`, id, app: t.app ?? here?.[1] ?? '', file, path: t.path ?? '' });
    return new Promise((resolve) => waiting.set(id, resolve));
  };
  const slider: ScreenSlider = {
    get supported() { return sliderHost; },
    get depth() { return depth; },
    open: (target) => ask('slider', target),
    close(result) { if (depth > 0 && !inModal) post({ type: 'yadro.slider.close', result: sliderResult(result) }); },
  };
  const modal: ScreenModal = {
    get supported() { return modalHost; },
    get inside() { return inModal; },
    open: (target, opts = {}) => ask('modal', target, { width: opts.width ?? 'md' }),
    close(result) { if (inModal) post({ type: 'yadro.modal.close', result: sliderResult(result) }); },
  };
  if (o.autoHeight !== false && typeof ResizeObserver !== 'undefined') {
    const send = () => post({ type: 'yadro.height', px: Math.ceil(document.documentElement.scrollHeight) });
    new ResizeObserver(send).observe(document.documentElement);
  }
  // paint: true — экран сам скажет yadro.painted (хозяин без этого показывает рамку по load).
  post({ type: 'yadro.ready', paint: true });
  if (hinted) paint();
  const { api, json: direct } = client(holder.get, holder.renew);
  // Только запрос списка. Собственный MessagePort привязан к запросившему документу.
  const json = async <T = unknown>(method: string, path: string, body?: unknown): Promise<T> => {
    if (method === 'GET' && path === '/ops' && body === undefined) {
      const session = await holder.get();
      if (session.opsBridge) {
        let renewed = false;
        const items = await new Promise<unknown[] | null>((resolve, reject) => {
          const { port1, port2 } = new MessageChannel();
          const timer = setTimeout(() => { port1.close(); reject(new YadroError(0, 'timeout', 'Истекло время ожидания списка операций')); }, 35000);
          port1.onmessage = e => {
            clearTimeout(timer);
            port1.close();
            if (e.data === null || Array.isArray(e.data)) return resolve(e.data);
            const { status, error } = e.data ?? {};
            // Как в client(): только 401 допускает однократное обновление пропуска.
            if (status === 401) {
              renewed = true;
              void holder.renew().then(() => resolve(null), reject);
              return;
            }
            reject(new YadroError(status ?? 0, error?.code ?? 'internal', error?.message ?? 'Не удалось получить операции', error?.details));
          };
          parent.postMessage({ type: 'yadro.ops.read', nonce: session.nonce }, '*', [port2]);
        });
        if (renewed) return direct<T>(method, path, body, false);
        // ready и load могут доставить один и тот же пропуск дважды. При реальной замене сессии
        // прежний ответ использовать нельзя — ниже список читается напрямую с новой.
        const current = holder.current;
        if (items && current && current.token === session.token && current.nonce === session.nonce
          && current.opsBridge === session.opsBridge) return { items } as T;
      }
    }
    return direct<T>(method, path, body);
  };
  let start = '';
  try { start = decodeURI(location.hash.replace(/^#/, '')); } catch { start = ''; }
  return {
    ready: holder.get().then(() => undefined), api, json, watchAccess,
    navigate: (path) => post({ type: 'yadro.navigate', path }),
    openExternal,
    open: (record) => post({ type: 'yadro.open', record }),
    toast: (text, kind = 'info') => post({ type: 'yadro.toast', text, kind }),
    download: (name, data) => post({ type: 'yadro.download', name, text: data }),
    downloadFile: (fileId, name) => post({ type: 'yadro.download-file', fileId, ...(name ? { name } : {}) }),
    print: (html, title) => post({ type: 'yadro.print', html, ...(title ? { title } : {}) }),
    path: (path) => post({ type: 'yadro.path', path }),
    height: (px) => post({ type: 'yadro.height', px }),
    startPath: start.startsWith('/') ? start : '/',
    get dark() { return dark; },
    slider,
    modal,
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
  /** Как у экрана (Screen.watchAccess): например, перечитать меню. Экранам в рамках библиотека передаёт событие сама. */
  watchAccess: typeof watchAccess;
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
/** Разрешённые форматы для скачивания из экранов приложений (Ин-111): без исполняемых, архивов, макросов, HTML и SVG. */
export const SAFE_DOWNLOAD_TYPES: Readonly<Record<string, string>> = {
  csv: 'text/csv;charset=utf-8',
  txt: 'text/plain;charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  xml: 'application/xml;charset=utf-8',
  json: 'application/json;charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  // Звук и видео (Ин-117, 22.12): голосовые и ролики переписки — запасной путь, когда браузер их не проигрывает.
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  amr: 'audio/amr',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  '3gp': 'video/3gpp',
};
/** Предел файла, который собрал сам экран (y.download). Файл записи (y.downloadFile) ограничен YADRO_FILES_MAX ядра. */
const MAX_DOWNLOAD_BYTES = 15_000_000;
const MAX_PRINT_CHARS = 2_000_000;

const UNSAFE_NAME_CHARS = /[\\/:*?"<>|\u0000-\u001f\u0080-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2060-\u2064\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/;

/**
 * Имя файла записи, пришедшее от ядра (Content-Disposition): ядро хранит имя как загрузили, поэтому кавычки и двоеточия
 * в нём обычны («Договор ООО "Ромашка".pdf»). Такие знаки заменяются на «_», а не отклоняют скачивание (ревью 15.12);
 * формат по-прежнему проверяет parseSafeDownloadName.
 */
export function coreFileName(raw: string): string {
  return raw.replace(new RegExp(UNSAFE_NAME_CHARS.source, 'g'), '_');
}

/** Проверить и нормализовать имя файла для скачивания (Ин-111): обрезает длинные имена с сохранением расширения. */
export function parseSafeDownloadName(raw: unknown): { name: string; ext: string; mime: string } | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  // Пути, знаки, запрещённые в именах файлов, управляющие и знаки направления письма (подмена «…fdp.exe» на вид).
  if (!s || UNSAFE_NAME_CHARS.test(s)) return null;
  const dot = s.lastIndexOf('.');
  if (dot <= 0 || dot === s.length - 1) return null;
  const ext = s.slice(dot + 1).toLowerCase();
  // Только свои ключи списка: «x.constructor» и «x.__proto__» нашлись бы в прототипе объекта (ревью 22.12).
  const mime = Object.prototype.hasOwnProperty.call(SAFE_DOWNLOAD_TYPES, ext) ? SAFE_DOWNLOAD_TYPES[ext] : undefined;
  if (!mime) return null;
  const base = s.slice(0, dot).trim().slice(0, Math.max(1, 120 - ext.length - 1));
  if (!base || base === '.' || base === '..') return null;
  return { name: `${base}.${ext}`, ext, mime };
}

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
  // У шаблона нет хозяина, который покажет уведомление: ошибку своего watchAccess он показывает сам.
  window.addEventListener('yadro:access-error', () => showNotice('yadro-access-notice', 'Не удалось обновить права. Сохраните изменения и обновите страницу. '));
  /** Вложенные рамки по номеру ref: ждут сессию экрана от страницы ядра. */
  const frames = new Map<string, { app: string; deliver(s: Omit<Session, 'nonce'>): void; fail(code: string, reason: string | null): void; opsChanged(silent?: boolean): void; theme(d: boolean): void; source(): Window | null; onMsg(m: Msg, port?: MessagePort): void }>();
  window.addEventListener('message', (e) => {
    if (!isMsg(e.data)) return;
    const m = e.data;
    if (e.source === parent) {
      if (m.type === 'yadro.shell-session' && typeof m.token === 'string') holder.set({ token: m.token, expiresAt: String(m.expiresAt), api: String(m.api), nonce: String(m.nonce) });
      else if (m.type === 'yadro.location' && typeof m.path === 'string') { loc = m.path; o.onLocation?.(loc); }
      else if (m.type === 'yadro.theme') { dark = m.dark === true; setDark(dark); o.onTheme?.(dark); for (const f of frames.values()) f.theme(dark); for (const l of stack) if (l.kind === 'modal') l.scrim.style.background = modalScrim(); }
      else if (m.type === 'yadro.access.changed') {
        window.dispatchEvent(new CustomEvent('yadro:ops-changed', { cancelable: true, detail: { operations: Array.isArray(m.refs) && m.refs.length > 0 } }));
        for (const [ref, f] of frames) f.opsChanged(!Array.isArray(m.refs) || !m.refs.includes(ref));
      }
      else if (m.type === 'yadro.ops.changed') {
        const f = frames.get(String(m.ref));
        if (f && f.app === m.app) f.opsChanged();
      }
      else if (m.type === 'yadro.app-session') {
        const f = frames.get(String(m.ref));
        if (!f || f.app !== m.app) return;
        if (typeof m.token === 'string') f.deliver({ opsBridge: typeof m.opsBridge === 'string' ? m.opsBridge : undefined, token: m.token, expiresAt: String(m.expiresAt), api: String(m.api) });
        else f.fail(String(m.error ?? 'internal'), typeof m.reason === 'string' ? m.reason : null);
      }
      return;
    }
    // Сообщения вложенных экранов — только из их рамок.
    for (const f of frames.values()) if (e.source && e.source === f.source()) { f.onMsg(m, e.ports[0]); return; }
  });
  post({ type: 'yadro.ready' });
  const { api, json } = client(holder.get, holder.renew);
  // Просьбы шаблона — с меткой текущей сессии интерфейса (Ин-66): без неё страница ядра их отбрасывает.
  const ask = (m: Msg) => { void holder.get().then((s) => post({ ...m, nonce: holder.current?.nonce ?? s.nonce })); };

  // ── Слайдеры (Ин-107) ──────────────────────────────────────────────────────
  // Экран просит открыть экран приложения в слайдере: панель справа поверх всего окна шаблона (рамка шаблона — во всё
  // окно), внутри — такая же рамка экрана, как у mountScreen, с той же песочницей и своей сессией экрана. Слайдеры
  // складываются стопкой: ширина — до 864 px и не больше 60 % окна (владелец 09.12: списки в карточке тесно; было 648 px / 45 %), вложенный — уже нижнего
  // на шаг, нижний виден слева от него. Закрыть — крестик, Escape, клик
  // по фону; открывший экран получает yadro.slider.closed.
  //
  // Модальные окна (Ин-108) — в той же стопке: окно кита (y-dialog) по центру всего окна шаблона, фон — как у диалога
  // кита (светлая или тёмная пелена с размытием), высота — по содержимому экрана, до 85 % окна (до 760 px — 90 %).
  interface Layer { kind: 'slider' | 'modal'; ref: string; opener: string; layer: HTMLDivElement; scrim: HTMLDivElement; panel: HTMLDivElement; x: HTMLButtonElement | null; screen: MountedScreen & { refit(): void }; notify(r: unknown): void; back(): void }
  const stack: Layer[] = [];
  const MAX_SLIDERS = 8;
  const narrow = () => innerWidth < 760;
  const css = (e: HTMLElement | SVGElement, v: Record<string, string>) => { for (const [k, x] of Object.entries(v)) e.style.setProperty(k, x); };
  /** Ширина слайдера i (0 — нижний): min(864 px, 60 % окна), каждый вложенный — на 48 px уже, не уже 360 px. */
  const width = (i: number) => Math.max(Math.min(360, innerWidth), Math.min(864, Math.round(innerWidth * 0.6)) - i * 48);
  const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const MODAL_W = { sm: 400, md: 480, lg: 760 } as const;
  const modalScrim = () => (dark ? 'rgba(0, 0, 0, .5)' : 'rgba(255, 255, 255, .6)');
  const modalCap = () => Math.round(innerHeight * (narrow() ? 0.9 : 0.85));
  const layout = () => stack.forEach((s, i) => {
    if (s.kind === 'modal') { css(s.panel, { top: narrow() ? '5vh' : '10vh' }); s.screen.refit(); return; }
    i = stack.slice(0, i).filter((l) => l.kind === 'slider').length;
    css(s.panel, narrow() ? { left: '0', width: 'auto', top: '52px', 'border-radius': '16px 16px 0 0' } : { left: 'auto', width: `${width(i)}px`, top: '0', 'border-radius': '16px 0 0 16px' });
    if (s.x) css(s.x, narrow() ? { right: '8px', top: '8px' } : { right: `${width(i) + 12}px`, top: '16px' });
  });
  addEventListener('resize', layout);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && stack.length && !e.defaultPrevented) closeFrom(stack.length - 1); });
  /** Закрыть слайдер i и все над ним; результат — только тому, кто открыл слайдер i. */
  function closeFrom(i: number, result?: unknown): void {
    while (stack.length > i) {
      const s = stack.pop() as Layer;
      s.screen.destroy();
      const gone = () => s.layer.remove();
      if (reduced() || typeof s.panel.animate !== 'function') gone();
      else s.panel.animate(s.kind === 'modal' ? [{ transform: 'none', opacity: 1 }, { transform: 'scale(.97)', opacity: 0 }] : [{ transform: 'none', opacity: 1 }, { transform: 'translateX(48px)', opacity: 0 }], { duration: s.kind === 'modal' ? 120 : 160, easing: 'ease-in' }).finished.then(gone, gone);
      s.notify(stack.length === i ? result : undefined);
      if (stack.length === i) s.back();
    }
  }
  function openSlider(from: { ref: string; mo: MountOptions; notify(r: unknown): void; back(): void }, app: string, file: string, path: string): void {
    const i = stack.length;
    const layer = document.createElement('div');
    css(layer, { position: 'fixed', inset: '0', 'z-index': `calc(var(--y-z-drawer, 1100) + ${i})` });
    const scrim = document.createElement('div');
    css(scrim, { position: 'absolute', inset: '0', background: 'var(--y-color-scrim, rgba(0, 0, 0, .4))', '-webkit-backdrop-filter': 'blur(3px)', 'backdrop-filter': 'blur(3px)' });
    const panel = document.createElement('div');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    css(panel, { position: 'absolute', right: '0', bottom: '0', overflow: 'hidden', background: 'var(--y-color-bg-canvas, #fff)', 'border-left': '1px solid var(--y-color-border, rgba(0, 0, 0, .1))', 'box-shadow': 'var(--y-shadow-lg, 0 12px 40px rgba(20, 30, 60, .16))' });
    const x = document.createElement('button');
    x.type = 'button';
    x.setAttribute('aria-label', 'Закрыть');
    x.title = 'Закрыть';
    css(x, { position: 'absolute', width: '36px', height: '36px', padding: '0', 'border-radius': '50%', border: '1px solid var(--y-color-border, rgba(0, 0, 0, .1))', background: 'var(--y-color-bg-surface, #fff)', color: 'var(--y-color-text, #222)', cursor: 'pointer', display: 'grid', 'place-items': 'center', 'box-shadow': 'var(--y-shadow-md, 0 4px 12px rgba(0, 0, 0, .12))' });
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '18');
    svg.setAttribute('height', '18');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    const d = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    d.setAttribute('d', 'M18 6 6 18M6 6l12 12');
    svg.append(d);
    x.append(svg);
    layer.append(scrim, panel, x);
    document.body.append(layer);
    const self = (): number => stack.findIndex((s) => s.layer === layer);
    scrim.addEventListener('click', () => { const k = self(); if (k >= 0) closeFrom(k); });
    x.addEventListener('click', () => { const k = self(); if (k >= 0) closeFrom(k); });
    // Переход из слайдера (запись, другой раздел) — закрыть все слайдеры и перейти, как перешёл бы открывший экран.
    const all = <T>(f?: (v: T) => void) => (v: T) => { closeFrom(0); f?.(v); };
    const sub: MountOptions = {
      app, file, path, mode: 'fill', title: from.mo.title ?? app,
      onOpen: all(from.mo.onOpen), onNavigate: all(from.mo.onNavigate), onToast: from.mo.onToast,
      onError: (code, reason) => { panel.textContent = reason === 'paused' ? 'Приложение на паузе: экран недоступен.' : `Экран не открылся: ${code}`; css(panel, { padding: '24px' }); },
    };
    const screen = mountAt(panel, sub, i + 1);
    screen.frame.addEventListener('load', () => screen.frame.focus(), { once: true });
    stack.push({ kind: 'slider', ref: screen.ref, opener: from.ref, layer, scrim, panel, x, screen, notify: from.notify, back: from.back });
    layout();
    if (!reduced() && typeof panel.animate === 'function') panel.animate([{ transform: 'translateX(48px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.2, 0, 0, 1)' });
  }

  /** Модальное окно (Ин-108): рамка экрана в окне кита по центру всего окна шаблона, высота — по экрану. */
  function openModal(from: { ref: string; mo: MountOptions; notify(r: unknown): void; back(): void }, app: string, file: string, path: string, w: keyof typeof MODAL_W): void {
    const i = stack.length;
    const layer = document.createElement('div');
    css(layer, { position: 'fixed', inset: '0', 'z-index': `calc(var(--y-z-drawer, 1100) + ${i})` });
    // Пелена — как ::backdrop у y-dialog кита: переменные туда не наследуются, поэтому цвета прямо здесь.
    const scrim = document.createElement('div');
    css(scrim, { position: 'absolute', inset: '0', background: modalScrim(), '-webkit-backdrop-filter': 'blur(3px)', 'backdrop-filter': 'blur(3px)' });
    const panel = document.createElement('div');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    css(panel, { position: 'absolute', left: '0', right: '0', top: narrow() ? '5vh' : '10vh', margin: '0 auto', width: `min(${MODAL_W[w]}px, calc(100vw - 32px))`, overflow: 'hidden', visibility: 'hidden', background: 'var(--y-color-bg-canvas, #fff)', color: 'var(--y-color-text, #222)', border: '1px solid var(--y-color-border, rgba(0, 0, 0, .1))', 'border-radius': 'var(--y-radius-xl, 16px)', 'box-shadow': 'var(--y-shadow-lg, 0 12px 40px rgba(20, 30, 60, .16))' });
    layer.append(scrim, panel);
    document.body.append(layer);
    const self = (): number => stack.findIndex((s) => s.layer === layer);
    scrim.addEventListener('click', () => { const k = self(); if (k >= 0) closeFrom(k); });
    // Показать окно, когда экран сообщил высоту (или через 600 мс — экран без авто-высоты): без прыжка с 400 px.
    let shown = false;
    const show = () => {
      if (shown || self() < 0) return;
      shown = true;
      css(panel, { visibility: 'visible' });
      screen.frame.focus();
      if (!reduced() && typeof panel.animate === 'function') panel.animate([{ transform: 'scale(.97)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 160, easing: 'cubic-bezier(.2, 0, 0, 1)' });
    };
    setTimeout(show, 600);
    const all = <T>(f?: (v: T) => void) => (v: T) => { closeFrom(0); f?.(v); };
    const sub: MountOptions = {
      app, file, path, mode: 'auto', title: from.mo.title ?? app,
      onOpen: all(from.mo.onOpen), onNavigate: all(from.mo.onNavigate), onToast: from.mo.onToast,
      onError: (code, reason) => { panel.textContent = reason === 'paused' ? 'Приложение на паузе: экран недоступен.' : `Экран не открылся: ${code}`; css(panel, { padding: '24px' }); show(); },
    };
    const screen = mountAt(panel, sub, i + 1, { modal: true, cap: modalCap, onHeight: show });
    screen.frame.addEventListener('load', () => screen.frame.focus(), { once: true });
    stack.push({ kind: 'modal', ref: screen.ref, opener: from.ref, layer, scrim, panel, x: null, screen, notify: from.notify, back: from.back });
  }

  const triggerBlobDownload = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const dispositionName = (cd: string | null): string | null => {
    if (!cd) return null;
    const star = /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i.exec(cd);
    if (star?.[1]) { try { return decodeURIComponent(star[1].trim()); } catch { /* ignore */ } }
    const plain = /filename\s*=\s*"?([^";\r\n]+)"?/i.exec(cd);
    return plain?.[1]?.trim() || null;
  };

  /** Сохранить файл экрана (Ин-107, Ин-111, Ин-117): разрешённый формат, текст/Blob/байты до 15 МБ, не чаще раза в секунду. */
  const saveFile = (rawName: unknown, data: unknown, onError?: (msg: string) => void) => {
    const info = parseSafeDownloadName(rawName);
    if (!info) { onError?.('Этот формат файла не разрешён для скачивания'); return; }
    let blob: Blob;
    if (typeof data === 'string') {
      blob = new Blob([data], { type: info.mime });
    } else if (data instanceof Blob) {
      blob = data.type ? data : new Blob([data], { type: info.mime });
    } else if (data instanceof Uint8Array) {
      blob = new Blob([new Uint8Array(data)], { type: info.mime });
    } else if (data instanceof ArrayBuffer) {
      blob = new Blob([data], { type: info.mime });
    } else {
      onError?.('Неподдерживаемый тип данных для скачивания');
      return;
    }
    if (blob.size > MAX_DOWNLOAD_BYTES) { onError?.('Файл слишком большой для скачивания'); return; }
    triggerBlobDownload(blob, info.name);
  };

  /** Скачать файл записи ядра (/api/v1/files/:id) сессией экрана приложения (Ин-111). */
  const saveCoreFile = async (
    getSession: () => { token: string; api: string } | null,
    refreshSession: () => Promise<{ token: string; api: string } | null>,
    fileId: unknown,
    fallbackName: unknown,
    onError?: (msg: string) => void,
  ) => {
    if (typeof fileId !== 'string' || !UUID.test(fileId)) { onError?.('Некорректный идентификатор файла'); return; }
    const sess = getSession();
    if (!sess) { onError?.('Сессия экрана ещё не готова — попробуйте ещё раз'); return; }
    const go = (s: { token: string; api: string }) => fetch(`${s.api}/files/${encodeURIComponent(fileId)}`, {
      method: 'GET', credentials: 'omit', headers: { authorization: `Bearer ${s.token}` },
    });
    try {
      let r = await go(sess);
      if (r.status === 401) {
        const fresh = await refreshSession();
        if (fresh) r = await go(fresh);
      }
      if (!r.ok) { onError?.(r.status === 404 ? 'Файл не найден' : `Не удалось скачать файл (${r.status})`); return; }
      const fromCore = dispositionName(r.headers.get('content-disposition'));
      const rawName = fromCore ? coreFileName(fromCore) : (typeof fallbackName === 'string' ? fallbackName : '');
      const info = parseSafeDownloadName(rawName);
      // Формат проверяется до чтения тела: запрещённый файл не скачивается в память хозяина.
      if (!info) { void r.body?.cancel().catch(() => undefined); onError?.('Этот формат файла не разрешён для скачивания'); return; }
      // Своего предела у файла записи нет (Ин-117, 22.12): его размер ядро ограничило при загрузке (YADRO_FILES_MAX),
      // а видео переписки бывают больше 15 МБ.
      triggerBlobDownload(await r.blob(), info.name);
    } catch {
      onError?.('Не удалось скачать файл');
    }
  };

  const mountScreen = (el: HTMLElement, mo: MountOptions): MountedScreen => mountAt(el, mo, 0);
  /** modal — экран в модальном окне (Ин-108): высота рамки — до cap(), о каждой высоте — onHeight. */
  function mountAt(el: HTMLElement, mo: MountOptions, depth: number, inModal?: { modal: true; cap(): number; onHeight(): void }): MountedScreen & { ref: string; refit(): void } {
    const file = (mo.file ?? '').replace(/^\//, '');
    if (!APP.test(mo.app) || !fileOk(file)) throw new Error(`mountScreen: неверный код приложения или файл экрана: ${mo.app} ${mo.file ?? ''}`);
    const ref = `s${++seq}`;
    let frame: HTMLIFrameElement;
    let loads = 0;
    let nonce = '';
    let session: Omit<Session, 'nonce'> | null = null;
    let issuedAt = 0;
    let dead = false;
    let lastFile = 0;
    let lastPrint = 0;
    let waitFresh: ((s: { token: string; api: string } | null) => void)[] = [];
    let lastPx = 0;
    // Без белой вспышки: рамка невидима (место в раскладке держит), пока экран не нарисован в своей теме —
    // yadro.painted, у старых экранов — load; через 150 мс — спиннер кита на фоне хозяина, через 3 с — показать всё равно.
    let paintAware = false;
    let revealed = false;
    let spin: HTMLElement | null = null;
    let spinTimer: ReturnType<typeof setTimeout> | undefined;
    let failTimer: ReturnType<typeof setTimeout> | undefined;
    let loadTimer: ReturnType<typeof setTimeout> | undefined;
    const unspin = () => { clearTimeout(spinTimer); clearTimeout(failTimer); clearTimeout(loadTimer); spin?.remove(); spin = null; };
    const reveal = () => {
      if (revealed || dead) return;
      revealed = true;
      unspin();
      frame.style.removeProperty('visibility');
      // Слайдер и окно фокусируют рамку по load — скрытая фокус не берёт, поэтому ещё раз при показе (только верхний слой).
      if (depth > 0 && stack[stack.length - 1]?.ref === ref) frame.focus();
      if (!reduced() && typeof frame.animate === 'function') frame.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'ease-out' });
    };
    const veil = () => {
      revealed = false;
      paintAware = false;
      unspin();
      frame.style.visibility = 'hidden';
      spinTimer = setTimeout(() => {
        if (revealed || dead) return;
        if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
        spin = document.createElement('div');
        spin.setAttribute('aria-hidden', 'true');
        css(spin, { position: 'absolute', left: '50%', top: mo.mode === 'fill' ? '50%' : `${Math.min(80, Math.max(16, (frame.offsetHeight || 200) / 2 - 12))}px`, width: '24px', height: '24px', margin: '-12px 0 0 -12px', 'box-sizing': 'border-box', 'border-radius': '50%', border: '2px solid var(--y-color-border, rgba(128, 128, 128, .3))', 'border-top-color': 'var(--y-color-accent, #2563eb)', 'pointer-events': 'none' });
        el.appendChild(spin);
        spin.animate?.([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: 800, iterations: Infinity });
      }, 150);
      failTimer = setTimeout(reveal, 3000);
    };
    const fit = () => { if (lastPx) frame.style.height = `${inModal ? Math.min(lastPx, inModal.cap()) : lastPx}px`; };
    const child = () => frame.contentWindow;
    const toChild = (m: Msg) => child()?.postMessage(m, '*');
    // Сессия — только первому документу рамки (Ин-13): перешедший документ её не получает, рамка пересоздаётся.
    // Перед сессией — что хозяин умеет слайдеры и глубина экрана (Ин-107): экран знает это к ready.
    const send = () => {
      if (loads > 1) return;
      toChild({ type: 'yadro.slider.host', depth, modals: true, external: true, ...(inModal ? { modal: true } : {}) });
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
      frame.style.height = mo.mode === 'fill' ? '100%' : `${lastPx ? (inModal ? Math.min(lastPx, inModal.cap()) : lastPx) : (inModal ? 200 : 400)}px`;
      if (inModal) frame.style.display = 'block';
      frame.style.colorScheme = dark ? 'dark' : 'light';
      // Тема — в адресе рамки: экран ставит её до первой отрисовки (сервер ядра запрос не смотрит).
      frame.src = `/apps/${mo.app}/ui/${file.split('/').map(encodeURIComponent).join('/')}?yadro-theme=${dark ? 'dark' : 'light'}${inner && innerOk(inner) ? `#${encodeURI(inner)}` : ''}`;
      loads = 0;
      veil();
      frame.addEventListener('load', () => {
        loads += 1;
        if (loads === 1) {
          send();
          // Старый экран (без yadro.painted) — показать по load через пару кадров; сообщение ready приходит раньше load.
          loadTimer = setTimeout(() => { if (!paintAware) reveal(); }, 100);
        } else { el.removeChild(frame); make(''); }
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
        const ws = waitFresh; waitFresh = [];
        for (const fn of ws) fn(s);
        send();
      },
      // Сбой сессии — рамку показываем (reveal снимает и спиннер): экран без yadro.painted иначе остался бы скрытым.
      fail: (code, reason) => { reveal(); unspin(); mo.onError?.(code, reason); },
      opsChanged: silent => toChild({ type: 'yadro.ops.changed', silent }),
      theme: (d) => { frame.style.colorScheme = d ? 'dark' : 'light'; toChild({ type: 'yadro.theme', dark: d }); },
      onMsg(m, port) {
        if (loads > 1) return;
        if (m.type === 'yadro.ops.read' && port) {
          // Метка прежняя — сессия сменилась, пока просьба шла: экран прочитает список сам, а не ждёт до срока.
          if (m.nonce !== nonce || !session?.opsBridge || !holder.current) {
            port.postMessage(null);
            port.close();
            return;
          }
          parent.postMessage({ type: 'yadro.ops.read', ref, app: mo.app, opsBridge: session.opsBridge, nonce: holder.current.nonce }, '*', [port]);
          return;
        }
        if (m.type === 'yadro.ready') { if (m.paint === true) paintAware = true; if (loads === 0) send(); }
        else if (m.type === 'yadro.painted') reveal();
        else if (m.type === 'yadro.screen-session.request') {
          if (m.nonce !== nonce) return;
          if (Date.now() - issuedAt < 5000) send(); else request();
        } else if (m.type === 'yadro.external') {
          // Сообщение уже сопоставлено с рамкой по source. Фоновые экраны и
          // запросы без пользовательского жеста не должны открывать вкладку.
          if (!session || m.nonce !== nonce || document.activeElement !== frame || !navigator.userActivation?.isActive) return;
          if (stack.length && stack[stack.length - 1]?.ref !== ref) return;
          const href = externalHref(m.href, location.origin);
          if (href) window.open(href, '_blank', 'noopener,noreferrer');
        } else if (m.type === 'yadro.open' && typeof m.record === 'string') mo.onOpen?.(m.record);
        else if (m.type === 'yadro.navigate' && typeof m.path === 'string') { const p = screenPath(m.path); if (p) mo.onNavigate?.(p); }
        else if (m.type === 'yadro.toast' && typeof m.text === 'string') mo.onToast?.(m.text.slice(0, 300), m.kind === 'error' ? 'error' : 'info');
        else if (m.type === 'yadro.height' && typeof m.px === 'number' && Number.isFinite(m.px) && mo.mode !== 'fill') {
          lastPx = Math.min(10_000, Math.max(inModal ? 60 : 100, Math.round(m.px)));
          fit();
          inModal?.onHeight();
        }
        else if (m.type === 'yadro.path' && typeof m.path === 'string' && innerOk(m.path)) mo.onPath?.(m.path);
        else if ((m.type === 'yadro.slider.open' || m.type === 'yadro.modal.open') && typeof m.id === 'string' && m.id.length <= 40) {
          // Открывает только верхний экран: под открытым слайдером или окном экран не может подложить свой (Ин-107, Ин-108).
          const top = stack[stack.length - 1];
          if ((top ? top.ref !== ref : depth !== 0) || stack.length >= MAX_SLIDERS) return;
          const app = typeof m.app === 'string' ? m.app : '';
          const f = typeof m.file === 'string' ? m.file.replace(/^\//, '') : '';
          const p = typeof m.path === 'string' ? m.path : '';
          if (!APP.test(app) || !fileOk(f) || (p !== '' && !innerOk(p))) return;
          const id = m.id;
          const isModal = m.type === 'yadro.modal.open';
          const from = {
            ref, mo,
            notify: (r: unknown) => { if (!dead && loads <= 1) toChild({ type: isModal ? 'yadro.modal.closed' : 'yadro.slider.closed', id, ...(r !== undefined ? { result: r } : {}) }); },
            back: () => { if (!dead) frame.focus(); },
          };
          if (isModal) openModal(from, app, f, p, m.width === 'sm' || m.width === 'lg' ? m.width : 'md');
          else openSlider(from, app, f, p);
        } else if ((m.type === 'yadro.slider.close' || m.type === 'yadro.modal.close') && depth > 0) {
          // Закрыть себя: слайдер — только слайдером, окно — только окном.
          const k = stack.findIndex((s) => s.ref === ref);
          if (k >= 0 && stack[k]?.kind === (m.type === 'yadro.modal.close' ? 'modal' : 'slider')) closeFrom(k, sliderResult(m.result));
        } else if (m.type === 'yadro.download') {
          if (Date.now() - lastFile <= 1000) return;
          lastFile = Date.now();
          saveFile(m.name, m.text, (msg) => mo.onToast?.(msg, 'error'));
        } else if (m.type === 'yadro.download-file') {
          if (Date.now() - lastFile <= 1000) return;
          lastFile = Date.now();
          const refresh = () => new Promise<{ token: string; api: string } | null>((resolve) => {
            waitFresh.push(resolve);
            request();
            setTimeout(() => resolve(null), 5000);
          });
          void saveCoreFile(() => session, refresh, m.fileId, m.name, (msg) => mo.onToast?.(msg, 'error'));
        } else if (m.type === 'yadro.print') {
          if (typeof m.html !== 'string') return;
          if (m.html.length > MAX_PRINT_CHARS) { mo.onToast?.('Документ слишком большой для печати', 'error'); return; }
          if (Date.now() - lastPrint <= 1000) return;
          lastPrint = Date.now();
          ask({ type: 'yadro.print', html: m.html, ...(typeof m.title === 'string' ? { title: m.title.slice(0, 200) } : {}) });
        }
      },
    });
    make(mo.path ?? '');
    request();
    return {
      ref,
      refit: fit,
      get frame() { return frame; },
      setPath: (p) => toChild({ type: 'yadro.path', path: p }),
      destroy() {
        // Слайдеры, открытые этим экраном, закрываются вместе с ним.
        const k = stack.findIndex((s) => s.opener === ref);
        if (k >= 0) closeFrom(k);
        dead = true; unspin(); frames.delete(ref); frame.remove();
        ask({ type: 'yadro.ops.release', ref });
      },
    };
  }

  return {
    ready: holder.get().then(() => undefined), api, json, watchAccess,
    go: (path, replace = false) => { loc = path; ask({ type: 'yadro.go', path, replace }); },
    title: (text) => ask({ type: 'yadro.title', text }),
    logout: () => ask({ type: 'yadro.logout' }),
    get location() { return loc; },
    get dark() { return dark; },
    mountScreen,
  };
}
