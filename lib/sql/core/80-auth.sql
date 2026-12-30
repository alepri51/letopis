
-- letopis — креды (ключи), вход, сессии, приглашения, квартиры.
-- Всё лежит в secret; приложение не видит ни одной строки и работает только через эти функции. Виды записей:
--   IDENT (контакт аккаунта — он же имя для входа: `<вид>:<адрес>`, один аккаунт на контакт во всём доме; квартира —
--   System; ключом не является),
--   PASSWORD (пароль квартиры: имя для входа — контакт аккаунта; хэш scrypt считает и проверяет консьерж в Node),
--   APIKEY (lts_…, в базе хэш token_hash), KEYSECRET (пара ключ + секрет, в базе хэш секрета),
--   OTP (одноразовый код входа на контакт: sha256, срок, счётчик попыток; квартира — System), OTP_CONTACT (код смены
--   контакта), TOTP (RFC 6238, HMAC-SHA1 из pgcrypto),
--   внешний вход (GOOGLE, TELEGRAM, …: связка без материала, токен провайдера проверяет консьерж),
--   INVITE (приглашение в квартиру: хэш токена, контакт, роли, кто позвал), SESSION.
-- Токены приглашений и коды функции отдают консьержу (библиотеке), а он — только почтальону приложения.
-- Пароль, ключ API, ключ с секретом и внешний вход открывают ровно одну квартиру (secret.tenant); код входа доказывает
-- контакт, квартиру выбирает вход. Одинаковые пароли аккаунта в разных квартирах запрещает консьерж (scrypt в Node).
-- Кто что делает:
--   консьерж (категория Service) — проверяет ключи и открывает сессии жильцов (вход), заводит квартиры, зовёт, удаляет
--   аккаунты жильцов;
--   жилец — сам управляет своими ключами в той квартире, куда вошёл, после недавнего интерактивного входа;
--   матрица — кто из жильцов может выдать роль (ресурс ROLE: приглашение, правка и снятие прописки) и удалить
--   квартиру (действие tenant.delete).

-- Недавний вход: способы входа и время — в meta сессии.
create or replace function @SCHEMA@.auth_recent() returns interval
language sql immutable parallel safe
return interval '10 minutes';

-- Вид креда с идентификатором: заглавные буквы, цифры, подчёркивание; служебные виды — нет.
create or replace function @SCHEMA@.auth_kind_ok(p_kind text) returns boolean
language sql immutable parallel safe
return p_kind ~ '^[A-Z][A-Z0-9_]{1,31}$'
   and p_kind not in ('SESSION', 'APIKEY', 'KEYSECRET', 'TOTP', 'KEY', 'LOCK', 'INVITE', 'CONCIERGE', 'IDENT')
   and p_kind !~ '^OTP';

-- Действующая сессия обязательна (иначе no_session).
create or replace function @SCHEMA@.auth_session_required(p_account uuid) returns void
language plpgsql immutable
as $$
begin
  if p_account is null then
    perform @SCHEMA@.lt_fail('sql-access.no_session');
  end if;
end $$;

-- Актор — консьерж (не от имени жильца), иначе отказ.
create or replace function @SCHEMA@.auth_service_required() returns void
language plpgsql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
begin
  -- сессии нет вовсе (пропуск сменён setup({ rotate }), сессия погашена) — no_session: подключение обменяет ключ заново
  -- или откажет понятно, а не «только консьерж»
  if @SCHEMA@.ctx_account() is null then
    perform @SCHEMA@.lt_fail('sql-access.no_session');
  end if;
  if not @SCHEMA@.ctx_is_service() then
    perform @SCHEMA@.lt_fail('sql-access.not_service');
  end if;
end $$;

-- Актор — жилец сам (не консьерж и не консьерж от его имени) в квартире своей сессии; p_recent — ещё и недавний
-- интерактивный вход (не ключом API, не парой ключ + секрет и не принятием приглашения аккаунтом, который уже был:
-- ссылку можно переслать), а при включённом TOTP в этой квартире — с TOTP.
create or replace function @SCHEMA@.auth_self(p_recent boolean, out account uuid, out tenant uuid, out session uuid)
language plpgsql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
#variable_conflict use_variable
declare
  c record;
  login_at timestamptz;
  methods jsonb;
begin
  select * into c from @SCHEMA@.ctx();
  if c.account is null then
    perform @SCHEMA@.lt_fail('sql-access.no_session');
  end if;
  if c.service is not null or coalesce('Service' = any (c.categories), false) or c.tenant is null then
    perform @SCHEMA@.lt_fail('sql-access.resident_only');
  end if;
  if p_recent then
    select (s.meta->>'login_at')::timestamptz, coalesce(s.meta->'methods', '[]'::jsonb) into login_at, methods
    from @SCHEMA@.secret s where s.id = c.session;
    if not (login_at > clock_timestamp() - @SCHEMA@.auth_recent()
            and exists (select 1 from jsonb_array_elements_text(methods) m where m not in ('APIKEY', 'KEYSECRET', 'INVITE'))
            and (methods ? 'TOTP' or not exists (select 1 from @SCHEMA@.secret t
                                                  where t.account = c.account and t.tenant = c.tenant and t.kind = 'TOTP'
                                                    and t.deleted_at is null and coalesce((t.meta->>'confirmed')::boolean, false)))) then
      perform @SCHEMA@.lt_fail('sql-access.bind_denied');
    end if;
  end if;
  account := c.account;
  tenant := c.tenant;
  session := c.session;
end $$;

-- Аккаунт включён.
create or replace function @SCHEMA@.auth_enabled(p_account uuid) returns boolean
language sql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
return exists (select 1 from @SCHEMA@.entity a
               where a.id = p_account and a.class = 'Account' and a.tenant = '@SYSTEM@'::uuid
                 and coalesce((a.data->>'enabled')::boolean, true));

-- Включённые квартиры, где аккаунт прописан: [{ id, name }] по имени (по возрастанию; равные по сортировке — по id).
create or replace function @SCHEMA@.account_tenants(p_account uuid) returns jsonb
language sql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
return (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.data->>'name') order by t.data->>'name', t.id), '[]'::jsonb)
        from @SCHEMA@.entity m
        join @SCHEMA@.entity t on t.id = m.tenant and t.class = 'Account' and t.tenant = '@SYSTEM@'::uuid
          and t.data->>'kind' = 'tenant' and coalesce((t.data->>'enabled')::boolean, true)
        where m.class = 'member' and m.ends @> array[p_account] and m.links->>'User' = p_account::text);

-- Имя квартиры — для письма почтальону.
create or replace function @SCHEMA@.tenant_name_of(p_tenant uuid) returns text
language sql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
return (select a.data->>'name' from @SCHEMA@.entity a where a.id = p_tenant and a.class = 'Account');

-- Погасить сессии аккаунта в квартире (null — во всех), кроме p_except; каждая погашенная — сигнал кэшу с началом хэша
-- токена.
create or replace function @SCHEMA@.auth_kill(p_account uuid, p_tenant uuid, p_except uuid) returns int
language plpgsql volatile
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  sig text[];
begin
  with k as (
    update @SCHEMA@.secret s set deleted_at = clock_timestamp()
    where s.account = p_account and s.kind = 'SESSION' and s.deleted_at is null and s.id is distinct from p_except
      and (p_tenant is null or s.tenant = p_tenant)
    returning s.material)
  select array_agg('session:' || left(encode(k.material, 'hex'), 16)) into sig from k;
  perform @SCHEMA@.signal_raw(sig);
  return coalesce(cardinality(sig), 0);
