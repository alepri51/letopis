#!/usr/bin/env node
/**
 * Гонка реестра квартиры под нагрузкой — шаг `registry-race` в prerelease (пакет 5.0; найдено soak 29.12.2026).
 *
 *   node scripts/check-registry-race.mjs   — из собранного lib/dist (prerelease запускает шаг после «lib build»)
 *
 * Эталон (вход → ожидаемое; источник — soak полной проверки 5.0, коммит a94377b: 3 ошибки as:invalid_class; решение
 * владельца 29.12.2026 «Сначала найти причину»):
 *   жильцы 6 квартир входят паролем и выходят (closeAll) в 10 потоках без пауз; в квартире «Нагрузка» класс заводится и
 *   удаляется каждые 100 мс (сигнал классов → перечитать реестры квартир); консьерж в 4 потоках работает от имени
 *   жильцов (db.as(…).member().count()) — RACE_SEC секунд (по умолчанию 60).
 *   → ни одного отказа «класс или роль не найдены» (api.unknown_step_no_classes, invalid_class).
 *   До исправления реестр квартиры читался двумя операторами (ctx_tenant, затем строки Class): выход жильца между ними
 *   давал пустой реестр — 3 отказа за 80 с на этом сценарии; после (один оператор, без строк System — не реестр) — 0
 *   за 100 с. Отказы входа и выхода от гонки самих потоков (no_session, auth_failed, auth_throttled) — не ошибка.
 *   Уборка: demolish() дома.
 *
 * Мастер-ключ — ENTITY_DSN.
 */
import { setup, demolish, connect } from '../dist/index.js';
import { postman, inviteAndAccept } from '../bench/_postman.mjs';

const DSN = process.env.ENTITY_DSN || 'postgres://postgres:test@localhost:15433/letopis';
const SEC = Number(process.env.RACE_SEC ?? 60);
const H = 'race_registry';
const PW = 'Race-2026!pw';
await demolish(DSN, H, { quiet: true });
const { pass } = await setup(DSN, H, { quiet: true });
const svc = await connect(pass, { postman, max: 8 });
const pool = await connect(pass, { max: 4 });
let failed = 0;
try {
  const load = await svc.createTenant('Нагрузка');
  const owner = await inviteAndAccept(pool, await svc.in(load.id), { email: 'o@race.local' }, ['owner'], { password: PW });
  const people = [];
  for (let i = 0; i < 6; i++) {
    const t = await svc.createTenant(`r${i}`);
    const me = await inviteAndAccept(svc, await svc.in(t.id), { email: `u${i}@race.local` }, ['owner'], { password: PW });
    people.push({ tenant: t.id, account: me.account, email: `u${i}@race.local` });
    await me.close();
  }
  const stop = Date.now() + SEC * 1000;
  const live = () => Date.now() < stop;
  const pick = () => people[Math.floor(Math.random() * people.length)];
  const st = { as: 0, logins: 0, churn: 0, lost: 0 };
  let first = '';
  const loops = [];
  for (let k = 0; k < 10; k++) loops.push((async () => {
    while (live()) {
      const p = pick();
      try { const me = await svc.open({ email: p.email, password: PW, ttl: 60 }); await me.closeAll(); st.logins++; } catch { /* гонка потоков входа */ }
    }
  })());
  loops.push((async () => {
    let n = 0;
    while (live()) {
      const name = `Tmp${++n}`;
      try {
        await owner.Class().create({ name, kind: 'hub', fields: { properties: { v: { type: 'integer' } } } }).rows();
        await owner.Class({ name }).delete({ confirm: true, all: true }).rows();
        st.churn++;
      } catch { /* класс снят посреди операции — не предмет проверки */ }
      await new Promise((r) => setTimeout(r, 100));
    }
  })());
  for (let k = 0; k < 4; k++) loops.push((async () => {
    while (live()) {
      const p = pick();
      try {
        const d = await svc.as(p.account, p.tenant);
        await d.member().count();
        st.as++;
      } catch (e) {
        if (e?.code === 'invalid_class') { st.lost++; first ||= `${e.key}: ${e.message}`; } else throw e;
      }
    }
  })());
  await Promise.all(loops);
  await owner.close().catch(() => {});
  console.log(`консьерж от имени жильцов: ${st.as}, входов и выходов: ${st.logins}, смен классов: ${st.churn}, отказов «класс не найден»: ${st.lost}`);
  if (st.lost) { failed = 1; console.error(`✗ реестр квартиры терял классы: ${first}`); }
  else console.log(`ok: реестр квартиры не теряет классы — ${st.as} операций за ${SEC} с`);
} finally {
  await svc.close().catch(() => {});
  await pool.close().catch(() => {});
  await demolish(DSN, H, { quiet: true }).catch(() => {});
}
process.exit(failed);
