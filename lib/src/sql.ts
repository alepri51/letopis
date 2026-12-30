/**
 * Построитель чтения: цепочка шагов → один параметризованный запрос.
 *
 * Шаг из двух частей (индексы под RLS). Под RLS индексы GIN служебной роли дома (letopis_a_<имя>) недоступны, поэтому
 * id находят функции владельца find_* (lib/sql/core/70-read.sql) — по индексам и с тем же условием
 * видимости, что у политик, — а строки читаются по первичному ключу под RLS, где применяются
 * остальные условия шага. Каждый шаг — пара CTE:
 *   p<i>(src, id[, rev, depth]) — пары «откуда, куда» перехода от узла предыдущего шага;
 *   n<i>(колонки строки, depth) — строки узла с условиями шага.
 * Прямой переход (из концов строки) находит цели без поиска: id лежат в links. Обратный — find_hop()
 * по развёрнутому списку id предыдущего узла. Пути собирает соединение
 * n0 ⋈ p1 ⋈ n1 ⋈ …; терминалы rows, ids, count и агрегаты считают сущности последнего узла.
 *
 * Источник узла — текущее состояние (entity) или журнал: версии на момент asOf и надгробия
 * удалённых (withDeleted). Строки журнала читаются по паре (id, rev).
 *
 * Значения всегда уходят параметрами, поэтому текст запроса зависит только от формы цепочки: его
 * кэширует план (chain.ts), а postgres.js готовит оператор один раз на соединение.
 */
import { lerr, lmsg, shown, similar, type MsgKey, type Params as MsgParams, lwarn } from './errors.js';
import type { ClassDescription } from './model.js';
import { isOp } from './ops.js';
import type { ClassInfo, LeafType, Registry } from './registry.js';
import { OP, type ChainMods, type Cursor, type Filter, type Op, type Path, type Row } from './types.js';
import { PG_UUID_RE, UUID_RE } from './uuid.js';

export interface Step {
  /** Имя, как вызвано в цепочке (класс, алиас или роль). */
  name: string;
  /** Класс узла (для роли — первый класс её целей): типы листьев, вид hub/link. */
  cls: ClassInfo;
  /** Шаг вызван именем роли (конца): переход идёт именно этим концом. */
  role?: string;
  filter?: Filter;
  /** Метка узла — у каждого реального шага. */
  nodeKey?: number;
  /** Возврат к уже введённому узлу (повтор связи, entity() той же переменной). */
  pivotKey?: number;
  aliasKey?: string;
  /** Только сам класс, без потомков. */
  exact?: boolean;
  tagsFilter?: unknown;
  ownerFilter?: string;
  deepMax?: number;
  /** withDeleted(): узел шага — живые и надгробия удалённых (модификатор шага). */
  withDeleted?: true;
  /** Звено плана записи: глагол на этом шаге; построитель чтения его не видит. */
  op?: import('./write.js').PlanOp;
  /** Модификаторы цепочки на момент глагола: limit и sort сужают цели записи. */
  opMods?: ChainMods;
  /** Слоты концов записываемой версии: .Роль.set/unset/add/remove. */
  slots?: import('./write.js').Slot[];
  /** Глагол сразу после глагола — пишет в те же сущности. */
  self?: true;
}

let nodeSeq = 0;
/** Уникальная метка узла пути. */
export const nextNodeKey = (): number => ++nodeSeq;

export type ReadMode = 'paths' | 'rows' | 'ids' | 'count' | 'countPaths' | 'versions' | 'agg';

export interface AggSpec {
  fn: 'sum' | 'avg' | 'min' | 'max' | 'countBy';
  field: string;
}

export interface BuiltQuery {
  text: string;
  params: unknown[];
  /** Ключи шагов в путях (алиасы, повторы — _2, _3) в порядке шагов; ключ узла последнего шага — последний. */
  keys: string[];
  /** Тип листа агрегата (min/max числового поля приводятся к числу). */
  aggLeaf?: LeafType;
}

/** Отказ построителя по ключу каталога — там, где нужно выражение: `x ?? refuse(ключ)`; в операторах — throw lerr(…). */
const refuse = (key: MsgKey, params?: MsgParams): never => {
  throw lerr(key, params);
};

/**
 * Поля data строк системного класса Class — свойства метасхемы описания класса (class_metaschema() в 40-class.sql): строки
 * Class проверяет она, а в описании самого класса Class только name. Ключи — свойства описания (ClassDescription) и
 * служебные system и resolved: новое свойство описания без строки здесь — ошибка типов.
 */
const CLASS_ROW_FIELDS = Object.keys({
  name: true, kind: true, parent: true, abstract: true, alias: true, system: true, fields: true, ends: true, key: true,
  history: true, search: true, ownerDefault: true, cache: true, meta: true, resolved: true,
} satisfies Record<keyof ClassDescription | 'system' | 'resolved', true>);

/** Поля верхнего уровня data строк класса: он закрыт (class_resolve, 40-class.sql) — в нём только поля описания. */
const dataFields = (c: ClassInfo): string[] =>
  c.name === 'Class' ? CLASS_ROW_FIELDS : Object.keys((c.schema.properties ?? {}) as Record<string, unknown>);

/**
 * Поле фильтра, sort() или агрегата не описано ни в одном классе шага — такое условие ничего не найдёт: invalid_query с
 * похожими именами. Проверяется только верхний уровень:
 * путь внутрь поля-объекта не сверяется. classes — класс шага и все классы, которые он матчит (потомки, если не exact(),
 * у роли — её цели); ends — роли концов тоже годятся (фильтр).
 */
function checkField(classes: ClassInfo[], field: string, where: string, ends: boolean): void {
  if (!classes.length) return;
  if (classes.some((c) => dataFields(c).includes(field) || (ends && c.ends[field] !== undefined))) return;
  const names = classes.flatMap((c) => [...dataFields(c), ...(ends ? Object.keys(c.ends) : [])]);
  throw lerr('query.unknown_field', { where, field, cls: classes[0].name, similar: similar(field, names) });
}

/** Поле sort('data.<путь>') или агрегата: первый ключ пути. */
const topField = (field: string): string => field.slice(5).split('.')[0];

// ---------------------------------------------------------------------------
// Классы шага и правила переходов
// ---------------------------------------------------------------------------

const asList = (v: string | string[]): string[] => (Array.isArray(v) ? v : [v]);
const uniq = <T>(xs: T[]): T[] => [...new Set(xs)];

/** Классы, которые объявляют роль. */
export function roleOwners(reg: Registry, role: string): ClassInfo[] {
  return reg.all().filter((c) => c.ends[role] !== undefined);
}

/** Классы целей роли (имя конца однозначно во всей схеме — проверяет база). */
export function roleTargets(reg: Registry, role: string): string[] {
  const owner = roleOwners(reg, role)[0];
  return owner ? asList(owner.ends[role].class) : [];
}

/** Конкретные классы, которые матчит шаг: класс (роль — её цели) и потомки, если не exact(). */
export function stepClasses(reg: Registry, step: Step): string[] {
  const base = step.role ? roleTargets(reg, step.role) : [step.cls.name];
  if (step.exact) return base;
  return uniq(base.flatMap((b) => (reg.has(b) ? reg.family(b).map((c) => c.name) : [b])));
}