end $$;

-- Погасить сессии, открытые кредом p_cred (meta.cred), кроме p_except.
create or replace function @SCHEMA@.auth_kill_cred(p_account uuid, p_cred uuid, p_except uuid) returns int
language plpgsql volatile
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  sig text[];
begin
  with k as (
    update @SCHEMA@.secret s set deleted_at = clock_timestamp()
    where s.account = p_account and s.kind = 'SESSION' and s.deleted_at is null and s.id is distinct from p_except
      and s.meta->>'cred' = p_cred::text
    returning s.material)
  select array_agg('session:' || left(encode(k.material, 'hex'), 16)) into sig from k;
  perform @SCHEMA@.signal_raw(sig);
  return coalesce(cardinality(sig), 0);
end $$;

-- ========================= пределы попыток =========================

-- Счётчик попыток по имени (вход паролем на контакт, коды на контакт, выпуск кодов): строка-замок secret (вид LOCK,
-- имя `auth:<что>:<кому>` — в meta.name, одна строка на имя), счёт и срок — в её meta. Каждая операция берёт строку под
-- блокировку до конца транзакции: одновременные попытки на одно имя идут строго по очереди, и решение «пропустить или
-- отказать» принимается под той же блокировкой, что и счёт. Окно p_window: счёт идёт с первой попытки окна, после
-- окна — заново.
-- p_op:
--   take  — попытка: закрыто до неё — отказ (ответ — до какого момента), иначе попытка засчитана (p_max-я в окне
--           закрывает следующие на p_lock) и пропущена (null);
--   check — закрыто ли (до какого момента; null — открыто); блокировка остаётся до конца транзакции, поэтому hit или
--           ok в той же транзакции считают от того же состояния;
--   hit   — засчитать неудачу; ответ — до какого момента закрыто с учётом неё;
--   ok    — удача: счёт сброшен.
-- Имя не зависит от того, есть ли такой контакт в доме: по ответу этого не узнать. Отжившие строки убирает maintain().
create or replace function @SCHEMA@.auth_throttle(p_name text, p_op text, p_max int, p_window interval, p_lock interval)
returns timestamptz
language plpgsql volatile
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  n text := 'auth:' || p_name;
  k uuid := @SCHEMA@.lock_row(n);
  m jsonb;
  now_ts timestamptz;
  cnt int;
  since timestamptz;
  until timestamptz;
begin
  select s.meta into m from @SCHEMA@.secret s where s.id = k for update;
  -- время — после блокировки: попытка, которая ждала очереди, считается в момент своего хода
  now_ts := clock_timestamp();
  until := (m->>'locked_until')::timestamptz;
  if p_op = 'check' then
    return case when until > now_ts then until end;
  end if;
  if p_op = 'ok' then
    if m ? 'count' or m ? 'locked_until' then
      update @SCHEMA@.secret s set meta = jsonb_build_object('name', n) where s.id = k;
    end if;
    return null;
  end if;
  if until > now_ts then
    return until;
  end if;
  cnt := coalesce((m->>'count')::int, 0);
  since := coalesce((m->>'since')::timestamptz, now_ts);
  if since + p_window <= now_ts then
    cnt := 0;
    since := now_ts;
  end if;
  cnt := cnt + 1;
  until := case when cnt >= p_max then now_ts + p_lock end;
  update @SCHEMA@.secret s
     set meta = jsonb_strip_nulls(jsonb_build_object('name', n, 'count', case when until is null then cnt end,
           'since', case when until is null then since end, 'locked_until', until,
           'expires', greatest(since + p_window, coalesce(until, since + p_window))))
   where s.id = k;
  return case when p_op = 'take' then null else until end;
end $$;

-- Отказ «слишком много попыток»: в тексте — через сколько секунд откроется (параметр seconds, не меньше 1), в
-- detail.until — момент открытия (ISO 8601).
create or replace function @SCHEMA@.auth_throttled(p_until timestamptz) returns void
language plpgsql volatile
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
begin
  perform @SCHEMA@.lt_fail('sql-access.auth_throttled',
    jsonb_build_object('seconds', greatest(1, ceil(extract(epoch from p_until - clock_timestamp())))::int),
    jsonb_build_object('until', p_until));
end $$;

-- ========================= вход ключом (только консьерж) =========================

-- Вход по паре ключ + секрет. { account, tenant, token } или null. p_secret — секрет или его хэш `sha256:<64 hex>`
-- (token_hash; библиотека передаёт хэш). Счётчика неудач на ключ нет: секрет — 192 случайных бита, перебором его не
-- подобрать, а запирание ключа после неудач дало бы любому, кто знает имя ключа (оно не секрет), закрыть вход его
-- владельцу. Каждая попытка — один поиск по уникальному индексу и сравнение хэша, без блокировок и записей.
create or replace function @SCHEMA@.login_keysecret(p_key text, p_secret text, p_ttl interval default interval '7 days') returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  k record;
begin
  perform @SCHEMA@.auth_service_required();
  select s.id, s.account, s.tenant into k from @SCHEMA@.secret s
  where s.kind = 'KEYSECRET' and s.deleted_at is null
    and casefold(s.ident) collate pg_unicode_fast = casefold(coalesce(p_key, '')) collate pg_unicode_fast
    and s.material = @SCHEMA@.token_hash(coalesce(p_secret, ''))
    and (s.expires_at is null or s.expires_at > clock_timestamp())
    and coalesce((s.meta->>'enabled')::boolean, true)
  -- строка ключа — под блокировкой до фиксации входа: отзыв ждёт её и гасит открытую здесь сессию
  for share of s;
  if k.id is null then
    return null;
  end if;
  if not @SCHEMA@.auth_enabled(k.account) or @SCHEMA@.member_row(k.account, k.tenant) is null
     or not @SCHEMA@.tenant_ok(k.tenant) then
    return null;
  end if;
  return jsonb_build_object('account', k.account, 'tenant', k.tenant,
    'token', @SCHEMA@.new_session(k.account, k.tenant, p_ttl, jsonb_build_object('methods', jsonb_build_array('KEYSECRET'), 'cred', k.id)));
end $$;

-- Вход по ключу API жильца (у консьержа — login_apikey без сессии). { account, tenant, token } или null.
create or replace function @SCHEMA@.login_apikey_for(p_key text, p_ttl interval default interval '7 days') returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  tok text;
  k record;
