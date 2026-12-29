-- letopis, модуль входа (5.0, ADR 0001): пароль, одноразовые коды, приглашения, второй фактор (TOTP), внешний вход,
-- контакт аккаунта. Ставится только поверх базы (lib/sql/core) и пользуется только её функциями: база эти функции не
-- вызывает (проверка npm run check:modules). Виды записей secret и кто что делает — в шапке core/80-auth.sql.

-- Имя для входа (вид и идентификатор) свободно для аккаунта p_account (null — нового): живой кред этого вида и
-- идентификатора у другого аккаунта — identifier_taken. Одно имя для входа — один аккаунт на весь дом. Блокировка имени —
-- до конца транзакции: два принятия приглашения или две смены пароля с одним новым именем не проходят обе.
create or replace function @SCHEMA@.auth_ident_free(p_kind text, p_ident text, p_account uuid) returns void
language plpgsql volatile
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('@SCHEMA_NAME@:ident:' || p_kind || ':' || casefold(coalesce(p_ident, '')), 0));
  if exists (select 1 from @SCHEMA@.secret s
             where s.kind = p_kind and s.deleted_at is null and s.account is distinct from p_account
               and casefold(s.ident) collate pg_unicode_fast = casefold(p_ident) collate pg_unicode_fast) then
    perform @SCHEMA@.lt_fail('sql-access.identifier_taken');
  end if;
end $$;

-- ========================= контакт аккаунта (помощники) =========================
-- Контакт — адрес, куда почтальон приложения доставляет письма: email, телефон, Telegram, …. У аккаунта он один и он же
-- имя для входа: строка secret вида IDENT (квартира — System), ident `<вид>:<адрес>`, вид и адрес — в meta. Контакт — у
-- одного аккаунта во всём доме (уникальный индекс secret_kind_ident). Заводит его принятие приглашения (invite_accept),
-- меняет сам жилец кодом на новый контакт (contact_change, contact_confirm); удаление аккаунта стирает его каскадом.

-- Контакт → ident `<вид>:<адрес>` или null: вид — строчные латинские буквы, цифры, подчёркивание; адрес — непустая строка
-- до 320 знаков (крайние пробелы отбрасываются).
create or replace function @SCHEMA@.contact_ident(p_kind text, p_address text) returns text
language sql immutable parallel safe
return case when p_kind ~ '^[a-z][a-z0-9_]{0,31}$' and length(btrim(coalesce(p_address, ''))) between 1 and 320
            then p_kind || ':' || btrim(p_address) end;

-- Замок контакта до конца транзакции: приглашение, принятие, смена контакта и сверка пароля одного контакта идут по
-- очереди (тот же ключ, что у auth_ident_free('IDENT', …)).
create or replace function @SCHEMA@.contact_lock(p_ident text) returns void
language sql volatile
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
  select pg_advisory_xact_lock(hashtextextended('@SCHEMA_NAME@:ident:IDENT:' || casefold(coalesce(p_ident, '')), 0))
$$;

-- Аккаунт, чей контакт — этот ident (без учёта регистра), или null.
create or replace function @SCHEMA@.ident_owner(p_ident text) returns uuid
language sql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
return (select s.account from @SCHEMA@.secret s
        where s.kind = 'IDENT' and s.tenant = '@SYSTEM@'::uuid and s.deleted_at is null
          and casefold(s.ident) collate pg_unicode_fast = casefold(p_ident) collate pg_unicode_fast);

-- Контакт аккаунта: ident (имя для входа) и { kind, address }.
create or replace function @SCHEMA@.contact_of(p_account uuid, out ident text, out contact jsonb)
language sql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
  select s.ident, jsonb_build_object('kind', s.meta->>'kind', 'address', s.meta->>'address')
  from @SCHEMA@.secret s
  where s.account = p_account and s.kind = 'IDENT' and s.tenant = '@SYSTEM@'::uuid and s.deleted_at is null
$$;

-- Контакт аккаунта жильца для консьержа (db.contactOf(аккаунт)): { kind, address } или null — нет такого аккаунта или у
-- него нет контакта (квартира, консьерж). Жильцу не выдаётся: чужих контактов он не узнаёт.
create or replace function @SCHEMA@.contact_get(p_account uuid) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
begin
  perform @SCHEMA@.auth_service_required();
  return (select k.contact from @SCHEMA@.contact_of(p_account) k);
end $$;

-- ========================= TOTP =========================

-- Код шага — HOTP(секрет, шаг) на HMAC-SHA1, 6 знаков, шаг 30 секунд.
create or replace function @SCHEMA@.totp_code(p_secret bytea, p_step bigint) returns text
language plpgsql immutable
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  h bytea := @PGCRYPTO@.hmac(int8send(p_step), p_secret, 'sha1');
  o int := get_byte(h, 19) & 15;
begin
  return lpad(((((get_byte(h, o) & 127)::bigint << 24) | (get_byte(h, o + 1)::bigint << 16)
                | (get_byte(h, o + 2)::bigint << 8) | get_byte(h, o + 3)::bigint) % 1000000)::text, 6, '0');
end $$;

-- Проверка кода TOTP аккаунта в квартире в окне ±1 шаг: повтор использованного шага отклоняется; первая удача включает
-- фактор; после пяти неудач подряд проверка закрыта на 5 минут. null — у аккаунта в этой квартире нет TOTP.
create or replace function @SCHEMA@.auth_totp_check(p_account uuid, p_tenant uuid, p_code text, p_confirmed_only boolean) returns boolean
language plpgsql volatile
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  s record;
  now_step bigint := floor(extract(epoch from clock_timestamp()) / 30)::bigint;
  st bigint;
begin
  select x.id, x.material, coalesce((x.meta->>'last_step')::bigint, 0) as last_step,
         coalesce((x.meta->>'fails')::int, 0) as fails, (x.meta->>'locked_until')::timestamptz as locked_until into s
  from @SCHEMA@.secret x
  where x.account = p_account and x.tenant = p_tenant and x.kind = 'TOTP' and x.deleted_at is null
    and (not p_confirmed_only or coalesce((x.meta->>'confirmed')::boolean, false))
  for update;
  if s.id is null then
    return null;
  end if;
  if s.locked_until > clock_timestamp() then
    return false;
  end if;
  for st in now_step - 1 .. now_step + 1 loop
    continue when st <= s.last_step;
    if @SCHEMA@.totp_code(s.material, st) = coalesce(p_code, '') then
      update @SCHEMA@.secret set meta = (meta - 'fails' - 'locked_until') || jsonb_build_object('last_step', st, 'confirmed', true) where id = s.id;
      return true;
    end if;
  end loop;
  update @SCHEMA@.secret set meta = meta || jsonb_build_object('fails', s.fails + 1)
    || case when s.fails + 1 >= 5 then jsonb_build_object('fails', 0, 'locked_until', clock_timestamp() + interval '5 minutes') else '{}'::jsonb end
  where id = s.id;
  return false;