/** Классы шага для типов листьев и сверки полей: класс шага первым, затем прочие классы, которые шаг матчит. */
function typingOf(reg: Registry, step: Step, names = stepClasses(reg, step)): ClassInfo[] {
  const infos = names.map((n) => reg.find(n)).filter((c): c is ClassInfo => !!c);
  return [step.cls, ...infos.filter((c) => c !== step.cls)];
}

/**
 * Отказы построителя, которым не нужны база и путь, — фильтр шага (в том числе неизвестное поле) и поле sort('data.…') или
 * агрегата по классам шага: план записи проверяет их до первого оператора (write.ts:precheckPlan), поэтому
 * опечатка в фильтре цели не ломает me.begin(). Построитель при чтении проверяет то же самое ещё раз.
 */
export function precheckStep(reg: Registry, step: Step, order?: string, agg?: AggSpec): void {
  const typing = typingOf(reg, step);
  compileFilter(reg, typing, step.filter, new Params());
  // поле не строкой сюда не доходит (sort() и агрегаты отказывают при вызове) — проверка типа на случай mods, собранных
  // не цепочкой: отказ даст построитель (sortSpec, buildRead), а не TypeError
  if (typeof order === 'string' && order.startsWith('data.')) checkField(typing, topField(order), `sort('${order}')`, false);
  if (typeof agg?.field === 'string' && agg.field.startsWith('data.')) checkField(typing, topField(agg.field), `${agg.fn}('${agg.field}')`, false);
}

/** Принимает ли список классов конца класс cls (с учётом его предков). */
export const accepts = (reg: Registry, targets: string[], cls: string): boolean =>
  (reg.find(cls)?.ancestors ?? [cls]).some((a) => targets.includes(a));

/** Роли классов from, цели которых принимают хотя бы один класс to. */
function rolesBetween(reg: Registry, from: string[], to: string[]): string[] {
  const out = new Set<string>();
  for (const c of from) {
    const ci = reg.find(c);
    if (!ci) continue;
    for (const [role, end] of Object.entries(ci.ends)) {
      const t = asList(end.class);
      if (to.some((x) => accepts(reg, t, x))) out.add(role);
    }
  }
  return [...out];
}

export interface Hop {
  dir: 'forward' | 'reverse';
  /** Только эти роли; null — любой конец (целостность ссылок гарантирует, что подходят только допустимые). */
  roles: string[] | null;
}

/**
 * Направление перехода между узлами:
 *  - шаг-роль после владельца роли — вперёд этим концом; шаг после роли — назад этим концом;
 *  - иначе по концам всех классов обоих семейств: в своём семействе (папка → папки) — назад, к детям;
 *    хаб → связь — назад; связь → хаб и хаб → хаб — вперёд; нет нужного — другое направление.
 */
export function resolveHop(reg: Registry, prev: Step, next: Step): Hop {
  const P = stepClasses(reg, prev);
  const N = stepClasses(reg, next);
  if (next.role && P.some((c) => reg.find(c)?.ends[next.role!])) return { dir: 'forward', roles: [next.role] };
  if (prev.role && N.some((c) => reg.find(c)?.ends[prev.role!])) return { dir: 'reverse', roles: [prev.role] };
  const fwd = rolesBetween(reg, P, N);
  const rev = rolesBetween(reg, N, P);
  const same = P.some((c) => N.includes(c));
  const preferRev = same || (prev.cls.kind === 'hub' && next.cls.kind === 'link');
  for (const dir of preferRev ? (['reverse', 'forward'] as const) : (['forward', 'reverse'] as const)) {
    if ((dir === 'forward' ? fwd : rev).length) return { dir, roles: null };
  }
  throw lerr('query.no_path', { from: prev.name, to: next.name });
}

// ---------------------------------------------------------------------------
// Фильтры и операторы
// ---------------------------------------------------------------------------

class Params {
  list: unknown[] = [];
  push(v: unknown): string {
    this.list.push(v);
    return '$' + this.list.length;
  }
}

const lit = (s: string): string => `'${s.replace(/'/g, "''")}'`;
type Frag = (a: string) => string;

const CAST: Record<LeafType, string> = {
  text: '', jsonb: '', numeric: '::numeric', boolean: '::boolean', timestamptz: '::timestamptz', date: '::date', uuid: '::uuid',
};
/** Приведение параметра: время — через text, иначе postgres.js отрезал бы микросекунды через Date. */
const PCAST: Record<LeafType, string> = { ...CAST, timestamptz: '::text::timestamptz', date: '::text::date' };

/** Каст параметра по типу значения JS (для jsonb_build_array). */
const jsCast = (v: unknown): string => (typeof v === 'number' ? '::numeric' : typeof v === 'boolean' ? '::boolean' : '::text');

const jsonbAt = (path: string[]): Frag => (a) => `${a}.data${path.map((k) => `->${lit(k)}`).join('')}`;
const accessor = (path: string[]): Frag => (a) => `${jsonbAt(path.slice(0, -1))(a)}->>${lit(path[path.length - 1])}`;

/** Тип листа по классам шага: первый класс, где поле описано. */
function leafOf(reg: Registry, classes: ClassInfo[], path: string[]): LeafType {
  for (const c of classes) {
    const t = reg.leafType(c.name, path);
    if (t !== 'jsonb') return t;
  }
  return 'jsonb';
}

/**
 * Тип поля у классов шага не один (потомок переопределил тип: Base.price — число, Child.price — строка; у другой цели
 * полиморфного конца поля нет или оно другого типа): приведение к типу листа должно быть безопасным — значение, которое
 * к нему не приводится, сравнивается и сортируется как null, а не роняет весь запрос ошибкой приведения.
 */
function leafMixed(reg: Registry, classes: ClassInfo[], path: string[], leaf: LeafType): boolean {
  return !!CAST[leaf] && classes.some((c) => reg.leafType(c.name, path) !== leaf);
}

/** Имя типа для pg_input_is_valid по типу листа. */
const PG_TYPE: Record<LeafType, string> = {
  text: 'text', jsonb: 'jsonb', numeric: 'numeric', boolean: 'boolean', timestamptz: 'timestamptz', date: 'date', uuid: 'uuid',
};

/**
 * Значение поля, приведённое к типу листа (скобки обязательны: '::' сильнее '->>'). safe — тип поля в семействе
 * разный (leafMixed): то, что не приводится, — null.
 */
function castLeaf(expr: string, leaf: LeafType, safe: boolean): string {
  const cast = CAST[leaf];
  if (!cast) return expr;
  return safe ? `(case when pg_input_is_valid(${expr}, ${lit(PG_TYPE[leaf])}) then (${expr})${cast} end)` : `(${expr})${cast}`;
}

