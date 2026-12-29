/**
 * Выгрузка квартиры (`letopis export`, задача #84): строки классов приложения в формате, который понимает загрузчик
 * (`letopis load`, `db.load`), — нынешнее состояние или, с `withHistory`, вся история объектов (`$rev`, `$at`, `$op`).
 * Так переносят квартиру в другой дом, в том числе с дома 4.x на 5.x: дом 4.x пакет 5.x не открывает (ревизия движка
 * старше), а выгрузка читает таблицы мастер-ключом напрямую — одной транзакцией только для чтения и одним снимком, ничего
 * не меняя. Ревизии, которые она понимает, — EXPORT_REVISIONS.
 *
 * id объекта в доме зависит от квартиры (v5 от id квартиры, класса и ключа), поэтому прежние id в выгрузку не идут как
 * есть: объект класса без ключа получает `$ext` — свой прежний id (загрузка в новую квартиру выдаст ему новый id, один и
 * тот же для строки и для ссылок на неё), объект класса с ключом узнаётся по значениям ключа. Ссылка на объект —
 * `{ $class, $ext }` или `{ $class, $key: [...] }`; часть ключа, которая сама ссылка, — такой же объект. Не переносятся:
 * владелец строки (аккаунты нового дома другие: владельцем становится квартира), прописки, правила доступа и классы
 * (классы — моделью, `letopis sync`).
 */
import postgres from 'postgres';
import { Registry, type ClassInfo } from './registry.js';
import { ACL_CLASS_NAMES, DDL_REVISION } from './types.js';
import { lerr } from './errors.js';
import { UUID_RE } from './uuid.js';

const SYSTEM_ID = '2eba6d0a-1edd-4bb6-a85a-a703dab49035';
/** Ревизии движка, дома которых выгрузка читает: 12 — letopis 4.x, 13 — 5.x. */
export const EXPORT_REVISIONS: readonly number[] = [12, DDL_REVISION];

export interface ExportOptions {
  /** Квартира: имя (точное совпадение, затем без учёта регистра) или id. */
  tenant: string;
  /** Вся история: каждая версия — строка с `$rev`, `$at`, `$op` (для `load --with-history`). */
  withHistory?: boolean;
  /** Только эти классы (имена); по умолчанию — все классы приложения квартиры и дома. */
  classes?: string[];
}

export interface ExportReport {
  /** Строк выгрузки. */
  rows: number;
  /** Объектов (разных id). */
  objects: number;
  /** Строк по классам. */
  byClass: Record<string, number>;
  /** Ревизия движка дома. */
  revision: number;
}

type Raw = Record<string, unknown>;
type Target = { cls: ClassInfo; data: Raw; links: Raw };

/**
 * Выгрузить квартиру: строки отдаются по одной в `emit`, по порядку объектов (у истории — версии объекта подряд). Ответ —
 * отчёт. Подключение — мастер-ключ (строка подключения администратора PostgreSQL), дом — полное имя схемы (`v2.shop`).
 */
