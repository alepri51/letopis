-- letopis, модуль входа: уборка одноразовых кодов и приглашений (ADR 0001). maintain() базы (core/90-time.sql) убирает
-- сессии и строки-замки, а коды и приглашения отдаёт точке расширения maintain_ext — здесь она заменена уборкой входа.

-- приглашение по токену, в том числе погашенное (его статус видит тот, у кого ссылка)
create index if not exists secret_invite on @SCHEMA@.secret (material) where kind = 'INVITE';
-- уборка кодов по сроку уборки (погашенная строка — -infinity, иначе expires_at); условие «погашена или срок конечен» —
-- то же, что у индекса сессий secret_sweep_session (core/10-core.sql, там же — почему индексов два)
create index if not exists secret_sweep_code on @SCHEMA@.secret
  ((case when deleted_at is not null then '-infinity'::timestamptz else expires_at end))
  where kind >= 'OTP' and kind < 'OTQ' and (deleted_at is not null or expires_at < 'infinity');

-- Одноразовые коды (OTP — вход, OTP_CONTACT — смена контакта; шаблон вида общий): использованные, заменённые,
-- исчерпавшие попытки (deleted_at) и истёкшие. Приглашения (INVITE) — только истёкшие: погашенное до срока хранит
-- свой статус для того, у кого ссылка (invite_view). Не больше p_batch строк вместе; p_now — момент уборки значением
-- (с изменчивой функцией в условии планировщик не берёт индексы). Строки порции — skip locked, удаление по ctid.
-- Коды и приглашения — двумя запросами: условие «или» планировщик не сводит к частичному индексу и читает всю таблицу.
create or replace function @SCHEMA@.maintain_ext(p_now timestamptz, p_batch int) returns int
language plpgsql volatile
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
declare
  o int;
begin
  with d as (delete from @SCHEMA@.secret x
             where x.ctid = any (array(select y.ctid from @SCHEMA@.secret y
                                       -- диапазон вида OTP… перед шаблоном — чтобы шёл частичный индекс secret_sweep_code
                                       where y.kind >= 'OTP' and y.kind < 'OTQ' and y.kind ~ '^OTP(_[A-Z0-9]{1,27})?$'
                                         and (y.deleted_at is not null or y.expires_at < 'infinity')
                                         and (case when y.deleted_at is not null then '-infinity'::timestamptz else y.expires_at end) <= p_now
                                       limit p_batch for update skip locked))
             returning 1)
  select count(*)::int into o from d;
  if o < p_batch then
    with d as (delete from @SCHEMA@.secret x
               where x.ctid = any (array(select y.ctid from @SCHEMA@.secret y
                                         -- приглашений немного: их частичный индекс secret_invite
                                         where y.kind = 'INVITE' and y.expires_at <= p_now
                                         limit p_batch - o for update skip locked))
               returning 1)
    select o + count(*)::int into o from d;
  end if;
  return o;
end $$;

alter function @SCHEMA@.maintain_ext(timestamptz, int) owner to @OWNER@;
revoke all on function @SCHEMA@.maintain_ext(timestamptz, int) from public;