function compileOp(path: string[], leaf: LeafType, o: Op, p: Params, safe = false): Frag {
  const lhs = accessor(path);
  const cast = CAST[leaf];
  const pc = PCAST[leaf];
  const L: Frag = cast ? (a) => castLeaf(lhs(a), leaf, safe) : lhs;
  const args = o.args;
  switch (o[OP]) {
    case 'ne':
      return (a) => `${L(a)} is distinct from ${p.push(args[0])}${pc}`;
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const sym = { gt: '>', gte: '>=', lt: '<', lte: '<=' }[o[OP] as 'gt'];
      const ph = p.push(args[0]);
      return (a) => `${L(a)} ${sym} ${ph}${pc}`;
    }
    case 'between': {
      const lo = p.push(args[0]);
      const hi = p.push(args[1]);
      return (a) => `${L(a)} between ${lo}${pc} and ${hi}${pc}`;
    }
    case 'in': {
      const vs = args[0] as unknown[];
      if (!vs.length) return () => 'false';
      const ph = p.push(vs.map((v) => (v === null ? null : String(v))));
      // список одним параметром: текст запроса не зависит от длины списка
      return (a) => `${L(a)} = any (${ph}::text[]${cast ? `${cast}[]` : ''})`;
    }
    case 'like': {
      const ph = p.push(args[0]);
      return (a) => `${lhs(a)} like ${ph}`;
    }
    case 'ilike': {
      const ph = p.push(args[0]);
      return (a) => `${lhs(a)} ilike ${ph}`;
    }
    case 'has': {
      const ph = p.push(args[0]) + jsCast(args[0]);
      return (a) => `${jsonbAt(path)(a)} @> jsonb_build_array(${ph})`;
    }
    case 'hasAll': {
      const vs = args[0] as unknown[];
      if (!vs.length) return () => 'true';
      const ph = p.push(vs);
      return (a) => `${jsonbAt(path)(a)} @> ${ph}::jsonb`;
    }
    case 'hasAny': {
      const vs = args[0] as unknown[];
      if (!vs.length) return () => 'false';
      const ph = p.push(vs.map(String));
      return (a) => `${jsonbAt(path)(a)} ?| ${ph}::text[]`;
    }
    case 'exists': {
      const holder = jsonbAt(path.slice(0, -1));
      const key = lit(path[path.length - 1]);
      return args[0] ? (a) => `${holder(a)} ? ${key}` : (a) => `not coalesce(${holder(a)} ? ${key}, false)`;
    }
    case 'isNull':
      return (a) => `${lhs(a)} is null`;
    case 'not': {
      if (isOp(args[0])) {
        const inner = compileOp(path, leaf, args[0] as Op, p, safe);
        return (a) => `not coalesce(${inner(a)}, false)`;
      }
      return compileOp(path, leaf, { [OP]: 'ne', args: [args[0]] } as Op, p, safe);
    }
    default:
      throw lerr('query.unknown_op', { op: String(o[OP]) });
  }
}

/** Колонка tags: строка | список (все) | has / hasAny / hasAll. */
function compileTags(v: unknown, p: Params): Frag {
  const all = (xs: unknown[]): Frag => {
    if (!xs.length) return () => 'true';
    const ph = p.push(xs.map(String));
    return (a) => `${a}.tags @> ${ph}::text[]`;
  };
  if (typeof v === 'string') return all([v]);
  // список — только строки: число или null в нём молча стали бы тегами '1' и 'null'
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return all(v);
  if (isOp(v)) {
    switch (v[OP]) {
      case 'has':
        return all([v.args[0]]);
      case 'hasAll':
        return all(v.args[0] as unknown[]);
      case 'hasAny': {
        const ph = p.push((v.args[0] as unknown[]).map(String));
        return (a) => `${a}.tags && ${ph}::text[]`;
      }
    }
  }
  throw lerr('query.tags_arg');
}

interface CompiledFilter {
  /** Список id (фильтр-id). */
  ids?: string[];
  /** Вложение в data — и поиск по индексу, и перепроверка. */
  eq?: Record<string, unknown>;
  /** Цели концов — поиск по индексу ends; точная проверка ролей — во frags. */
  ends: string[];
  /**
   * like / ilike по полям search класса — поиск по индексу pg_trgm в find_ids (p_text); перепроверка — во frags.
   */
  text: { f: string; op: 'like' | 'ilike'; p: string }[];
  /** Условия чтения под RLS. */
  frags: Frag[];
}

const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !isOp(v);

/** Объект-строка ответа как значение: берётся id. */
const idOfValue = (v: unknown): string | undefined =>
  typeof v === 'string' ? v : isPlain(v) && typeof v.id === 'string' ? v.id : undefined;

/**
 * id фильтра шага, `{ id }` или конца — uuid, который примет приведение базы (PG_UUID_RE): иначе invalid_query до запроса,
 * а не сырая ошибка PostgreSQL 22P02 (у null — TypeError).
 */
function idCheck(v: unknown, where: string): string {
  if (typeof v === 'string' && PG_UUID_RE.test(v)) return v;
  throw lerr('query.bad_uuid', { where, value: shown(v) });
}

function compileFilter(reg: Registry, classes: ClassInfo[], filter: Filter | undefined, p: Params): CompiledFilter {
  const out: CompiledFilter = { ends: [], text: [], frags: [] };
  if (filter === undefined) return out;
  const at = `${classes[0]?.name ?? ''}(…)`;
  if (filter === null) idCheck(filter, at);

  // or(…): дизъюнкция под-фильтров — только перепроверка
  if (isOp(filter)) {
    if (filter[OP] !== 'or') throw lerr('query.step_op', { op: String(filter[OP]) });
    const parts = (filter.args[0] as Filter[]).map((f) => {
      const sub = compileFilter(reg, classes, f, p);
      const frags = [...asFrags(sub, p)];
      return (a: string) => (frags.length ? `(${frags.map((fr) => fr(a)).join(' and ')})` : 'true');
    });
    out.frags.push(parts.length ? (a) => `(${parts.map((fr) => fr(a)).join(' or ')})` : () => 'false');
    return out;
  }
  if (typeof filter === 'string') {
    out.ids = [idCheck(filter, at)];
    return out;
  }
  if (Array.isArray(filter)) {
    out.ids = filter.map((x) => idCheck(idOfValue(x) ?? refuse('query.id_list'), at));
    return out;
  }
  // число, true, функция вместо id или объекта полей: условий в них нет — шаг молча нашёл бы все строки (и прошёл бы
  // проверку сужения целей update и delete)
  if (typeof (filter as unknown) !== 'object') idCheck(filter, at);

  const props = (classes[0]?.schema.properties ?? {}) as Record<string, unknown>;
  const isRole = (k: string) => !(k in props) && classes.some((c) => c.ends[k] !== undefined);
  // { поле: undefined } снимает условие (так ведёт себя JSON и spread); чаще это пустая переменная — предупреждение,
  // один раз на класс и поле за процесс
  const undefinedField = (field: string) => lwarn('query.filter_undefined', { at, field }, { once: `filter_undefined:${at}:${field}` });
  const eq: Record<string, unknown> = {};

  // разбор объекта любой глубины: операторы — по своему пути с приведением по типу листа,
  // скаляры и списки — в поддерево вложения (индекс GIN)
  const walk = (path: string[], obj: Record<string, unknown>): Record<string, unknown> | undefined => {
    const sub: Record<string, unknown> = {};
    let hadOps = false;
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) {
        undefinedField([...path, k].join('.'));
        continue;
      }
      const at = [...path, k];
      if (isOp(v)) {
        const t = leafOf(reg, classes, at);
        out.frags.push(compileOp(at, t, v, p, leafMixed(reg, classes, at, t)));
        hadOps = true;
      } else if (isPlain(v)) {
        const nested = walk(at, v);
        if (nested !== undefined) sub[k] = nested;
        else hadOps = true;
      } else sub[k] = v;
    }
    if (Object.keys(sub).length) return sub;
    return hadOps ? undefined : {};
  };

  for (const [key, value] of Object.entries(filter)) {
    if (value === undefined) {
      undefinedField(key);
      continue;
    }
    if (key === 'id') {
      const w = `${classes[0]?.name ?? ''}({ id })`;
      if (typeof value === 'string') out.ids = [idCheck(value, w)];
      else if (Array.isArray(value)) out.ids = value.map((x) => idCheck(idOfValue(x) ?? refuse('query.filter_id_list'), w));
      else throw lerr('query.filter_id');
      continue;
    }
    if (isRole(key)) {
      const role = lit(key);
      if (value === null) {
        out.frags.push((a) => `coalesce(${a}.links->${role}, 'null'::jsonb) in ('null'::jsonb, '[]'::jsonb)`);
        continue;
      }
      const id = idCheck(idOfValue(value) ?? refuse('query.end_value', { role: key }), `${classes[0]?.name ?? ''}({ ${key} })`);
      out.ends.push(id);
      const ph = p.push(id);
      out.frags.push((a) => `${SCHEMA_MARK}.role_has(${a}.links, array[${role}], ${ph}::uuid)`);
      continue;
    }
    // поле данных: не описано ни в одном классе шага — invalid_query с похожими
    checkField(classes, key, `${classes[0]?.name ?? ''}({ ${key} })`, true);
    if (isOp(value)) {
      const t = leafOf(reg, classes, [key]);
      out.frags.push(compileOp([key], t, value, p, leafMixed(reg, classes, [key], t)));
      // поле поиска по части слова: кандидаты — по индексу pg_trgm (find_ids), условие выше их перепроверяет
      const op = value[OP];
      if ((op === 'like' || op === 'ilike') && typeof value.args[0] === 'string' && classes.some((c) => c.search?.includes(key))) {
        out.text.push({ f: key, op, p: value.args[0] });
      }
      continue;
    }
    if (isPlain(value)) {
      const nested = walk([key], value);
      if (nested !== undefined) eq[key] = nested;
      continue;
    }
    eq[key] = value;
  }
  if (Object.keys(eq).length) out.eq = eq;
  return out;
}

