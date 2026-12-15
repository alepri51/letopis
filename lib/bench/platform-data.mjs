/**
 * Данные замера реестра объектов недвижимости (задача #29, lib/bench/platform.mjs): классы Lot, Building, Parcel,
 * Complex, Toponym, Address и строки загрузчика в режиме истории ($rev, $at, $op). Генератор детерминированный
 * (mulberry32), масштаб — число лотов L: строений L/6, участков столько же, адресов около 0,3·L, топонимов L/30, ЖК —
 * один большой (12 500 лотов: критерий 2 — 10 тыс. строк со статусом active), четыре средних по 5 000 лотов
 * (критерий 3а) и малые по 60 лотов. История лота: у 90 % — от 5 до 15 версий (в среднем 10), у 10 % — 100 версий;
 * у 5 % лотов — «исчез из прайса и вернулся»: версия удаления ($op delete) и следом версия восстановления ($op restore).
 */
import { v5Id } from '../src/uuid.ts';

const DAY = 24 * 3600e3;
/** История — год: от BASE до END. */
export const BASE = Date.parse('2025-12-01T00:00:00Z');
export const END = Date.parse('2026-12-01T00:00:00Z');

export const BIG_LOTS = 12500;
export const MID_LOTS = 5000;
export const MID_COUNT = 4;
export const SMALL_LOTS = 60;
export const LOTS_PER_BUILDING = 6;

const STATUS = ['active', 'reserved', 'sold'];

/** Описания классов — строки Class квартиры (как CLASSES в _core.mjs); история включена (по умолчанию). */
export const PLATFORM_CLASSES = [
  { name: 'Toponym', kind: 'hub', key: ['name'],
    fields: { properties: { name: { type: 'string' } }, required: ['name'] } },
  { name: 'Complex', kind: 'hub', key: ['Toponym', 'name'],
    fields: { properties: { name: { type: 'string' } }, required: ['name'] },
    ends: { Toponym: { class: 'Toponym', required: true } } },
  { name: 'Parcel', kind: 'hub', key: ['cadastral'],
    fields: { properties: { cadastral: { type: 'string' } }, required: ['cadastral'] },
    ends: { Toponym: { class: 'Toponym', required: true } } },
  { name: 'Address', kind: 'hub', key: ['text'],
    fields: { properties: { text: { type: 'string' } }, required: ['text'] },
    ends: { Toponym: { class: 'Toponym', required: true } } },
  { name: 'Building', kind: 'hub', key: ['Complex', 'name'],
    fields: { properties: { name: { type: 'string' } }, required: ['name'] },
    ends: { Parcel: { class: 'Parcel', required: true }, Complex: { class: 'Complex', required: true } } },
  { name: 'Lot', kind: 'hub', key: ['Building', 'number'],
    fields: {
      properties: {
        number: { type: 'string' },
        price: { type: 'integer', minimum: 0 },
        area: { type: 'number', minimum: 0 },
        rooms: { type: 'integer', minimum: 0, maximum: 10 },
        status: { type: 'string', enum: [...STATUS] },
      },
      required: ['number', 'price', 'area', 'rooms', 'status'],
    },
    ends: { Building: { class: 'Building', required: true }, Address: { class: 'Address', required: true } } },
];

function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ADJ = ['Северный', 'Южный', 'Зелёный', 'Солнечный', 'Речной', 'Лесной', 'Новый', 'Светлый', 'Тихий', 'Озёрный', 'Кленовый', 'Берёзовый'];
const NOUN = ['квартал', 'парк', 'берег', 'сад', 'город', 'остров', 'бульвар', 'двор', 'мыс', 'луг', 'холм', 'простор'];
const CITY = ['Заречье', 'Ольховка', 'Сосново', 'Каменка', 'Липецкое', 'Дубки', 'Ясенево', 'Ручьи', 'Горки', 'Бор'];
const STREET = ['Центральная', 'Садовая', 'Лесная', 'Школьная', 'Молодёжная', 'Полевая', 'Набережная', 'Солнечная', 'Мира', 'Победы', 'Луговая', 'Заводская'];

const iso = (ms) => new Date(ms).toISOString();

/**
 * Мир реестра: строки справочных классов (по одной версии) и план лотов. lotChunks(size) отдаёт строки версий лотов
 * порциями по size лотов, ids — id для выборок замера.
 */
