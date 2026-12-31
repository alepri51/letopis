/**
 * Условия потребителя «до прода» для замера platform.mjs (задача #29, комментарий 16.12.2026): 5 квартир, 50
 * пользователей с правилами по строкам, 3·10⁶ связей. Подготовка идёт на доме m_platform после заливки (или на
 * оставленном доме, PLATFORM_REUSE=1), до шагов замера; повторный запуск доливает только недостающее.
 *
 *   PLATFORM_TENANTS=5        ещё 4 квартиры platform-2 … platform-5 со своим миром по PLATFORM_TENANT_LOTS лотов
 *                             (100 000; история — как у основной квартиры, обычным загрузчиком withHistory: первая
 *                             заливка возможна только в пустую схему). Шаги замера идут в основной квартире, остальные
 *                             дают объём таблицы и RLS «чужих» строк.
 *   PLATFORM_ACL=1            49 жильцов основной квартиры с ролью agent (вместе с owner — 50 пользователей). Права
 *                             agent — по строкам: справочные классы целиком, лоты — тремя разрешениями с условием по
 *                             status (active, reserved, sold) и запретом с условием rooms = 9 (таких лотов нет). Видимые
 *                             строки те же, что у owner, поэтому числа сравнимы с прогоном от owner, а база проверяет
 *                             условие правила на каждой строке. Чтения шагов 1–4, 7–10 и 15 читателей шага 6 — от agent.
 *   PLATFORM_LINKS=3000000    довести число связей основной квартиры (концы в links всех её строк) до этого числа:
 *                             классы Agency (агентство, конец Toponym) и Listing (объявление: концы Lot и Agency) —
 *                             у лота одно-два объявления. Шаг 10 меряет переходы по ним.
 */
import { load } from '../src/load.ts';
import { makeWorld } from './platform-data.mjs';
import { inviteAndAccept } from './_core.mjs';

export const EXTRA = {
  tenants: Number(process.env.PLATFORM_TENANTS ?? 1),
  tenantLots: Number(process.env.PLATFORM_TENANT_LOTS ?? 100000),
  acl: process.env.PLATFORM_ACL === '1',
  links: Number(process.env.PLATFORM_LINKS ?? 0),
};
export const ACL_USERS = 49;
export const AGENCIES = 1000;

export const EXTRA_CLASSES = [
  { name: 'Agency', kind: 'hub', key: ['name'],
    fields: { properties: { name: { type: 'string' } }, required: ['name'] },
    ends: { Toponym: { class: 'Toponym', required: true } } },
  { name: 'Listing', kind: 'hub', key: ['Lot', 'Agency'],
    fields: { properties: { kind: { type: 'string' } }, required: ['kind'] },
    ends: { Lot: { class: 'Lot', required: true }, Agency: { class: 'Agency', required: true } } },
];

/** Вставить строки Class от жильца-owner (как PLATFORM_CLASSES в platform.mjs); уже есть — пропустить. */
async function addClasses(app, S, token, tenant, classes) {
  await app.begin(async (tx) => {
    await tx`select set_config('letopis.token', ${token}, true)`;
    for (const c of classes) {
      const [e] = await tx.unsafe(`select 1 from ${S}.entity where class = 'Class' and tenant = $1 and data->>'name' = $2`, [tenant, c.name]);
      if (!e) await tx.unsafe(`insert into ${S}.entity (class, data) values ('Class', $1::jsonb)`, [c]);
    }
  });
}

/** Число связей квартиры: концы в links всех её строк (кроме системных классов). */
export async function linkCount(sql, S, tenant) {
  const [r] = await sql.unsafe(`select coalesce(sum((select count(*) from jsonb_object_keys(links))), 0)::bigint as n
    from ${S}.entity where tenant = $1 and class not in ('Class', 'Account', 'member', 'rule', 'Resource')`, [tenant]);
  return Number(r.n);
}

/**
 * Подготовка. Возвращает корни для шагов (me, readers — от agent при PLATFORM_ACL) и сводку для итога.
 * ctx: { sql, app, house, db, S, SCHEMA, tenant, owner, me, readers, ids, PASSWORD, PLATFORM_CLASSES, log, round, now }
 */
