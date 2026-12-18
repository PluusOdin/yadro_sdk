// SDK функций приложений «Ядра» (04-apps-code.md, Пр-35): типы манифеста, ctx, операций, HTTP-входов и хуков. Часть
// контракта ядра, как описание API: файл без зависимостей, его можно скопировать в проект приложения. Ядро 0.9.0
// (уровень 4, части 2а и 2б; события, роботы и расписание — уровень 5, шаги 2а и 2б).

// ── Манифест: правила (Пр-47, Пр-48) ────────────────────────────────────────

export type CondOp = 'eq' | 'ne' | 'in' | 'lt' | 'lte' | 'gt' | 'gte' | 'empty' | 'notEmpty' | 'contains';

/** Значение условия — как во входе API: строка, число, да/нет; у денег — сумма или { value }; у списков — ID значения. */
export type CondValue = string | number | boolean | { value: string };

export type Cond =
  | { field: string; op: Exclude<CondOp, 'empty' | 'notEmpty' | 'in' | 'contains'>; value: CondValue }
  | { field: string; op: 'in'; value: CondValue[] }
  | { field: string; op: 'empty' | 'notEmpty' }
  /** Подстрока без учёта регистра — у строки, текста, телефона, почты, адреса сайта, внешнего ключа (как фильтр API). */
  | { field: string; op: 'contains'; value: string }
  | { field: string; op: Exclude<CondOp, 'empty' | 'notEmpty' | 'in' | 'contains'>; to: string }
  | { all: Cond[] }
  | { any: Cond[] }
  | { not: Cond };

interface RuleBase { id: string; object: string; message: string }

export type Rule =
  | (RuleBase & { kind: 'check'; if?: Cond; then: Cond })
  | (RuleBase & { kind: 'frozen'; if?: Cond; fields: 'all' | string[]; allowDelete?: boolean })
  // limit (Пр-82): max и/или min — число или поле родителя; by — до 5 полей группировки; minWhen — условие на родителе
  // (минимум только пока родитель под ним, например заказ подтверждён; ядро 0.35.0, core-029.md, Д-90).
  | (RuleBase & { kind: 'limit'; link: string; by?: string[]; where?: Cond; sum: string; max?: string | number; min?: string | number; minWhen?: Cond })
  | (RuleBase & { kind: 'noOverlap'; start: string; end: string; by: string[]; where?: Cond });

// ── Манифест: операции (Пр-42) ──────────────────────────────────────────────

/** Подмножество JSON Schema, которое проверяет ядро: без pattern и $ref, глубина до 10. */
export interface JsonSchema {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null' | ('object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null')[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: unknown[];
  const?: unknown;
  minimum?: number; maximum?: number;
  minLength?: number; maxLength?: number;
  minItems?: number; maxItems?: number;
  additionalProperties?: boolean | JsonSchema;
  anyOf?: JsonSchema[];
  title?: string; description?: string;
}

export interface OperationDecl {
  title: string;
  description?: string;
  input?: JsonSchema;
  output?: JsonSchema;
  /** «В правах приложения»: права роли приложения, клиент соглашается отдельным пунктом (Пр-44). */
  asApp?: boolean;
  /** Предложить «Сотрудникам» (Пр-45). */
  employees?: boolean;
  /**
   * Фоновая операция (Д-88, ядро 0.33.0): без общей транзакции — каждое обращение к API фиксируется сразу, при сбое
   * записанное не откатывается; есть ctx.fetch к узлам egress. Должна быть идемпотентной (по внешнему ID или
   * ctx.caller.robot). Из робота выполняется отдельным заданием после шагов, с повторами при временных ошибках.
   */
  background?: boolean;
}

/** Нужда на операцию другого приложения (Пр-46). */
export interface OperationNeed { id: string; app: string; operation: string; need?: 'required' | 'optional'; title?: string }

/** Разделы манифеста шага 2, часть 2а (остальные — 04-apps.md, спецификация «Манифест»). */
export interface ManifestPart2a {
  core: string;
  rules?: Rule[];
  operations?: Record<string, OperationDecl>;
}

// ── Манифест: часть 2б (ядро 0.6.0) ─────────────────────────────────────────

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** HTTP-вход /hooks/<код>/<имя>[/…] (Пр-56). */
export interface HttpDecl {
  title?: string;
  methods: HttpMethod[];
  /** Имя общей настройки типа url с несколькими значениями: с этих сайтов браузер может вызывать вход. */
  cors?: false | string;
  /** Ключ сайта: ядро сверяет X-Yadro-Site-Key или ?key= до вызова функции. */
  key?: boolean;
}

export type HookName = 'preInstall' | 'postInstall' | 'preUpdate' | 'postUpdate' | 'setup' | 'preUninstall';

