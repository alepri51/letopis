-- letopis — поиск id для шагов цепочки: индексы под RLS.
--
-- Под RLS PostgreSQL пользуется индексом только для операторов, помеченных leakproof (равенство
-- uuid и текста); поиск внутри jsonb и массивов (@>) к ним не относится, и пометить его так может
-- только суперпользователь. Поэтому шаг цепочки делится на две части:
--   1) функции владельца find_* выполняются без RLS и находят id по индексам GIN (entity_ends,
--      entity_data), сами применяя то же условие видимости, что и политики RLS (row_visible с планом
--      прав READ актора — acl_actor);
--   2) строки читаются по этим id через первичный ключ под RLS, и там же применяются остальные
--      условия шага: операторы с приведением типов, диапазоны, like.
-- Прямой вызов find_* сырым SQL возвращает только id строк, которые пользователь и так видит.
-- Принимаются только условия вложения (@>), которые не падают на неожиданных данных, и поиск по части слова (like,
-- ilike) по полям search класса: сравнение текста по шаблону тоже не leakproof, и индекс pg_trgm под RLS не берётся.
-- Обратный переход и deep пробуют индекс entity_ends на каждый id отдельно (lateral … offset 0 —
-- подзапрос не поднимается в общий план, и планировщик не меняет пробы на перебор таблицы), а класс,
-- видимость и условия на data проверяют уже на найденных строках: пересечение каждой пробы с
-- индексами (class, tenant) или data перебирало бы весь класс.
--
-- Источник — текущее состояние (entity) или журнал: версии, действовавшие на момент p_at (срез
-- asOf), либо надгробия удалённых (p_dead, для withDeleted). Возвращается rev версии: строки
-- журнала читаются по паре (id, rev) через уникальный индекс log_id_rev.