end $$;

-- ========================= вход (только консьерж) =========================

-- Хэши паролей контакта (имя для входа — `<вид>:<адрес>`) во всех квартирах — для проверки консьержем (scrypt в Node):
-- пароль сам выбирает квартиру.
-- Каждый вызов — попытка входа паролем на этот контакт (auth_throttle take): пятая за 15 минут без удачного входа
-- закрывает следующие на 15 минут (auth_throttled); удача (login_cred) сбрасывает счёт. Решение и счёт — под
-- блокировкой строки счётчика: одновременные попытки идут по очереди, и на сверку пароля проходит не больше пяти за
-- окно. Контакта нет — счёт тот же. Счётчик — только входа паролем: вход кодом и его счётчик он не трогает.
create or replace function @SCHEMA@.auth_password_get(p_kind text, p_address text)
returns table (cred uuid, account uuid, tenant uuid, hash text)
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
#variable_conflict use_column
declare
  v_ident text := @SCHEMA@.contact_ident(p_kind, p_address);
  v_until timestamptz;
begin
  perform @SCHEMA@.auth_service_required();
  if v_ident is null then
    return;
  end if;
  v_until := @SCHEMA@.auth_throttle('PASSWORD:' || casefold(v_ident), 'take', 5, interval '15 minutes', interval '15 minutes');
  if v_until is not null then
    perform @SCHEMA@.auth_throttled(v_until);
  end if;
  return query
    select s.id, s.account, s.tenant, convert_from(s.material, 'UTF8')
    from @SCHEMA@.secret s
    where s.kind = 'PASSWORD' and s.deleted_at is null and s.material is not null
      and casefold(s.ident) collate pg_unicode_fast = casefold(v_ident) collate pg_unicode_fast
      and coalesce((s.meta->>'enabled')::boolean, true)
      and @SCHEMA@.auth_enabled(s.account)
    order by s.created_at;
end $$;

-- Сессия по креду (пароль после проверки scrypt, внешний вход): кред жив, аккаунт включён и прописан в квартире креда.
-- Включённый в этой квартире TOTP требует верного кода; код без TOTP или неверный — null.
-- Сессия по креду: { token }; кред верен, а TOTP включён и код не передан — { totp: true } (вход повторяют с кодом);
-- неверный код TOTP, выключенный аккаунт, выписка — null.
create or replace function @SCHEMA@.auth_login_cred(p_cred uuid, p_ttl interval, p_totp text) returns jsonb
language plpgsql volatile
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  k record;
  t boolean;
  methods jsonb;
begin
  select s.id, s.account, s.tenant, s.kind into k from @SCHEMA@.secret s
  where s.id = p_cred and s.deleted_at is null and coalesce((s.meta->>'enabled')::boolean, true)
    and s.kind not in ('SESSION', 'INVITE', 'TOTP', 'KEY', 'LOCK', 'CONCIERGE', 'IDENT') and s.kind !~ '^OTP'
  for share;
  if k.id is null or not @SCHEMA@.auth_enabled(k.account) or @SCHEMA@.member_row(k.account, k.tenant) is null
     or not @SCHEMA@.tenant_ok(k.tenant) then
    return null;
  end if;
  methods := jsonb_build_array(k.kind);
  if p_totp is not null or @SCHEMA@.auth_totp_on(k.account, k.tenant) then
    if p_totp is null then
      return jsonb_build_object('totp', true);
    end if;
    t := @SCHEMA@.auth_totp_check(k.account, k.tenant, p_totp, true);
    if t is not true then
      return null;
    end if;
    methods := methods || '["TOTP"]'::jsonb;
  end if;
  return jsonb_build_object('token', @SCHEMA@.new_session(k.account, k.tenant, p_ttl, jsonb_build_object('methods', methods, 'cred', k.id)));
end $$;

-- Второй фактор включён у аккаунта в квартире: подтверждённый TOTP.
create or replace function @SCHEMA@.auth_totp_on(p_account uuid, p_tenant uuid) returns boolean
language sql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
return exists (select 1 from @SCHEMA@.secret x where x.account = p_account and x.tenant = p_tenant
               and x.kind = 'TOTP' and x.deleted_at is null and coalesce((x.meta->>'confirmed')::boolean, false));

-- Вход по паролю после проверки консьержем: кред, который он сверил scrypt. { account, tenant, token } или null.
create or replace function @SCHEMA@.login_cred(p_cred uuid, p_ttl interval default interval '7 days', p_totp text default null) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  r jsonb;
  k record;
begin
  perform @SCHEMA@.auth_service_required();
  select s.account, s.tenant, s.ident into k from @SCHEMA@.secret s where s.id = p_cred and s.material is not null;
  if k.account is null then
    return null;
  end if;
  -- пароль сверен консьержем: счёт попыток входа паролем на контакт сброшен
  if k.ident is not null then
    perform @SCHEMA@.auth_throttle('PASSWORD:' || casefold(k.ident), 'ok', 5, interval '15 minutes', interval '15 minutes');
  end if;
  r := @SCHEMA@.auth_login_cred(p_cred, p_ttl, p_totp);
  if r is null or r ? 'totp' then
    return r;
  end if;
  return jsonb_build_object('account', k.account, 'tenant', k.tenant, 'token', r->>'token');
end $$;

-- Вход через внешний сервис (Google, Telegram, …): токен провайдера консьерж уже проверил. { account, tenant, token }
-- или null. Вид PASSWORD и служебные виды внешним входом не открываются: пароль без пароля не войдёт.
create or replace function @SCHEMA@.login_identity(p_kind text, p_ident text, p_ttl interval default interval '7 days',
  p_totp text default null) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  k record;
  r jsonb;
begin
  perform @SCHEMA@.auth_service_required();
  select s.id, s.account, s.tenant into k from @SCHEMA@.secret s
  where s.kind = p_kind and s.deleted_at is null and s.material is null and @SCHEMA@.auth_kind_ok(s.kind)
    and s.kind <> 'PASSWORD'
    and casefold(s.ident) collate pg_unicode_fast = casefold(p_ident) collate pg_unicode_fast;
  if k.id is null then
    return null;
  end if;
  r := @SCHEMA@.auth_login_cred(k.id, p_ttl, p_totp);
  if r is null or r ? 'totp' then
    return r;
  end if;
  return jsonb_build_object('account', k.account, 'tenant', k.tenant, 'token', r->>'token');
end $$;

-- ========================= одноразовые коды =========================

