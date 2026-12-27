-- letopis — сессии и контекст запроса.
-- Каждая операция библиотеки — транзакция, первые операторы которой выставляют letopis.token, у консьержа — ещё
-- letopis.tenant (квартира, в которой он работает: db.in) и letopis.account (жилец, от имени которого он работает:
-- db.as), через set_config(…, true). Без настоящего токена настройки ничего не дают: сессия ищется по хэшу токена (token_hash).
--
-- Кто есть кто:
--   консьерж — аккаунт System с категорией Service; его сессия не привязана к квартире (tenant = System); он работает
--              в любой включённой квартире без прописки и может действовать от имени прописанного в ней жильца;
--   жилец    — аккаунт с kind = 'person'; его сессия привязана к квартире ключа, которым он вошёл (secret.tenant), и
--              работает только в ней, пока он там прописан;
--   квартира — аккаунт System с kind = 'tenant'.

-- Квартира включена.
create or replace function @SCHEMA@.tenant_ok(p_tenant uuid) returns boolean
language sql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
return exists (select 1 from @SCHEMA@.entity e
               where e.id = p_tenant and e.class = 'Account' and e.tenant = '@SYSTEM@'::uuid
                 and e.data->>'kind' = 'tenant' and coalesce((e.data->>'enabled')::boolean, true));

-- Прописка аккаунта в квартире: строка member или null.
-- plpgsql: v5_id появляется позже (30-validate.sql), тело на стандартном SQL разбиралось бы при создании.
create or replace function @SCHEMA@.member_row(p_account uuid, p_tenant uuid) returns jsonb
language plpgsql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
begin
  return (select x.data from @SCHEMA@.entity x
          where x.id = @SCHEMA@.v5_id(p_tenant, 'member', array[p_account::text, p_tenant::text])
            and x.class = 'member' and x.tenant = p_tenant);
end $$;

-- Хэш секрета входа (токен сессии, ключ API, секрет пары, код, токен приглашения) — в два шага:
--   H1 = sha256('letopis:secret:' || значение) — его передаёт библиотека (`sha256:<64 hex H1>`): журнал сервера с
--        параметрами запросов значения не хранит; значение без префикса тоже принимается;
--   H2 = sha256(H1) — его хранит secret.material, с ним сверяют все функции входа.
-- Хранимое H2 на вход не подать: оно будет принято как H1 и не совпадёт со своим sha256, поэтому копия базы входа не
-- даёт. Пишут material и сверяют его только через эту функцию.
create or replace function @SCHEMA@.token_hash(p_tok text) returns bytea
language sql immutable parallel safe
return sha256(case when p_tok ~ '^sha256:[0-9a-f]{64}$' then decode(substr(p_tok, 8), 'hex')
                   else sha256(convert_to('letopis:secret:' || coalesce(p_tok, ''), 'UTF8')) end);

-- Контекст запроса: актор (аккаунт, от имени которого идёт работа), рабочая квартира, автор и агент версии, категории
-- актора и его метки (roles) в квартире, сессия и консьерж (при работе от имени жильца). Только читает. Нет токена или
-- сессии — пустой контекст; работа вне своей квартиры, без прописки и запрещённая подмена — ошибка: молча работать в
-- другой квартире или от другого имени нельзя.
create or replace function @SCHEMA@.ctx(out account uuid, out tenant uuid, out author uuid, out agent text,
  out categories text[], out roles text[], out session uuid, out service uuid)
language plpgsql stable security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
#variable_conflict use_variable
declare
  tok text := nullif(current_setting('letopis.token', true), '');
  imp text := nullif(current_setting('letopis.account', true), '');
  want text := nullif(current_setting('letopis.tenant', true), '');
  s record;
  a record;
  m jsonb;
  svc boolean;