export async function exportTenant(dsn: string, schema: string, opts: ExportOptions, emit: (row: Raw) => void | Promise<void>): Promise<ExportReport> {
  const S = `"${schema.replace(/"/g, '""')}"`;
  const sql = postgres(dsn, { max: 1, onnotice: () => {}, prepare: false });
  try {
    return await sql.begin('isolation level repeatable read read only', async (q) => {
      const [h] = await q.unsafe(`select n.oid is not null as exists,
          coalesce(substring(obj_description(n.oid, 'pg_namespace') from 'ddl_revision=([0-9]+)')::int, 0) as rev
        from (select 1) x left join pg_namespace n on n.nspname = $1`, [schema]);
      if (!h?.exists) throw lerr('model.export_no_house', { schema });
      const revision = Number(h.rev);
      if (!EXPORT_REVISIONS.includes(revision)) throw lerr('model.export_revision', { schema, rev: revision, known: EXPORT_REVISIONS.join(', ') });
      // квартира — как у letopis load: id или имя (точное совпадение, затем без учёта регистра)
      let tenant = opts.tenant;
      if (!UUID_RE.test(tenant)) {
        const [t] = await q.unsafe(`select id from ${S}.entity where class = 'Account' and tenant = $1::uuid and data->>'kind' = 'tenant'
          and lower(data->>'name') = lower($2::text) order by (data->>'name' = $2) desc limit 1`, [SYSTEM_ID, tenant]);
        if (!t) throw lerr('api.tenant_unknown', { tenant });
        tenant = String(t.id);
      }
      const reg = new Registry();
      reg.load(await q.unsafe(`select tenant, rev, data from ${S}.entity where class = 'Class' and tenant in ($1::uuid, $2::uuid)`,
        [tenant, SYSTEM_ID]) as never);
      for (const n of opts.classes ?? []) reg.resolve(n);
      const want = (opts.classes?.length ? opts.classes.map((n) => reg.resolve(n)) : reg.all())
        .filter((c) => !c.abstract && !ACL_CLASS_NAMES.includes(c.name));
      const names = want.map((c) => c.name);
      // цели ссылок: каждый объект квартиры (и удалённый — его последняя версия в журнале): класс, данные и концы — для
      // ключа цели
      const targets = new Map<string, Target>();
      const keep = (r: postgres.Row) => {
        const cls = reg.find(String(r.class));
        if (cls) targets.set(String(r.id), { cls, data: (r.data ?? {}) as Raw, links: (r.links ?? {}) as Raw });
      };
      if (opts.withHistory) {
        for (const r of await q.unsafe(`select distinct on (id) id, class, data, links from ${S}.log
          where tenant = $1::uuid order by id, rev desc`, [tenant])) keep(r);
      }
      for (const r of await q.unsafe(`select id, class, data, links from ${S}.entity where tenant = $1::uuid
        and class <> all($2::text[])`, [tenant, ACL_CLASS_NAMES as unknown as string[]])) keep(r);

      const refOf = (id: string, seen: Set<string> = new Set()): unknown => {
        const t = targets.get(id);
        // цель вне квартиры (строка System, аккаунт) — id как есть: в новом доме загрузчик найдёт её, только если id тот же
        if (!t || seen.has(id)) return id;
        if (!t.cls.key.length) return { $class: t.cls.name, $ext: id };
        seen.add(id);
        return {
          $class: t.cls.name,
          $key: t.cls.key.map((k) => (t.cls.ends[k] ? refOf(String(t.links[k]), seen) : String(t.data[k] ?? ''))),
        };
      };
      const linksOf = (cls: ClassInfo, links: Raw): Raw => {
        const out: Raw = {};
        for (const [role, v] of Object.entries(links ?? {})) {
          if (!cls.ends[role]) continue;
          out[role] = Array.isArray(v) ? v.map((x) => refOf(String(x))) : v == null ? v : refOf(String(v));
        }
        return out;
      };
      const rowOf = (cls: ClassInfo, id: string, r: postgres.Row): Raw => {
        const row: Raw = { $class: cls.name, ...((r.data ?? {}) as Raw), ...linksOf(cls, (r.links ?? {}) as Raw) };
        if (!cls.key.length) row.$ext = id;
        const tags = r.tags as string[] | null;
        if (tags?.length) row.$tags = tags;
        if (typeof r.reason === 'string' && r.reason !== '') row.$reason = r.reason;
        if (typeof r.agent === 'string' && r.agent !== '') row.$agent = r.agent;
        return row;
      };

      const report: ExportReport = { rows: 0, objects: 0, byClass: {}, revision };
      const put = async (cls: ClassInfo, row: Raw) => {
        report.rows++;
        report.byClass[cls.name] = (report.byClass[cls.name] ?? 0) + 1;
        await emit(row);
      };
      const at = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
      // курсором по 1000 строк: квартира целиком в память не читается
      if (opts.withHistory) {
        const logged = want.filter((c) => c.history);
        let prev: string | null = null;
        let n = 0;
        await q.unsafe(`select id, class, data, links, tags, at, agent, op, reason from ${S}.log
          where tenant = $1::uuid and class = any($2::text[]) order by id, rev`, [tenant, logged.map((c) => c.name)])
          .cursor(1000, async (rows) => {
            for (const r of rows) {
              const id = String(r.id);
              if (id !== prev) {
                prev = id;
                n = 0;
                report.objects++;
              }
              const cls = reg.find(String(r.class))!;
              // номера версий — подряд с 1: загрузчик истории требует их так, даже если начало журнала убрано
              await put(cls, { ...rowOf(cls, id, r), $rev: ++n, $at: at(r.at), $op: String(r.op) });
            }
          });
        // классы без журнала (history: false) — нынешнее состояние одной версией
        const plain = want.filter((c) => !c.history).map((c) => c.name);
        if (plain.length) {
          await q.unsafe(`select id, class, data, links, tags, at, agent, op, reason from ${S}.entity
            where tenant = $1::uuid and class = any($2::text[]) order by id`, [tenant, plain]).cursor(1000, async (rows) => {
            for (const r of rows) {
              const cls = reg.find(String(r.class))!;
              report.objects++;
              await put(cls, { ...rowOf(cls, String(r.id), r), $rev: 1, $at: at(r.at), $op: 'create' });
            }
          });
        }
      } else {
        await q.unsafe(`select id, class, data, links, tags, agent, reason from ${S}.entity
          where tenant = $1::uuid and class = any($2::text[]) order by class, id`, [tenant, names]).cursor(1000, async (rows) => {
          for (const r of rows) {
            const cls = reg.find(String(r.class))!;
            report.objects++;
            await put(cls, rowOf(cls, String(r.id), r));
          }
        });
      }
      return report;
    });
  } finally {
    await sql.end({ timeout: 5 });
  }
}