-- Проверка одноразового кода вида p_kind (OTP, OTP_CONTACT) с идентификатором p_ident: атомарна (строки кодов
-- блокируются), учитывает срок и счётчик попыток. Совпал — id строки кода и аккаунт (код при этом не гаснет: его гасит
-- тот, кто довёл дело до конца); не совпал — попытка засчитана, исчерпанные попытки и истёкший срок гасят код.
-- Счётчик транзакционный: коды проверяют только функции входа и смены контакта, отказ они отдают ответом, а не ошибкой.
-- p_code — код или его хэш `sha256:<64 hex>` (token_hash; библиотека передаёт хэш).
create or replace function @SCHEMA@.code_check(p_kind text, p_ident text, p_code text, out id uuid, out account uuid)
language plpgsql volatile
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
#variable_conflict use_variable
declare
  s record;
begin
  -- предел неудач — у каждого кода свой (max_attempts): исчерпанный код гаснет, контакт не запирается. Подбор кода
  -- ограничен попытками на код и частотой выпуска кодов на контакт (code_issue, contact_change)
  for s in select x.id, x.account, x.material, x.expires_at, coalesce((x.meta->>'attempts')::int, 0) as attempts,
                  coalesce((x.meta->>'max_attempts')::int, 5) as max_attempts
           from @SCHEMA@.secret x
           where x.kind = p_kind and x.tenant = '@SYSTEM@'::uuid and x.deleted_at is null
             and casefold(x.ident) collate pg_unicode_fast = casefold(p_ident) collate pg_unicode_fast
           order by x.id
           for update loop
    if s.expires_at <= clock_timestamp() then
      update @SCHEMA@.secret x set deleted_at = clock_timestamp() where x.id = s.id;
    elsif s.material = @SCHEMA@.token_hash(coalesce(p_code, '')) and id is null then
      id := s.id;
      account := s.account;
    elsif s.attempts + 1 >= s.max_attempts then
      update @SCHEMA@.secret x set deleted_at = clock_timestamp() where x.id = s.id;
    else
      update @SCHEMA@.secret x set meta = x.meta || jsonb_build_object('attempts', s.attempts + 1) where x.id = s.id;
    end if;
  end loop;
end $$;

-- Код из p_digits цифр строки кода p_id: HMAC её id ключом дома. id строки случаен, поэтому и код случаен; а тот же
-- код можно отправить ещё раз, не храня его открытым (в material — только хэш).
create or replace function @SCHEMA@.otp_code(p_id uuid, p_digits int) returns text
language sql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
return lpad((('x' || encode(substring(@PGCRYPTO@.hmac(convert_to('letopis:otp:' || p_id::text, 'UTF8'), @SCHEMA@.house_key(), 'sha256')
  from 1 for 7), 'hex'))::bit(56)::bigint % (10::bigint ^ p_digits)::bigint)::text, p_digits, '0');

drop function if exists @SCHEMA@.code_new(int);

-- Код входа на контакт (db.requestCode): выдаёт консьерж, письмо доставляет почтальон приложения (код библиотека отдаёт
-- только ему). Код доказывает контакт, а не открывает одну квартиру: квартиру выбирает вход (login_code). Повторный
-- выпуск заменяет код: действует только последний. Контакта нет в доме, аккаунт выключен или нигде не прописан — тот же
-- ответ без кода, { expiresAt }: по ответу не узнать, есть ли такой жилец. Иначе — { code, expiresAt, to }; сверх
-- частоты выпуска — действующий код ещё раз ({ code, codeExpiresAt, resent: true, … }) или { expiresAt } без кода.
create or replace function @SCHEMA@.code_issue(p_kind text, p_address text,
  p_ttl interval default interval '10 minutes', p_digits int default 6, p_max_attempts int default 5) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  code text;
  v_ident text := @SCHEMA@.contact_ident(p_kind, p_address);
  acc uuid;
  exp timestamptz := clock_timestamp() + coalesce(p_ttl, interval '10 minutes');
  v_until timestamptz;
  new_id uuid := gen_random_uuid();
  live record;
begin
  perform @SCHEMA@.auth_service_required();
  if v_ident is null then
    perform @SCHEMA@.lt_fail('sql-access.contact_args');
  end if;
  if p_digits is null or p_digits not between 4 and 10 or p_max_attempts is null or p_max_attempts not between 1 and 10 then
    perform @SCHEMA@.lt_fail('sql-access.otp_args');
  end if;
  -- частота выпуска на контакт — одна для всех контактов, есть такой в доме или нет: пять новых кодов за 15 минут.
  -- Сверх предела новый код не выпускается, но и отказа нет: действующий код контакта уходит почтальону ещё раз (тот
  -- же код, тот же срок), действующего нет — ответ тот же, без письма. Посторонний не закроет владельцу вход кодом, а
  -- писем на контакт — не больше пяти новых кодов за 15 минут и повторов живого. Решение и счёт — под блокировкой
  -- строки счётчика: одновременные запросы не проходят сверх предела
  v_until := @SCHEMA@.auth_throttle('OTP_ISSUE:' || casefold(v_ident), 'take', 5, interval '15 minutes', interval '15 minutes');
  acc := @SCHEMA@.ident_owner(v_ident);
  if acc is null or not @SCHEMA@.auth_enabled(acc) or @SCHEMA@.account_tenants(acc) = '[]'::jsonb then
    return jsonb_build_object('expiresAt', exp);
  end if;
  if v_until is not null then
    select x.id, x.expires_at, coalesce((x.meta->>'digits')::int, 6) as digits into live from @SCHEMA@.secret x
    where x.kind = 'OTP' and x.tenant = '@SYSTEM@'::uuid and x.deleted_at is null and x.expires_at > clock_timestamp()
      and casefold(x.ident) collate pg_unicode_fast = casefold(v_ident) collate pg_unicode_fast
    order by x.created_at desc limit 1;
    if live.id is null then
      return jsonb_build_object('expiresAt', exp);
    end if;
    -- ответ запрашивающему (expiresAt) — тот же, что и без контакта в доме; срок самого кода — письму (codeExpiresAt)
    return jsonb_build_object('code', @SCHEMA@.otp_code(live.id, live.digits), 'expiresAt', exp, 'codeExpiresAt', live.expires_at,
      'resent', true, 'to', jsonb_build_object('kind', p_kind, 'address', btrim(p_address)));
  end if;
  update @SCHEMA@.secret s set deleted_at = clock_timestamp()
  where s.kind = 'OTP' and s.tenant = '@SYSTEM@'::uuid and s.deleted_at is null
    and casefold(s.ident) collate pg_unicode_fast = casefold(v_ident) collate pg_unicode_fast;
  code := @SCHEMA@.otp_code(new_id, p_digits);
  insert into @SCHEMA@.secret (id, account, tenant, kind, ident, material, meta, expires_at)
  values (new_id, acc, '@SYSTEM@'::uuid, 'OTP', v_ident, @SCHEMA@.token_hash(code),
          jsonb_build_object('attempts', 0, 'max_attempts', p_max_attempts, 'digits', p_digits), exp);
  return jsonb_build_object('code', code, 'expiresAt', exp, 'to', jsonb_build_object('kind', p_kind, 'address', btrim(p_address)));