export type SettingType = 'string' | 'text' | 'number' | 'bool' | 'date' | 'email' | 'url' | 'enum' | 'link';

/** Настройка (Пр-57): общая — одно значение на установку, личная — у каждого сотрудника своё. */
export interface SettingDecl {
  title: string;
  description?: string;
  type: SettingType;
  multiple?: boolean;
  scope: 'shared' | 'personal';
  /** Только у общей: вводится при установке. */
  required?: boolean;
  default?: unknown;
  /** link: объект манифеста — свой, нужда или объект ядра; роль приложения должна его читать. */
  target?: string;
  /** enum: значения прямо в настройке. */
  values?: { id: string; title: string }[];
}

/** Секрет (Пр-57): после ввода его не читает никто, кроме функции приложения во время вызова. */
export interface SecretDecl { title: string; description?: string; required?: boolean }

export interface ManifestPart2b {
  http?: Record<string, HttpDecl>;
  hooks?: HookName[];
  settings?: Record<string, SettingDecl>;
  secrets?: Record<string, SecretDecl>;
  /** Точные имена узлов https, куда фоновые функции выходят через прокси (Пр-55). */
  egress?: string[];
}

// ── Манифест: события и роботы (ядро 0.8.0, 05-robots-apps.md) ──────────────

/** Триггер события: как у робота, без кнопки и других событий (Ро-37). */
export type EventTrigger = { event: 'create' | 'delete' } | { event: 'change' | 'fill' | 'clear'; field: string };
/** Триггер робота: плюс кнопка и своё событие <код>.<имя> (Ро-38, Ро-43). */
export type RobotTrigger = EventTrigger | { event: 'manual' } | { event: `${string}.${string}` };

/** Событие приложения (Ро-37): имя → объявление в разделе events. */
export interface AppEventDecl { object: string; title: string; description?: string; triggers: EventTrigger[]; if?: Cond }

/** Значение действия робота (Ро-17): как во входе API, копия поля, сама запись, дата со сдвигом, сейчас. */
export type RobotValue = unknown | { copy: string } | { self: true } | { date: string; add: string; until?: string } | { now: true };

export type RobotWhen = { mode: 'now' } | { mode: 'delay'; after: string } | { mode: 'at'; field: string; offset?: string; time?: string };

export type RobotActionDecl =
  | { do: 'set'; values: Record<string, RobotValue> }
  | { do: 'create'; object: string; values?: Record<string, RobotValue> }
  | { do: 'op'; op: string; input?: unknown }
  /**
   * @deprecated Шага «Уведомить» нет с ядра 0.27.0 (Ро-16): ядро отклонит пакет с ним. Сообщение сотруднику — операцией
   * приложения «Чаты». Вариант оставлен, чтобы прежние описания компилировались.
   */
  | { do: 'notify'; to: { field: string }; text: string };

/** Робот приложения (Ро-31): описание робота клиента и id в пространстве приложения. */
export interface AppRobotDecl {
  id: string; object: string; title: string; on?: boolean;
  triggers: RobotTrigger[]; if?: Cond; when?: RobotWhen; actions: RobotActionDecl[];
}

export interface ManifestRobots {
  events?: Record<string, AppEventDecl>;
  robots?: AppRobotDecl[];
}

// ── Манифест: расписание (ядро 0.9.0, 05-robots-schedule.md) ─────────────────

/** Момент расписания (Ро-45): каждые N (у приложения — от 5 минут), ежедневно, по дням недели, по числам месяца. */
export type ScheduleWhen =
  | { every: string }
  | { time: string; days?: ('mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun')[] }
  | { time: string; dates: number[] };

/** Расписание фоновой функции (Ро-54): имя → название и момент; функция — export schedule. */
export type ScheduleDecl = { title: string } & ScheduleWhen;

export interface ManifestSchedule { schedule?: Record<string, ScheduleDecl> }

// ── Функции (Пр-35, Пр-37) ──────────────────────────────────────────────────

/** Ошибка ответа API ядра: функция может её поймать; не поймала — ядро вернёт ту же ошибку (Пр-43). */
export interface ApiError extends Error {
  status: number;
  /** Код ошибки API: rule_violation, not_found, forbidden… (03-api.md). */
  code: string;
  details: unknown;
}

/**
 * Клиент API ядра с токеном вызова. «В транзакции» — все обращения одна транзакция вызова, каждое — своя точка
 * сохранения (Пр-38); в фоновом режиме каждое обращение — своя транзакция. Обращения одного вызова идут по одному.
 */