-- Цели концов строки: всех (p_roles is null) или только перечисленных ролей.
create or replace function @SCHEMA@.role_ids(p_links jsonb, p_roles text[]) returns uuid[]
language sql immutable parallel safe
return (
  select coalesce(array_agg(distinct (v #>> '{}')::uuid), '{}'::uuid[])
  from jsonb_each(coalesce(p_links, '{}'::jsonb)) k
  cross join lateral jsonb_array_elements(case jsonb_typeof(k.value) when 'array' then k.value else jsonb_build_array(k.value) end) v
  where (p_roles is null or k.key = any (p_roles)) and jsonb_typeof(v) = 'string'
);

-- Ссылается ли строка на p_id хотя бы одной из ролей (одиночный конец или элемент множественного:
-- массив jsonb содержит строку-примитив).
create or replace function @SCHEMA@.role_has(p_links jsonb, p_roles text[], p_id uuid) returns boolean
language sql immutable parallel safe
return exists (select 1 from unnest(p_roles) r(role) where (p_links -> r.role) @> to_jsonb(p_id::text));

-- Версии классов p_classes, действовавшие на момент p_at (последняя версия id среди версий этих классов
-- не позже p_at; p_at null — последняя вообще), которые ссылаются на p_src: кандидаты — версии,
-- ссылавшиеся на p_src (GIN log_ends), затем последняя версия каждого кандидата (log_id_rev); ссылку
-- проверяет она. Класс и время кандидатов — после пробы (offset 0): иначе планировщик объединяет пробу
-- с log_class_tenant_at и читает весь класс в индексе. Без прав: вызывают только функции владельца find_*,
-- видимость — на них.
create or replace function @SCHEMA@.log_refs_at(p_classes text[], p_src uuid, p_at timestamptz)
returns setof @SCHEMA@.log
language sql stable
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
  select w.* from (
      select distinct r.id from (
        select l.id, l.class, l.at from @SCHEMA@.log l where @SCHEMA@.link_ids(l.links) @> array[p_src] offset 0) r
      where r.class = any (p_classes) and r.at <= coalesce(p_at, 'infinity'::timestamptz)) c
  cross join lateral (
      select y.* from (select x.* from @SCHEMA@.log x where x.id = c.id offset 0) y
      where y.at <= coalesce(p_at, 'infinity'::timestamptz)
      order by y.rev desc limit 1) w
  -- класс — у последней версии на момент, а не среди версий классов шага
  where w.class = any (p_classes) and @SCHEMA@.link_ids(w.links) @> array[p_src]
$$;

-- id строк классов p_classes: по вложению в data (GIN entity_data), по целям концов (GIN entity_ends),
-- по списку id (первичный ключ) или по классу (entity_class_tenant).
-- Квартира строки — явным условием: row_visible пропускает только строки квартиры сессии и System и свои прописки
-- (member) в других квартирах, поэтому поиск сразу берёт строки этих двух квартир, а свои прописки — отдельным
-- запросом по концу User; иначе цена поиска росла бы с данными других квартир с теми же именами классов. По списку id
-- условие ничего не даёт — там первичный ключ.
-- p_text — поиск по части слова по текущему состоянию: [{ f: поле, op: 'like' | 'ilike', p: шаблон }]. Запрос — свой на
-- каждый класс шага, с именем класса и поля в тексте: так он совпадает с частичным индексом pg_trgm
-- (entity_search_*: (data->>'поле') … where class = 'Класс'), который строят setup() и letopis sync. Нет индекса —
-- тот же запрос по entity_class_tenant. Со списком id, срезом и надгробиями p_text не применяется: строки и так
-- перепроверяет условие шага под RLS.
-- p_limit — сколько строк нужно поиску p_text: права проверяются у каждого кандидата, и при частом слове без предела
-- это тысячи строк. Построитель передаёт его, только когда find_ids проверяет все условия шага сама, а у цепочки один
-- шаг без сортировки (sql.ts, findIds): тогда любые p_limit видимых строк — верный ответ.
-- 5.1: добавлены p_text и p_limit — прежняя сигнатура уходит, иначе вызов из шести аргументов был бы неоднозначным
drop function if exists @SCHEMA@.find_ids(text[], jsonb, uuid[], uuid[], timestamptz, boolean);
-- сигнатура из семи аргументов была только у сборок ветки 5.1 до выпуска
drop function if exists @SCHEMA@.find_ids(text[], jsonb, uuid[], uuid[], timestamptz, boolean, jsonb);
create or replace function @SCHEMA@.find_ids(p_classes text[], p_data jsonb, p_ends uuid[], p_ids uuid[],
  p_at timestamptz default null, p_dead boolean default false, p_text jsonb default null, p_limit int default null)
returns table (id uuid, rev int)
language plpgsql stable security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
#variable_conflict use_column
declare
  a jsonb := @SCHEMA@.acl_actor('READ');
  c_tenant uuid := (a->>'tenant')::uuid;
  c_account uuid := (a->>'account')::uuid;
  c_plan jsonb := a->'plan';
  v_tenants uuid[] := array[(a->>'tenant')::uuid, '@SYSTEM@'::uuid];
  v_member boolean := 'member' = any (p_classes);
  v_cls text;
  v_q text;
  t jsonb;
  v_left int := p_limit;
  v_n int;
  v_tcond text;
begin
  if c_account is null then
    return;
  end if;
  if p_at is null and not p_dead then
    -- отдельные ветви вместо «p is null or …»: иначе общий план не выбрал бы нужный индекс
    if p_text is not null and p_ids is null and jsonb_typeof(p_text) = 'array' and jsonb_array_length(p_text) > 0 then
      v_tcond := '';
      for t in select x from jsonb_array_elements(p_text) x loop
        if jsonb_typeof(t->'f') <> 'string' or jsonb_typeof(t->'p') <> 'string' or coalesce(t->>'op', '') not in ('like', 'ilike') then
          perform @SCHEMA@.lt_fail('sql-core.find_text_form');
        end if;
        v_tcond := v_tcond || format(' and (e.data->>%L) %s %L', t->>'f', t->>'op', t->>'p');
      end loop;
      v_tcond := v_tcond || ' and ($2::jsonb is null or e.data @> $2) and ($3::uuid[] is null or e.ends @> $3)'
        || ' and @SCHEMA@.row_visible(e.tenant, e.class, e.id, e.owner, e.tags, e.data, e.links, $4, $5, $6)';
      foreach v_cls in array p_classes loop
        v_q := format('select e.id, e.rev from @SCHEMA@.entity e where e.class = %L and e.tenant = any ($1)', v_cls) || v_tcond;
        if v_left is not null then
          exit when v_left <= 0;
          v_q := v_q || format(' limit %s', v_left);
        end if;
        return query execute v_q using v_tenants, p_data, p_ends, c_tenant, c_account, c_plan;
        if v_left is not null then
          get diagnostics v_n = row_count;
          v_left := v_left - v_n;
        end if;
      end loop;
    elsif p_ids is not null then
      return query select e.id, e.rev from @SCHEMA@.entity e
        where e.id = any (p_ids) and e.class = any (p_classes)
          and (p_data is null or e.data @> p_data) and (p_ends is null or e.ends @> p_ends)
          and @SCHEMA@.row_visible(e.tenant, e.class, e.id, e.owner, e.tags, e.data, e.links, c_tenant, c_account, c_plan);
      return;
    elsif p_data is not null and p_ends is not null then
      return query select e.id, e.rev from @SCHEMA@.entity e
        where e.class = any (p_classes) and e.tenant = any (v_tenants) and e.data @> p_data and e.ends @> p_ends
          and @SCHEMA@.row_visible(e.tenant, e.class, e.id, e.owner, e.tags, e.data, e.links, c_tenant, c_account, c_plan);
    elsif p_data is not null then
      return query select e.id, e.rev from @SCHEMA@.entity e
        where e.class = any (p_classes) and e.tenant = any (v_tenants) and e.data @> p_data
          and @SCHEMA@.row_visible(e.tenant, e.class, e.id, e.owner, e.tags, e.data, e.links, c_tenant, c_account, c_plan);
    elsif p_ends is not null then
      return query select e.id, e.rev from @SCHEMA@.entity e
        where e.class = any (p_classes) and e.tenant = any (v_tenants) and e.ends @> p_ends
          and @SCHEMA@.row_visible(e.tenant, e.class, e.id, e.owner, e.tags, e.data, e.links, c_tenant, c_account, c_plan);
    else
      return query select e.id, e.rev from @SCHEMA@.entity e
        where e.class = any (p_classes) and e.tenant = any (v_tenants)
          and @SCHEMA@.row_visible(e.tenant, e.class, e.id, e.owner, e.tags, e.data, e.links, c_tenant, c_account, c_plan);
    end if;
    -- свои прописки в других квартирах: по концу User (GIN entity_ends)
    if v_member and v_tcond is not null then
      -- ветка поиска по части слова: то же условие по тексту и остаток предела
      if v_left is null or v_left > 0 then
        v_q := 'select e.id, e.rev from @SCHEMA@.entity e where e.class = ''member'' and e.ends @> array[$7]'
          || ' and not (e.tenant = any ($1))' || v_tcond || case when v_left is not null then format(' limit %s', v_left) else '' end;
        return query execute v_q using v_tenants, p_data, p_ends, c_tenant, c_account, c_plan, c_account;
      end if;
    elsif v_member then
      return query select e.id, e.rev from @SCHEMA@.entity e
        where e.class = 'member' and e.ends @> array[c_account] and not (e.tenant = any (v_tenants))
          and (p_data is null or e.data @> p_data) and (p_ends is null or e.ends @> p_ends)
          and @SCHEMA@.row_visible(e.tenant, e.class, e.id, e.owner, e.tags, e.data, e.links, c_tenant, c_account, c_plan);
    end if;
  elsif p_ids is not null then
    -- журнал: последняя версия каждого id не позже p_at; удалён — если это надгробие
    return query select v.id, v.rev from (
        select distinct on (l.id) l.id, l.rev, l.op, l.class, l.tenant, l.owner, l.tags, l.data, l.links
        from @SCHEMA@.log l
        where l.id = any (p_ids) and l.at <= coalesce(p_at, 'infinity'::timestamptz)
        order by l.id, l.rev desc) v
      where v.class = any (p_classes) and (v.op = 'delete') = p_dead
        and (p_data is null or v.data @> p_data) and (p_ends is null or @SCHEMA@.link_ids(v.links) @> p_ends)
        and @SCHEMA@.row_visible(v.tenant, v.class, v.id, v.owner, v.tags, v.data, v.links, c_tenant, c_account, c_plan);
  elsif p_ends is not null then
    -- по целям концов — от версий, ссылавшихся на первую цель (GIN log_ends); квартира — после пробы
    return query select v.id, v.rev from @SCHEMA@.log_refs_at(p_classes, p_ends[1], p_at) v
      where (v.tenant = any (v_tenants) or v.class = 'member')
        and (v.op = 'delete') = p_dead
        and (p_data is null or v.data @> p_data) and @SCHEMA@.link_ids(v.links) @> p_ends
        and @SCHEMA@.row_visible(v.tenant, v.class, v.id, v.owner, v.tags, v.data, v.links, c_tenant, c_account, c_plan);
  else
    -- квартира id неизменна: условие до distinct on не меняет, какая
    -- версия id последняя (индекс log_class_tenant_at)
    -- кандидаты — по классу (индекс log_class_tenant_at), последняя версия id на момент — любого класса, и класс
    -- проверяется у неё
    return query select v.id, v.rev from (
        select distinct l.id from @SCHEMA@.log l
        where l.class = any (p_classes) and l.tenant = any (v_tenants) and l.at <= coalesce(p_at, 'infinity'::timestamptz)) c
      cross join lateral (
        select y.id, y.rev, y.op, y.class, y.tenant, y.owner, y.tags, y.data, y.links
        from @SCHEMA@.log y where y.id = c.id and y.at <= coalesce(p_at, 'infinity'::timestamptz)
        order by y.rev desc limit 1) v
      where v.class = any (p_classes) and (v.op = 'delete') = p_dead
        and (p_data is null or v.data @> p_data) and (p_ends is null or @SCHEMA@.link_ids(v.links) @> p_ends)
        and @SCHEMA@.row_visible(v.tenant, v.class, v.id, v.owner, v.tags, v.data, v.links, c_tenant, c_account, c_plan);
    -- свои прописки в других квартирах: версии, ссылавшиеся на аккаунт (GIN log_ends)
    if v_member then
      return query select v.id, v.rev from @SCHEMA@.log_refs_at(array['member'], c_account, p_at) v
        where not (v.tenant = any (v_tenants))
          and (v.op = 'delete') = p_dead
          and (p_data is null or v.data @> p_data) and (p_ends is null or @SCHEMA@.link_ids(v.links) @> p_ends)
          and @SCHEMA@.row_visible(v.tenant, v.class, v.id, v.owner, v.tags, v.data, v.links, c_tenant, c_account, c_plan);
    end if;
  end if;
end $$;

-- Обратный переход: пары «откуда, куда» — строки классов p_classes, которые ссылаются на id из p_src
-- (любым концом или только ролями p_roles). Соединение с развёрнутым списком id: на каждый id —
-- одна проба индекса entity_ends («ends && <массив>» на широких списках медленно).
create or replace function @SCHEMA@.find_hop(p_classes text[], p_data jsonb, p_ends uuid[], p_roles text[], p_src uuid[],
  p_at timestamptz default null, p_dead boolean default false)
returns table (src uuid, id uuid, rev int)
language plpgsql stable security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
#variable_conflict use_column
declare
  a jsonb := @SCHEMA@.acl_actor('READ');
  c_tenant uuid := (a->>'tenant')::uuid;
  c_account uuid := (a->>'account')::uuid;
  c_plan jsonb := a->'plan';
begin
  if c_account is null or p_src is null then
    return;
  end if;
  if p_at is null and not p_dead then
    return query select s.src, e.id, e.rev
      from (select distinct u.x as src from unnest(p_src) u(x)) s
      cross join lateral (
        select x.id, x.rev, x.class, x.tenant, x.owner, x.tags, x.data, x.ends, x.links from @SCHEMA@.entity x
        where x.ends @> array[s.src] offset 0) e
      where e.class = any (p_classes)
        and @SCHEMA@.row_visible(e.tenant, e.class, e.id, e.owner, e.tags, e.data, e.links, c_tenant, c_account, c_plan)
        and (p_data is null or e.data @> p_data) and (p_ends is null or e.ends @> p_ends)
        and (p_roles is null or @SCHEMA@.role_has(e.links, p_roles, s.src));
  else
    -- на каждый id источника — версии, ссылавшиеся на него (log_refs_at), а не все версии класса
    return query select s.src, v.id, v.rev
      from (select distinct u.x as src from unnest(p_src) u(x)) s
      cross join lateral @SCHEMA@.log_refs_at(p_classes, s.src, p_at) v
      where (v.op = 'delete') = p_dead
        and (p_data is null or v.data @> p_data) and (p_ends is null or @SCHEMA@.link_ids(v.links) @> p_ends)
        and (p_roles is null or @SCHEMA@.role_has(v.links, p_roles, s.src))
        and @SCHEMA@.row_visible(v.tenant, v.class, v.id, v.owner, v.tags, v.data, v.links, c_tenant, c_account, c_plan);
  end if;
end $$;

-- Рекурсивный обход (deep): потомки любой глубины до p_max по обратным ссылкам строк классов
-- p_classes. Видимость проверяется на каждом уровне: невидимый узел обрывает своё поддерево.
-- Обход — по узлам, а не по путям: уровень за уровнем, и пара (src, id), уже найденная на меньшей или той же глубине,
-- дальше не идёт. Поэтому цена обхода растёт с числом узлов и связей, а не с числом путей: узлы с несколькими
-- родителями на каждом уровне не умножают работу. Циклы обход не зацикливают. Для каждой пары (src, id) —
-- наименьшая глубина. Глубина — не больше 1000 (deep(max) в библиотеке проверяет то же).
-- Найденные пары — набор-объект jsonb (ключ `src:id`): проверка «уже найдена» — двоичный поиск по ключам, а не просмотр
-- списка, поэтому широкий граф (десятки тысяч узлов на уровне) обходится за время, близкое к линейному. Временную
-- таблицу функция завести не может: она stable (чтение под снимком запроса).
create or replace function @SCHEMA@.find_deep(p_classes text[], p_roles text[], p_src uuid[], p_max int,
  p_at timestamptz default null)
returns table (src uuid, id uuid, rev int, depth int)
language plpgsql stable security definer
set search_path = pg_catalog, @SCHEMA@, pg_temp
as $$
#variable_conflict use_column
declare
  a jsonb := @SCHEMA@.acl_actor('READ');
  c_tenant uuid := (a->>'tenant')::uuid;
  c_account uuid := (a->>'account')::uuid;
  c_plan jsonb := a->'plan';
  -- фронт уровня — параллельные массивы (src, id); уже найденные пары — набор jsonb { "src:id": true }
  f_src uuid[];
  f_id uuid[];
  seen jsonb;
  n_src uuid[];
  n_id uuid[];
  n_rev int[];
  lvl int := 0;
begin
  if c_account is null or p_src is null then
    return;
  end if;
  if p_max is null or p_max < 1 or p_max > 1000 then
    perform @SCHEMA@.lt_fail('sql-time.deep_max', jsonb_build_object('max', 1000));
  end if;
  select array_agg(u.x), array_agg(u.x) into f_src, f_id from (select distinct u.x from unnest(p_src) u(x)) u;
  -- источник сам себе не потомок: цикл, вернувшийся к нему, обрывается
  select jsonb_object_agg(x::text || ':' || x::text, true) into seen from unnest(f_src) x;
  while lvl < p_max and cardinality(f_src) > 0 loop
    lvl := lvl + 1;
    if p_at is null then
      select array_agg(n.src), array_agg(n.id), array_agg(n.rev) into n_src, n_id, n_rev
      from (
        select distinct on (f.src, e.id) f.src, e.id, e.rev
        from unnest(f_src, f_id) f(src, pid)
        cross join lateral (
          select x.id, x.rev, x.class, x.tenant, x.owner, x.tags, x.data, x.links from @SCHEMA@.entity x
          where x.ends @> array[f.pid] offset 0) e
        where e.class = any (p_classes)
          and (p_roles is null or @SCHEMA@.role_has(e.links, p_roles, f.pid))
          and @SCHEMA@.row_visible(e.tenant, e.class, e.id, e.owner, e.tags, e.data, e.links, c_tenant, c_account, c_plan)
        order by f.src, e.id) n
      where not seen ? (n.src::text || ':' || n.id::text);
    else
      -- версии на момент, ссылавшиеся на узел (log_refs_at), а не все версии класса
      select array_agg(n.src), array_agg(n.id), array_agg(n.rev) into n_src, n_id, n_rev
      from (
        select distinct on (f.src, v.id) f.src, v.id, v.rev
        from unnest(f_src, f_id) f(src, pid)
        cross join lateral @SCHEMA@.log_refs_at(p_classes, f.pid, p_at) v
        where v.op <> 'delete'
          and (p_roles is null or @SCHEMA@.role_has(v.links, p_roles, f.pid))
          and @SCHEMA@.row_visible(v.tenant, v.class, v.id, v.owner, v.tags, v.data, v.links, c_tenant, c_account, c_plan)
        order by f.src, v.id) n
      where not seen ? (n.src::text || ':' || n.id::text);
    end if;
    exit when n_src is null;
    return query select x.src, x.id, x.rev, lvl from unnest(n_src, n_id, n_rev) x(src, id, rev);
    seen := seen || (select jsonb_object_agg(x.src::text || ':' || x.id::text, true) from unnest(n_src, n_id) x(src, id));
    f_src := n_src;
    f_id := n_id;
  end loop;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'role_ids(jsonb, text[])', 'role_has(jsonb, text[], uuid)', 'log_refs_at(text[], uuid, timestamptz)',
    'find_ids(text[], jsonb, uuid[], uuid[], timestamptz, boolean, jsonb, int)',
    'find_hop(text[], jsonb, uuid[], text[], uuid[], timestamptz, boolean)',
    'find_deep(text[], text[], uuid[], int, timestamptz)'] loop
    execute format('alter function @SCHEMA@.%s owner to @OWNER@', f);
    execute format('revoke all on function @SCHEMA@.%s from public', f);
  end loop;
end $$;
-- построитель цепочек вызывает их от приложения; row_visible — внутри find_*
grant execute on function @SCHEMA@.role_ids(jsonb, text[]), @SCHEMA@.role_has(jsonb, text[], uuid),
  @SCHEMA@.find_ids(text[], jsonb, uuid[], uuid[], timestamptz, boolean, jsonb, int),
  @SCHEMA@.find_hop(text[], jsonb, uuid[], text[], uuid[], timestamptz, boolean),
  @SCHEMA@.find_deep(text[], text[], uuid[], int, timestamptz) to @APP@;