begin
  if tok is null then
    return;
  end if;
  select x.id, x.account, x.tenant into s
  from @SCHEMA@.secret x
  where x.kind = 'SESSION' and x.deleted_at is null
    and x.material = @SCHEMA@.token_hash(tok)
    and (x.expires_at is null or x.expires_at > clock_timestamp());
  if s.id is null then
    return;
  end if;
  select e.id, e.data into a from @SCHEMA@.entity e
  where e.id = s.account and e.class = 'Account' and e.tenant = '@SYSTEM@'::uuid and coalesce((e.data->>'enabled')::boolean, true);
  if a.id is null then
    return;
  end if;
  session := s.id;
  account := s.account;
  svc := coalesce(a.data->'categories' ? 'Service', false);
  if svc then
    -- консьерж: квартира — та, что выбрал db.in(); без неё — ни одной (вещей нет)
    if want is not null then
      if not pg_input_is_valid(want, 'uuid') then
        perform @SCHEMA@.lt_fail('sql-core.tenant_not_id');
      end if;
      -- System — общие классы дома (setup пишет модели консьержем)
      if want::uuid <> '@SYSTEM@'::uuid and not @SCHEMA@.tenant_ok(want::uuid) then
        perform @SCHEMA@.lt_fail('sql-core.no_membership');
      end if;
      tenant := want::uuid;
    end if;
    roles := '{}';
    if imp is not null and imp is distinct from s.account::text then
      -- от имени жильца (db.as): только в квартире и только прописанного в ней
      if not pg_input_is_valid(imp, 'uuid') then
        perform @SCHEMA@.lt_fail('sql-core.account_not_id');
      end if;
      if tenant is null then
        perform @SCHEMA@.lt_fail('sql-core.impersonation_denied');
      end if;
      select e.id, e.data into a from @SCHEMA@.entity e
      where e.id = imp::uuid and e.class = 'Account' and e.tenant = '@SYSTEM@'::uuid and e.data->>'kind' = 'person'
        and coalesce((e.data->>'enabled')::boolean, true);
      if a.id is null then
        perform @SCHEMA@.lt_fail('sql-core.impersonation_no_account', jsonb_build_object('id', imp));
      end if;
      m := @SCHEMA@.member_row(a.id, tenant);
      if m is null then
        perform @SCHEMA@.lt_fail('sql-core.impersonation_denied');
      end if;
      service := s.account;
      agent := s.account::text;
      account := a.id;
      roles := array(select jsonb_array_elements_text(coalesce(m->'roles', '[]'::jsonb)));
    end if;
  else
    -- жилец: только квартира ключа, по которому открыта сессия, и только пока он там прописан
    if imp is not null and imp is distinct from s.account::text then
      perform @SCHEMA@.lt_fail('sql-core.impersonation_denied');
    end if;
    if want is not null and want is distinct from s.tenant::text then
      perform @SCHEMA@.lt_fail('sql-core.tenant_locked');
    end if;
    tenant := s.tenant;
    m := @SCHEMA@.member_row(s.account, tenant);
    if m is null or not @SCHEMA@.tenant_ok(tenant) then
      perform @SCHEMA@.lt_fail('sql-core.no_membership');
    end if;
    roles := array(select jsonb_array_elements_text(coalesce(m->'roles', '[]'::jsonb)));
  end if;
  categories := array(select jsonb_array_elements_text(coalesce(a.data->'categories', '[]'::jsonb)));
  author := account;
end $$;

create or replace function @SCHEMA@.ctx_tenant() returns uuid
language sql stable
return (select c.tenant from @SCHEMA@.ctx() c);

create or replace function @SCHEMA@.ctx_account() returns uuid
language sql stable
return (select c.account from @SCHEMA@.ctx() c);

-- Актор — консьерж (категория Service), не от имени жильца.
create or replace function @SCHEMA@.ctx_is_service() returns boolean
language plpgsql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
begin
  select * into c from @SCHEMA@.ctx();
  return c.account is not null and c.service is null and coalesce('Service' = any (c.categories), false);
end $$;

-- Предел жизни сессии по её meta: 30 дней от входа; у сессии ключа API или пары ключ + секрет — срок самого ключа (такую
-- сессию процесс получает заново по ключу). Продление (session_refresh) за него не выходит.
create or replace function @SCHEMA@.session_end(p_meta jsonb) returns timestamptz
language sql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
return case
  when coalesce(p_meta->'methods', '[]'::jsonb) ?| array['APIKEY', 'KEYSECRET']
    then coalesce((select k.expires_at from @SCHEMA@.secret k where k.id = (p_meta->>'cred')::uuid), 'infinity'::timestamptz)
  else coalesce((p_meta->>'login_at')::timestamptz, clock_timestamp()) + interval '30 days' end;

-- Новая сессия: 256 случайных бит, в базе — только хэш токена (token_hash). tenant — квартира ключа (у консьержа — System). В
-- meta — время и способы входа (без них не проверить «недавний вход»), кред, которым вошли. Срок без запросов (ttl) —
-- не больше 30 дней; у сессии ключа API или пары ключ + секрет — ещё и не позже срока самого ключа (session_end): ttl
-- входа больше остатка ключа сессию дольше ключа не держит.
create or replace function @SCHEMA@.new_session(p_account uuid, p_tenant uuid, p_ttl interval, p_meta jsonb) returns text
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  tok text := encode(@PGCRYPTO@.gen_random_bytes(32), 'hex');
  meta jsonb := coalesce(p_meta, '{}'::jsonb);
  e timestamptz := clock_timestamp() + coalesce(p_ttl, interval '7 days');
begin
  if p_ttl > interval '30 days' then
    perform @SCHEMA@.lt_fail('sql-access.session_ttl_max', jsonb_build_object('max', '30 days'));
  end if;
  if meta->'methods' ?| array['APIKEY', 'KEYSECRET'] then
    e := least(e, @SCHEMA@.session_end(meta));
  end if;
  insert into @SCHEMA@.secret (account, tenant, kind, material, meta, expires_at)
  values (p_account, coalesce(p_tenant, '@SYSTEM@'::uuid), 'SESSION', @SCHEMA@.token_hash(tok),
          meta || jsonb_build_object('login_at', clock_timestamp(), 'ttl', coalesce(p_ttl, interval '7 days')::text), e);
  return tok;