/** Все условия фильтра как условия чтения (для or и pivot). */
function asFrags(cf: CompiledFilter, p: Params): Frag[] {
  const frags = [...cf.frags];
  if (cf.ids) {
    // один id — равенство, а не = any (массив): общий план подготовленного запроса для = any PostgreSQL считает на ~10
    // элементов, и при неудачной выборке ANALYZE чтение по ключу навсегда оставалось бы на планах под каждый вызов —
    // 0,5–0,8 мс планирования на чтение (замер); общий план равенства стоит как план вызова и выбирается всегда
    const one = cf.ids.length === 1;
    const ph = p.push(one ? cf.ids[0] : cf.ids);
    frags.push((a) => (one ? `${a}.id = ${ph}::uuid` : `${a}.id = any (${ph}::uuid[])`));
  }
  if (cf.eq) {
    const ph = p.push(cf.eq);
    frags.push((a) => `${a}.data @> ${ph}::jsonb`);
  }
  return frags;
}

// ---------------------------------------------------------------------------
// Сортировка и keyset
// ---------------------------------------------------------------------------

interface SortSpec {
  expr: Frag;
  /** Приведение параметра курсора. */
  pcast: string;
  /** Поле, как названо в sort(), — для текста ошибки курсора. */
  field: string;
  /** Тип значения: тип листа поля данных; колонка at — timestamptz, rev — int, id — uuid. */
  type: LeafType | 'int';
  /** Поля данных может не быть (курсор null); колонки at, rev, id есть всегда. */
  nullable: boolean;
  /** Тип поля в семействе разный (leafMixed): значение, которое не приводится к type, сортируется как null — и в курсоре. */
  safe?: boolean;
}

function sortSpec(order: string, leaf: (path: string[]) => LeafType, mixed: (path: string[], t: LeafType) => boolean): SortSpec {
  // не строка (sort() цепочки такое не пропускает) — тот же отказ, что у поля не из списка, а не TypeError
  if (typeof order !== 'string') throw lerr('query.sort_field', { field: shown(order) });
  const f = order === 'updated' ? 'at' : order;
  const col = { field: order, nullable: false };
  if (f === 'at') return { ...col, expr: (a) => `${a}.at`, pcast: '::text::timestamptz', type: 'timestamptz' };
  if (f === 'rev') return { ...col, expr: (a) => `${a}.rev`, pcast: '::int', type: 'int' };
  if (f === 'id') return { ...col, expr: (a) => `${a}.id`, pcast: '::uuid', type: 'uuid' };
  if (f.startsWith('data.')) {
    const path = f.slice(5).split('.');
    const t = leaf(path);
    const safe = mixed(path, t);
    return { expr: (a) => castLeaf(accessor(path)(a), t, safe), pcast: PCAST[t], field: order, type: t, nullable: true, safe };
  }
  // имя поля данных без префикса (sort('code')) — подсказка «data.code?»: принять его молча нельзя — колонки at, rev, id
  // и поле данных с тем же именем разошлись бы, а курсор cursorOf(строка, 'code') — с ними
  if (/^[\p{L}_$][\p{L}\p{N}_$]*(\.[\p{L}\p{N}_$]+)*$/u.test(order)) throw lerr('query.sort_field_data', { field: order });
  throw lerr('query.sort_field', { field: order });
}

/** Формы значений курсора — как у форматов uuid (UUID_RE, uuid.ts), date и date-time валидатора (validate.ts). */
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,6})?(?:Z|[+-](\d{2}):(\d{2}))$/;

/** Дата (и время), которую примет приведение базы ::date / ::timestamptz: форма и смысл полей. */
function dateOk(s: string, withTime: boolean): boolean {
  const m = (withTime ? TIME_RE : DATE_RE).exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1]) return false;
  if (!withTime) return true;
  const [h, mi, se] = [Number(m[4]), Number(m[5]), Number(m[6])];
  const frac = /[1-9]/.test(m[7] ?? '');
  // 24:00:00 и секунду :60 база принимает, но без долей секунды; смещение — до ±15:59
  if (h > 24 || mi > 59 || se > 60 || (h === 24 && (mi > 0 || se > 0 || frac)) || (se === 60 && frac)) return false;
  return m[8] === undefined || (Number(m[8]) <= 15 && Number(m[9]) <= 59);
}

/** Значение курсора для параметра keyset по типу поля сортировки; undefined — не подходит. */
function cursorValue(v: unknown, type: SortSpec['type']): unknown {
  const text = typeof v === 'string' && !v.includes('\0'); // нулевой символ текст PostgreSQL не примет
  switch (type) {
    case 'numeric':
      return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
    case 'int':
      return Number.isInteger(v) && (v as number) >= -2147483648 && (v as number) <= 2147483647 ? v : undefined;
    case 'boolean':
      return typeof v === 'boolean' ? v : undefined;
    case 'uuid':
      return typeof v === 'string' && UUID_RE.test(v) ? v : undefined;
    case 'timestamptz':
    case 'date':
      return typeof v === 'string' && dateOk(v, type === 'timestamptz') ? v : undefined;
    case 'text':
      return text ? v : undefined;
    case 'jsonb':
      // поле без описания сравнивается текстом (->>): скаляр уходит своим текстом, как его отдаёт база
      return text || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) ? String(v) : undefined;
  }
}