export function makeWorld(L, tenant, { big = BIG_LOTS, mid = MID_LOTS } = {}) {
  const rnd = mulberry32(2026);
  const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const T = Math.max(50, Math.round(L / 30));
  const base = [];
  const at0 = iso(BASE - 30 * DAY);
  const row = (cls, data, links = {}) => ({ $class: cls, $rev: 1, $at: at0, ...data, ...links });

  const toponyms = [];
  for (let k = 0; k < T; k++) {
    const name = `г. ${CITY[k % CITY.length]}-${k}`;
    const id = v5Id(tenant, 'Toponym', [name]);
    toponyms.push({ id, name });
    base.push(row('Toponym', { name }));
  }

  // ЖК: размеры в лотах
  const sizes = [big, ...Array(MID_COUNT).fill(mid)];
  let rest = L - sizes.reduce((s, x) => s + x, 0);
  if (rest < 0) throw new Error(`лотов ${L} меньше, чем в большом и средних ЖК (${L - rest})`);
  while (rest > 0) {
    const n = Math.min(SMALL_LOTS, rest);
    sizes.push(n);
    rest -= n;
  }
  const complexes = [];
  const buildings = [];
  const addresses = [];
  let parcelNo = 0;
  sizes.forEach((nLots, c) => {
    const top = toponyms[ri(0, T - 1)];
    const name = `ЖК «${ADJ[ri(0, ADJ.length - 1)]} ${NOUN[ri(0, NOUN.length - 1)]}» ${c}`;
    const cid = v5Id(tenant, 'Complex', [top.id, name]);
    const cx = { id: cid, name, lots: nLots, kind: c === 0 ? 'big' : c <= MID_COUNT ? 'mid' : 'small', first: buildings.length, buildings: 0 };
    complexes.push(cx);
    base.push(row('Complex', { name }, { Toponym: top.id }));
    const nb = Math.max(1, Math.round(nLots / LOTS_PER_BUILDING));
    cx.buildings = nb;
    for (let b = 0; b < nb; b++) {
      const k = parcelNo++;
      const cadastral = `77:${String(k % 100).padStart(2, '0')}:${String(Math.floor(k / 100)).padStart(7, '0')}:${ri(10, 9999)}`;
      const pid = v5Id(tenant, 'Parcel', [cadastral]);
      base.push(row('Parcel', { cadastral }, { Toponym: top.id }));
      const bname = `Корпус ${b + 1}`;
      const bid = v5Id(tenant, 'Building', [cid, bname]);
      base.push(row('Building', { name: bname }, { Parcel: pid, Complex: cid }));
      const addr = [];
      const na = rnd() < 0.8 ? 2 : 1;
      for (let a = 0; a < na; a++) {
        const text = `${top.name}, ул. ${STREET[ri(0, STREET.length - 1)]}, д. ${k + 1}${a ? ` к${a + 1}` : ''}`;
        const aid = v5Id(tenant, 'Address', [text]);
        base.push(row('Address', { text }, { Toponym: top.id }));
        addr.push(aid);
        addresses.push({ id: aid, text });
      }
      buildings.push({ id: bid, complex: c, addr, lots: 0 });
    }
  });

  // лоты: строение — по порядку внутри ЖК (около 6 лотов на строение)
  const lotPlan = [];
  for (const cx of complexes) {
    for (let i = 0; i < cx.lots; i++) {
      const b = cx.first + Math.floor((i * cx.buildings) / cx.lots);
      lotPlan.push(b);
    }
  }
  /** id лотов и их вид истории: 0 — обычная, 1 — 100 версий, 2 — исчез и вернулся. */
  const lots = new Array(L);
  const kinds = new Uint8Array(L);
  const versionsOf = new Uint16Array(L);
  for (let i = 0; i < L; i++) {
    const r = rnd();
    kinds[i] = r < 0.10 ? 1 : r < 0.15 ? 2 : 0;
    versionsOf[i] = kinds[i] === 1 ? 100 : ri(5, 15);
  }

  /** Строки версий лотов [from, to) — детерминированно от номера лота (свой генератор на лот). */
  function lotRows(from, to) {
    const out = [];
    for (let i = from; i < to; i++) {
      const g = mulberry32(100003 * (i + 1));
      const bi = lotPlan[i];
      const b = buildings[bi];
      const number = String(++b.lots);
      if (!lots[i]) lots[i] = v5Id(tenant, 'Lot', [b.id, number]);
      const area = Math.round((20 + g() * 130) * 10) / 10;
      const rooms = Math.min(5, Math.floor(area / 25));
      let price = Math.round((area * (150000 + g() * 250000)) / 1000) * 1000;
      const fin = g();
      const finalStatus = fin < 0.85 ? 'active' : fin < 0.95 ? 'sold' : 'reserved';
      const n = versionsOf[i];
      const start = BASE + g() * 30 * DAY;
      const times = [];
      for (let k = 0; k < n; k++) times.push(k === 0 ? start : start + g() * (END - start));
      times.sort((x, y) => x - y); // первая версия — в начале истории: лот в прайсе с первого месяца
      for (let k = 1; k < n; k++) if (times[k] <= times[k - 1]) times[k] = times[k - 1] + 1000;
      const gone = kinds[i] === 2 ? 2 + Math.floor(g() * (n - 4)) : -1; // версия удаления; следующая — возврат
      const links = { Building: b.id, Address: b.addr[i % b.addr.length] };
      for (let k = 0; k < n; k++) {
        let status = 'active';
        if (k === n - 1) status = finalStatus;
        else if (finalStatus === 'sold' && k === n - 2) status = 'reserved';
        if (k > 0 && k !== gone && k !== gone + 1) price = Math.max(100000, Math.round((price * (0.97 + g() * 0.06)) / 1000) * 1000);
        /** @type {Record<string, any>} */
        const r = { $class: 'Lot', $rev: k + 1, $at: iso(times[k]), number, price, area, rooms, status, ...links };
        if (k === gone) r.$op = 'delete';
        else if (k === gone + 1) r.$op = 'restore';
        out.push(r);
      }
    }
    return out;
  }

  function* lotChunks(size) {
    for (const b of buildings) b.lots = 0;
    for (let i = 0; i < L; i += size) yield lotRows(i, Math.min(L, i + size));
  }

  const versionsTotal = versionsOf.reduce((s, x) => s + x, 0);
  return {
    base,
    lotChunks,
    lots,
    kinds,
    versionsOf,
    complexes,
    buildings,
    addresses,
    toponyms,
    counts: {
      lots: L, buildings: buildings.length, parcels: buildings.length, addresses: addresses.length, toponyms: T,
      complexes: complexes.length, entities: L + 2 * buildings.length + addresses.length + T + complexes.length,
      lotVersions: versionsTotal, longLots: kinds.filter((k) => k === 1).length, delistedLots: kinds.filter((k) => k === 2).length,
      // концы: у лота 2, у строения 2, у участка, ЖК и адреса по 1
      links: 2 * L + 2 * buildings.length + buildings.length + complexes.length + addresses.length,
    },
  };
}