end $$;

-- Квартиры контакта по коду входа (db.tenantsOf): [{ id, name }]; код не гаснет. Неверный код — null (попытка
-- засчитана).
create or replace function @SCHEMA@.code_tenants(p_kind text, p_address text, p_code text) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  h record;
begin
  perform @SCHEMA@.auth_service_required();
  select * into h from @SCHEMA@.code_check('OTP', @SCHEMA@.contact_ident(p_kind, p_address), p_code);
  if h.id is null or not @SCHEMA@.auth_enabled(h.account) then
    return null;
  end if;
  return @SCHEMA@.account_tenants(h.account);
end $$;

-- Вход по коду на контакт: код верен (code_check) — квартира p_tenant, а без неё — единственная квартира аккаунта.
-- Квартир несколько, а p_tenant не задан — { tenants: [{ id, name }] } (код не гаснет: вход повторяют с квартирой).
-- Включённый в квартире TOTP требует кода приложения: без него — { totp: true } (код письма не гаснет). Успех гасит
-- код. { account, tenant, token } или null — код не подошёл, аккаунт выключен, в квартире p_tenant он не прописан.
create or replace function @SCHEMA@.login_code(p_kind text, p_address text, p_code text, p_tenant uuid default null,
  p_ttl interval default interval '7 days', p_totp text default null) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  h record;
  ts jsonb;
  t uuid;
  methods jsonb := '["OTP"]'::jsonb;
begin
  perform @SCHEMA@.auth_service_required();
  select * into h from @SCHEMA@.code_check('OTP', @SCHEMA@.contact_ident(p_kind, p_address), p_code);
  if h.id is null then
    return null;
  end if;
  ts := @SCHEMA@.account_tenants(h.account);
  if not @SCHEMA@.auth_enabled(h.account) or ts = '[]'::jsonb then
    update @SCHEMA@.secret set deleted_at = clock_timestamp() where id = h.id;
    return null;
  end if;
  if p_tenant is null then
    if jsonb_array_length(ts) > 1 then
      return jsonb_build_object('tenants', ts);
    end if;
    t := (ts->0->>'id')::uuid;
  elsif ts @> jsonb_build_array(jsonb_build_object('id', p_tenant)) then
    t := p_tenant;
  else
    return null;
  end if;
  -- второй фактор — как у входа по паролю
  if p_totp is not null or @SCHEMA@.auth_totp_on(h.account, t) then
    if p_totp is null then
      return jsonb_build_object('totp', true);
    end if;
    if @SCHEMA@.auth_totp_check(h.account, t, p_totp, true) is not true then
      return null;
    end if;
    methods := methods || '["TOTP"]'::jsonb;
  end if;
  update @SCHEMA@.secret set deleted_at = clock_timestamp() where id = h.id;
  return jsonb_build_object('account', h.account, 'tenant', t,
    'token', @SCHEMA@.new_session(h.account, t, p_ttl, jsonb_build_object('methods', methods)));
end $$;

-- ========================= приглашения =========================
-- Приглашение — строка INVITE квартиры: ident — контакт, material — хэш токена (token_hash; сам токен знает только почтальон),
-- meta { contact, roles, by — кто позвал (у консьержа нет), attempts, status, reason }. Погашенное приглашение
-- (deleted_at; status: used — принято, revoked — отменено, заменено новым, звавший потерял право или исчерпаны
-- попытки) хранится до своего срока: его статус видит тот, у кого ссылка (invite_view); затем его убирает maintain().
-- Функции, которые принимают токен (p_token), принимают и его хэш `sha256:<64 hex>` (token_hash): библиотека передаёт
-- хэш, и журнал сервера с параметрами запросов токена не хранит.

-- Кто позвал — для письма и списков: { account, name }; консьерж (p_by null) — null.
create or replace function @SCHEMA@.invite_from(p_by uuid) returns jsonb
language sql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
return (select jsonb_build_object('account', a.id, 'name', a.data->>'name') from @SCHEMA@.entity a
        where a.id = p_by and a.class = 'Account' and a.tenant = '@SYSTEM@'::uuid);

-- Статус приглашения: active | expired | revoked | used.
create or replace function @SCHEMA@.invite_status(p_deleted timestamptz, p_expires timestamptz, p_meta jsonb, p_tenant uuid) returns text
language sql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
return case when p_deleted is not null then coalesce(p_meta->>'status', 'revoked')
            when p_expires <= clock_timestamp() then 'expired'
            when not @SCHEMA@.tenant_ok(p_tenant) then 'revoked'
            else 'active' end;

-- Позвать в квартиру актора по контакту (me.invite): консьерж — всегда; жилец (и консьерж от его имени) — если матрица
-- разрешает ему выдать каждую роль приглашения (ресурс ROLE; без ролей — право на все роли). Контакт уже прописан в
-- квартире — already_member. Прежнее живое приглашение этого контакта в квартиру гаснет. Токен — 24 случайных байта
-- (48 шестнадцатеричных знаков), в базе sha256. Ответ — письмо почтальону (токен библиотека отдаёт только ему):
-- { id, token, expiresAt, tenant, tenantName, roles, to, from? }.
create or replace function @SCHEMA@.invite_create(p_kind text, p_address text, p_roles jsonb, p_ttl interval default interval '7 days')
returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  svc boolean;
  token text := encode(@PGCRYPTO@.gen_random_bytes(24), 'hex');
  v_ident text := @SCHEMA@.contact_ident(p_kind, p_address);
  v_roles jsonb := coalesce(p_roles, '[]'::jsonb);
  contact jsonb;
  acc uuid;
  bad text;
  iid uuid;
  exp timestamptz := clock_timestamp() + coalesce(p_ttl, interval '7 days');