end $$;

-- Сессии ключей API и пар ключ + секрет, открытые прежними выпусками, — тоже не позже срока ключа: поправка идёт при
-- каждом setup() (накат ядра), повторный прогон ничего не меняет. Пока после обновления пакета setup() не запущен,
-- в доме действуют прежние функции и прежние сроки.
update @SCHEMA@.secret s set expires_at = @SCHEMA@.session_end(s.meta)
where s.kind = 'SESSION' and s.deleted_at is null and s.meta->'methods' ?| array['APIKEY', 'KEYSECRET']
  and (s.expires_at is null or s.expires_at > @SCHEMA@.session_end(s.meta));

-- Вход по ключу API (APIKEY): префикс ищется в ident, ключ сверяется по хэшу (token_hash). Ключ консьержа открывает дом (сессия
-- без квартиры), ключ жильца — свою квартиру, если он там прописан. Сессия помнит ключ (meta.cred): отзыв ключа гасит
-- только его сессии. Вход и отзыв синхронизированы по строке ключа (for share). Нет такого ключа — null.
-- p_key — ключ или `sha256:<64 hex>:<первые 12 знаков ключа>`: библиотека передаёт хэш с префиксом (префикс — не
-- секрет, его показывает список ключей), и журнал сервера с параметрами запросов ключа не хранит.
create or replace function @SCHEMA@.login_apikey(p_key text, p_ttl interval default interval '7 days') returns text
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  k record;
  hashed boolean := coalesce(p_key, '') ~ '^sha256:[0-9a-f]{64}:';
  v_hash bytea := @SCHEMA@.token_hash(case when hashed then left(p_key, 71) else coalesce(p_key, '') end);
  v_prefix text := case when hashed then substr(p_key, 73) else left(coalesce(p_key, ''), 12) end;
begin
  select s.id, s.account, s.tenant, coalesce(a.data->'categories' ? 'Service', false) as svc into k
  from @SCHEMA@.secret s
  join @SCHEMA@.entity a on a.id = s.account and a.class = 'Account' and a.tenant = '@SYSTEM@'::uuid
  where s.kind = 'APIKEY' and s.deleted_at is null
    and casefold(s.ident) collate pg_unicode_fast = casefold(v_prefix) collate pg_unicode_fast
    and s.material = v_hash
    and (s.expires_at is null or s.expires_at > clock_timestamp())
    and coalesce((s.meta->>'enabled')::boolean, true)
    and coalesce((a.data->>'enabled')::boolean, true)
  -- строка ключа — под блокировкой до конца транзакции входа: отзыв (key_revoke) ждёт её фиксации и гасит
  -- открытую здесь сессию, а вход после отзыва ключа не находит
  for share of s;
  if k.account is null then
    return null;
  end if;
  if not k.svc and (@SCHEMA@.member_row(k.account, k.tenant) is null or not @SCHEMA@.tenant_ok(k.tenant)) then
    return null;
  end if;
  return @SCHEMA@.new_session(k.account, case when k.svc then '@SYSTEM@'::uuid else k.tenant end, p_ttl,
    jsonb_build_object('methods', jsonb_build_array('APIKEY'), 'cred', k.id));
end $$;

alter function @SCHEMA@.token_hash(text) owner to @OWNER@;
alter function @SCHEMA@.session_end(jsonb) owner to @OWNER@;
alter function @SCHEMA@.tenant_ok(uuid) owner to @OWNER@;
alter function @SCHEMA@.member_row(uuid, uuid) owner to @OWNER@;
alter function @SCHEMA@.ctx() owner to @OWNER@;
alter function @SCHEMA@.ctx_tenant() owner to @OWNER@;
alter function @SCHEMA@.ctx_account() owner to @OWNER@;
alter function @SCHEMA@.ctx_is_service() owner to @OWNER@;
alter function @SCHEMA@.new_session(uuid, uuid, interval, jsonb) owner to @OWNER@;
alter function @SCHEMA@.login_apikey(text, interval) owner to @OWNER@;
revoke all on function @SCHEMA@.token_hash(text), @SCHEMA@.session_end(jsonb), @SCHEMA@.tenant_ok(uuid), @SCHEMA@.member_row(uuid, uuid), @SCHEMA@.ctx(), @SCHEMA@.ctx_tenant(),
  @SCHEMA@.ctx_account(), @SCHEMA@.ctx_is_service(), @SCHEMA@.new_session(uuid, uuid, interval, jsonb),
  @SCHEMA@.login_apikey(text, interval) from public;
grant execute on function @SCHEMA@.ctx(), @SCHEMA@.ctx_tenant(), @SCHEMA@.ctx_account(),
  @SCHEMA@.login_apikey(text, interval) to @APP@;