begin
  perform @SCHEMA@.auth_service_required();
  tok := @SCHEMA@.login_apikey(p_key, p_ttl);
  if tok is null then
    return null;
  end if;
  -- только что выданная сессия жива: deleted_at is null — условие частичного индекса secret_material, без него поиск
  -- читал бы все сессии дома (#64)
  select s.account, s.tenant into k from @SCHEMA@.secret s
  where s.kind = 'SESSION' and s.deleted_at is null and s.material = @SCHEMA@.token_hash(tok);
  if k.tenant = '@SYSTEM@'::uuid then
    -- ключ консьержа жильцом не открывается
    update @SCHEMA@.secret set deleted_at = clock_timestamp()
    where kind = 'SESSION' and deleted_at is null and material = @SCHEMA@.token_hash(tok);
    return null;
  end if;
  return jsonb_build_object('account', k.account, 'tenant', k.tenant, 'token', tok);
end $$;

-- Сессия корня квартиры жива — иначе no_session: погашенная сессия (выписка, выход, смена пароля) отвечает отказом, а
-- не пустым чтением под RLS. Библиотека зовёт её первым оператором каждой транзакции корня жильца.
create or replace function @SCHEMA@.session_required() returns void
language plpgsql stable security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  tok text := nullif(current_setting('letopis.token', true), '');
begin
  if tok is null or not exists (select 1 from @SCHEMA@.secret x
                                where x.kind = 'SESSION' and x.deleted_at is null and x.material = @SCHEMA@.token_hash(tok)
                                  and (x.expires_at is null or x.expires_at > clock_timestamp())) then
    perform @SCHEMA@.lt_fail('sql-access.no_session');
  end if;
end $$;

-- Кто вошёл по токену этой сессии: { account, tenant, tenantName, methods, expiresAt } или null — неверный, погашенный
-- или истёкший токен, аккаунт отключён, прописки уже нет. Исполняется под самим токеном (db.resume).
create or replace function @SCHEMA@.session_whoami() returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  s record;
begin
  begin
    select * into c from @SCHEMA@.ctx();
  exception when others then
    return null;
  end;
  if c.account is null then
    return null;
  end if;
  select x.meta, x.expires_at into s from @SCHEMA@.secret x where x.id = c.session;
  return jsonb_build_object('account', c.account, 'tenant', c.tenant,
    'tenantName', (select a.data->>'name' from @SCHEMA@.entity a where a.id = c.tenant and a.class = 'Account'),
    'service', coalesce('Service' = any (c.categories), false),
    'methods', coalesce(s.meta->'methods', '[]'::jsonb), 'expiresAt', s.expires_at, 'loginAt', s.meta->'login_at');
end $$;

-- ========================= квартиры (консьерж) =========================

-- Новая квартира: строка Account в System (kind = 'tenant') и её правила: консьержу — полный доступ (вес 1 000 000),
-- роли owner — полный доступ и право на любые роли (вес 100 000). Оба — с признаком concierge и владельцем-консьержем:
-- вес правила жильца — не больше 999, его запрет правило owner не перебьёт и жилец эти правила не снимет. Имя уникально
-- в доме без учёта регистра («Мир» и «мир» — одна квартира; держит индекс entity_tenant_name): занято — exists с именем
-- занявшей квартиры.
create or replace function @SCHEMA@.tenant_create(p_name text) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  t uuid;
  g_owner uuid;
  op text;
  o uuid;
  taken text;
begin
  perform @SCHEMA@.auth_service_required();
  select * into c from @SCHEMA@.ctx();
  if p_name is null or btrim(p_name) = '' or p_name <> btrim(p_name) or char_length(p_name) > 200 then
    perform @SCHEMA@.lt_fail('sql-access.tenant_name', jsonb_build_object('name', coalesce(p_name, 'null')));
  end if;
  select a.data->>'name' into taken from @SCHEMA@.entity a
  where a.class = 'Account' and a.data->>'kind' = 'tenant'
    and casefold(a.data->>'name') collate pg_unicode_fast = casefold(p_name) collate pg_unicode_fast
  limit 1;
  if taken is not null then
    perform @SCHEMA@.lt_fail('sql-access.tenant_exists', jsonb_build_object('name', taken));
  end if;
  t := @SCHEMA@.uuid_v5('@SYSTEM@'::uuid, @SCHEMA@.v5_name('Account', array[gen_random_uuid()::text]));
  begin
    perform @SCHEMA@.sys_create(t, 'Account', '@SYSTEM@'::uuid, '{}',
      jsonb_build_object('name', p_name, 'categories', '[]'::jsonb, 'enabled', true, 'kind', 'tenant'));
  exception when unique_violation then
    perform @SCHEMA@.lt_fail('sql-access.tenant_exists', jsonb_build_object('name', p_name));
  end;
  g_owner := @SCHEMA@.sys_resource(t, 'role:owner:ACCOUNT', 'ACCOUNT', '{"roles": "{owner}"}');
  foreach op in array array['READ', 'WRITE', 'DELETE', 'API', 'ROLE'] loop
    o := @SCHEMA@.v5_id('@SYSTEM@'::uuid, 'Resource', array[case when op = 'API' then 'any:API' else 'all:' || op end]);
    perform @SCHEMA@.sys_rule(t, @SCHEMA@.v5_id('@SYSTEM@'::uuid, 'Resource', array['service:ACCOUNT']), o, 'allow', 1000000,
      '{"concierge": true}', c.account);
    perform @SCHEMA@.sys_rule(t, g_owner, o, 'allow', 100000, '{"concierge": true}', c.account);
  end loop;
  return jsonb_build_object('id', t, 'name', p_name);
end $$;

-- Квартиры дома: { id, name } по имени (по возрастанию; равные по сортировке — по id).
create or replace function @SCHEMA@.tenant_list() returns table (id uuid, name text)
language plpgsql stable security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
#variable_conflict use_column
begin
  perform @SCHEMA@.auth_service_required();
  return query select a.id, a.data->>'name' from @SCHEMA@.entity a
    where a.class = 'Account' and a.tenant = '@SYSTEM@'::uuid and a.data->>'kind' = 'tenant'
    order by a.data->>'name', a.id;
end $$;

-- Удаление квартиры, в которой работает актор: консьерж — всегда, жилец — по матрице (действие tenant.delete). Вещи и
-- журнал квартиры стираются физически, креды, сессии и приглашения её — тоже; аккаунты жильцов остаются. Строка квартиры
-- удаляется раньше её прописок: проверка last_owner (trg_member_owner) квартиру без строки не проверяет.
create or replace function @SCHEMA@.tenant_delete() returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  a @SCHEMA@.entity;
  t uuid;
  n_rows int;
  classes text[];
  sig text[];
begin
  select * into c from @SCHEMA@.ctx();
  if c.account is null or c.tenant is null then
    perform @SCHEMA@.lt_fail('sql-access.no_session');
  end if;
  t := c.tenant;
  if not (c.service is null and coalesce('Service' = any (c.categories), false))
     and not coalesce((@SCHEMA@.acl_api_for(t, c.categories, c.roles, 'tenant.delete', false)->>'allow')::boolean, false) then
    perform @SCHEMA@.lt_fail('sql-access.no_right', jsonb_build_object('endpoint', 'tenant.delete'));
  end if;
  select x.* into a from @SCHEMA@.entity x where x.id = t and x.class = 'Account' for update;
  select coalesce(array_agg(distinct x.class), '{}') into classes from @SCHEMA@.entity x where x.tenant = t;
  with k as (
    delete from @SCHEMA@.secret s where s.tenant = t and s.kind = 'SESSION' and s.deleted_at is null returning s.material)
  select array_agg('session:' || left(encode(k.material, 'hex'), 16)) into sig from k;
  delete from @SCHEMA@.secret s where s.tenant = t;
  delete from @SCHEMA@.entity x where x.id = t;
  with d as (delete from @SCHEMA@.entity x where x.tenant = t returning 1) select count(*)::int into n_rows from d;
  delete from @SCHEMA@.log x where x.tenant = t;
  perform @SCHEMA@.tombstone_by(a, c.author, c.agent);
  perform @SCHEMA@.signal_raw(sig);
  perform @SCHEMA@.signal(classes || array['Account', 'member'],
    array(select t from unnest(classes)) || array['@SYSTEM@'::uuid, '@SYSTEM@'::uuid]);
  perform @SCHEMA@.acl_bump();
  return jsonb_build_object('tenant', t, 'rows', n_rows);
end $$;

-- ========================= роли прописки (их проверяют прописка и приглашения модуля входа) =========================

-- Роли прописки: массив строк — имён, а не масок ('{a,b}', '!a', запятые, крайние пробелы — отказ).
create or replace function @SCHEMA@.auth_roles_ok(p_roles jsonb) returns boolean
language sql immutable parallel safe
return jsonb_typeof(p_roles) = 'array'
   and not exists (select 1 from jsonb_array_elements(p_roles) r
                   where jsonb_typeof(r) <> 'string' or r #>> '{}' = '' or r #>> '{}' <> btrim(r #>> '{}')
                      or r #>> '{}' ~ '[,{}]' or left(r #>> '{}', 1) = '!')
   and (select count(*) from jsonb_array_elements_text(p_roles)) = (select count(distinct x) from jsonb_array_elements_text(p_roles) x);

-- Может ли субъект выдать роли p_want (массив имён) в квартире: null — да; иначе первая роль, на которую права нет;
-- пустая строка — список ролей пуст, а права на все роли (правило на ROLE без имени роли) нет.
create or replace function @SCHEMA@.role_grant_denied(p_tenant uuid, p_cats text[], p_roles text[], p_want jsonb) returns text
language plpgsql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  r text;
begin
  if coalesce(jsonb_array_length(p_want), 0) = 0 then
    return case when coalesce((@SCHEMA@.acl_role_for(p_tenant, p_cats, p_roles, null)->>'allow')::boolean, false) then null else '' end;
  end if;
  for r in select x from jsonb_array_elements_text(p_want) x loop
    if not coalesce((@SCHEMA@.acl_role_for(p_tenant, p_cats, p_roles, r)->>'allow')::boolean, false) then
      return r;
    end if;
  end loop;
  return null;
end $$;

-- То же для аккаунта p_account по его нынешним категориям и ролям в квартире; не прописан, выключен, нет такого —
-- отказ (пустая строка).
create or replace function @SCHEMA@.role_grant_denied_by(p_tenant uuid, p_account uuid, p_want jsonb) returns text
language plpgsql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  a jsonb;
  m jsonb;
begin
  select e.data into a from @SCHEMA@.entity e
  where e.id = p_account and e.class = 'Account' and e.tenant = '@SYSTEM@'::uuid and coalesce((e.data->>'enabled')::boolean, true);
  m := @SCHEMA@.member_row(p_account, p_tenant);
  if a is null or m is null then
    return '';
  end if;
  return @SCHEMA@.role_grant_denied(p_tenant,
    array(select jsonb_array_elements_text(coalesce(a->'categories', '[]'::jsonb))),
    array(select jsonb_array_elements_text(coalesce(m->'roles', '[]'::jsonb))), p_want);
end $$;

-- ========================= прописка =========================

-- В квартире остался owner — прописка с ролью owner у включённого аккаунта; иначе last_owner с именем квартиры.
-- Квартиры уже нет (tenant_delete удаляет её строку раньше прописок) — проверять нечего. Строка квартиры — замок (no key
-- update: вставке прописки со ссылкой на квартиру не мешает): два одновременных снятия роли owner (выписки двух
-- последних owner) идут по очереди, и второе видит итог первого — volatile, каждый запрос со свежим снимком.
create or replace function @SCHEMA@.member_owner_check(p_tenant uuid) returns void
language plpgsql volatile
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  v_name text;
begin
  select a.data->>'name' into v_name from @SCHEMA@.entity a where a.id = p_tenant and a.class = 'Account' for no key update;
  if not found then
    return;
  end if;
  if not exists (select 1 from @SCHEMA@.entity x
                 join @SCHEMA@.entity u on u.id = (x.links->>'User')::uuid and u.class = 'Account' and u.tenant = '@SYSTEM@'::uuid
                 where x.class = 'member' and x.tenant = p_tenant
                   and coalesce(x.data->'roles' ? 'owner', false) and coalesce((u.data->>'enabled')::boolean, true)) then
    perform @SCHEMA@.lt_fail('sql-access.last_owner', jsonb_build_object('name', coalesce(v_name, p_tenant::text)),
      jsonb_build_object('tenant', p_tenant, 'name', v_name));
  end if;
end $$;

-- Прописать существующий аккаунт в квартире актора (5.0, ADR 0001) — без приглашения и без модуля входа: так работают
-- дом из чистого SQL и служба, которая сама заводит людей. Кто может: консьерж (служба) и владелец квартиры — жилец
-- с ролью owner, которому матрица разрешает выдать эти роли (то же право, что у приглашения: role_grant_denied).
-- Жилец без роли owner — member_add_denied, даже если звать ему можно: приглашение человек принимает сам, а прописка
-- без приглашения его согласия не спрашивает. Аккаунта нет или он отключён — account_unavailable; уже прописан —
-- already_member. Прямая вставка строки member по-прежнему только у консьержа (trg_entity_acl, member_invite_only).
-- Ответ: { id, account, tenant, roles }.
create or replace function @SCHEMA@.member_add(p_account uuid, p_roles jsonb default '[]'::jsonb) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  svc boolean;
  v_roles jsonb := coalesce(p_roles, '[]'::jsonb);
  bad text;
  mid uuid;
begin
  select * into c from @SCHEMA@.ctx();
  if c.account is null or c.tenant is null then
    perform @SCHEMA@.lt_fail('sql-access.no_session');
  end if;
  if not @SCHEMA@.auth_roles_ok(v_roles) then
    perform @SCHEMA@.lt_fail('sql-access.roles_args');
  end if;
  svc := c.service is null and coalesce('Service' = any (c.categories), false);
  if not svc then
    if not coalesce(c.roles @> array['owner'], false) then
      perform @SCHEMA@.lt_fail('sql-access.member_add_denied');
    end if;
    bad := @SCHEMA@.role_grant_denied(c.tenant, c.categories, c.roles, v_roles);
    if bad = '' then
      perform @SCHEMA@.lt_fail('sql-access.member_add_denied');
    elsif bad is not null then
      perform @SCHEMA@.lt_fail('sql-access.role_denied', jsonb_build_object('role', bad));
    end if;
  end if;
  -- строка аккаунта — замок: удаление аккаунта и прописка одного человека идут по очереди
  perform 1 from @SCHEMA@.entity a
  where a.id = p_account and a.class = 'Account' and a.tenant = '@SYSTEM@'::uuid for no key update;
  if not found or not @SCHEMA@.auth_enabled(p_account) or not @SCHEMA@.tenant_ok(c.tenant) then
    perform @SCHEMA@.lt_fail('sql-access.account_unavailable');
  end if;
  if @SCHEMA@.member_row(p_account, c.tenant) is not null then
    perform @SCHEMA@.lt_fail('sql-access.already_member');
  end if;
  mid := @SCHEMA@.v5_id(c.tenant, 'member', array[p_account::text, c.tenant::text]);
  perform @SCHEMA@.sys_create(mid, 'member', c.tenant, jsonb_build_object('User', p_account, 'Tenant', c.tenant),
    jsonb_build_object('roles', v_roles));
  perform @SCHEMA@.signal(array['member'], array[c.tenant]);
  return jsonb_build_object('id', mid, 'account', p_account, 'tenant', c.tenant, 'roles', v_roles);
end $$;

-- Завести человека (аккаунт вида person) — служба (консьерж сам по себе, не от имени жильца), без модуля входа: дом из
-- чистого SQL заводит людей так, а входить им — ключом от службы (key_issue_for) (5.0, ADR 0001). Контакта и пароля у
-- такого аккаунта нет — их даёт модуль входа. Имя — от 1 до 200 знаков, пробельные знаки по краям отбрасываются; иначе
-- name_args. Ответ — id аккаунта; прописать его — member_add.
create or replace function @SCHEMA@.account_create(p_name text) returns uuid
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  v_name text := regexp_replace(coalesce(p_name, ''), '^\s+|\s+$', '', 'g');
  acc uuid;
begin
  perform @SCHEMA@.auth_service_required();
  select * into c from @SCHEMA@.ctx();
  if c.service is not null then
    perform @SCHEMA@.lt_fail('sql-access.not_service');
  end if;
  if v_name = '' or char_length(v_name) > 200 then
    perform @SCHEMA@.lt_fail('sql-access.name_args');
  end if;
  acc := @SCHEMA@.uuid_v5('@SYSTEM@'::uuid, @SCHEMA@.v5_name('Account', array[gen_random_uuid()::text]));
  perform @SCHEMA@.sys_create(acc, 'Account', '@SYSTEM@'::uuid, '{}',
    jsonb_build_object('name', v_name, 'categories', '["User"]'::jsonb, 'enabled', true, 'kind', 'person'));
  return acc;
end $$;

-- Выдать человеку ключ API в квартире — служба (консьерж сам по себе), квартира — выбранная службой (letopis.tenant,
-- db.in()), человек там прописан и включён; нет или отключён — account_unavailable, не прописан — account_not_member. Так человек дома без модуля входа получает первый
-- ключ (5.0, ADR 0001). Владельцу квартиры это не дано намеренно: иначе он мог бы выдать себе ключ чужого человека и
-- входить за него. Ключ — как у key_issue_apikey: lts_ и 48 шестнадцатеричных знаков, отдаётся один раз, в базе —
-- хэш; срок — p_ttl, не задан — 365 дней.
create or replace function @SCHEMA@.key_issue_for(p_account uuid, p_name text default null, p_ttl interval default null)
returns table (key text, id uuid)
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
#variable_conflict use_variable
declare
  c record;
  k text;
  cid uuid;
  i int;
begin
  perform @SCHEMA@.auth_service_required();
  select * into c from @SCHEMA@.ctx();
  if c.service is not null then
    perform @SCHEMA@.lt_fail('sql-access.not_service');
  end if;
  if c.tenant is null or c.tenant = '@SYSTEM@'::uuid then
    perform @SCHEMA@.lt_fail('sql-access.no_session');
  end if;
  if not @SCHEMA@.auth_enabled(p_account)
     or not exists (select 1 from @SCHEMA@.entity a where a.id = p_account and a.class = 'Account'
                      and a.tenant = '@SYSTEM@'::uuid and a.data->>'kind' = 'person') then
    perform @SCHEMA@.lt_fail('sql-access.account_unavailable');
  end if;
  -- аккаунт есть, но не прописан здесь — своя причина: «не найден» сбивал с толку (проверка 5.0 по сценариям, #85)
  if @SCHEMA@.member_row(p_account, c.tenant) is null then
    perform @SCHEMA@.lt_fail('sql-access.account_not_member');
  end if;
  for i in 1 .. 5 loop
    k := 'lts_' || encode(@PGCRYPTO@.gen_random_bytes(24), 'hex');
    begin
      insert into @SCHEMA@.secret as x (account, tenant, kind, ident, material, meta, expires_at)
      values (p_account, c.tenant, 'APIKEY', left(k, 12), @SCHEMA@.token_hash(k),
              jsonb_strip_nulls(jsonb_build_object('name', p_name, 'by', c.account)),
              clock_timestamp() + coalesce(p_ttl, interval '365 days'))
      returning x.id into cid;
      key := k;
      id := cid;
      return next;
      return;
    exception when unique_violation then
      null; -- совпал префикс: новый ключ
    end;
  end loop;
  perform @SCHEMA@.lt_raise('40001', 'sql-access.apikey_prefix_conflict', '{}'::jsonb);
end $$;

-- Ключи аккаунта — служба (консьерж сам по себе, не от имени жильца): ключи API и пары ключ + секрет во всех квартирах
-- дома, без секретного материала; действующие (не отозваны и не истекли). Так служба находит ключ, который надо
-- отозвать, на доме без модуля входа: жилец сам отзывает ключ только после недавнего входа паролем или кодом
-- (key_revoke), а их там нет (5.0, #81). Свои ключи служба видит так же — p_account = её аккаунт. Аккаунта нет —
-- пустой ответ.
-- 5.1: в ответе появилась колонка enabled — тип ответа другой, create or replace его не меняет
drop function if exists @SCHEMA@.key_list_for(uuid);
create or replace function @SCHEMA@.key_list_for(p_account uuid)
returns table (id uuid, kind text, ident text, tenant uuid, enabled boolean, meta jsonb, created_at timestamptz, expires_at timestamptz)
language plpgsql stable security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
#variable_conflict use_column
declare
  c record;
begin
  perform @SCHEMA@.auth_service_required();
  select * into c from @SCHEMA@.ctx();
  if c.service is not null then
    perform @SCHEMA@.lt_fail('sql-access.not_service');
  end if;
  return query
    select s.id, s.kind, s.ident, s.tenant, coalesce((s.meta->>'enabled')::boolean, true), s.meta - 'enabled' - 'attempts' - 'last_step' - 'fails' - 'locked_until',
           s.created_at, s.expires_at
    from @SCHEMA@.secret s
    where s.account = p_account and s.kind in ('APIKEY', 'KEYSECRET') and s.deleted_at is null
      and (s.expires_at is null or s.expires_at > clock_timestamp())
    order by s.created_at, s.id;
end $$;

-- Отозвать ключ аккаунта — служба (консьерж сам по себе): ключ API или пару ключ + секрет по id из key_list_for; вместе
-- с ключом гаснут сессии, открытые по нему (auth_kill_cred), — программа с украденным ключом теряет доступ сразу.
-- Свой прежний ключ служба отзывает так же; ключ, которым открыта её нынешняя сессия (ключ пропуска), — отказ
-- key_is_own_pass. Ключа нет, он уже
-- отозван или принадлежит другому аккаунту — false. Недавний интерактивный вход не нужен: его нет у службы (5.0, #81).
create or replace function @SCHEMA@.key_revoke_for(p_account uuid, p_id uuid) returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  cr record;
begin
  perform @SCHEMA@.auth_service_required();
  select * into c from @SCHEMA@.ctx();
  if c.service is not null then
    perform @SCHEMA@.lt_fail('sql-access.not_service');
  end if;
  select s.kind into cr from @SCHEMA@.secret s
  where s.id = p_id and s.account = p_account and s.kind in ('APIKEY', 'KEYSECRET') and s.deleted_at is null
  -- как у key_revoke: вход по этому ключу, начатый раньше, отзыв дожидается, начатый позже — ключа уже не находит
  for update;
  if cr.kind is null then
    return false;
  end if;
  -- ключ, которым открыта нынешняя сессия службы, — это ключ её пропуска (connect(пропуск)) или ключ службы SQL-файла:
  -- отзыв оставил бы дом без входа по пропуску (новые connect — no_session), поэтому отказ; смена — setup({ rotate: true })
  -- или letopis sql --rotate-key
  if p_account = c.account and exists (select 1 from @SCHEMA@.secret x where x.id = c.session and x.meta->>'cred' = p_id::text) then
    perform @SCHEMA@.lt_fail('sql-access.key_is_own_pass');
  end if;
  update @SCHEMA@.secret s set deleted_at = clock_timestamp() where s.id = p_id;
  perform @SCHEMA@.auth_kill_cred(p_account, p_id, case when p_account = c.account then c.session end);
  return true;
end $$;

-- Выключить или включить ключ аккаунта — служба (консьерж сам по себе), как key_revoke_for: ключ API или пара ключ +
-- секрет по id из key_list_for. Выключенный ключ остаётся в списке (enabled = false), вход по нему отклоняют
-- login_apikey и login_keysecret, сессии, открытые по нему, гаснут сразу; включение возвращает вход. Ключ пропуска
-- службы выключить нельзя — key_is_own_pass. Ключа нет, он отозван, истёк или чужой — false (5.1, #100).
create or replace function @SCHEMA@.key_set_enabled_for(p_account uuid, p_id uuid, p_enabled boolean) returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  cr record;
begin
  perform @SCHEMA@.auth_service_required();
  select * into c from @SCHEMA@.ctx();
  if c.service is not null then
    perform @SCHEMA@.lt_fail('sql-access.not_service');
  end if;
  if p_enabled is null then
    perform @SCHEMA@.lt_fail('sql-access.key_enabled_null');
  end if;
  select s.kind into cr from @SCHEMA@.secret s
  where s.id = p_id and s.account = p_account and s.kind in ('APIKEY', 'KEYSECRET') and s.deleted_at is null
    and (s.expires_at is null or s.expires_at > clock_timestamp())
  -- как у отзыва: вход по этому ключу, начатый раньше, выключение дожидается, начатый позже — видит метку
  for update;
  if cr.kind is null then
    return false;
  end if;
  if not p_enabled and p_account = c.account
     and exists (select 1 from @SCHEMA@.secret x where x.id = c.session and x.meta->>'cred' = p_id::text) then
    perform @SCHEMA@.lt_fail('sql-access.key_is_own_pass');
  end if;
  update @SCHEMA@.secret s set meta = coalesce(s.meta, '{}'::jsonb) || jsonb_build_object('enabled', p_enabled) where s.id = p_id;
  if not p_enabled then
    perform @SCHEMA@.auth_kill_cred(p_account, p_id, case when p_account = c.account then c.session end);
  end if;
  return true;
end $$;

-- Прописка потеряла роль owner — правкой ролей (в том числе me.acl.roles), переносом на другой аккаунт или
-- удалением (выписка, me.acl.roles(аккаунт, null), удаление прописки цепочкой, удаление аккаунта); кто бы ни правил:
-- жилец, консьерж, функция владельца. Квартира осталась без owner — отказ last_owner (member_owner_check).
-- Срабатывает для всех ролей: функции владельца (member_leave, account_remove) тоже удаляют прописки.
create or replace function @SCHEMA@.trg_member_owner() returns trigger
language plpgsql security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
begin
  if not coalesce(OLD.data->'roles' ? 'owner', false)
     or (TG_OP = 'UPDATE' and coalesce(NEW.data->'roles' ? 'owner', false)
         and NEW.links->>'User' is not distinct from OLD.links->>'User' and NEW.tenant = OLD.tenant) then
    return null;
  end if;
  perform @SCHEMA@.member_owner_check(OLD.tenant);
  return null;
end $$;

create or replace trigger entity_member_owner after update or delete on @SCHEMA@.entity
  for each row when (OLD.class = 'member') execute function @SCHEMA@.trg_member_owner();
alter table @SCHEMA@.entity enable always trigger entity_member_owner;

-- Люди квартиры актора (me.acl.people()): [{ account, name, roles }] по имени, затем по id аккаунта. Только те, чью
-- прописку (member) в этой квартире актор видит по матрице, — то же условие, что у чтения member под RLS (row_visible):
-- хозяин и консьерж в квартире — всех, жилец без правила на чтение member — только себя, с правилом — тех, кого оно
-- открывает. Имя берётся из строки Account: она лежит вне квартиры, и цепочкой чужую не прочитать, — поэтому функция
-- владельца. Людей других квартир так не узнать: прописки берутся только из квартиры сессии. Контактов в ответе нет.
create or replace function @SCHEMA@.member_people() returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  plan jsonb;
begin
  select * into c from @SCHEMA@.ctx();
  if c.account is null or c.tenant is null then
    perform @SCHEMA@.lt_fail('sql-access.no_session');
  end if;
  plan := @SCHEMA@.acl_plan_cached(c.account, c.tenant, c.categories, c.roles, 'READ');
  return (select coalesce(jsonb_agg(jsonb_build_object('account', a.id, 'name', coalesce(a.data->>'name', ''),
                   'roles', case when jsonb_typeof(m.data->'roles') = 'array' then m.data->'roles' else '[]'::jsonb end)
                   order by a.data->>'name', a.id), '[]'::jsonb)
          from @SCHEMA@.entity m
          join @SCHEMA@.entity a on a.class = 'Account' and a.tenant = '@SYSTEM@'::uuid
            and a.id = case when pg_input_is_valid(m.links->>'User', 'uuid') then (m.links->>'User')::uuid end
          where m.class = 'member' and m.tenant = c.tenant
            and @SCHEMA@.row_visible(m.tenant, m.class, m.id, m.owner, m.tags, m.data, m.links, c.tenant, c.account, plan));
end $$;

-- Выписаться самому из квартиры своей сессии: последний owner — нельзя (trg_member_owner). Строки жильца в квартире
-- переходят ей, его креды и сессии в ней гаснут (trg_member_ad).
create or replace function @SCHEMA@.member_leave() returns void
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  m @SCHEMA@.entity;
begin
  select * into c from @SCHEMA@.auth_self(false);
  select x.* into m from @SCHEMA@.entity x
  where x.id = @SCHEMA@.v5_id(c.tenant, 'member', array[c.account::text, c.tenant::text]) and x.class = 'member' for update;
  if m.id is null then
    perform @SCHEMA@.lt_fail('sql-core.no_membership');
  end if;
  perform @SCHEMA@.owner_to_tenant(c.tenant, c.account);
  delete from @SCHEMA@.entity x where x.id = m.id;
  perform @SCHEMA@.tombstone_by(m, c.account, null);
  perform @SCHEMA@.signal(array['member'], array[c.tenant]);
  perform @SCHEMA@.acl_bump();
end $$;

-- Прописка удалена (выписка, удаление квартиры или аккаунта) — креды, коды и сессии аккаунта в этой квартире гаснут.
-- Срабатывает для всех ролей, в том числе владельца схемы.
create or replace function @SCHEMA@.trg_member_ad() returns trigger
language plpgsql security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  acc uuid;
  sig text[];
begin
  if OLD.class <> 'member' or not pg_input_is_valid(OLD.links->>'User', 'uuid') then
    return OLD;
  end if;
  acc := (OLD.links->>'User')::uuid;
  with k as (
    delete from @SCHEMA@.secret s where s.account = acc and s.tenant = OLD.tenant and s.kind = 'SESSION' and s.deleted_at is null
    returning s.material)
  select array_agg('session:' || left(encode(k.material, 'hex'), 16)) into sig from k;
  delete from @SCHEMA@.secret s where s.account = acc and s.tenant = OLD.tenant and s.kind not in ('KEY', 'LOCK', 'CONCIERGE', 'INVITE', 'IDENT');
  perform @SCHEMA@.signal_raw(sig);
  return OLD;
end $$;

create or replace trigger entity_member_ad after delete on @SCHEMA@.entity
  for each row when (OLD.class = 'member') execute function @SCHEMA@.trg_member_ad();
alter table @SCHEMA@.entity enable always trigger entity_member_ad;

-- Удалить свой аккаунт целиком: все прописки (последний owner где-то — нельзя), ключи и сессии; строки жильца переходят
-- квартирам. Нужен недавний интерактивный вход.
create or replace function @SCHEMA@.account_delete_self() returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
begin
  select * into c from @SCHEMA@.auth_self(true);
  return @SCHEMA@.account_remove(c.account);
end $$;

-- Удалить аккаунт жильца — консьерж (db.deleteAccount): аккаунт один на весь дом, а консьерж в квартире (in, as)
-- работает в одной. Всё как у account_delete_self: прописки (последний owner где-то — last_owner), ключи, контакт и
-- сессии; строки жильца переходят квартирам. Не аккаунт жильца (квартира, консьерж, нет такого) — account_not_found.
create or replace function @SCHEMA@.account_delete(p_account uuid) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
begin
  perform @SCHEMA@.auth_service_required();
  return @SCHEMA@.account_remove(p_account);
end $$;

-- ========================= ключи жильца (сам, в квартире своей сессии) =========================

-- Ключи аккаунта в квартире сессии — без секретного материала.
create or replace function @SCHEMA@.key_list()
returns table (id uuid, kind text, ident text, enabled boolean, meta jsonb, created_at timestamptz, expires_at timestamptz)
language plpgsql stable security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
#variable_conflict use_column
declare
  c record;
begin
  select * into c from @SCHEMA@.auth_self(false);
  return query
    select s.id, s.kind, case when s.kind = 'TOTP' then null else s.ident end, coalesce((s.meta->>'enabled')::boolean, true),
           s.meta - 'enabled' - 'attempts' - 'last_step' - 'fails' - 'locked_until', s.created_at, s.expires_at
    from @SCHEMA@.secret s
    where s.account = c.account and s.tenant = c.tenant and s.kind not in ('SESSION', 'KEY', 'LOCK', 'INVITE', 'CONCIERGE', 'IDENT')
      and s.kind !~ '^OTP' and s.deleted_at is null and (s.expires_at is null or s.expires_at > clock_timestamp())
    order by s.created_at, s.id;
end $$;

-- Ключ API: lts_ и 48 шестнадцатеричных знаков; отдаётся один раз, в базе — sha256, в ident — префикс. Открывает
-- квартиру сессии. Срок — p_ttl, не задан — 365 дней.
create or replace function @SCHEMA@.key_issue_apikey(p_name text default null, p_ttl interval default null)
returns table (key text, id uuid)
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
#variable_conflict use_variable
declare
  c record;
  k text;
  cid uuid;
  i int;
begin
  select * into c from @SCHEMA@.auth_self(true);
  for i in 1 .. 5 loop
    k := 'lts_' || encode(@PGCRYPTO@.gen_random_bytes(24), 'hex');
    begin
      insert into @SCHEMA@.secret as x (account, tenant, kind, ident, material, meta, expires_at)
      values (c.account, c.tenant, 'APIKEY', left(k, 12), @SCHEMA@.token_hash(k),
              jsonb_strip_nulls(jsonb_build_object('name', p_name)), clock_timestamp() + coalesce(p_ttl, interval '365 days'))
      returning x.id into cid;
      key := k;
      id := cid;
      return next;
      return;
    exception when unique_violation then
      null; -- совпал префикс: новый ключ
    end;
  end loop;
  perform @SCHEMA@.lt_raise('40001', 'sql-access.apikey_prefix_conflict', '{}'::jsonb);
end $$;

-- Пара ключ + секрет: ключ — открытый идентификатор, секрет отдаётся один раз, в базе — sha256.
-- Срок пары — p_ttl, не задан — 365 дней (как у ключа API); истёкшая пара не входит (login_keysecret).
drop function if exists @SCHEMA@.key_issue_keysecret(text);
create or replace function @SCHEMA@.key_issue_keysecret(p_name text default null, p_ttl interval default null)
returns table (key text, secret text, id uuid)
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
#variable_conflict use_variable
declare
  c record;
  k text := encode(@PGCRYPTO@.gen_random_bytes(8), 'hex');
  s text := encode(@PGCRYPTO@.gen_random_bytes(24), 'hex');
begin
  select * into c from @SCHEMA@.auth_self(true);
  insert into @SCHEMA@.secret as x (account, tenant, kind, ident, material, meta, expires_at)
  values (c.account, c.tenant, 'KEYSECRET', k, @SCHEMA@.token_hash(s), jsonb_strip_nulls(jsonb_build_object('name', p_name)),
          clock_timestamp() + coalesce(p_ttl, interval '365 days'))
  returning x.id into id;
  key := k;
  secret := s;
  return next;
end $$;

-- Отозвать свой ключ в квартире сессии. Ключ API и пара ключ + секрет гасят только свои сессии, прочие креды —
-- остальные сессии жильца в квартире; текущую — если p_keep_current = false. Нет такого ключа — false.
create or replace function @SCHEMA@.key_revoke(p_id uuid, p_keep_current boolean default true) returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  cr record;
begin
  select * into c from @SCHEMA@.auth_self(true);
  select s.kind into cr from @SCHEMA@.secret s
  where s.id = p_id and s.account = c.account and s.tenant = c.tenant
    and s.kind not in ('SESSION', 'KEY', 'LOCK', 'INVITE', 'CONCIERGE', 'IDENT') and s.deleted_at is null
  -- строка креда — под блокировкой: вход по этому ключу, начатый раньше, отзыв дожидается (его сессию гасит
  -- auth_kill_cred ниже), начатый позже — ждёт отзыва и ключа уже не находит
  for update;
  if cr.kind is null then
    return false;
  end if;
  update @SCHEMA@.secret s set deleted_at = clock_timestamp() where s.id = p_id;
  if cr.kind in ('APIKEY', 'KEYSECRET') then
    perform @SCHEMA@.auth_kill_cred(c.account, p_id, case when p_keep_current then c.session end);
  else
    perform @SCHEMA@.auth_kill(c.account, c.tenant, case when p_keep_current then c.session end);
  end if;
  return true;
end $$;

-- Выключить или включить свой способ входа в квартире сессии (пароль, внешний вход, ключ API, пара ключ + секрет) — как
-- key_revoke, после недавнего входа паролем или кодом (auth_self(true)). Выключенный способ остаётся в списке key_list
-- (enabled = false), вход им отклоняют функции входа; при выключении гаснут его сессии: у ключа — открытые по нему,
-- у прочих — остальные сессии жильца в квартире; текущую — если p_keep_current = false. Нет такого способа — false
-- (5.1, #100).
create or replace function @SCHEMA@.key_set_enabled(p_id uuid, p_enabled boolean, p_keep_current boolean default true) returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  cr record;
begin
  select * into c from @SCHEMA@.auth_self(true);
  if p_enabled is null then
    perform @SCHEMA@.lt_fail('sql-access.key_enabled_null');
  end if;
  select s.kind into cr from @SCHEMA@.secret s
  where s.id = p_id and s.account = c.account and s.tenant = c.tenant
    and s.kind not in ('SESSION', 'KEY', 'LOCK', 'INVITE', 'CONCIERGE', 'IDENT', 'TOTP') and s.kind not like 'OTP%'
    and s.deleted_at is null
  for update;
  if cr.kind is null then
    return false;
  end if;
  update @SCHEMA@.secret s set meta = coalesce(s.meta, '{}'::jsonb) || jsonb_build_object('enabled', p_enabled) where s.id = p_id;
  if not p_enabled then
    if cr.kind in ('APIKEY', 'KEYSECRET') then
      perform @SCHEMA@.auth_kill_cred(c.account, p_id, case when p_keep_current then c.session end);
    else
      perform @SCHEMA@.auth_kill(c.account, c.tenant, case when p_keep_current then c.session end);
    end if;
  end if;
  return true;
end $$;

-- ========================= имя аккаунта (на весь дом) =========================

-- Сменить имя аккаунта актора (me.changeName(имя)): аккаунт один на дом — новое имя сразу видно во всех квартирах
-- человека (member_people, invite_from, его строка Account). Имя — от 1 до 200 знаков, пробельные знаки по краям
-- отбрасываются; иначе name_args. Кто может: сам жилец со своей сессии после недавнего входа (auth_self(true)) и
-- консьерж от имени жильца (db.as: за человека ручается приложение, недавний вход не нужен); консьерж сам по себе —
-- resident_only. Меняется только имя аккаунта актора: чужое имя этой функцией не сменить. Строка Account лежит вне
-- квартиры, цепочкой её не править (RLS), — поэтому функция владельца; правка — обычная новая версия строки (автор —
-- человек, агент — консьерж, если правил он) с записью в журнал и сигналом. То же имя — без новой версии. { name }.
create or replace function @SCHEMA@.account_rename(p_name text) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  v_name text := regexp_replace(coalesce(p_name, ''), '^\s+|\s+$', '', 'g');
  e @SCHEMA@.entity;
begin
  select * into c from @SCHEMA@.ctx();
  if c.account is null then
    perform @SCHEMA@.lt_fail('sql-access.no_session');
  end if;
  if c.service is null then
    -- сам жилец: своя сессия и недавний вход; консьерж без жильца — resident_only
    perform @SCHEMA@.auth_self(true);
  end if;
  if v_name = '' or char_length(v_name) > 200 then
    perform @SCHEMA@.lt_fail('sql-access.name_args');
  end if;
  update @SCHEMA@.entity x
     set data = x.data || jsonb_build_object('name', v_name),
         rev = x.rev + 1,
         at = greatest(@SCHEMA@.now_ts(), x.at + interval '1 microsecond'),
         author = c.account, agent = c.agent, op = 'update',
         reason = nullif(current_setting('letopis.reason', true), ''),
         cv = coalesce((@SCHEMA@.class_row(x.class, x.tenant)).rev, x.cv)
   where x.id = c.account and x.class = 'Account' and x.tenant = '@SYSTEM@'::uuid and x.data->>'kind' = 'person'
     and x.data->>'name' is distinct from v_name
  returning x.* into e;
  if e.id is not null then
    perform @SCHEMA@.log_version(e);
  end if;
  return jsonb_build_object('name', v_name);
end $$;

-- ========================= сессия =========================

-- Продление текущей сессии (библиотека — не чаще раза в минуту). Новый срок — от сейчас, но не дольше срока, выданного
-- при входе (meta.ttl): продление не делает сессию вечной.
create or replace function @SCHEMA@.session_refresh(p_ttl interval default interval '7 days') returns timestamptz
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  e timestamptz;
  k boolean;
begin
  select * into c from @SCHEMA@.ctx();
  perform @SCHEMA@.auth_session_required(c.account);
  -- продление не выходит за предел жизни сессии (session_end): 30 дней от входа, у сессии ключа — срок ключа
  update @SCHEMA@.secret s
     set expires_at = least(greatest(s.expires_at, clock_timestamp()
           + least(coalesce(p_ttl, interval '7 days'), coalesce((s.meta->>'ttl')::interval, interval '7 days'))),
           @SCHEMA@.session_end(s.meta))
  where s.id = c.session returning s.expires_at, s.meta->'methods' ?| array['APIKEY', 'KEYSECRET'] into e, k;
  -- ключ сессии уже истёк: отказ, а не срок из прошлого (у прочих сессий за пределом 30 дней — прежний ответ)
  if k and (e is null or e <= clock_timestamp()) then
    perform @SCHEMA@.lt_fail('sql-access.no_session');
  end if;
  return e;
end $$;

-- Выход: гасит текущую сессию.
create or replace function @SCHEMA@.session_logout() returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  m bytea;
begin
  select * into c from @SCHEMA@.ctx();
  perform @SCHEMA@.auth_session_required(c.account);
  update @SCHEMA@.secret s set deleted_at = clock_timestamp() where s.id = c.session and s.deleted_at is null returning s.material into m;
  perform @SCHEMA@.signal_raw(array['session:' || left(encode(m, 'hex'), 16)]);
  return m is not null;
end $$;

-- Выход везде в этой квартире: все сессии жильца в квартире сессии.
create or replace function @SCHEMA@.session_logout_all() returns int
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
begin
  select * into c from @SCHEMA@.auth_self(false);
  return @SCHEMA@.auth_kill(c.account, c.tenant, null);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'auth_recent()', 'auth_kind_ok(text)', 'auth_session_required(uuid)', 'auth_service_required()',
    'auth_self(boolean)', 'auth_enabled(uuid)', 'account_tenants(uuid)', 'tenant_name_of(uuid)',
    'auth_kill(uuid, uuid, uuid)', 'auth_kill_cred(uuid, uuid, uuid)', 'auth_throttle(text, text, int, interval, interval)', 'auth_throttled(timestamptz)',
    'login_keysecret(text, text, interval)', 'login_apikey_for(text, interval)', 'session_required()', 'session_whoami()',
    'tenant_create(text)', 'tenant_list()', 'tenant_delete()', 'auth_roles_ok(jsonb)',
    'role_grant_denied(uuid, text[], text[], jsonb)', 'role_grant_denied_by(uuid, uuid, jsonb)', 'member_owner_check(uuid)', 'member_add(uuid, jsonb)', 'account_create(text)', 'key_issue_for(uuid, text, interval)', 'key_list_for(uuid)', 'key_revoke_for(uuid, uuid)', 'key_set_enabled_for(uuid, uuid, boolean)', 'trg_member_owner()',
    'member_people()', 'member_leave()', 'trg_member_ad()', 'account_delete_self()',
    'account_delete(uuid)', 'key_list()', 'key_issue_apikey(text, interval)', 'key_issue_keysecret(text, interval)',
    'key_revoke(uuid, boolean)', 'key_set_enabled(uuid, boolean, boolean)', 'account_rename(text)', 'session_refresh(interval)', 'session_logout()',
    'session_logout_all()'] loop
    execute format('alter function @SCHEMA@.%s owner to @OWNER@', f);
    execute format('revoke all on function @SCHEMA@.%s from public', f);
  end loop;
end $$;
grant execute on function
  @SCHEMA@.login_keysecret(text, text, interval), @SCHEMA@.login_apikey_for(text, interval), @SCHEMA@.session_required(),
  @SCHEMA@.session_whoami(), @SCHEMA@.tenant_create(text), @SCHEMA@.tenant_list(),
  @SCHEMA@.tenant_delete(), @SCHEMA@.member_add(uuid, jsonb), @SCHEMA@.account_create(text), @SCHEMA@.key_issue_for(uuid, text, interval), @SCHEMA@.key_list_for(uuid), @SCHEMA@.key_revoke_for(uuid, uuid), @SCHEMA@.key_set_enabled_for(uuid, uuid, boolean), @SCHEMA@.member_people(), @SCHEMA@.member_leave(),
  @SCHEMA@.account_delete_self(), @SCHEMA@.account_delete(uuid), @SCHEMA@.key_list(),
  @SCHEMA@.key_issue_apikey(text, interval), @SCHEMA@.key_issue_keysecret(text, interval), @SCHEMA@.key_revoke(uuid, boolean), @SCHEMA@.key_set_enabled(uuid, boolean, boolean),
  @SCHEMA@.account_rename(text), @SCHEMA@.session_refresh(interval), @SCHEMA@.session_logout(),
  @SCHEMA@.session_logout_all() to @APP@;