export async function prepareExtra(ctx) {
  const { sql, app, house, S, SCHEMA, tenant, owner, ids, PASSWORD, PLATFORM_CLASSES, log, round, now } = ctx;
  const out = { tenants: EXTRA.tenants, tenantLots: EXTRA.tenantLots, acl: EXTRA.acl, linksTarget: EXTRA.links || null };
  let { me, readers, db } = ctx;

  // 1. квартиры
  if (EXTRA.tenants > 1) {
    const t0 = now();
    const have = await house.tenants();
    out.tenantRows = [];
    for (let k = 2; k <= EXTRA.tenants; k++) {
      const name = `platform-${k}`;
      let t = have.find((x) => x.name === name);
      const email = `owner@${name}.bench`;
      let own;
      if (!t) {
        t = await house.createTenant(name);
        own = await inviteAndAccept(house, await house.in(t.id), { email }, ['owner'], { password: PASSWORD });
        await addClasses(app, S, own.token, t.id, PLATFORM_CLASSES);
      }
      const [c] = await sql.unsafe(`select count(*)::int as n from ${S}.entity where class = 'Lot' and tenant = $1`, [t.id]);
      if (c.n === 0) {
        const w = makeWorld(EXTRA.tenantLots, t.id);
        const env = { sql, schema: SCHEMA, tenant: null, admin: true, ownerRole: 'letopis_owner' };
        let rows = (await load(env, w.base, { tenant: t.id, withHistory: true, agent: 'импорт: справочники' })).rows;
        for (const chunk of w.lotChunks(5000)) rows += (await load(env, chunk, { tenant: t.id, withHistory: true, agent: 'импорт: история прайсов' })).rows;
        log(`квартира ${name}: ${rows} строк`);
        out.tenantRows.push({ name, rows });
      } else out.tenantRows.push({ name, lots: c.n, reused: true });
    }
    await sql.unsafe(`analyze ${S}.entity; analyze ${S}.log`);
    out.tenantsMs = round(now() - t0);
    log('квартиры', JSON.stringify(out.tenantRows));
  }

  // 2. связи
  if (EXTRA.links) {
    const t0 = now();
    await addClasses(app, S, owner.token, tenant, EXTRA_CLASSES);
    const before = await linkCount(sql, S, tenant);
    out.linksBefore = before;
    const env = { sql, schema: SCHEMA, tenant, admin: true, ownerRole: 'letopis_owner' };
    const [ag] = await sql.unsafe(`select count(*)::int as n from ${S}.entity where class = 'Agency' and tenant = $1`, [tenant]);
    if (ag.n < AGENCIES) {
      const tops = await sql.unsafe(`select id from ${S}.entity where class = 'Toponym' and tenant = $1 order by id limit 100`, [tenant]);
      const rows = Array.from({ length: AGENCIES }, (_, k) => ({ $class: 'Agency', name: `Агентство ${k}`, Toponym: tops[k % tops.length].id }));
      await load(env, rows, { tenant, existing: 'skip', agent: 'импорт: агентства' });
    }
    const agencies = (await sql.unsafe(`select id from ${S}.entity where class = 'Agency' and tenant = $1 order by data->>'name'`, [tenant])).map((r) => r.id);
    const [li] = await sql.unsafe(`select count(*)::int as n from ${S}.entity where class = 'Listing' and tenant = $1`, [tenant]);
    const now0 = await linkCount(sql, S, tenant);
    // объявление — 2 связи; i-е объявление: лот ids[i % L], агентство (⌊i/L⌋ + 7i) mod 1000 — у одного лота разные
    const need = Math.max(0, Math.ceil((EXTRA.links - now0) / 2));
    const from = li.n;
    const L = ids.length;
    for (let i = from; i < from + need; i += 20000) {
      const rows = [];
      for (let j = i; j < Math.min(from + need, i + 20000); j++) {
        rows.push({ $class: 'Listing', kind: j % 3 ? 'sale' : 'rent', Lot: ids[j % L], Agency: agencies[(Math.floor(j / L) + 7 * j) % agencies.length] });
      }
      await load(env, rows, { tenant, existing: 'skip', agent: 'импорт: объявления' });
      if (((i - from) / 20000) % 10 === 0) log(`объявления: ${i - from + rows.length} из ${need}`);
    }
    await sql.unsafe(`analyze ${S}.entity`);
    out.linksAfter = await linkCount(sql, S, tenant);
    out.listings = from + need;
    out.agencies = agencies;
    out.linksMs = round(now() - t0);
    log('связи', JSON.stringify({ before, after: out.linksAfter, listings: out.listings }));
    // классы Agency и Listing появились после подключения: реестр консьержа берётся при connect — новое подключение
    db = await ctx.freshDb();
    me = await db.resume(owner.token);
  }

  // 3. жильцы с правилами по строкам
  if (EXTRA.acl) {
    const t0 = now();
    const read = ['Toponym', 'Complex', 'Parcel', 'Address', 'Building', ...(EXTRA.links ? ['Agency', 'Listing'] : [])];
    const lots = ['active', 'reserved', 'sold'].map((status) => ({ class: 'Lot', data: { status } }));
    await me.acl.grant({ role: 'agent', read: [...read, ...lots] });
    await me.acl.deny({ role: 'agent', read: { class: 'Lot', data: { rooms: 9 } }, weight: 60 });
    const lobby = await house.in(tenant);
    const tokens = [];
    for (let k = 0; k < ACL_USERS; k++) {
      const email = `agent${k}@${tenant}.bench`;
      const password = `${PASSWORD}-a${k}`;
      let s;
      try {
        s = await house.open({ email, password, tenant });
      } catch {
        s = await inviteAndAccept(house, lobby, { email }, ['agent'], { password });
      }
      tokens.push(s.token);
    }
    const agents = await Promise.all(tokens.map((tk) => db.resume(tk)));
    const check = await agents[0].acl.checkData('Lot', 'READ');
    out.aclUsers = 1 + ACL_USERS;
    out.aclCandidates = check.candidates.map((c) => ({ permission: c.permission, score: c.score, filter: c.filter ?? null }));
    // видимость: agent видит те же лоты, что owner
    const [a] = await agents[0].Lot(ids[0]).rows();
    if (!a) throw new Error('PLATFORM_ACL: agent не видит лот — правила не дают чтения');
    out.aclMs = round(now() - t0);
    log('жильцы agent', JSON.stringify({ users: out.aclUsers, candidates: out.aclCandidates.length }));
    me = agents[0];
    readers = agents.slice(0, readers.length);
  }
  return { me, readers, out };
}