begin
  select * into c from @SCHEMA@.ctx();
  if c.account is null or c.tenant is null then
    perform @SCHEMA@.lt_fail('sql-access.no_session');
  end if;
  if v_ident is null then
    perform @SCHEMA@.lt_fail('sql-access.contact_args');
  end if;
  if not @SCHEMA@.auth_roles_ok(v_roles) then
    perform @SCHEMA@.lt_fail('sql-access.roles_args');
  end if;
  svc := c.service is null and coalesce('Service' = any (c.categories), false);
  if not svc then
    bad := @SCHEMA@.role_grant_denied(c.tenant, c.categories, c.roles, v_roles);
    if bad = '' then
      perform @SCHEMA@.lt_fail('sql-access.invite_denied');
    elsif bad is not null then
      perform @SCHEMA@.lt_fail('sql-access.role_denied', jsonb_build_object('role', bad));
    end if;
  end if;
  perform @SCHEMA@.contact_lock(v_ident);
  acc := @SCHEMA@.ident_owner(v_ident);
  if acc is not null and @SCHEMA@.member_row(acc, c.tenant) is not null then
    perform @SCHEMA@.lt_fail('sql-access.already_member');
  end if;
  contact := jsonb_build_object('kind', p_kind, 'address', btrim(p_address));
  update @SCHEMA@.secret s
     set deleted_at = clock_timestamp(), meta = s.meta || '{"status": "revoked", "reason": "replaced"}'::jsonb
  where s.kind = 'INVITE' and s.tenant = c.tenant and s.deleted_at is null
    and casefold(s.ident) collate pg_unicode_fast = casefold(v_ident) collate pg_unicode_fast;
  insert into @SCHEMA@.secret (account, tenant, kind, ident, material, meta, expires_at)
  values (c.tenant, c.tenant, 'INVITE', v_ident, @SCHEMA@.token_hash(token),
          jsonb_strip_nulls(jsonb_build_object('contact', contact, 'roles', v_roles, 'by', case when svc then null else c.account end,
                                               'attempts', 0)), exp)
  returning id into iid;
  return jsonb_strip_nulls(jsonb_build_object('id', iid, 'token', token, 'expiresAt', exp, 'tenant', c.tenant,
    'tenantName', @SCHEMA@.tenant_name_of(c.tenant), 'roles', v_roles, 'to', contact,
    'from', case when svc then null else @SCHEMA@.invite_from(c.account) end));
end $$;

-- Живые приглашения квартиры актора: [{ id, to, roles, from?, expiresAt }]. Консьерж видит все; жилец — свои и те,
-- чьи роли матрица разрешает ему выдать (приглашение без ролей — право на все роли). Токена в ответе нет.
create or replace function @SCHEMA@.invite_list() returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  svc boolean;
begin
  select * into c from @SCHEMA@.ctx();
  if c.account is null or c.tenant is null then
    perform @SCHEMA@.lt_fail('sql-access.no_session');
  end if;
  svc := c.service is null and coalesce('Service' = any (c.categories), false);
  return (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', s.id, 'to', s.meta->'contact',
              'roles', coalesce(s.meta->'roles', '[]'::jsonb), 'from', @SCHEMA@.invite_from((s.meta->>'by')::uuid),
              'expiresAt', s.expires_at)) order by s.created_at, s.id), '[]'::jsonb)
          from @SCHEMA@.secret s
          where s.kind = 'INVITE' and s.tenant = c.tenant and s.deleted_at is null and s.expires_at > clock_timestamp()
            and (svc or s.meta->>'by' = c.account::text
                 or @SCHEMA@.role_grant_denied(c.tenant, c.categories, c.roles, coalesce(s.meta->'roles', '[]'::jsonb)) is null));
end $$;

-- Отменить приглашение: тот, кто позвал, консьерж или жилец, которому матрица разрешает выдать его роли. Нет такого
-- живого приглашения (или оно чужое) — false.
create or replace function @SCHEMA@.invite_revoke(p_id uuid) returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  svc boolean;
begin
  select * into c from @SCHEMA@.ctx();
  if c.account is null or c.tenant is null then
    perform @SCHEMA@.lt_fail('sql-access.no_session');
  end if;
  svc := c.service is null and coalesce('Service' = any (c.categories), false);
  update @SCHEMA@.secret s
     set deleted_at = clock_timestamp(), meta = s.meta || '{"status": "revoked", "reason": "revoked"}'::jsonb
  where s.id = p_id and s.kind = 'INVITE' and s.tenant = c.tenant and s.deleted_at is null and s.expires_at > clock_timestamp()
    and (svc or s.meta->>'by' = c.account::text
         or @SCHEMA@.role_grant_denied(c.tenant, c.categories, c.roles, coalesce(s.meta->'roles', '[]'::jsonb)) is null);
  return found;
end $$;

-- Приглашение глазами того, у кого ссылка (db.invitation; вызывает консьерж): только смотрит. { tenant, tenantName, to,
-- roles, from?, expiresAt, status, hasAccount }; токена нет в базе — null. Адрес контакта библиотека отдаёт под маской.
create or replace function @SCHEMA@.invite_view(p_token text) returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  inv record;
begin
  perform @SCHEMA@.auth_service_required();
  select s.tenant, s.ident, s.meta, s.expires_at, s.deleted_at into inv from @SCHEMA@.secret s
  where s.kind = 'INVITE' and s.material = @SCHEMA@.token_hash(coalesce(p_token, ''));
  if inv.tenant is null then
    return null;
  end if;
  return jsonb_strip_nulls(jsonb_build_object('tenant', inv.tenant, 'tenantName', @SCHEMA@.tenant_name_of(inv.tenant),
    'to', inv.meta->'contact', 'roles', coalesce(inv.meta->'roles', '[]'::jsonb),
    'from', @SCHEMA@.invite_from((inv.meta->>'by')::uuid), 'expiresAt', inv.expires_at,
    'status', @SCHEMA@.invite_status(inv.deleted_at, inv.expires_at, inv.meta, inv.tenant),
    'hasAccount', @SCHEMA@.ident_owner(inv.ident) is not null));
end $$;

-- Первый шаг принятия (db.accept; вызывает консьерж, в одной транзакции с invite_accept): приглашение и контакт — под
-- замком до конца транзакции. Токена нет — null. Статус не active — { status }. Матрица заново: звавший (meta.by) ещё
-- прописан, включён и вправе выдать роли приглашения — иначе приглашение гаснет и ответ { status: 'revoked', lost: true }
-- (консьержу можно всегда). Иначе { status: 'active', account — аккаунт контакта или null, hashes — хэши паролей этого
-- аккаунта в других квартирах: консьерж сверяет (scrypt в Node), что новый пароль их не повторяет }.
create or replace function @SCHEMA@.invite_open(p_token text) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  inv record;
  st text;
  acc uuid;