/** Какое значение курсора ждёт поле sort() по своему типу — запись каталога (параметр expect ошибки курсора). */
const CURSOR_EXPECT: Record<SortSpec['type'], MsgKey> = {
  numeric: 'query.cursor_expect_numeric', int: 'query.cursor_expect_int', boolean: 'query.cursor_expect_boolean',
  text: 'query.cursor_expect_text', uuid: 'query.cursor_expect_uuid', timestamptz: 'query.cursor_expect_timestamptz',
  date: 'query.cursor_expect_date', jsonb: 'query.cursor_expect_jsonb',
};

/**
 * Параметры keyset из курсора: значение проверяется по типу поля сортировки до запроса. Курсор
 * cursorOf() по полю sort() проходит всегда; курсор другого поля или собранный вручную — invalid_query,
 * а не ошибка приведения PostgreSQL (22P02, 22007, 42883…) и не запрос, повисший на undefined в параметре.
 * Курсор того же типа с другого поля проверка не отличит.
 */
function cursorParams(c: unknown, sort: SortSpec): { v: unknown; id: string } {
  if (typeof c !== 'object' || c === null || (c as Partial<Cursor>).v === undefined) throw lerr('query.cursor_shape', { field: sort.field });
  const { v, id } = c as Cursor;
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw lerr('query.cursor_id', { id: shown(id) });
  let value = v === null && sort.nullable ? null : cursorValue(v, sort.type);
  // строка потомка с другим типом поля (курсор её значения) стоит среди null — как в castLeaf
  if (value === undefined && sort.safe && v !== undefined && typeof v !== 'object') value = null;
  if (value === undefined) {
    // у поля данных подходит и курсор null — своя запись, а не склейка « или null»
    throw lerr(sort.nullable ? 'query.cursor_value_nullable' : 'query.cursor_value',
      { value: shown(v), field: sort.field, expect: lmsg(CURSOR_EXPECT[sort.type]) });
  }
  return { v: value, id };
}

/** rev курсора: в versions() отделяет версии одного объекта с равным полем сортировки. */
function cursorRev(c: Cursor): number | undefined {
  const rev = (c as { rev?: unknown }).rev;
  if (rev === undefined) return undefined;
  if (!Number.isInteger(rev) || (rev as number) < 1) throw lerr('query.cursor_rev', { rev: shown(rev) });
  return rev as number;
}

/** id узлов пути из курсора paths() по ключам узлов; курсор без path — undefined. */
function cursorPath(c: Cursor, keys: string[]): string[] | undefined {
  const path = (c as { path?: unknown }).path;
  if (path === undefined) return undefined;
  return keys.map((k) => {
    const id = typeof path === 'object' && path !== null ? (path as Record<string, unknown>)[k] : undefined;
    if (typeof id !== 'string' || !UUID_RE.test(id)) throw lerr('query.cursor_path', { key: k });
    return id;
  });
}

const isPath = (x: Row | Path): x is Path => typeof (x as { id?: unknown }).id !== 'string'
  && Object.values(x).length > 0 && Object.values(x).every((n) => typeof n === 'object' && n !== null && typeof (n as Row).id === 'string');

/**
 * Курсор постраничного вывода для `after()`: значение поля сортировки, id и номер версии последней строки страницы.
 * Поле — то же, что в `sort()`; если его нет в данных строки, `v` — `null`. Для пути из `paths()` — то же по его
 * последнему узлу (узлу последнего шага) и id всех узлов: курсор отделяет пути с общим последним узлом.
 */
export function cursorOf(row: Row | Path, field: string): Cursor {
  if (isPath(row)) {
    const keys = Object.keys(row);
    const { v, id } = cursorOf(row[keys[keys.length - 1]], field);
    return { v, id, path: Object.fromEntries(keys.map((k) => [k, row[k].id])) };
  }
  const f = field === 'updated' ? 'at' : field;
  const rev = typeof row.rev === 'number' ? { rev: row.rev } : {};
  if (f === 'at' || f === 'rev' || f === 'id') return { v: row[f], id: row.id, ...rev };
  if (f.startsWith('data.')) {
    let v: unknown = row.data;
    for (const k of f.slice(5).split('.')) v = (v as Record<string, unknown> | undefined)?.[k];
    return { v: (v ?? null) as Cursor['v'], id: row.id, ...rev };
  }
  throw lerr('query.cursor_of_field', { field });
}

// ---------------------------------------------------------------------------
// Построение запроса
// ---------------------------------------------------------------------------

/**
 * Метка схемы во фрагментах, собранных до имени схемы: символ NUL не бывает в тексте PostgreSQL, поэтому замена не
 * заденет литералы — имя поля вида a@S@b не портится.
 */
const SCHEMA_MARK = '\u0000S\u0000';

const COLS = ['id', 'rev', 'class', 'tenant', 'owner', 'links', 'data', 'tags', 'at', 'author', 'agent', 'op', 'reason'];
/** Колонки журнала (выданные приложению — 10-core.sql). */
const LOG_COLS = ['seq', 'tx', 'id', 'rev', 'class', 'cv', 'tenant', 'owner', 'links', 'data', 'tags', 'at', 'author', 'agent', 'op', 'reason']
  .map((c) => 'l.' + c).join(', ');
const colsOf = (a: string): string => COLS.map((c) => `${a}.${c}`).join(', ');

export interface BuildOptions {
  /**
   * Режим сверки (тест find-ids-parity): вместо функций владельца find_* — те же запросы прямо
   * под RLS. Индексы GIN тогда не работают, зато видимость решают политики, а не row_visible().
   */
  direct?: boolean;
}

