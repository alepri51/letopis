#!/usr/bin/env node
// Сторож карты atlas: каким строкам карточки больше нельзя верить и каких новых файлов нет на карте.
// Только читает git: файлы, карту и историю не меняет. Зависимостей нет — нужны Node 20+ и git.
// Единственное исключение из принципа P7 «ноль тулчейна» (atlas-method.md, §9a; решение владельца 27.12.2026).
// В проекте лежит копией: docs/atlas/atlas-stale.mjs, рядом с трассами — git хранит её вместе с картой (кладут atlas-init и atlas-sync).
//
//   node docs/atlas/atlas-stale.mjs [--repo папка] [--to коммит] [--before коммит | --from коммит] [--since коммит] [--card M-ID] [--all] [--json] [--fail] [--full]
//
//   --to      на каком коммите проверять; без него код — HEAD, а карта — с диска (правки карты ещё не закоммичены)
//   --since   показать только то, что устарело после этого коммита (для запуска после слияния)
//   --card    проверить одну карточку (так агент спрашивает перед чтением карточки)
//   --all     показать и карточки, с которыми всё в порядке
//   --json    вывод для программ
//   --fail    код выхода 1, если есть что проверять (2 — ошибка запуска)
//   --before  отметку synced каждой карточки взять из карты на этом коммите (atlas-sync 8a: проверка сверки, когда
//             отметки уже сдвинуты на HEAD; иначе сравнивать нечего); новая карточка — от самой старой отметки той карты
//   --from    одна база для всех карточек вместо их synced
//   --full    вдобавок «функция изменилась» и «появилось новое» (шумно: верна примерно треть на «Летописи»,
//             половина на AI.UI) — черновой список для atlas-sync
//
// Неверный запуск (не репозиторий, нет карты, нет такой карточки или коммита, неизвестный ключ, пустое значение,
// --from на саму проверяемую версию) — текст ошибки и код 2, а не «0 находок».
// Новые файлы вне карты — на любом языке; объявления функций распознаются в JS/TS/Vue и SQL, в остальных языках
// для ссылки «файл:имя» проверяется только, осталось ли имя в файле.
//
// По умолчанию — только надёжное: из карточки пропали файл, функция или имя, функция ушла в файл вне карточки.
// Молчание сторожа не значит, что карточка свежая: устаревшее описание смысла он не видит.
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { realpathSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const CARDS = '.claude/rules/atlas/';
const TRACES = 'docs/atlas/';

// ---------------------------------------------------------------- git

export function openRepo(dir) {
  const run = (args, input) => {
    const r = spawnSync('git', ['-C', dir, '-c', 'core.quotepath=off', ...args], { input, maxBuffer: 1 << 30 });
    if (r.error) throw r.error;
    return r;
  };
  const git = (...args) => {
    const r = run(args);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.toString().trim()}`);
    return r.stdout.toString();
  };
  const trees = new Map(); // коммит → { путь → отпечаток файла }
  const texts = new Map(); // отпечаток → текст: неизменившийся файл читается один раз
  const diffs = new Map();
  const id = (rev, path) => repo.tree(rev).get(path);
  const repo = {
    git,
    ok: (...args) => run(args).status === 0,
    tree(rev) {
      if (!trees.has(rev)) {
        const m = new Map();
        for (const l of git('ls-tree', '-r', '-z', rev).split('\0')) {
          const at = l.indexOf('\t');
          const [, type, oid] = l.slice(0, at).split(' ');
          if (type === 'blob') m.set(l.slice(at + 1), oid);
        }
        trees.set(rev, m);
      }
      return trees.get(rev);
    },
    /** Прочитать сразу много файлов одним запуском git. */
    load(rev, paths) {
      const need = [...new Set(paths.map((p) => id(rev, p)).filter((o) => o && !texts.has(o)))];
      if (!need.length) return;
      const out = run(['cat-file', '--batch'], need.join('\n') + '\n').stdout;
      let at = 0;
      for (const o of need) {
        const eol = out.indexOf(10, at);
        const size = Number(out.toString('utf8', at, eol).split(' ')[2]);
        const body = out.subarray(eol + 1, eol + 1 + size);
        texts.set(o, body.includes(0) ? '' : body.toString('utf8').replace(/\r\n/g, '\n')); // двоичный файл — пусто
        at = eol + size + 2;
      }
    },
    text(rev, path) {
      const o = id(rev, path);
      if (!o) return null;
      if (!texts.has(o)) this.load(rev, [path]);
      return texts.get(o);
    },
    /** Какие файлы появились, исчезли, переехали и изменились между двумя коммитами. */
    diff(from, to) {
      const key = `${from}..${to}`;
      if (!diffs.has(key)) {
        const z = git('diff', '--name-status', '-z', '-M', from, to).split('\0');
        const out = [];
        for (let i = 0; z[i]; ) {
          const s = z[i][0];
          const two = s === 'R' || s === 'C';
          out.push({ status: s, old: z[i + 1], path: z[i + (two ? 2 : 1)] });
          i += two ? 3 : 2;
        }
        diffs.set(key, out);
      }
      return diffs.get(key);
    },
  };
  return repo;
}

// ---------------------------------------------------------------- шаблоны paths: как у .gitignore (atlas-method §7)

const expand = (g) => {
  const m = /\{([^{}]*)\}/.exec(g);
  return m ? m[1].split(',').flatMap((x) => expand(g.slice(0, m.index) + x.trim() + g.slice(m.index + m[0].length))) : [g];
};

function globRe(glob) {
  const rooted = glob.replace(/\/$/, '').includes('/');
  const s = glob.replace(/^\//, '').replace(/\/$/, '');
  let re = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const close = c === '[' ? s.indexOf(']', i + 1) : -1;
    if (s.startsWith('**/', i)) { re += '(?:.*/)?'; i += 2; }
    else if (s.startsWith('**', i)) { re += '.*'; i += 1; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (close > 0) { re += `[${s.slice(i + 1, close).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`; i = close; }
    else re += c.replace(/[.+^$()|\\[\]{}]/g, '\\$&');
  }
  return new RegExp(`^${rooted ? '' : '(?:.*/)?'}${re}(?:/.*)?$`);
}

export const matcher = (globs) => {
  const res = globs.flatMap(expand).map(globRe);
  return (path) => res.some((r) => r.test(path));
};

// ---------------------------------------------------------------- где в файле объявлена функция и где её конец

const esc = (s) => s.replace(/[$.*+?^{}()|[\]\\/]/g, '\\$&');
const kind = (path) => /\.(sql|ddl)$/i.test(path) ? 'sql'
  : /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte)$/i.test(path) ? 'js'
  : /\.(ya?ml)$/i.test(path) ? 'yaml'
  : /\.json$/i.test(path) ? 'json' : 'other';

const indentOf = (l) => /^[ \t]*/.exec(l)[0].length;
const ticks = (l) => (/^\s*(\/\/|\*|\/\*)/.test(l) ? 0 : (l.replace(/\\`/g, '').match(/`/g) ?? []).length);

/** Последняя строка блока, начатого на строке i: всё, что глубже по отступу, и закрывающие скобки на том же отступе. */
function blockEnd(lines, i) {
  const base = indentOf(lines[i]);
  let open = ticks(lines[i]) % 2 === 1; // внутри многострочной строки `…` отступ ничего не значит
  let end = i;
  for (let k = i + 1; k < lines.length; k++) {
    const l = lines[k];
    if (!open) {
      if (!l.trim()) continue;
      const d = indentOf(l);
      if (!(d > base || (d === base && /^\s*[)\]}>]/.test(l)))) break;
    }
    end = k;
    if (ticks(l) % 2 === 1) open = !open;
  }
  return end;
}

/** Конец оператора SQL: точка с запятой вне строк, комментариев и тела $$…$$. */
function sqlEnd(text, from) {
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "'") { i = text.indexOf("'", i + 1); if (i < 0) return text.length; }
    else if (c === '-' && text[i + 1] === '-') { i = text.indexOf('\n', i); if (i < 0) return text.length; }
    else if (c === '/' && text[i + 1] === '*') { i = text.indexOf('*/', i); if (i < 0) return text.length; i++; }
    else if (c === '$') {
      const m = /^\$\w*\$/.exec(text.slice(i, i + 64));
      if (m) { i = text.indexOf(m[0], i + m[0].length); if (i < 0) return text.length; i += m[0].length - 1; }
    } else if (c === ';') return i + 1;
  }
  return text.length;
}

/** Все тела символа name в файле: { from, to } — номера строк с единицы. loose — искать и свойства `name: …`. */
export function bodies(path, text, name, loose = false) {
  const k = kind(path);
  const n = esc(name);
  const out = [];
  if (k === 'sql') {
    const re = new RegExp(`^[ \\t]*create\\s+(?:or\\s+replace\\s+)?(?:(?:unique|unlogged|temp|temporary|materialized|constraint|event)\\s+)*`
      + `(?:function|procedure|view|table|trigger|policy|type|index|domain|schema|aggregate|sequence|role)\\s+(?:concurrently\\s+)?(?:if\\s+not\\s+exists\\s+)?`
      + `(?:[\\w@"]+\\.)*"?${n}"?(?![\\w])`, 'gim');
    for (const m of text.matchAll(re)) {
      const end = sqlEnd(text, m.index + m[0].length);
      out.push({ from: text.slice(0, m.index).split('\n').length, to: text.slice(0, end).split('\n').length });
    }
    return out;
  }
  const lines = text.split('\n');
  const decl = k === 'js' ? [
    new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:declare\\s+)?(?:abstract\\s+)?(?:async\\s+)?(?:function\\s*\\*?|class|interface|type|enum|namespace)\\s*(?<=[\\s*])${n}(?![\\w$])`),
    new RegExp(`^(?:export\\s+)?(?:declare\\s+)?(?:const|let|var)\\s+${n}(?![\\w$])`),
    new RegExp(`^\\s+(?:const|let|var)\\s+${n}\\s*(?::[^=]+)?=\\s*(?:async\\s*)?(?:function|\\(|[\\w$]+\\s*=>)`),
  ] : k === 'yaml' ? [new RegExp(`^\\s*(?:-\\s+)?["']?${n}["']?\\s*:`)]
    : k === 'json' ? [new RegExp(`^\\s*"${n}"\\s*:`)] : [];
  const method = k === 'js' ? new RegExp(`^\\s+(?:(?:public|private|protected|static|async|get|set|override)\\s+)*[#*]?${n}\\s*(?:<[^(]*>)?\\(`) : null;
  const prop = k === 'js' && loose ? new RegExp(`^\\s*(?:(?:public|private|protected|static|readonly|override)\\s+)*["']?${n}["']?\\s*[?!]?\\s*[:=](?!=)`) : null;
  const props = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.includes(name)) continue;
    if (decl.some((r) => r.test(l))) out.push({ from: i + 1, to: blockEnd(lines, i) + 1 });
    else if (method?.test(l)) {
      // метод отличается от вызова тем, что его блок закрывает одиночная «}»
      const e = blockEnd(lines, i);
      const last = lines[e].trim();
      if (e > i ? /^\}[,;]?$/.test(last) : /\{.*\}[,;]?$/.test(last)) out.push({ from: i + 1, to: e + 1 });
    } else if (prop?.test(l)) props.push({ from: i + 1, to: blockEnd(lines, i) + 1 });
  }
  return out.length ? out : props;
}

/** Текст без того, что не меняет поведение: отступов, пустых строк и комментариев. */
export function normal(path, lines) {
  const sql = kind(path) === 'sql';
  const whole = sql ? /^\s*--/ : /^\s*(\/\/|\/\*|\*(?!\/?\w+\()|<!--|#(?!\{))/;
  const tail = sql ? /\s--\s.*$/ : /\s\/\/\s.*$/;
  const out = [];
  for (const l of lines) {
    if (!l.trim() || whole.test(l)) continue;
    const m = tail.exec(l);
    const even = m && ["'", '"', '`'].every((q) => (l.slice(0, m.index).split(q).length - 1) % 2 === 0);
    const s = (even ? l.slice(0, m.index) : l).trim().replace(/\s+/g, ' ');
    if (s) out.push(s);
  }
  return out.join('\n');
}

/** Тело символа строкой для сравнения; null — символа в файле нет. `Класс.метод` ищется внутри класса. */
export function symbolText(path, text, symbol, section, loose, strict = false) {
  if (text === null || text === undefined) return null;
  let lines = text.split('\n');
  const parts = symbol.split('.');
  let found = null;
  for (let i = 0; i < parts.length; i++) {
    const last = i === parts.length - 1;
    const b = bodies(path, lines.join('\n'), parts[i], loose || i > 0);
    if (!b.length) { if (last && found && !strict) break; return null; } // «a.b»: если «a» не объявлено, это не путь к символу, а текст (настройка letopis.account)
    found = b.map((x) => lines.slice(x.from - 1, x.to));
    lines = found.flat();
  }
  if (!found) return null;
  if (section) {
    const at = lines.findIndex((l) => l.includes(section));
    if (at < 0) return null;
    const next = lines.findIndex((l, i) => i > at && /^\s*(\/\/|--|\/\*)\s*[-=─]{3,}/.test(l));
    lines = lines.slice(at, next < 0 ? undefined : next);
  }
  return normal(path, lines);
}

// ---------------------------------------------------------------- карточка: что она цитирует

export function parseCard(id, file, text) {
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const head = fm?.[1] ?? '';
  const paths = [];
  let on = false;
  for (const l of head.split('\n')) {
    if (/^paths:\s*$/.test(l)) { on = true; continue; }
    const m = on && /^\s*-\s*(['"]?)(.+?)\1\s*(?:#.*)?$/.exec(l);
    if (m) paths.push(m[2]); else if (/^\S/.test(l)) on = false;
  }
  const synced = /^synced:\s*['"]?([0-9a-f]{7,40})/m.exec(head)?.[1] ?? null;
  const skip = fm ? fm[0].split('\n').length - 1 : 0;
  const quotes = [];
  text.split('\n').forEach((l, i) => {
    if (i < skip) return;
    for (const m of l.matchAll(/`([^`]+)`/g)) quotes.push({ line: i + 1, text: m[1].trim() });
  });
  return { id, file, paths, synced, quotes };
}

const NAME = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;

/** Разобрать цитату: ссылка «файл:символ», путь, имя или просто фрагмент текста. */
function readQuote(q, prev) {
  const t = q.text;
  const m = /^([\w@.\-/[\]{},]*):([A-Za-z_$][\w$]*(?:\.[\w$]+)*)(?:\([^)]*\))?(?:#«([^»]+)»)?$/.exec(t);
  if (m && (m[1] ? /[./]/.test(m[1]) : prev)) return { type: 'anchor', paths: m[1] ? expand(m[1]) : prev, symbol: m[2], section: m[3] };
  if (/^[\w@.\-/[\]{},*]+$/.test(t) && t.includes('/') && !t.startsWith('/')) return { type: 'path', paths: expand(t) };
  if (/^[\w@.-]+\.(?:[cm]?[jt]sx?|vue|svelte|sql|py|sh|json|ya?ml|toml|md|css|scss|html)$/.test(t)) return { type: 'file', paths: [t] };
  const name = t.replace(/\(.*\)$/s, '');
  if (NAME.test(name)) return { type: 'name', symbol: name };
  return { type: 'text' };
}

// ---------------------------------------------------------------- проверка одной карточки

/** Строки, которые добавил и убрал diff; переставленные без правки строки не считаются. */
function changedLines(repo, from, to, path, oldPath = path) {
  const a = normalLines(oldPath, repo.text(from, oldPath) ?? '');
  const b = normalLines(path, repo.text(to, path) ?? '');
  const count = new Map();
  for (const l of a) count.set(l, (count.get(l) ?? 0) + 1);
  const added = [];
  for (const l of b) { const c = count.get(l) ?? 0; if (c) count.set(l, c - 1); else added.push(l); }
  const removed = [];
  for (const [l, c] of count) for (let i = 0; i < c; i++) removed.push(l);
  return { added, removed };
}
/** Какие строки тела добавлены и убраны; size — сколько строк в нём было. */
function delta(a, b) {
  const x = a.split('\n'), y = b.split('\n');
  const count = new Map();
  for (const l of x) count.set(l, (count.get(l) ?? 0) + 1);
  const plus = y.filter((l) => { const c = count.get(l) ?? 0; if (c) count.set(l, c - 1); return !c; });
  const minus = [...count].flatMap(([l, c]) => Array(c).fill(l));
  return { size: x.length, plus, minus };
}
const normalLines = (path, text) => normal(path, text.split('\n')).split('\n').filter(Boolean);

const EXPORT = /^\s*export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\s*\*?|class|const|let|var|type|interface|enum)\s+([\w$]+)/gm;
const CREATE = /^[ \t]*create\s+(?:or\s+replace\s+)?(?:(?:unique|materialized)\s+)*(?:function|procedure|view|table|policy|type|domain)\s+(?:if\s+not\s+exists\s+)?(?:[\w@"]+\.)*"?(\w+)/gim;
const ENV = /(?:process\.env|import\.meta\.env)(?:\.|\[['"])([A-Z][A-Z0-9_]+)/g;
const ROUTE = /['"`](\/api\/[^'"`?\s$]+)['"`]/g;

function surface(path, text) {
  const s = { export: new Set(), env: new Set(), route: new Set() };
  if (!text) return s;
  for (const m of text.matchAll(kind(path) === 'sql' ? CREATE : EXPORT)) s.export.add(m[1]);
  for (const m of text.matchAll(ENV)) s.env.add(m[1]);
  for (const m of text.matchAll(ROUTE)) s.route.add(m[1]);
  return s;
}

/**
 * Находки по карточке. level: broken — ссылка ведёт в никуда; changed — изменилось то, о чём карточка говорит;
 * fresh — появилось новое, о чём она молчит.
 */
export function checkCard(repo, card, from, to, { rare = 6 } = {}) {
  const finds = [];
  const add = (level, what, why, more = {}) => {
    // одна цитата — одна находка, даже если задела много файлов (e.tenant в 52 файлах тестов)
    const same = finds.find((f) => f.level === level && f.what === what);
    if (!same) finds.push({ level, what, why, lines: more.line ? [more.line] : [], files: 1, ...more });
    else { same.files++; if (more.line && !same.lines.includes(more.line)) same.lines.push(more.line); }
  };
  const before = repo.tree(from);
  const after = repo.tree(to);
  const all = repo.diff(from, to);
  repo.load(from, all.map((d) => d.old));
  repo.load(to, all.map((d) => d.path));
  const moved = new Map(all.filter((d) => d.status === 'R').map((d) => [d.old, d.path]));
  const touched = new Set(all.flatMap((d) => [d.old, d.path]));

  const inCard = card.paths.length ? matcher(card.paths) : () => false;
  const files = [...before.keys()].filter(inCard);
  const mine = all.filter((d) => inCard(d.path) || inCard(d.old));

  // (а) в paths появился, исчез или переименован файл
  for (const d of mine) {
    if (d.status === 'A') add('fresh', d.path, 'новый файл');
    else if (d.status === 'D') add('changed', d.path, 'файл удалён');
    else if (d.status === 'R') add('changed', d.old, `файл переехал: ${d.path}`);
  }

  // (б) изменилось то, что карточка цитирует
  const edited = mine.filter((d) => (d.status === 'M' || d.status === 'R') && before.has(d.old) && after.has(d.path));
  const lines = edited.map((d) => ({ ...d, ...changedLines(repo, from, to, d.path, d.old) }));
  const oldText = files.filter((p) => kind(p) !== 'other' || touched.has(p));

  const find = (p) => {
    if (before.has(p)) return p;
    const tail = `/${p}`;
    const near = files.filter((f) => f.endsWith(tail));
    if (near.length === 1) return near[0];
    const far = [...before.keys()].filter((f) => f.endsWith(tail));
    return far.length === 1 ? far[0] : null;
  };

  let prev = null;
  for (const q of card.quotes) {
    const r = readQuote(q, prev);
    if (r.type === 'path') {
      for (const p of r.paths) {
        const old = p.includes('*') ? null : find(p.replace(/\/$/, ''));
        if (old && !after.has(old)) add('broken', old, moved.has(old) ? `файл переехал: ${moved.get(old)}` : 'файла больше нет', q);
      }
      continue;
    }
    if (r.type === 'anchor') {
      const ps = r.paths.map(find).filter(Boolean);
      if (!ps.length) continue; // не путь этого проекта: метка события, чужой репозиторий
      prev = r.paths;
      for (const p of ps) {
        if (!touched.has(p)) continue;
        const now = after.has(p) ? p : moved.get(p);
        const label = `${p}:${r.symbol}${r.section ? `#«${r.section}»` : ''}`;
        if (!now) { add('broken', label, 'файла больше нет', q); continue; }
        const a = symbolText(p, repo.text(from, p), r.symbol, r.section, true);
        const b = symbolText(now, repo.text(to, now), r.symbol, r.section, true);
        if (a === null) {
          // объявление не распознано: остаётся правило метода — задета ли строка с этим именем
          const c = changedLines(repo, from, to, now, p);
          const re = word(r.symbol.split('.').pop());
          if (!re.test(repo.text(to, now) ?? '') && re.test(repo.text(from, p) ?? '')) add('broken', label, 'имени в файле больше нет', q);
          else if (c.removed.some((l) => re.test(l))) add('changed', label, 'изменилась строка с этим именем', { ...q, how: 'line' });
        } else if (b === null) {
          const home = declaredIn(repo, to, r.symbol).find((x) => x !== now);
          if (home) add('moved', label, `переехала: ${home}${inCard(home) ? '' : ' (вне карточки)'}`, q);
          else add('broken', label, 'функции в файле больше нет', q);
        }
        else if (a !== b) add('changed', label, 'изменилась', { ...q, how: 'body', ...delta(a, b) });
      }
      continue;
    }
    if (r.type === 'name') {
      const base = r.symbol.split('.').pop();
      if (base.length < 3) continue;
      let known = false;
      for (const d of [...edited, ...mine.filter((x) => x.status === 'D')]) {
        const a = symbolText(d.old, repo.text(from, d.old), r.symbol, null, false);
        if (a === null) continue;
        known = true;
        const b = after.has(d.path) ? symbolText(d.path, repo.text(to, d.path), r.symbol, null, false) : null;
        if (b === null) {
          // функция могла переехать в другой файл карточки
          // функция могла переехать в любой файл проекта, не только в файлы карточки (makeDb → lib/src/core.ts)
          const home = declaredIn(repo, to, r.symbol).find((x) => x !== d.path);
          if (home && inCard(home)) { /* переехала внутри модуля — имя в карточке по-прежнему верно */ }
          else if (home) add('moved', r.symbol, `переехала: ${home} (вне карточки)`, q);
          else add('broken', r.symbol, `функции больше нет (${d.old})`, q);
        } else if (a !== b) add('changed', r.symbol, `изменилась (${d.path})`, { ...q, how: 'body', ...delta(a, b) });
      }
      if (known) continue;
      if (!/[_.$]|[a-z][A-Z]|^[A-Z0-9_]{4,}$/.test(r.symbol)) continue; // обычное слово — не примета
    }
    // примета в тексте: код ошибки, настройка, кусок команды — ищем её в изменённых строках
    const needle = q.text.replace(/\(\)$/, '');
    if (needle.length < 5 || /[…<>]/.test(needle)) continue;
    const hit = lines.find((d) => d.removed.some((l) => l.includes(needle)));
    if (!hit) continue;
    let seen = 0;
    repo.load(from, oldText);
    for (const p of oldText) { seen += (repo.text(from, p) ?? '').split(needle).length - 1; if (seen > rare) break; }
    if (seen > rare) continue; // встречается всюду — это фон, а не примета
    const left = lines.some((d) => (repo.text(to, d.path) ?? '').includes(needle))
      || files.some((p) => !touched.has(p) && (repo.text(from, p) ?? '').includes(needle));
    add(left ? 'changed' : 'broken', q.text, left ? `изменилась строка с этим текстом (${hit.path})` : `этого текста в коде больше нет (${hit.old})`, { ...q, how: 'line' });
  }

  // (в) появились или исчезли export, переменная окружения, маршрут
  const sum = (rev, list) => list.map((p) => surface(p, repo.text(rev, p)));
  const olds = sum(from, mine.map((d) => d.old).filter((p) => before.has(p)));
  const news = sum(to, mine.map((d) => d.path).filter((p) => after.has(p)));
  for (const [key, label] of [['export', 'объявление'], ['env', 'переменная окружения'], ['route', 'маршрут']]) {
    const a = new Set(olds.flatMap((s) => [...s[key]]));
    const b = new Set(news.flatMap((s) => [...s[key]]));
    const untouched = new Set(files.filter((p) => !touched.has(p)).flatMap((p) => (key === 'export' ? [] : [...surface(p, repo.text(from, p))[key]])));
    for (const x of b) if (!a.has(x) && !untouched.has(x)) add('fresh', x, `новое: ${label}`, { how: 'surface' });
    for (const x of a) if (!b.has(x) && !untouched.has(x)) add('fresh', x, `убрано: ${label}`, { how: 'surface' });
  }
  return { finds, touched: mine.length, files: files.length };
}

const word = (s) => new RegExp(`(?<![\\w$])${esc(s)}(?![\\w$])`);

export function readCards(repo, rev) {
  const files = [...repo.tree(rev).keys()].filter((p) => p.startsWith(CARDS) && /\/M-[^/]+\.md$/.test(p)).sort();
  repo.load(rev, files);
  return files.map((f) => parseCard(f.slice(CARDS.length, -3), f, repo.text(rev, f)));
}

/** Карта с диска (рабочая папка): правки atlas-init и atlas-sync ещё не закоммичены — коммит только по команде владельца. */
export function readMapDisk(root) {
  const list = (dir, re) => (existsSync(join(root, dir)) ? readdirSync(join(root, dir), { recursive: true }) : [])
    .map((f) => dir + String(f).split('\\').join('/')).filter((f) => re.test('/' + f)).sort();
  const read = (f) => readFileSync(join(root, f), 'utf8');
  const cards = list(CARDS, /\/M-[^/]+\.md$/).map((f) => parseCard(f.slice(CARDS.length, -3), f, read(f)));
  const traces = list(TRACES, /\/F-[^/]+\.md$/).map((f) => parseCard(f.slice(TRACES.length, -3), f, read(f)));
  const l0 = existsSync(join(root, 'AGENTS.md')) ? parseCard('AGENTS', 'AGENTS.md', read('AGENTS.md')) : null;
  return { cards, traces, l0 };
}

export function readTraces(repo, rev) {
  const files = [...repo.tree(rev).keys()].filter((p) => p.startsWith(TRACES) && /\/F-[^/]+\.md$/.test(p)).sort();
  repo.load(rev, files);
  return files.map((f) => parseCard(f.slice(TRACES.length, -3), f, repo.text(rev, f)));
}

// ---------------------------------------------------------------- весь код версии: есть ли имя хоть где-нибудь

const NOT_CODE = (p) => /\.(md|lock|png|jpe?g|gif|svg|ico|webp|pdf|zip|gz|zst|woff2?|ttf)$/i.test(p)
  || /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/.test(p)
  || p.startsWith('.claude/') || p.startsWith('docs/') || p.startsWith('reports/');
const corpora = new WeakMap();

/** Файлы кода версии (без документации и карты) и кэш ответов «есть ли текст». */
function corpus(repo, rev) {
  if (!corpora.has(repo)) corpora.set(repo, new Map());
  const all = corpora.get(repo);
  if (!all.has(rev)) {
    const paths = [...repo.tree(rev).keys()].filter((p) => !NOT_CODE(p));
    repo.load(rev, paths);
    const files = paths.map((p) => ({ path: p, oid: repo.tree(rev).get(p), text: repo.text(rev, p) ?? '' })).filter((f) => f.text && f.text.length < 2e6);
    all.set(rev, { files, hits: new Map(), decl: new Map() });
  }
  return all.get(rev);
}

/** Где в коде версии встречается текст: имя — целым словом, остальное — как есть. */
const tokenSets = new Map(); // отпечаток файла → его слова: неизменившийся файл разбирается один раз на все версии
const tokensOf = (f) => {
  if (!tokenSets.has(f.oid)) tokenSets.set(f.oid, new Set(f.text.match(/[\w$]+/g)));
  return tokenSets.get(f.oid);
};
export function whereIs(repo, rev, needle) {
  const c = corpus(repo, rev);
  if (!c.hits.has(needle)) {
    let hit;
    if (/^[\w$]+$/.test(needle)) hit = c.files.filter((f) => tokensOf(f).has(needle)); // имя целым словом
    else {
      const words = needle.match(/[\w$]+/g) ?? [];
      const re = /^[\w$.]+$/.test(needle) ? new RegExp(`(?<![\\w$])${esc(needle)}(?![\\w$])`) : null;
      hit = c.files.filter((f) => words.every((w) => tokensOf(f).has(w)) && f.text.includes(needle) && (!re || re.test(f.text)));
    }
    c.hits.set(needle, hit.map((f) => f.path));
  }
  return c.hits.get(needle);
}

/** В каких файлах версии объявлен символ (функция, класс, константа, таблица). */
export function declaredIn(repo, rev, symbol) {
  const c = corpus(repo, rev);
  if (!c.decl.has(symbol)) {
    const last = symbol.split('.').pop();
    c.decl.set(symbol, whereIs(repo, rev, last).filter((p) => (kind(p) === 'js' || kind(p) === 'sql')
      && symbolText(p, repo.text(rev, p), symbol, null, false, true) !== null)); // «a.b» объявлен, только если найдено и «b»
  }
  return c.decl.get(symbol);
}

// ---------------------------------------------------------------- надёжный режим: только то, что пропало

const DISTINCT = /[_.$:/-]|[a-z][A-Z]|^[A-Z0-9_]{4,}$/; // не обычное слово: snake_case, camelCase, a.b, КОНСТАНТА
const SIMPLE = /^[\w$.:@/-]+$/;

/**
 * Только надёжные находки (замер на «Летописи»: верны 8–9 из 10):
 * broken — файл, функция или имя из карточки исчезли из кода; moved — функция из ссылки «файл:функция»
 * или упомянутая карточкой ушла в файл вне карточки. Изменившиеся функции и новое в модуле не показываются.
 */
export function checkReliable(repo, card, from, to) {
  const finds = [];
  const add = (level, what, why, q) => {
    const same = finds.find((f) => f.what === what);
    if (!same) finds.push({ level, what, why, lines: [q.line] });
    else if (!same.lines.includes(q.line)) same.lines.push(q.line);
  };
  const before = repo.tree(from), after = repo.tree(to);
  const all = repo.diff(from, to);
  const moved = new Map(all.filter((d) => d.status === 'R').map((d) => [d.old, d.path]));
  const inCard = card.paths.length ? matcher(card.paths) : () => false;
  const isDir = (tree, p) => { const pre = `${p}/`; for (const k of tree.keys()) if (k.startsWith(pre)) return true; return false; };
  /** Все файлы версии, на которые может указывать путь из карточки: полный путь, хвост пути или имя файла. */
  const candidates = (tree, p) => {
    if (tree.has(p) || isDir(tree, p)) return [p];
    const tail = `/${p}`;
    const far = [...tree.keys()].filter((f) => f.endsWith(tail));
    const near = far.filter(inCard);
    return near.length ? near : far; // при нескольких одноимённых — сначала файлы карточки (agents.ts, types.ts)
  };
  const find = (p) => { const c = candidates(before, p); return c.length === 1 ? c[0] : null; };
  const exists = (p) => after.has(p) || isDir(after, p);
  const gone = (needle) => whereIs(repo, from, needle).length > 0 && whereIs(repo, to, needle).length === 0;

  let prev = null;
  for (const q of card.quotes) {
    const r = readQuote(q, prev);
    if (r.type === 'path' || r.type === 'file') {
      for (const p of r.paths) {
        if (p.includes('*')) continue;
        const bare = p.replace(/\/$/, '');
        if (r.type === 'file') {
          // имя файла без папки (users.ts): пропал, только если файлов с таким именем больше нет нигде
          if (candidates(before, bare).length && !candidates(after, bare).length) add('broken', bare, 'файла с таким именем больше нет', q);
          continue;
        }
        const old = find(bare);
        if (old && !exists(old)) add('broken', old, moved.has(old) ? `файл переехал: ${moved.get(old)}` : 'файла больше нет', q);
      }
      continue;
    }
    if (r.type === 'anchor') {
      const ps = [...new Set(r.paths.flatMap((p) => candidates(before, p)))];
      if (ps.length > 1) {
        // короткое имя файла, одноимённых несколько: пропало, только если имени нет ни в одном из них
        prev = r.paths;
        const last = r.symbol.split('.').pop();
        const was = ps.filter((p) => word(last).test(repo.text(from, p) ?? ''));
        const now = ps.map((p) => (after.has(p) ? p : moved.get(p))).filter(Boolean);
        if (was.length && !now.some((p) => word(last).test(repo.text(to, p) ?? ''))) {
          const home = declaredIn(repo, to, r.symbol)[0];
          add(home ? 'moved' : 'broken', `${r.paths.join(',')}:${r.symbol}`, home ? `функция переехала: ${home}${inCard(home) ? '' : ' (вне карточки)'}` : 'имени больше нет ни в одном из одноимённых файлов', q);
        }
        continue;
      }
      if (!ps.length) continue;
      prev = r.paths;
      for (const p of ps) {
        const label = `${p}:${r.symbol}`;
        const now = after.has(p) ? p : moved.get(p);
        if (!now) { add('broken', label, 'файла больше нет', q); continue; }
        const was = symbolText(p, repo.text(from, p), r.symbol, null, true) !== null;
        const is = symbolText(now, repo.text(to, now), r.symbol, null, true) !== null;
        if (was && !is) {
          const home = declaredIn(repo, to, r.symbol)[0];
          add(home ? 'moved' : 'broken', label, home ? `функция переехала: ${home}${inCard(home) ? '' : ' (вне карточки)'}` : 'функции больше нет нигде в коде', q);
        } else if (!was) {
          const last = r.symbol.split('.').pop();
          if (word(last).test(repo.text(from, p) ?? '') && !word(last).test(repo.text(to, now) ?? '')) {
            add('broken', label, whereIs(repo, to, last).length ? 'имени в этом файле больше нет' : 'имени больше нет нигде в коде', q);
          }
        } else if (now !== p) add('broken', label, `файл переехал: ${now}`, q);
      }
      continue;
    }
    // имя или примета (код ошибки, настройка): была в коде и пропала из всего кода
    const needle = r.type === 'name' ? r.symbol : q.text.replace(/\(\)$/, '');
    if (needle.length < 4 || !SIMPLE.test(needle) || !DISTINCT.test(needle)) continue;
    if (gone(needle)) { add('broken', needle, 'больше нет нигде в коде', q); continue; }
    if (r.type !== 'name') continue;
    // функцию, объявленную в файлах карточки, унесли в файл вне карточки
    const a = declaredIn(repo, from, needle), b = declaredIn(repo, to, needle);
    if (a.some(inCard) && b.length && !b.some(inCard)) add('moved', needle, `переехала: ${b[0]} (вне карточки)`, q);
  }
  return { finds };
}

/** Новые файлы кода после отметки synced, которые не входят ни в одну карточку. */
export function orphans(repo, cards, from, to) {
  const covered = cards.map((c) => (c.paths.length ? matcher(c.paths) : () => false));
  // любой язык: отсекаются только документация, карта, картинки, архивы и lock-файлы (NOT_CODE)
  return repo.diff(from, to).filter((d) => (d.status === 'A' || d.status === 'R')
    && !NOT_CODE(d.path) && !covered.some((m) => m(d.path))).map((d) => d.path);
}

// ---------------------------------------------------------------- запуск из командной строки

function main() {
  const fail = (msg) => { console.error(`Сторож atlas: ${msg}`); process.exit(2); };
  let o;
  try {
    ({ values: o } = parseArgs({ options: {
      repo: { type: 'string', default: '.' }, to: { type: 'string' }, since: { type: 'string' },
      card: { type: 'string' }, all: { type: 'boolean' }, json: { type: 'boolean' }, fail: { type: 'boolean' },
      full: { type: 'boolean' }, from: { type: 'string' }, before: { type: 'string' },
    } }));
  } catch (e) { fail(`${e.message}. Ключи: --repo --to --from --before --since --card --all --json --fail --full`); }
  for (const k of ['repo', 'to', 'from', 'before', 'since', 'card']) if (o[k] === '') fail(`у --${k} пустое значение`);
  // корень репозитория: из подпапки git ls-tree видит только её, и карта «пропадает»
  const top = spawnSync('git', ['-C', o.repo, 'rev-parse', '--show-toplevel']);
  if (top.status !== 0) fail(`${o.repo} — не репозиторий git`);
  const root = top.stdout.toString().trim();
  const repo = openRepo(root);
  const rev = (x, key) => {
    const r = spawnSync('git', ['-C', root, 'rev-parse', '--short', '--verify', '--quiet', `${x}^{commit}`]);
    if (r.status !== 0) fail(`${key ? `--${key} ` : ''}${x} — такого коммита нет`);
    return r.stdout.toString().trim();
  };
  const to = rev(o.to ?? 'HEAD', o.to ? 'to' : '');
  const since = o.since ? rev(o.since, 'since') : null;
  const from = o.from ? rev(o.from, 'from') : null; // общая база вместо synced
  const before = o.before ? rev(o.before, 'before') : null; // версия карты до сверки: отметки synced — из неё
  if (from && from === to) fail(`--from ${o.from} — это и есть проверяемая версия ${to}: сравнивать не с чем`);
  if (from && before) fail('--from и --before вместе не задаются');
  // карта: с --to — из этого коммита (история), без него — с диска (незакоммиченные правки карты), код — из HEAD
  let every, extra;
  if (o.to) {
    every = readCards(repo, to);
    extra = [...readTraces(repo, to)];
    if (repo.tree(to).has('AGENTS.md')) extra.push(parseCard('AGENTS', 'AGENTS.md', repo.text(to, 'AGENTS.md')));
  } else {
    const d = readMapDisk(root);
    every = d.cards; extra = [...d.traces, ...(d.l0 ? [d.l0] : [])];
  }
  if (!every.length) fail(`${o.to ? `в версии ${to}` : 'в рабочей папке'} нет карточек ${CARDS}M-*.md — карты atlas нет или указан не тот репозиторий`);
  if (before) {
    // каждая карточка — от своей прежней отметки (карта до сверки); новые карточки — от своей
    const prev = readCards(repo, before);
    if (!prev.length) fail(`--before ${o.before}: в этом коммите ещё нет карты — сравнивать не с чем`);
    const was = new Map(prev.map((c) => [c.id, c.synced]));
    const same = (a, b) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));
    if (every.filter((c) => was.has(c.id)).every((c) => same(was.get(c.id), c.synced))) {
      fail(`--before ${o.before}: отметки synced там те же, что сейчас — сравнивать не с чем (нужен коммит до сверки)`);
    }
    // карточка, которой до сверки не было (выделена при сверке), — от самой старой отметки карты до сверки
    const prevOldest = prev.map((c) => c.synced).filter((x) => x && repo.ok('cat-file', '-e', `${x}^{commit}`))
      .sort((a, b) => (a === b ? 0 : repo.ok('merge-base', '--is-ancestor', a, b) ? -1 : 1))[0];
    for (const c of every) c.synced = was.get(c.id) ?? prevOldest ?? c.synced;
  }
  // трассы F-*.md и AGENTS.md своей отметки synced не имеют: сверяются вместе с картой — берём самую раннюю отметку карточек
  const oldest = every.map((c) => c.synced).filter((x) => x && repo.ok('cat-file', '-e', `${x}^{commit}`))
    .sort((a, b) => (a === b ? 0 : repo.ok('merge-base', '--is-ancestor', a, b) ? -1 : 1))[0];
  for (const x of extra) x.synced ??= oldest;
  if (from) for (const x of [...every, ...extra]) x.synced = from;
  const cards = [...every, ...extra].filter((c) => !o.card || c.id === o.card);
  if (o.card && !cards.length) fail(`карточки ${o.card} нет; есть: ${[...every, ...extra].map((c) => c.id).join(', ')}`);
  // --full: надёжные находки плюс всё задетое (функция изменилась, новое в модуле)
  const check = (c, a, b) => {
    const base = checkReliable(repo, c, a, b).finds;
    if (!o.full) return base;
    const seen = new Set(base.map((f) => f.what));
    return [...base, ...checkCard(repo, c, a, b).finds.filter((f) => !seen.has(f.what))];
  };
  const out = [];
  for (const c of cards) {
    if (!c.synced || !repo.ok('cat-file', '-e', `${c.synced}^{commit}`)) { out.push({ card: c.id, file: c.file, error: `нет отметки synced или коммита ${c.synced}` }); continue; }
    let finds = check(c, c.synced, to);
    // --since: только то, чего ещё не было на коммите since (свежее после него)
    if (since && repo.ok('merge-base', '--is-ancestor', c.synced, since)) {
      const old = new Set(check(c, c.synced, since).map((f) => `${f.level}|${f.what}`));
      finds = finds.filter((f) => !old.has(`${f.level}|${f.what}`));
    }
    out.push({ card: c.id, file: c.file, synced: c.synced, finds });
  }
  const base = since ?? from ?? (o.card ? cards[0]?.synced : oldest);
  const loose = base && repo.ok('cat-file', '-e', `${base}^{commit}`) ? orphans(repo, every, base, to) : [];
  // с --card: новые файлы рядом с файлами этой карточки (в тех же папках) — поимённо, остальные — числом
  const own = o.card && cards[0] ? (() => {
    const m = cards[0].paths.length ? matcher(cards[0].paths) : () => false;
    return new Set([...repo.tree(to).keys()].filter(m).map((p) => p.slice(0, p.lastIndexOf('/') + 1)));
  })() : null;
  const near = own ? loose.filter((p) => own.has(p.slice(0, p.lastIndexOf('/') + 1))) : loose;
  const stale = out.filter((x) => x.error || x.finds.length);
  const NOTE = 'Сторож видит только пропавшее (файлы, функции, имена) и новые файлы вне карты. Изменившееся поведение он не видит: '
    + 'молчание не значит, что карточка свежая, — что важно для задачи, сверяй с кодом.';
  if (o.json) console.log(JSON.stringify({ to, since, note: NOTE, outside: near, outsideTotal: loose.length, cards: out }, null, 1));
  else {
    console.log(`Сторож atlas · версия ${to}${since ? ` · новое после ${since}` : ''} · ${o.full ? 'все находки' : 'только пропавшее'}`);
    console.log(`карточек ${out.length}, требуют проверки ${stale.length}`);
    for (const x of o.all ? out : stale) {
      if (x.error) { console.log(`\n${x.card} — ${x.error}`); continue; }
      console.log(`\n${x.card} (${x.file}, сверена на ${x.synced})${x.finds.length ? '' : ' — в порядке'}`);
      for (const f of x.finds) console.log(`   ${f.level} · ${f.what} · ${f.why} · строки ${f.lines.join(', ')}`);
    }
    if (own) {
      if (near.length) {
        console.log(`\nНовые файлы рядом с этой карточкой, которых нет ни в одной карточке (${near.length}):`);
        for (const p of near) console.log(`   ${p}`);
      } else console.log('\nНовых файлов рядом с этой карточкой вне карты нет.');
      if (loose.length > near.length) console.log(`Всего новых файлов вне карты: ${loose.length} — список: без --card.`);
    } else if (loose.length) {
      // по папкам: сотня новых примеров — одна строка, а не сотня
      const dirs = new Map();
      for (const p of loose) { const d = p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : './'; dirs.set(d, [...(dirs.get(d) ?? []), p]); }
      console.log(`\nНовые файлы кода вне всех карточек: ${loose.length} в ${dirs.size} папках`);
      const top = [...dirs].sort((a, b) => b[1].length - a[1].length);
      if (top.length > 15) console.log(`   (первые 15 папок, остальные ${top.length - 15} — в --json)`);
      for (const [d, ps] of top.slice(0, 15)) {
        console.log(`   ${d} — ${ps.length === 1 ? ps[0].slice(d.length) : `${ps.length} файлов`}`);
      }
    }
    console.log(`\n${NOTE}`);
  }
  if (o.fail && (stale.length || near.length)) process.exitCode = 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