begin
  perform @SCHEMA@.auth_service_required();
  select s.id, s.tenant, s.ident, s.meta, s.expires_at, s.deleted_at into inv from @SCHEMA@.secret s
  where s.kind = 'INVITE' and s.material = @SCHEMA@.token_hash(coalesce(p_token, ''))
  for update;
  if inv.id is null then
    return null;
  end if;
  st := @SCHEMA@.invite_status(inv.deleted_at, inv.expires_at, inv.meta, inv.tenant);
  if st <> 'active' then
    return jsonb_build_object('status', st);
  end if;
  perform @SCHEMA@.contact_lock(inv.ident);
  if inv.meta->>'by' is not null
     and @SCHEMA@.role_grant_denied_by(inv.tenant, (inv.meta->>'by')::uuid, coalesce(inv.meta->'roles', '[]'::jsonb)) is not null then
    update @SCHEMA@.secret s
       set deleted_at = clock_timestamp(), meta = s.meta || '{"status": "revoked", "reason": "inviter"}'::jsonb
    where s.id = inv.id;
    return jsonb_build_object('status', 'revoked', 'lost', true);
  end if;
  acc := @SCHEMA@.ident_owner(inv.ident);
  if acc is not null and not @SCHEMA@.auth_enabled(acc) then
    return null;
  end if;
  return jsonb_build_object('status', 'active', 'account', acc,
    'hashes', (select coalesce(jsonb_agg(convert_from(s.material, 'UTF8')), '[]'::jsonb) from @SCHEMA@.secret s
               where s.account = acc and s.kind = 'PASSWORD' and s.deleted_at is null and s.material is not null
                 and s.tenant <> inv.tenant));
end $$;

-- Неудачная попытка принять приглашение (пароль повторил пароль другой квартиры): счётчик; пятая гасит приглашение —
-- true. Иначе перебор паролей чужого аккаунта по пересланной ссылке был бы безграничным.
create or replace function @SCHEMA@.invite_strike(p_token text) returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  inv record;
begin
  perform @SCHEMA@.auth_service_required();
  select s.id, coalesce((s.meta->>'attempts')::int, 0) + 1 as n into inv from @SCHEMA@.secret s
  where s.kind = 'INVITE' and s.deleted_at is null and s.material = @SCHEMA@.token_hash(coalesce(p_token, ''))
  for update;
  if inv.id is null then
    return true;
  end if;
  if inv.n >= 5 then
    update @SCHEMA@.secret s
       set deleted_at = clock_timestamp(), meta = s.meta || jsonb_build_object('attempts', inv.n, 'status', 'revoked', 'reason', 'attempts')
    where s.id = inv.id;
    return true;
  end if;
  update @SCHEMA@.secret s set meta = s.meta || jsonb_build_object('attempts', inv.n) where s.id = inv.id;
  return false;
end $$;

-- Принять приглашение (вызывает консьерж после invite_open в той же транзакции). Аккаунт — по контакту приглашения: есть
-- — он, нет — новый с этим контактом (p_name — его имя; не задано — пустая строка: адрес контакта именем не становится,
-- имя видят соседи по квартире — member_people). Уже прописан — already_member.
-- Прописка с ролями приглашения; p_hash (scrypt) — пароль этой квартиры с именем для входа — контактом; сессия;
-- приглашение — used. Сессия аккаунта, который уже был, — способ INVITE (недавним входом не считается: auth_self);
-- нового — ещё и FIRST. { account, tenant, created, token } или null — приглашение не действует.
create or replace function @SCHEMA@.invite_accept(p_token text, p_hash text, p_name text,
  p_ttl interval default interval '7 days') returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  inv record;
  acc uuid;
  created boolean := false;
  cid uuid;
  mid uuid;
begin
  perform @SCHEMA@.auth_service_required();
  select s.id, s.tenant, s.ident, s.meta into inv from @SCHEMA@.secret s
  where s.kind = 'INVITE' and s.deleted_at is null and s.expires_at > clock_timestamp()
    and s.material = @SCHEMA@.token_hash(coalesce(p_token, ''))
  for update;
  if inv.id is null or not @SCHEMA@.tenant_ok(inv.tenant) then
    return null;
  end if;
  if p_hash is not null and p_hash !~ '^scrypt\$' then
    perform @SCHEMA@.lt_fail('sql-access.password_args');
  end if;
  perform @SCHEMA@.contact_lock(inv.ident);
  acc := @SCHEMA@.ident_owner(inv.ident);
  if acc is null then
    acc := @SCHEMA@.uuid_v5('@SYSTEM@'::uuid, @SCHEMA@.v5_name('Account', array[gen_random_uuid()::text]));
    perform @SCHEMA@.sys_create(acc, 'Account', '@SYSTEM@'::uuid, '{}',
      jsonb_build_object('name', coalesce(btrim(p_name), ''), 'categories', '["User"]'::jsonb,
                         'enabled', true, 'kind', 'person'));
    created := true;
    begin
      insert into @SCHEMA@.secret (account, tenant, kind, ident, meta)
      values (acc, '@SYSTEM@'::uuid, 'IDENT', inv.ident, inv.meta->'contact');
    exception when unique_violation then
      perform @SCHEMA@.lt_fail('sql-access.identifier_taken');
    end;
  elsif not @SCHEMA@.auth_enabled(acc) then
    return null;
  end if;
  if @SCHEMA@.member_row(acc, inv.tenant) is not null then
    perform @SCHEMA@.lt_fail('sql-access.already_member');
  end if;
  mid := @SCHEMA@.v5_id(inv.tenant, 'member', array[acc::text, inv.tenant::text]);
  perform @SCHEMA@.sys_create(mid, 'member', inv.tenant, jsonb_build_object('User', acc, 'Tenant', inv.tenant),
    jsonb_build_object('roles', coalesce(inv.meta->'roles', '[]'::jsonb)));
  perform @SCHEMA@.signal(array['member'], array[inv.tenant]);
  if p_hash is not null then
    begin
      insert into @SCHEMA@.secret (account, tenant, kind, ident, material, meta)
      values (acc, inv.tenant, 'PASSWORD', inv.ident, convert_to(p_hash, 'UTF8'), '{}')
      returning id into cid;
    exception when unique_violation then
      perform @SCHEMA@.lt_fail('sql-access.identifier_taken');
    end;
  end if;
  update @SCHEMA@.secret s set deleted_at = clock_timestamp(), meta = s.meta || '{"status": "used"}'::jsonb where s.id = inv.id;
  return jsonb_build_object('account', acc, 'tenant', inv.tenant, 'created', created,
    'token', @SCHEMA@.new_session(acc, inv.tenant, p_ttl, jsonb_strip_nulls(jsonb_build_object(
      'methods', case when created then '["INVITE", "FIRST"]'::jsonb else '["INVITE"]'::jsonb end, 'cred', cid))));
end $$;