export function buildRead(reg: Registry, schema: string, steps: Step[], mods: ChainMods, mode: ReadMode, agg?: AggSpec,
  opts: BuildOptions = {}): BuiltQuery {
  if (!steps.length) throw lerr('query.empty_chain');
  const S = `"${schema.replace(/"/g, '""')}"`;
  const p = new Params();
  const cur = mods.asOf === undefined;
  const atPh = cur ? 'null' : `${p.push(mods.asOf)}::text::timestamptz`;

  // pivot: real[i] — индекс узла шага i
  const real: number[] = [];
  const byNodeKey = new Map<number, number>();
  steps.forEach((s, i) => {
    if (s.pivotKey !== undefined) {
      const at = byNodeKey.get(s.pivotKey);
      if (at === undefined) throw lerr('query.pivot_missing', { name: s.name });
      real[i] = at!;
    } else {
      real[i] = i;
      if (s.nodeKey !== undefined) byNodeKey.set(s.nodeKey, i);
    }
  });
  const lastNode = real[steps.length - 1];

  const ctes: string[] = [];
  const joins: string[] = [];
  const tail: string[] = [];
  const nodeClasses = new Map<number, ClassInfo[]>();
  const rowsNode = (i: number) => nodeClasses.get(i) ?? [steps[i].cls];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const names = stepClasses(reg, step);
    const typing = typingOf(reg, step, names);

    // возврат к узлу: только дофильтры
    if (step.pivotKey !== undefined) {
      const a = `h${real[i]}`;
      for (const fr of asFrags(compileFilter(reg, typing, step.filter, p), p)) tail.push(fr(a));
      if (step.tagsFilter !== undefined) tail.push(compileTags(step.tagsFilter, p)(a));
      if (step.ownerFilter !== undefined) tail.push(`${a}.owner = ${p.push(step.ownerFilter)}::uuid`);
      if (step.exact) tail.push(`${a}.class = any (${p.push(names)}::text[])`);
      continue;
    }
    nodeClasses.set(i, typing);

    const cf = compileFilter(reg, typing, step.filter, p);
    const clsPh = `${p.push(names)}::text[]`;
    const conds: Frag[] = [(a) => `${a}.class = any (${clsPh})`, ...asFrags(cf, p)];
    if (step.tagsFilter !== undefined) conds.push(compileTags(step.tagsFilter, p));
    if (step.ownerFilter !== undefined) {
      const ph = p.push(step.ownerFilter);
      conds.push((a) => `${a}.owner = ${ph}::uuid`);
    }
    const where = (a: string, extra?: string) => [extra, ...conds.map((c) => c(a))].filter(Boolean).join(' and ');
    // параметры поиска — по первому использованию: неиспользованный параметр PostgreSQL не примет
    const lazy = (make: () => string) => {
      let v: string | undefined;
      return () => (v ??= make());
    };
    const dataP = lazy(() => (cf.eq ? `${p.push(cf.eq)}::jsonb` : 'null'));
    const endsP = lazy(() => (cf.ends.length ? `${p.push(cf.ends)}::uuid[]` : 'null'));
    const idsP = lazy(() => (cf.ids ? `${p.push(cf.ids)}::uuid[]` : 'null'));
    const textP = lazy(() => (cf.text.length ? `${p.push(cf.text)}::jsonb` : 'null'));
    // надгробия узла: withDeleted() этого шага или versions() по явным id последнего шага — история
    // удалённого объекта
    const dead = step.withDeleted === true || (mode === 'versions' && i === lastNode && cf.ids !== undefined && step.deepMax === undefined);
    const dataCond = (v: string) => (cf.eq ? ` and ${v}.data @> ${dataP()}` : '');
    const endsCond = (col: string) => (cf.ends.length ? ` and ${col} @> ${endsP()}` : '');
    /** Версии журнала: последняя версия каждого id не позже момента. */
    const versionsAt = (at: string, where: string) =>
      `(select distinct on (l.id) l.id, l.rev, l.op, l.class, l.data, l.links from ${S}.log l where ${where} `
      + `and l.at <= coalesce(${at}, 'infinity'::timestamptz) order by l.id, l.rev desc)`;
    /** Поиск id: find_ids() или (сверка) тот же запрос под RLS. */
    const findIds = (ids: string | null, at: string, isDead: boolean): string => {
      if (!opts.direct) {
        // поиск по части слова — только по текущему состоянию без списка id: там его кандидаты и ищет find_ids.
        // Права find_ids проверяет у каждого кандидата (row_visible, ~0,2 мс на строку): при частом слове это тысячи
        // строк, тогда как перебор под RLS останавливается на limit. Поэтому limit (с offset) уходит в find_ids, если
        // она проверяет все условия шага сама (каждое условие фильтра — like/ilike по полю search или вложение data),
        // а у цепочки один шаг, без сортировки и курсора: тогда любые limit подходящих строк — верный ответ.
        let text = '';
        if (cf.text.length && !ids && at === 'null' && !isDead) {
          const covered = steps.length === 1 && (mode === 'rows' || mode === 'ids') && mods.order === undefined && mods.after === undefined
            && mods.limit !== undefined && cf.frags.length === cf.text.length && !cf.ends.length
            && step.tagsFilter === undefined && step.ownerFilter === undefined;
          text = `, ${textP()}${covered ? `, ${p.push(mods.limit! + (mods.offset ?? 0))}::int` : ''}`;
        }
        return `${S}.find_ids(${clsPh}, ${dataP()}, ${endsP()}, ${ids ?? 'null'}, ${at}, ${isDead}${text})`;
      }
      if (at === 'null' && !isDead) {
        return `(select v.id, v.rev from ${S}.entity v where v.class = any (${clsPh})${dataCond('v')}${endsCond('v.ends')}`
          + `${ids ? ` and v.id = any (${ids})` : ''})`;
      }
      // по классу: id-кандидаты классов шага, последняя версия — любого класса (как find_ids)
      return `(select v.id, v.rev from ${versionsAt(at, ids ? `l.id = any (${ids})` : `l.id in (select c.id from ${S}.log c where c.class = any (${clsPh}))`)} v `
        + `where v.class = any (${clsPh}) and (v.op = 'delete') = ${isDead}${dataCond('v')}${endsCond(`${S}.link_ids(v.links)`)})`;
    };
    const entityPart = (src: string | undefined, depth = 'null::int', from = `${S}.entity x`) =>
      `select ${colsOf('x')}, ${depth} as depth from ${from} where ${where('x', src)}`;
    /**
     * Строки текущего состояния по списку id (запрос с колонкой id): вложенный цикл по первичному
     * ключу. Через lateral, а не id = any(…): так планировщик видит число строк узла и соединяет
     * узлы в пути хэшем, а не перебором.
     */
    const entityByIds = (ids: string) =>
      `select ${colsOf('x')}, null::int as depth from (select distinct w.id from (${ids}) w) f `
      + `cross join lateral (select * from ${S}.entity e where e.id = f.id) x where ${where('x')}`;
    const logPart = (pairs: string) =>
      // версия журнала по паре (id, rev): вложенный цикл по индексу log_id_rev, без перебора журнала
      `select ${colsOf('x')}, null::int as depth from (${pairs}) f(id, rev) `
      + `cross join lateral (select ${LOG_COLS} from ${S}.log l where l.id = f.id and l.rev = f.rev) x where ${where('x')}`;
    const parts: string[] = [];

    if (i === 0) {
      if (step.deepMax !== undefined) throw lerr('query.deep_first_step');
      if (cur) {
        // условие id уже в conds — первичный ключ; вложение — поиск по индексу GIN
        parts.push(!cf.ids && (cf.eq || cf.ends.length || (cf.text.length && !opts.direct)) ? entityByIds(`select f.id from ${findIds(null, 'null', false)} f`) : entityPart(undefined));
      } else {
        parts.push(logPart(`select f.id, f.rev from ${findIds(cf.ids ? idsP() : null, atPh, false)} f`));
      }
      if (dead) parts.push(logPart(`select f.id, f.rev from ${findIds(cf.ids ? idsP() : null, atPh, true)} f`));
      ctes.push(`n0 as (${parts.join(' union all ')})`);
      continue;
    }

    const a = real[i - 1];
    const hop = resolveHop(reg, steps[a], step);
    const rolesPh = hop.roles ? `${p.push(hop.roles)}::text[]` : 'null';
    const srcArr = `array(select distinct s.id from n${a} s)`;
    const srcs = `(select distinct u.x as src from unnest(${srcArr}) u(x)) s`;
    const rolesCond = (v: string, src: string) => (hop.roles ? ` and ${S}.role_has(${v}.links, ${rolesPh}, ${src})` : '');

    if (step.deepMax !== undefined) {
      if (hop.dir !== 'reverse' || !stepClasses(reg, steps[a]).some((c) => names.includes(c))) {
        throw lerr('query.deep_hop', { from: steps[a].name, to: step.name });
      }
      if (dead) throw lerr('query.deep_with_deleted');
      const maxPh = `${p.push(step.deepMax)}::int`;
      let deepSrc = `${S}.find_deep(${clsPh}, ${rolesPh}, ${srcArr}, ${maxPh}, ${atPh})`;
      if (opts.direct) {
        // тот же обход под RLS: невидимый узел обрывает поддерево политикой
        const node = cur ? `${S}.entity` : `(select w.id, w.rev, w.links from ${versionsAt(atPh, `l.class = any (${clsPh})`)} w where w.op <> 'delete')`;
        const hasSrc = (v: string, src: string) => (cur ? `${v}.ends @> array[${src}]` : `${S}.link_ids(${v}.links) @> array[${src}]`);
        const cls = (v: string) => (cur ? ` and ${v}.class = any (${clsPh})` : '');
        deepSrc = `(with recursive d(src, id, rev, depth, seen) as (`
          + `select s.src, v.id, v.rev, 1, array[s.src, v.id] from ${srcs} join ${node} v on ${hasSrc('v', 's.src')} where true${cls('v')}${rolesCond('v', 's.src')} `
          + `union all select d.src, v.id, v.rev, d.depth + 1, d.seen || v.id from d join ${node} v on ${hasSrc('v', 'd.id')} `
          + `where d.depth < ${maxPh} and not (v.id = any (d.seen))${cls('v')}${rolesCond('v', 'd.id')}) `
          + `select distinct on (d.src, d.id) d.src, d.id, d.rev, d.depth from d order by d.src, d.id, d.depth)`;
      }
      ctes.push(`p${i} as (select q.src, q.id, q.rev, q.depth from ${deepSrc} q)`);
      parts.push(cur
        ? entityPart(undefined, 'd.depth', `${S}.entity x join (select q.id, min(q.depth) as depth from p${i} q group by q.id) d on d.id = x.id`)
        : `select ${colsOf('x')}, d.depth from ${S}.log x join (select q.id, q.rev, min(q.depth) as depth from p${i} q group by q.id, q.rev) d `
          + `on d.id = x.id and d.rev = x.rev where ${where('x')}`);
    } else if (hop.dir === 'forward') {
      // цели лежат в концах строк предыдущего узла
      ctes.push(`p${i} as (select s.id as src, d.id from n${a} s cross join lateral unnest(${S}.role_ids(s.links, ${rolesPh})) d(id))`);
      const ids = `array(select distinct q.id from p${i} q)`;
      if (cur) parts.push(entityByIds(`select q.id from p${i} q`));
      else parts.push(logPart(`select f.id, f.rev from ${findIds(ids, atPh, false)} f`));
      if (dead) parts.push(logPart(`select f.id, f.rev from ${findIds(ids, atPh, true)} f`));
    } else {
      const hopCall = (at: string, isDead: boolean): string => {
        if (!opts.direct) return `${S}.find_hop(${clsPh}, ${dataP()}, ${endsP()}, ${rolesPh}, ${srcArr}, ${at}, ${isDead})`;
        if (at === 'null' && !isDead) {
          return `(select s.src, v.id, v.rev from ${srcs} join ${S}.entity v on v.ends @> array[s.src] `
            + `where v.class = any (${clsPh})${dataCond('v')}${endsCond('v.ends')}${rolesCond('v', 's.src')})`;
        }
        return `(select s.src, v.id, v.rev from ${versionsAt(at, `l.class = any (${clsPh})`)} v `
          + `cross join lateral unnest(${S}.link_ids(v.links)) t(x) join ${srcs} on s.src = t.x `
          + `where (v.op = 'delete') = ${isDead}${dataCond('v')}${endsCond(`${S}.link_ids(v.links)`)}${rolesCond('v', 's.src')})`;
      };
      ctes.push(`p${i}a as (select q.src, q.id, q.rev from ${hopCall(atPh, false)} q)`);
      // пары переходов — по одной на (источник, цель): объект, который ссылается на несколько объектов прошлого шага,
      // встречается в них несколько раз; строка узла — одна на id, иначе rows(), count() и агрегаты его удваивали
      // (entityByIds повторы отбрасывает сам, срез asOf() и надгробия withDeleted() — через distinct здесь)
      parts.push(cur ? entityByIds(`select q.id from p${i}a q`) : logPart(`select distinct q.id, q.rev from p${i}a q`));
      if (dead) {
        ctes.push(`p${i}d as (select q.src, q.id, q.rev from ${hopCall(atPh, true)} q)`);
        parts.push(logPart(`select distinct q.id, q.rev from p${i}d q`));
        ctes.push(`p${i} as (select src, id from p${i}a union all select src, id from p${i}d)`);
      } else {
        ctes.push(`p${i} as (select src, id from p${i}a)`);
      }
    }
    ctes.push(`n${i} as (${parts.join(' union all ')})`);
    joins.push(`join p${i} on p${i}.src = h${a}.id join n${i} h${i} on h${i}.id = p${i}.id`);
  }

  // ключи шагов в путях
  // повтор имени — суффикс _2, _3…, свободный среди всех уже выданных ключей: алиас x_2 и второй шаг x не
  // совпадают (x, x_2, x → x, x_2, x_3), иначе узел терялся бы в jsonb_build_object
  const keyed: { key: string; node: number }[] = [];
  const used = new Set<string>();
  steps.forEach((s, i) => {
    if (s.pivotKey !== undefined) return;
    const base = s.aliasKey ?? s.name;
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}_${n}`;
    used.add(key);
    keyed.push({ key, node: i });
  });

  const from = `from n0 h0${joins.length ? ' ' + joins.join(' ') : ''}`;
  const whereOf = (conds: (string | undefined)[]) => {
    const list = conds.filter((c): c is string => !!c);
    return list.length ? ` where ${list.join(' and ')}` : '';
  };
  // Без возвратов к узлам каждая строка узла получена из строк предыдущего, уже отфильтрованного
  // узла, поэтому последний узел — ровно сущности полных путей, и соединять узлы не нужно.
  // Возврат ветвит путь от прежнего узла: тогда сущности последнего шага — через соединение путей.
  const single = tail.length === 0 && !steps.some((st) => st.pivotKey !== undefined);
  const ents = single ? `n${lastNode}` : `(select z0.* from n${lastNode} z0 where z0.id in (select h${lastNode}.id ${from}${whereOf(tail)}))`;
  const leaf = (path: string[]) => leafOf(reg, rowsNode(lastNode), path);
  const mixed = (path: string[], t: LeafType) => leafMixed(reg, rowsNode(lastNode), path, t);
  if (typeof mods.order === 'string' && mods.order.startsWith('data.')) checkField(rowsNode(lastNode), topField(mods.order), `sort('${mods.order}')`, false);
  // sort('') — отказ sortSpec, а не «сортировки нет»
  const sort = mods.order !== undefined ? sortSpec(mods.order, leaf, mixed) : undefined;
  const dir = mods.desc ? ' desc' : '';
  /** Порядок: поле sort, id строки и разделители равных (id прочих узлов пути). */
  const orderBy = (a: string, more: string[] = []) => (sort ? ` order by ${[sort.expr(a), `${a}.id`, ...more].map((x) => `${x}${dir}`).join(', ')}` : '');
  /**
   * «Строго после курсора» в порядке order by: поле sort, id строки и разделители равных из курсора — rev версии
   * (versions()) или id прочих узлов пути (paths()). Без них страница начиналась бы после всех строк с тем же полем
   * и id: терялись бы другие версии объекта и другие пути к тому же узлу. Курсор без rev или path сравнивается по
   * началу порядка (поле sort и id).
   */
  const after = (a: string, ties: (c: Cursor) => { col: string; val: unknown; cast: string }[] = () => []) => {
    // after(null), after(0), after('') — курсор задан, но не курсор: отказ cursorParams, а не первая страница
    if (mods.after === undefined) return undefined;
    if (!sort) throw lerr('query.after_without_sort');
    const c = cursorParams(mods.after, sort!);
    const t = ties(mods.after);
    const lt = mods.desc ? '<' : '>';
    // Поле данных бывает null (или его нет): order by ставит такие строки в конец при возрастании и в
    // начало при убывании, а сравнение строк с null даёт null — одно сравнение их теряло бы, курсор null
    // давал бы пустую страницу. Здесь null — значение после всех прочих (asc) или перед ними (desc); текст
    // один на оба вида курсора (параметр — с явным приведением: он стоит и в is null).
    const v = `${p.push(c.v)}${sort!.nullable ? sort!.pcast || '::text' : sort!.pcast}`;
    const cols = [`${a}.id`, ...t.map((x) => x.col)];
    const vals = [`${p.push(c.id)}::uuid`, ...t.map((x) => `${p.push(x.val)}${x.cast}`)];
    if (!sort!.nullable) return `(${sort!.expr(a)}, ${cols.join(', ')}) ${lt} (${v}, ${vals.join(', ')})`;
    const e = `(${sort!.expr(a)})`;
    const rest = cols.length === 1 ? `${cols[0]} ${lt} ${vals[0]}` : `(${cols.join(', ')}) ${lt} (${vals.join(', ')})`;
    return mods.desc
      ? `((${e}, ${cols.join(', ')}) < (${v}, ${vals.join(', ')}) or (${v} is null and (${e} is not null or ${rest})))`
      : `((${e}, ${cols.join(', ')}) > (${v}, ${vals.join(', ')}) or (${e} is null and (${v} is not null or ${rest})))`;
  };
  // ключи пути — в порядке шагов, узел последнего шага (его строки отдают rows()) — последним: по нему cursorOf(путь)
  // берёт поле и id курсора, по прочим — разделители путей к одному узлу
  const others = keyed.filter((k) => k.node !== lastNode);
  const pathKeys = [...others, ...keyed.filter((k) => k.node === lastNode)].map((k) => k.key);
  const limitOffset = () =>
    (mods.limit !== undefined ? ` limit ${p.push(mods.limit)}::bigint` : '') + (mods.offset !== undefined ? ` offset ${p.push(mods.offset)}::bigint` : '');
  const withClause = `with ${ctes.join(',\n')}\n`;

  let text: string;
  let aggLeaf: LeafType | undefined;
  switch (mode) {
    case 'paths': {
      const obj = keyed.map(({ key, node }) => `${lit(key)}::text, to_jsonb(h${node})`).join(', ');
      const h = `h${lastNode}`;
      const ties = (c: Cursor) => {
        const ids = cursorPath(c, others.map((k) => k.key));
        return ids ? others.map((k, j) => ({ col: `h${k.node}.id`, val: ids[j], cast: '::uuid' })) : [];
      };
      text = `${withClause}select jsonb_build_object(${obj}) as path ${from}${whereOf([...tail, after(h, ties)])}`
        + `${orderBy(h, others.map((k) => `h${k.node}.id`))}${limitOffset()}`;
      break;
    }
    case 'rows':
    case 'ids':
      text = `${withClause}select ${mode === 'rows' ? 'to_jsonb(z) as row' : 'z.id'} from ${ents} z${whereOf([after('z')])}${orderBy('z')}${limitOffset()}`;
      break;
    case 'count':
      text = `${withClause}select count(*)::int as n from ${ents} z`;
      break;
    case 'countPaths':
      text = `${withClause}select count(*)::int as n ${from}${whereOf(tail)}`;
      break;
    case 'versions': {
      // с sort — по полю и направлению (последние версии первыми — sort('at', 'desc'), с limit — в самом запросе);
      // без sort — по id и номеру версии
      const order = sort ? `${sort.expr('v')}${dir}, v.id${dir}, v.rev${dir}` : 'v.id, v.rev';
      // курсор — поле sort, id и номер версии: версии одного объекта с равным полем не теряются
      const cond = whereOf([after('v', (c) => {
        const rev = cursorRev(c);
        return rev === undefined ? [] : [{ col: 'v.rev', val: rev, cast: '::int' }];
      })]);
      text = `${withClause}select to_jsonb(v) as row from (select ${colsOf('l')}, null::int as depth from ${S}.log l `
        + `where l.id in (select z.id from ${ents} z)) v${cond} order by ${order}${limitOffset()}`;
      break;
    }
    case 'agg': {
      if (!agg || typeof agg.field !== 'string' || !agg.field.startsWith('data.')) throw lerr('query.agg_field');
      const path = agg!.field.slice(5).split('.');
      checkField(rowsNode(lastNode), path[0], `${agg!.fn}('${agg!.field}')`, false);
      const acc = accessor(path)('z');
      aggLeaf = leaf(path);
      if (agg!.fn === 'countBy') {
        // limit и offset — группы по убыванию числа (самые частые значения), а не строки
        text = `${withClause}select ${acc} as k, count(*)::int as n from ${ents} z group by 1 order by 2 desc, 1${limitOffset()}`;
      } else {
        const t: LeafType = agg!.fn === 'sum' || agg!.fn === 'avg' ? 'numeric' : aggLeaf;
        // у boolean в PostgreSQL нет min и max; false меньше true: наименьшее — «все ли true», наибольшее — «есть ли true»
        const fn = aggLeaf === 'boolean' && agg!.fn === 'min' ? 'bool_and' : aggLeaf === 'boolean' && agg!.fn === 'max' ? 'bool_or' : agg!.fn;
        // тип поля в семействе разный — значения, которые не приводятся к типу листа, агрегат пропускает (как null)
        text = `${withClause}select ${fn}(${castLeaf(acc, t, aggLeaf === t && mixed(path, t))}) as v from ${ents} z`;
      }
      break;
    }
  }
  return { text: text!.replaceAll(SCHEMA_MARK, S), params: p.list, keys: pathKeys, aggLeaf };
}

/** Строка из to_jsonb(узла): служебные поля в $deleted / $depth, пустые необязательные — без ключа. */
export function toRow(raw: Record<string, unknown>): Row {
  const { depth, agent, reason, ...rest } = raw;
  const row = rest as unknown as Row;
  if (agent != null) row.agent = agent as string;
  if (reason != null) row.reason = reason as string;
  if (row.op === 'delete') row.$deleted = true;
  if (depth != null) row.$depth = depth as number;
  return row;
}
