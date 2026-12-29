/**
 * Эталон #74 (29.12.2026, Issue alepri51/letopis#74; источник — критерии задачи 7 плана 5.0): дом целиком из командной
 * строки, без модуля входа.
 * Вход: letopis sql --no-auth; letopis setup --no-auth; letopis sync --apply; квартира — приложением (connect(pass));
 * letopis load, maintain; letopis demolish без --confirm и с ним.
 * Ожидаемое: SQL-файл начинается с транзакции и не содержит функций входа; setup — created: true, ревизия движка;
 * повторный setup — created: false; в доме нет login_cred (вход паролем); load — loaded: 2; maintain — код 0; demolish без
 * --confirm — код 2 и отказ model.cli_demolish_confirm, с --confirm — dropped: true. Пропуск консьержа в снимок не идёт.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { connect } from 'letopis';
import { example } from '../_shared/example.ts';
import { cli } from '../_shared/cli.ts';

const MODEL = `import { hub } from 'letopis/model';
import { z } from 'zod';

export const Shop = hub('Shop', { name: z.string(), city: z.string().optional() }, { key: ['name'] });
`;

let dir: string;
let pass: string;

export default example({
  title: 'Дом из командной строки: setup, sql, demolish без модуля входа',
  summary:
    'Дом можно построить, наполнить, обслужить и снести одними командами letopis — из терминала или CI. Флаг ' +
    '--no-auth ставит только базу: без паролей, кодов из писем и приглашений. letopis sql печатает тот же дом одним ' +
    'SQL-файлом для psql — без Node на сервере базы.',
  setup: 'none',
  covers: ['cli.setup', 'cli.demolish', 'cli.sql'],
  steps: [
    {
      title: 'letopis sql: дом одним файлом для psql',
      text:
        '`letopis sql --schema <дом> --no-auth` к базе не подключается: печатает файл установки (`--out` — в файл). ' +
        'Его выполняют одним соединением: `psql "<строка подключения администратора>" -v ON_ERROR_STOP=1 -f дом.sql` (транзакцию файл открывает сам). В файле — только база, функций ' +
        'входа нет.',
      run: async ({ name }) => {
        dir = await mkdtemp(join(process.cwd(), 'letopis-cli-house-'));
        const file = join(dir, 'house.sql');
        const r = await cli(['sql', '--schema', name, '--no-auth', '--out', file]);
        const text = await readFile(file, 'utf8');
        const full = await cli(['sql', '--schema', name]);
        return {
          'код выхода': r.code,
          'вход паролем (login_cred) в файле': /function\s+\S*login_cred\b/i.test(text),
          'она же в файле с модулем входа': /function\s+\S*login_cred\b/i.test(full.out),
          'вход ключом (login_apikey) в файле': /function\s+\S*login_apikey\b/i.test(text),
        };
      },
    },
    {
      title: 'letopis setup --no-auth: построить дом',
      text:
        'Команда строит дом мастер-ключом и печатает строку JSON: имя схемы, построен ли дом сейчас, ревизию движка и ' +
        'пропуск консьержа. Пропуск хранят как секрет — в снимок примера он не идёт. Повторный запуск дом не трогает: ' +
        '`created: false`, пропуск тот же.',
      run: async ({ ADMIN_DSN, admin, name }) => {
        const r = await cli(['setup', '--dsn', ADMIN_DSN, '--schema', name, '--no-auth']);
        const j = JSON.parse(r.out) as { schema: string; created: boolean; revision: number; pass: string };
        pass = j.pass;
        const again = JSON.parse((await cli(['setup', '--dsn', ADMIN_DSN, '--schema', name, '--no-auth'])).out) as typeof j;
        const [f] = await admin`select to_regproc(${`"${j.schema}".login_cred`}) is not null as pw,
          to_regproc(${`"${j.schema}".login_apikey`}) is not null as key`;
        return {
          'код выхода': r.code, schema: j.schema, created: j.created, revision: j.revision,
          'повторно: created': again.created, 'пропуск тот же': again.pass === pass,
          'вход паролем в доме': f.pw, 'вход ключом в доме': f.key,
        };
      },
    },
    {
      title: 'Классы, квартира, загрузка и обслуживание',
      text:
        '`letopis sync --apply` записывает классы из файла-модуля. Квартиру заводит приложение пропуском из `setup` ' +
        '(`createTenant`), данные загружает `letopis load`, обслуживание — `letopis maintain`. Всё это работает и без ' +
        'модуля входа.',
      run: async ({ ADMIN_DSN, name }) => {
        const house = ['--dsn', ADMIN_DSN, '--schema', name];
        const model = join(dir, 'shop-model.mjs');
        await writeFile(model, MODEL);
        const s = await cli(['sync', model, ...house, '--apply']);
        const db = await connect(pass);
        try {
          await db.createTenant('Ромашка');
        } finally {
          await db.close();
        }
        await writeFile(join(dir, 'shops.ndjson'), [{ $class: 'Shop', name: 'Ромашка', city: 'Казань' }, { $class: 'Shop', name: 'Лютик' }]
          .map((x) => JSON.stringify(x)).join('\n'));
        const l = await cli(['load', join(dir, 'shops.ndjson'), ...house, '--tenant', 'Ромашка']);
        const m = await cli(['maintain', ...house]);
        return {
          'sync, код': s.code, 'load, код': l.code, loaded: (JSON.parse(l.out) as { loaded: number }).loaded,
          'maintain, код': m.code,
        };
      },
    },
    {
      title: 'letopis demolish: только с подтверждением',
      text:
        'Снос необратим, поэтому имя дома повторяют флагом `--confirm`. Без него — код 2 и отказ, дом цел. С ним — ' +
        'дом, его роли и данные удалены.',
      run: async ({ ADMIN_DSN, admin, name }) => {
        try {
          const no = await cli(['demolish', '--dsn', ADMIN_DSN, '--schema', name]);
          const [still] = await admin`select count(*)::int as n from pg_namespace where nspname = ${`v2.${name}`}`;
          const yes = await cli(['demolish', '--dsn', ADMIN_DSN, '--schema', name, '--confirm', name]);
          const [left] = await admin`select count(*)::int as n from pg_namespace where nspname = ${`v2.${name}`}`;
          return {
            'без --confirm: код': no.code, 'отказ': no.err.split('\n')[0], 'дом после отказа': still.n === 1,
            'с --confirm: код': yes.code, dropped: (JSON.parse(yes.out) as { dropped: boolean }).dropped, 'дом после сноса': left.n === 1,
          };
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      },
    },
  ],
});