-- Хэши своих паролей в других квартирах — перед сменой пароля (keys.setPassword): библиотека сверяет (scrypt в Node),
-- что новый пароль их не повторяет, и в той же транзакции пишет ключ (key_set_password). Контакт — под замком до конца
-- транзакции: две смены пароля и принятие приглашения одного аккаунта идут по очереди. Нужен недавний вход.
create or replace function @SCHEMA@.key_password_own() returns table (hash text)
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
#variable_conflict use_column
declare
  c record;
begin
  select * into c from @SCHEMA@.auth_self(true);
  perform @SCHEMA@.contact_lock((select k.ident from @SCHEMA@.contact_of(c.account) k));
  return query
    select convert_from(s.material, 'UTF8')
    from @SCHEMA@.secret s
    where s.account = c.account and s.kind = 'PASSWORD' and s.deleted_at is null and s.material is not null
      and s.tenant <> c.tenant
    order by s.created_at;
end $$;

-- Пароль квартиры сессии: хэш приходит готовым (scrypt в Node; одинаковые пароли аккаунта в разных квартирах библиотека
-- уже отклонила — key_password_own в той же транзакции). Имя для входа — контакт аккаунта. Пароль уже есть — замена
-- хэша, нет — новая запись. Смена гасит остальные сессии жильца в этой квартире (текущую — если p_keep_current = false).
create or replace function @SCHEMA@.key_set_password(p_hash text, p_keep_current boolean default true) returns uuid
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  v_ident text;
  cid uuid;
begin
  select * into c from @SCHEMA@.auth_self(true);
  select k.ident into v_ident from @SCHEMA@.contact_of(c.account) k;
  if v_ident is null or p_hash is null or p_hash !~ '^scrypt\$' then
    perform @SCHEMA@.lt_fail('sql-access.password_args');
  end if;
  select s.id into cid from @SCHEMA@.secret s
  where s.kind = 'PASSWORD' and s.tenant = c.tenant and s.account = c.account and s.deleted_at is null
  for update;
  if cid is not null then
    update @SCHEMA@.secret s set material = convert_to(p_hash, 'UTF8'), ident = v_ident where s.id = cid;
  else
    begin
      insert into @SCHEMA@.secret (account, tenant, kind, ident, material)
      values (c.account, c.tenant, 'PASSWORD', v_ident, convert_to(p_hash, 'UTF8'))
      returning id into cid;
    exception when unique_violation then
      perform @SCHEMA@.lt_fail('sql-access.identifier_taken');
    end;
  end if;
  perform @SCHEMA@.auth_kill(c.account, c.tenant, case when p_keep_current then c.session end);
  return cid;
end $$;

-- TOTP в квартире сессии: новый секрет (20 случайных байт) отдаётся один раз; фактор включает первая верная проверка.
-- Повторное подключение заменяет секрет.
create or replace function @SCHEMA@.key_enroll_totp() returns bytea
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  sec bytea := @PGCRYPTO@.gen_random_bytes(20);
begin
  select * into c from @SCHEMA@.auth_self(true);
  update @SCHEMA@.secret s set deleted_at = clock_timestamp()
  where s.account = c.account and s.tenant = c.tenant and s.kind = 'TOTP' and s.deleted_at is null;
  insert into @SCHEMA@.secret (account, tenant, kind, ident, material, meta)
  values (c.account, c.tenant, 'TOTP', c.account::text, sec, jsonb_build_object('confirmed', false, 'last_step', 0));
  return sec;
end $$;

-- Проверка кода TOTP жильцом: верный код включает фактор и отмечает TOTP в текущей сессии.
create or replace function @SCHEMA@.key_verify_totp(p_code text) returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
begin
  select * into c from @SCHEMA@.auth_self(false);
  if coalesce(@SCHEMA@.auth_totp_check(c.account, c.tenant, p_code, false), false) then
    update @SCHEMA@.secret x
       set meta = x.meta || jsonb_build_object('methods', coalesce(x.meta->'methods', '[]'::jsonb) || '["TOTP"]'::jsonb,
                                               'login_at', clock_timestamp())
     where x.id = c.session;
    return true;
  end if;
  return false;
end $$;

-- Внешний вход (GOOGLE, TELEGRAM, SSO): связка без материала, токен провайдера проверяет консьерж. Внешний id другого
-- аккаунта — identifier_taken; один внешний id — одна квартира на весь дом: уже открывает другую — key_bound_elsewhere.
create or replace function @SCHEMA@.key_link(p_kind text, p_ident text, p_meta jsonb default '{}') returns uuid
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  cid uuid;
begin
  select * into c from @SCHEMA@.auth_self(true);
  if not @SCHEMA@.auth_kind_ok(p_kind) or p_kind = 'PASSWORD' or coalesce(p_ident, '') = '' then
    perform @SCHEMA@.lt_fail('sql-access.identity_args');
  end if;
  perform @SCHEMA@.auth_ident_free(p_kind, p_ident, c.account);
  begin
    insert into @SCHEMA@.secret (account, tenant, kind, ident, meta)
    values (c.account, c.tenant, p_kind, p_ident, coalesce(p_meta, '{}'::jsonb) - 'enabled')
    returning id into cid;
  exception when unique_violation then
    perform @SCHEMA@.lt_fail('sql-access.key_bound_elsewhere');
  end;
  return cid;
end $$;

-- ========================= смена контакта (сам жилец, на весь дом) =========================

-- Начать смену контакта (me.changeContact(новый)): код — как у входа (6 знаков, 10 минут, 5 попыток); письмо с ним
-- библиотека отдаёт почтальону только на новый контакт: код доказывает владение именно им. Прежний код смены этого
-- аккаунта заменяется. Занят ли новый контакт, ответ не сообщает (это скажет contact_confirm). Нужен недавний вход.
-- { code, expiresAt, to }; сверх частоты выпуска — тот же действующий код с resent: true или { expiresAt } без кода.
create or replace function @SCHEMA@.contact_change(p_kind text, p_address text) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  v_ident text := @SCHEMA@.contact_ident(p_kind, p_address);
  contact jsonb;
  code text;
  exp timestamptz := clock_timestamp() + interval '10 minutes';
  v_until timestamptz;
  new_id uuid := gen_random_uuid();
  live record;