export interface Api {
  get<T = any>(path: string): Promise<T>;
  post<T = any>(path: string, body?: unknown): Promise<T>;
  patch<T = any>(path: string, body?: unknown): Promise<T>;
  delete<T = any>(path: string, body?: unknown): Promise<T>;
  put<T = any>(path: string, body?: unknown): Promise<T>;
  request<T = any>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T>;
  /** Прикрепить файл (multipart, часть file): upload(`/records/${id}/files/${field}`, { name, mime, bytes }). */
  upload<T = any>(path: string, file: { name: string; mime?: string; bytes: Uint8Array }): Promise<T>;
  /** Скачать файл байтами, до 10 МБ: download(`/files/${fileId}`). */
  download(path: string): Promise<{ bytes: Uint8Array; mime: string | null; name: string | null }>;
}

/** Внутренние данные приложения (Пр-58): «ключ → значение», до 1000 ключей и 64 КБ на значение. */
export interface Storage {
  /** Нет ключа — undefined. */
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Параметры ctx.fetch: тело — строка или байты. */
export interface FetchInit { method?: string; headers?: Record<string, string>; body?: string | Uint8Array }

export interface Ctx {
  /** Код и версия приложения. */
  readonly app: string;
  readonly version: string;
  /**
   * Кто вызвал операцию: participant — по чьей просьбе (сотрудник, другое приложение или само приложение);
   * onBehalf — сотрудник, в чьих правах работает функция (операция по умолчанию), иначе null;
   * robot — номер задания робота клиента, если операцию вызвал робот (05-robots.md, Ро-15): ключ идемпотентности.
   */
  readonly caller: { participant: string; onBehalf: string | null; robot?: string; schedule?: string; moment?: string } | null;
  /** Срок вызова, мс с 1970 года. */
  readonly deadline: number;
  readonly api: Api;
  /** Режим вызова: «в транзакции» (операция, хуки установки и обновления) или фоновый (HTTP-вход, setup, preUninstall). */
  readonly mode: 'tx' | 'background';
  /** Общие настройки и личные сотрудника, по чьей просьбе вызов (и у «в правах приложения»); незаданные — по умолчанию (Пр-57). */
  readonly settings: Readonly<Record<string, unknown>>;
  /** Секрет приложения; не задан — null (Пр-57). */
  secret(key: string): Promise<string | null>;
  readonly storage: Storage;
  /** Выход в сеть: только https, только узлы egress, только в фоновом режиме (Пр-55). */
  fetch(url: string | URL, init?: FetchInit): Promise<Response>;
  /** Ответ приложения с кодом: клиент получит 422 app_error с details.appCode (Пр-35). */
  fail(code: string, message: string): never;
}

export type Operation<I = any, O = any> = (input: I, ctx: Ctx) => Promise<O>;
export type Operations = Record<string, Operation>;

/** Запрос HTTP-входа (Пр-56): заголовки — без cookie, authorization и ключа сайта; тело — точные байты. */
export interface HttpRequest {
  readonly method: HttpMethod;
  /** Путь после имени входа: «/» или «/…». */
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  readonly headers: Readonly<Record<string, string>>;
  readonly ip: string | null;
  /** Ключ сайта, если вход с ключом: номер и название сайта. */
  readonly site: { id: string; title: string } | null;
  readonly body: Uint8Array;
  text(): string;
  json<T = unknown>(): T;
}

/**
 * Ответ HTTP-входа: status 200–599; из заголовков ядро пропускает content-type, cache-control, location и x-…;
 * тело — строка, байты или JSON-объект, до 1 МБ.
 * file — вместо тела: ядро отдаёт первый файл поля «Файл» записи, которую роль приложения читает (Пр-85), без предела
 * 1 МБ ответа функции. record — ID записи, field — ID поля; sha256 — какой файл функция проверила (64 знака hex строчными; другой — 404);
 * status — 200 (или не задан). Без cache-control — private, no-cache.
 */
export interface HttpResponse {
  status?: number; headers?: Record<string, string>; body?: string | Uint8Array | object | null;
  file?: { record: string; field: string; sha256?: string };
}

export type HttpHandler = (request: HttpRequest, ctx: Ctx) => Promise<HttpResponse>;

/** Что получает хук (Пр-54). */
export interface HookEvent { reason: 'install' | 'reinstall' | 'update' | 'uninstall'; from: string | null; to: string | null }
export type Hook = (event: HookEvent, ctx: Ctx) => Promise<void>;
export type Hooks = Partial<Record<HookName, Hook>>;

/** Функция расписания (Ро-55): фоновый режим, правами приложения; ctx.caller — { schedule, moment }. */
export type ScheduleFn = (input: { schedule: string; moment: string }, ctx: Ctx) => Promise<unknown>;
export type Schedules = Record<string, ScheduleFn>;
export type HttpHandlers = Record<string, HttpHandler>;

/** Только для типов: export const operations = defineOperations({ … }). */
export const defineOperations = <T extends Operations>(ops: T): T => ops;