begin
  select * into c from @SCHEMA@.auth_self(true);
  if v_ident is null then
    perform @SCHEMA@.lt_fail('sql-access.contact_args');
  end if;
  -- частота писем на новый контакт — как у кодов входа: пять новых кодов за 15 минут, счёт — у пары «аккаунт, новый
  -- контакт»: чужой аккаунт адрес не запирает. Сверх предела новый код не выпускается, а действующий код этого аккаунта
  -- на этот контакт уходит ещё раз (тот же код, тот же срок); действующего нет — ответ тот же, без письма
  contact := jsonb_build_object('kind', p_kind, 'address', btrim(p_address));
  v_until := @SCHEMA@.auth_throttle('OTP_CONTACT_ISSUE:' || c.account::text || ':' || casefold(v_ident), 'take', 5,
    interval '15 minutes', interval '15 minutes');
  if v_until is not null then
    select x.id, x.expires_at into live from @SCHEMA@.secret x
    where x.account = c.account and x.kind = 'OTP_CONTACT' and x.deleted_at is null and x.expires_at > clock_timestamp()
      and casefold(x.meta->>'ident') collate pg_unicode_fast = casefold(v_ident) collate pg_unicode_fast
    order by x.created_at desc limit 1;
    if live.id is null then
      return jsonb_build_object('expiresAt', exp);
    end if;
    return jsonb_build_object('code', @SCHEMA@.otp_code(live.id, 6), 'expiresAt', live.expires_at, 'codeExpiresAt', live.expires_at,
      'resent', true, 'to', contact);
  end if;
  update @SCHEMA@.secret s set deleted_at = clock_timestamp()
  where s.account = c.account and s.kind = 'OTP_CONTACT' and s.deleted_at is null;
  code := @SCHEMA@.otp_code(new_id, 6);
  -- ident кода — аккаунт: один и тот же новый контакт могут ждать два аккаунта, занятость выяснит подтверждение
  insert into @SCHEMA@.secret (id, account, tenant, kind, ident, material, meta, expires_at)
  values (new_id, c.account, '@SYSTEM@'::uuid, 'OTP_CONTACT', c.account::text, @SCHEMA@.token_hash(code),
          jsonb_build_object('attempts', 0, 'max_attempts', 5, 'contact', contact, 'ident', v_ident), exp);
  return jsonb_build_object('code', code, 'expiresAt', exp, 'to', contact);
end $$;

-- Подтвердить смену контакта кодом (me.changeContact(новый + code)): код верен и выдан на этот контакт — контакт
-- аккаунта и имя для входа его паролей во всех квартирах меняются; коды входа прежнего контакта гаснут. Новый контакт
-- занят другим аккаунтом — identifier_taken. Неверный код — null (попытка засчитана). Нужен недавний вход.
-- { contact }.
create or replace function @SCHEMA@.contact_confirm(p_kind text, p_address text, p_code text) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  c record;
  v_ident text := @SCHEMA@.contact_ident(p_kind, p_address);
  h record;
  row_meta jsonb;
  old_ident text;
begin
  select * into c from @SCHEMA@.auth_self(true);
  if v_ident is null then
    perform @SCHEMA@.lt_fail('sql-access.contact_args');
  end if;
  select * into h from @SCHEMA@.code_check('OTP_CONTACT', c.account::text, p_code);
  if h.id is null then
    return null;
  end if;
  select s.meta into row_meta from @SCHEMA@.secret s where s.id = h.id;
  if casefold(row_meta->>'ident') collate pg_unicode_fast <> casefold(v_ident) collate pg_unicode_fast then
    return null;
  end if;
  perform @SCHEMA@.auth_ident_free('IDENT', v_ident, c.account);
  select k.ident into old_ident from @SCHEMA@.contact_of(c.account) k;
  begin
    update @SCHEMA@.secret s set ident = v_ident, meta = row_meta->'contact'
    where s.account = c.account and s.kind = 'IDENT' and s.tenant = '@SYSTEM@'::uuid and s.deleted_at is null;
    update @SCHEMA@.secret s set ident = v_ident
    where s.account = c.account and s.kind = 'PASSWORD' and s.deleted_at is null;
  exception when unique_violation then
    perform @SCHEMA@.lt_fail('sql-access.identifier_taken');
  end;
  update @SCHEMA@.secret s set deleted_at = clock_timestamp()
  where (s.id = h.id or (s.kind = 'OTP' and s.tenant = '@SYSTEM@'::uuid
                         and casefold(s.ident) collate pg_unicode_fast = casefold(old_ident) collate pg_unicode_fast))
    and s.deleted_at is null;
  return jsonb_build_object('contact', row_meta->'contact');
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'auth_ident_free(text, text, uuid)', 'contact_ident(text, text)', 'contact_lock(text)', 'ident_owner(text)',
    'contact_of(uuid)', 'contact_get(uuid)', 'totp_code(bytea, bigint)', 'auth_totp_check(uuid, uuid, text, boolean)',
    'auth_password_get(text, text)', 'auth_login_cred(uuid, interval, text)', 'login_cred(uuid, interval, text)', 'login_identity(text, text, interval, text)',
    'code_check(text, text, text)', 'otp_code(uuid, int)', 'code_issue(text, text, interval, int, int)', 'code_tenants(text, text, text)',
    'login_code(text, text, text, uuid, interval, text)', 'auth_totp_on(uuid, uuid)', 'invite_from(uuid)', 'invite_status(timestamptz, timestamptz, jsonb, uuid)',
    'invite_create(text, text, jsonb, interval)', 'invite_list()', 'invite_revoke(uuid)', 'invite_view(text)',
    'invite_open(text)', 'invite_strike(text)', 'invite_accept(text, text, text, interval)', 'key_password_own()',
    'key_set_password(text, boolean)', 'key_enroll_totp()', 'key_verify_totp(text)', 'key_link(text, text, jsonb)',
    'contact_change(text, text)', 'contact_confirm(text, text, text)'] loop
    execute format('alter function @SCHEMA@.%s owner to @OWNER@', f);
    execute format('revoke all on function @SCHEMA@.%s from public', f);
  end loop;
end $$;
grant execute on function
  @SCHEMA@.auth_password_get(text, text), @SCHEMA@.contact_get(uuid), @SCHEMA@.login_cred(uuid, interval, text),
  @SCHEMA@.login_identity(text, text, interval, text), @SCHEMA@.code_issue(text, text, interval, int, int), @SCHEMA@.code_tenants(text, text, text),
  @SCHEMA@.login_code(text, text, text, uuid, interval, text), @SCHEMA@.invite_create(text, text, jsonb, interval), @SCHEMA@.invite_list(),
  @SCHEMA@.invite_revoke(uuid), @SCHEMA@.invite_view(text), @SCHEMA@.invite_open(text),
  @SCHEMA@.invite_strike(text), @SCHEMA@.invite_accept(text, text, text, interval), @SCHEMA@.key_password_own(),
  @SCHEMA@.key_set_password(text, boolean), @SCHEMA@.key_enroll_totp(), @SCHEMA@.key_verify_totp(text),
  @SCHEMA@.key_link(text, text, jsonb), @SCHEMA@.contact_change(text, text), @SCHEMA@.contact_confirm(text, text, text) to @APP@;
