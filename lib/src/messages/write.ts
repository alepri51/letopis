/**
 * Раздел write: write.ts, tx.ts, load.ts — планы записи, транзакции, батч, загрузчик.
 */
import type { Section } from './types.js';

export const write = {
  // write.ts — write.ts:checkReason: причина изменения (reason у глаголов, me.begin(), батча)
  'write.bad_reason': {
    code: 'invalid_query',
    ru: '{where}: reason — строка до 1000 символов',
  },
  // данные create(), upsert(): inc() внутри массива
  'write.inc_in_array': {
    code: 'invalid_data',
    ru: 'inc() внутри массива ({path}) не поддерживается',
  },
  // данные: оператор фильтра внутри вложенного значения
  'write.op_in_data': {
    code: 'invalid_data',
    ru: 'оператор фильтра в данных ({path}) — данные записываются значениями',
  },
  // патч update(): величина inc(by)
  'write.inc_by_not_finite': {
    code: 'invalid_data',
    ru: 'inc({by}) по пути {path}: величина — конечное число',
  },
  // патч update(): inc(by, { start })
  'write.inc_start_not_finite': {
    code: 'invalid_data',
    ru: 'inc: start по пути {path} — конечное число',
  },
  // патч update(): оператор фильтра вместо значения
  'write.op_in_patch': {
    code: 'invalid_data',
    ru: 'оператор фильтра в патче ({path}) — update записывает значения',
  },
  // данные create(), upsert() — не объект
  'write.data_not_object': {
    code: 'invalid_data',
    ru: '{verb}(): данные — объект',
  },
  // inc() в данных глагола, кроме update()
  'write.inc_outside_update': {
    code: 'invalid_data',
    ru: 'inc() работает только в update(): {verb}() по пути {path}',
  },
  // оператор фильтра на верхнем уровне данных глагола
  'write.op_in_verb_data': {
    code: 'invalid_data',
    ru: 'оператор фильтра в данных {verb}() ({path}) — данные записываются значениями',
  },
  // глагол после asOf()
  'write.as_of_write': {
    code: 'invalid_query',
    ru: '{verb}(): asOf описывает прошлое — записывать в него нельзя',
  },
  // глагол после withDeleted(), кроме restore()
  'write.with_deleted_write': {
    code: 'invalid_query',
    ru: '{verb}(): withDeleted описывает удалённые — записывать в них нельзя',
  },
  // create() или upsert() сразу после другого глагола; prev — прежний глагол
  'write.verb_after_verb': {
    code: 'invalid_query',
    ru: '{verb}() сразу после {prev}() — между глаголами нужен шаг',
  },
  // create() или upsert() на возврате к узлу пути
  'write.create_on_pivot': {
    code: 'invalid_query',
    ru: '{verb}() на возврате к узлу — он ведёт к существующему объекту, используйте update()',
  },
  // create() или upsert() после шага с фильтром, а не с id
  'write.create_with_filter': {
    code: 'invalid_query',
    ru: '{verb}() не ищет: {step}(id).{verb}(…) задаёт id, поиск — это update()',
  },
  // upsert() у класса без ключа
  'write.upsert_no_key': {
    code: 'no_key',
    ru: 'upsert(): у класса {cls} нет ключа — сравнивать не с чем, используйте create()',
  },
  // .tags() перед create() или upsert() — не строка и не список
  'write.bad_tags': {
    code: 'invalid_query',
    ru: '.tags() перед {verb}() — строка или список',
  },
  // патч update() — не объект
  'write.patch_not_object': {
    code: 'invalid_data',
    ru: 'update(): патч — объект',
  },
  // update(patch, { rev }) — rev не номер версии
  'write.bad_rev': {
    code: 'invalid_query',
    ru: 'update(patch, { rev }): rev — номер версии строки',
  },
  // write.ts:precheckPlan (narrowed) — update() или delete({ confirm: true }), а ни у шага глагола, ни у шагов до него нет
  // фильтра, id, непустого tags(), owner() или limit() и раньше в цепочке нет create() или upsert(); у update() цель
  // задаёт и data.id патча; call — сам вызов, cls — класс шага глагола
  'write.no_filter': {
    code: 'invalid_query',
    ru: '{call} без фильтра ({cls}): ни у шага глагола, ни у шагов до него нет фильтра, id, непустого tags(), owner() или limit(), и раньше в цепочке нет create() или upsert() — правка прошла бы по всем строкам',
    hint: 'сузить цели фильтром, id, tags(), owner() или limit() (цель update() задаёт и data.id патча); правка всех строк — опция глагола { all: true }',
  },
  // слот после глагола, который слотов не принимает
  'write.slot_bad_verb': {
    code: 'invalid_query',
    ru: 'шаг роли .{role} после {verb}() — шаги ролей бывают только у create(), update() и upsert()',
  },
  // write.ts:slotRole: имя слота — не роль записываемого класса и не класс реестра
  'write.slot_unknown': {
    code: 'invalid_class',
    ru: 'класс или роль {name} не найдены',
  },
  // write.ts:slotRole: класс слота не принимает ни одна роль; ends — концы через запятую или «—»
  'write.slot_not_end': {
    code: 'invalid_query',
    ru: '{name} — не конец класса {cls} (концы: {ends})',
  },
  // write.ts:slotRole: класс слота принимают несколько ролей
  'write.slot_ambiguous': {
    code: 'invalid_query',
    ru: 'шаг {name} у класса {cls} неоднозначен: роли {roles} — назовите роль',
  },
  // конец из пути: шаг подходит нескольким ролям
  'write.end_ambiguous': {
    code: 'invalid_query',
    ru: 'конец класса {cls} для шага {step} неоднозначен: роли {roles} — назовите шаг ролью или задайте конец шагом роли после глагола',
  },
  // конец из пути (pathEnds): create или upsert сразу после шага, чья строка сама ссылается на новую (переход вперёд или
  // шаг — роль предыдущего класса), а у нового класса конца к нему нет — строка записалась бы без привязки; verb —
  // глагол, from — шаг, cls — класс новой строки, roles — концы шага, которые ссылались бы на неё
  'write.create_forward': {
    code: 'invalid_query',
    ru: '{verb}() после шага {from}: ссылку на новую строку {cls} держит {from} (конец {roles}), а у {cls} конца к {from} нет — строка записалась бы без привязки',
    hint: 'создать и привязать одной транзакцией слотом у того, кто держит ссылку: me.Владелец(id).update({}).роль.set(me.Класс().create(данные))',
  },
  // конец из пути: шаг дал не одну сущность; count — сколько найдено
  'write.end_not_single': {
    code: 'invalid_query',
    ru: 'шаг {step} должен дать ровно один объект для конца {cls} (найдено {count})',
  },
  // слот .роль.set() одиночного конца — значение дало несколько сущностей
  'write.slot_single_many': {
    code: 'invalid_query',
    ru: 'шаг роли .{role}.set(): конец одиночный, а значение дало объектов: {count}',
  },
  // write.ts:existsError: create() — объект уже есть, id не вычислить
  'write.exists': {
    code: 'exists',
    ru: 'объект класса {cls} уже существует',
  },
  // write.ts:existsError: create() — объект уже есть, id известен
  'write.exists_id': {
    code: 'exists',
    ru: 'объект класса {cls} уже существует (id {id})',
  },
  // write.ts:explainMissing: одна цель не видна
  'write.target_missing': {
    code: 'target_not_found',
    ru: 'цель {id} не найдена',
  },
  // write.ts:explainMissing: несколько целей не видны; ids — через запятую
  'write.targets_missing': {
    code: 'target_not_found',
    ru: 'цели не найдены: {ids}',
  },
  // write.ts:explainMissing: update(patch, { rev }) — строку успели изменить
  'write.rev_conflict': {
    code: 'conflict',
    ru: 'строку {id} успели изменить: версия {rev}, а не {expected} — перечитайте и повторите',
  },
  // write.ts:explainMissing: строки видны, но RLS не дала их изменить или удалить; verb — update или delete, cls —
  // класс шага, ids — через запятую; detail — { ids, class, action }
  'write.rows_denied': {
    code: 'acl_denied',
    ru: '{verb}() у {cls}: строки видны, но правила доступа не дают их изменить: {ids}',
    hint: "нет правила на эту операцию с этими строками: для update — me.acl.grant({ role, write: 'Класс' }), для delete — me.acl.grant({ role, delete: 'Класс' }); у правила с условием строка должна ему подходить; проверить заранее — me.acl.checkData('Класс', 'WRITE' | 'DELETE')",
  },
  // write.ts:rowCheckDenied (create, upsert, update): новые значения строки не проходят правила записи (политика RLS
  // WITH CHECK); verb — глагол, cls — класс; detail — { class, action }. Сырой SQL (me.sql) — api.row_check_denied
  'write.row_check_denied': {
    code: 'acl_denied',
    ru: '{verb}() у {cls}: правила доступа не разрешают записать строку с такими значениями',
    hint: "нет правила на запись класса для ваших ролей — me.acl.grant({ role, write: 'Класс' }) (право write покрывает create, update и upsert) — или у правила условие, которому новая строка не подходит. Условие owner: '$actor' и create(): владелец новой строки по умолчанию — квартира; чтобы владельцем был автор — ownerDefault: 'actor' у класса или шаг .owner(me.account) перед create(). Проверить заранее — me.acl.checkData('Класс', 'WRITE')",
  },
  // update(patch, { rev }): у шага больше одной цели; count — сколько
  'write.rev_many_targets': {
    code: 'rev_ambiguous',
    ru: 'update(patch, { rev }): у шага {step} {count} целей — проверить версию { rev } можно только у одной цели',
  },
  // update(patch, { rev }): у шага нет цели
  'write.rev_no_target': {
    code: 'target_not_found',
    ru: 'update(patch, { rev }): у шага {step} нет цели',
  },
  // restore() живого объекта
  'write.not_deleted': {
    code: 'not_deleted',
    ru: 'объект не удалён: {verb}() — только для удалённых',
  },
  // restore() живого объекта, который уже удаляли: за последним надгробием — create (id занял новый объект с тем же
  // ключом); ids — такие id; detail.ids, с expect — ещё detail.stale (все цели, которые не восстановить, с why)
  'write.restore_id_taken': {
    code: 'not_deleted',
    ru: '{verb}(): id {ids} занят новым объектом с тем же ключом — create() по ключу удалённого берёт его id, восстанавливать нечего; ничего не восстановлено',
    hint: 'объект с этим ключом уже живёт: прочитайте его (me.Класс(id).first()); перед create() по ключу удалённого проверьте me.Класс({ ключ }).withDeleted(); восстановить остальное — restore({ expect, partial: true })',
  },
  // restore() живого объекта, который уже восстановили: за последним надгробием — restore (другой запрос успел
  // первым); ids — такие id; detail.ids, с expect — ещё detail.stale
  'write.restore_already': {
    code: 'not_deleted',
    ru: '{verb}(): {ids} уже восстановлены — объекты живые, восстанавливать нечего; ничего не восстановлено',
    hint: 'их вернул другой запрос: прочитайте их (me.Класс(id).first()); восстановить остальное — restore({ expect, partial: true })',
  },
  // restore({ expect }): последняя версия id не та, что в expect, и это не «уже восстановлено» и не «id занят» — удалён
  // снова, не удалялся, гонка; ничего не восстановлено. ids — такие id; detail.ids — они же, detail.stale — все цели,
  // которые не восстановить: { id, rev, expected, after, deleted, live, why }
  'write.restore_stale': {
    code: 'conflict',
    ru: 'restore({ expect }): {ids} уже не те, что удаляли — после этого удаления их меняли (что было — err.detail.stale: after, deleted, live); ничего не восстановлено',
    hint: 'надгробия — из ответа delete() или withDeleted(), их { id, rev } — в expect; расхождение значит, что вещь уже у другого — сообщить пользователю, а не восстанавливать; восстановить то, что можно, — restore({ expect, partial: true })',
  },
  // restore({ partial: true }) без expect: пропускать не по чему
  'write.partial_without_expect': {
    code: 'invalid_query',
    ru: 'restore({ partial: true }) — только с { expect }: пропуск считается по показанным надгробиям',
  },
  // restore({ expect }), delete({ expect }): expect — не список строк { id, rev }; verb — глагол
  'write.bad_expect': {
    code: 'invalid_query',
    ru: '{verb}({ expect }): expect — список строк { id, rev } (строки ответа; у delete — и строки-сводки предпросмотра как есть)',
  },
  // delete({ expect }) без confirm: предпросмотр сравнивать не с чем
  'write.expect_without_confirm': {
    code: 'invalid_query',
    ru: 'delete({ expect }) — только с { confirm: true }: без него delete() и есть предпросмотр',
  },
  // delete({ confirm: true, expect }): предпросмотр в транзакции удаления не совпал с показанным; detail.preview — новый предпросмотр
  'write.preview_changed': {
    code: 'conflict',
    ru: 'delete({ confirm: true, expect }): предпросмотр изменился с тех пор, как его показали — ничего не удалено',
    hint: 'показать пользователю новый предпросмотр (err.detail.preview) и удалить с ним: delete({ confirm: true, expect: err.detail.preview })',
  },
  // write.ts, checkRestrict: сверенный предпросмотр delete({ confirm: true, expect }) содержит мешающие строки
  // (restrict) — видимые или сводку скрытых правами; отказ до удаления. visible — число видимых, others — скрытых;
  // detail — { rows: [{ id, class }], others }, как у отказа триггера (sql-write.delete_restricted)
  'write.delete_restricted': {
    code: 'delete_restricted',
    ru: 'удалению мешают ссылающиеся строки: видимых {visible}, скрытых правами {others} — ничего не удалено',
    hint: 'показать пользователю мешающие строки (err.detail.rows); скрытые правами (err.detail.others) видит только их владелец — обратиться к нему; удалить или перевести мешающие строки (или сменить у их конца onDelete) и заново показать предпросмотр delete()',
  },
  // write.ts, checkFullData и checkPatchEnds: лишний ключ данных — конец класса
  // (имя роли или класса на конце); keys — такие ключи, role — роль первого из них. Нарушения ValidationError дописывает
  // к тексту сам
  'write.link_in_data': {
    code: 'invalid_data',
    ru: '{verb}() у {cls}: {keys} — связь, а не поле данных; конец задают путь цепочки или шаг конца после глагола: .{role}.set(id)',
    hint: 'конец (связь) — не поле данных: путь цепочки (me.Владелец(id).Класс().create(…)) или шаг конца после глагола: me.Класс.create({ … }).Конец.set(id); у конца-списка — .Роль.add(id) / .Роль.remove(id), снять — .Роль.unset()',
  },
  // delete({ confirm: true }) без expect и без all — удаление не сверено с показанным предпросмотром
  'write.confirm_without_expect': {
    code: 'invalid_query',
    ru: 'delete({ confirm: true }) без { expect }: удаление не сверено с предпросмотром, который видел пользователь — ничего не удалено',
    hint: 'передайте expect из предпросмотра: const p = await me.Класс(id).delete().rows(); показать p пользователю; await me.Класс(id).delete({ confirm: true, expect: p }).rows(). Осознанно удалить текущий состав без сверки — delete({ confirm: true, all: true })',
  },
  // restore() без expect и без all — и для явных id: последнее надгробие могло смениться с тех пор, как его видели
  'write.restore_without_expect': {
    code: 'invalid_query',
    ru: 'restore() без { expect }: восстановление не сверено с надгробиями, которые видел пользователь — ничего не восстановлено',
    hint: 'передайте expect — надгробия из ответа delete() или из me.Класс(id).withDeleted().rows(): restore({ expect }); восстановить то, что можно, — restore({ expect, partial: true }); осознанно вернуть все удалённые цели шага без сверки — restore({ all: true })',
  },
  // tx.ts — tx.ts:commitUnknown: связь оборвалась во время commit
  'write.commit_unknown': {
    code: 'commit_unknown',
    ru: 'связь оборвалась во время commit: транзакция могла зафиксироваться — проверьте исход повтором той же операции с тем же ключом',
  },
  // tx.ts: запрос в завершённой транзакции me.begin()
  'write.tx_done': {
    code: 'tx_required',
    ru: 'транзакция me.begin() уже завершена',
    hint: 'транзакция уже зафиксирована или откатана — откройте новую: `const tr = await me.begin()`',
  },
  // tx.ts: lock() в завершённой транзакции me.begin()
  'write.lock_tx_done': {
    code: 'tx_required',
    ru: 'lock(): транзакция me.begin() уже завершена',
    hint: 'транзакция уже зафиксирована или откатана — откройте новую: `const tr = await me.begin()`',
  },
  // tx.ts: commit() транзакции, в которой была ошибка, — PostgreSQL её откатил
  'write.tx_rolled_back': {
    code: 'tx_rolled_back',
    ru: 'commit: PostgreSQL откатил транзакцию (в ней была ошибка)',
  },
  // tx.ts: в транзакции me.begin() дольше предела роли (idle_in_transaction_session_timeout) не было запросов — сервер
  // её закрыл и откатил; seconds — предел
  'write.tx_idle_closed': {
    code: 'tx_rolled_back',
    ru: 'транзакция откатана: в ней не было запросов дольше {seconds} с — сервер закрыл её по пределу роли',
    hint: 'не держать me.begin() открытой между запросами дольше предела (setup({ timeouts: { idleInTransaction } })): долгую работу — до begin() или после commit()',
  },
  // load.ts — загрузчик db.load()
  // Issues.fail(): загрузка отменена, первое нарушение (message — его текст); код ошибки — код этого нарушения
  // (detail.rows[0].code), а не записи: место строит LetopisError с ключом, как fromDbError
  'write.load_cancelled': {
    code: 'invalid_data',
    ru: 'загрузка отменена: строка {line} — {message}',
  },
  // Issues.fail(): … и ещё rest нарушений, проверены все строки
  'write.load_cancelled_more': {
    code: 'invalid_data',
    ru: 'загрузка отменена: строка {line} — {message} (и ещё {rest})',
  },
  // Issues.fail(): … проверены не все строки (why — причины через точку с запятой), нарушений не меньше rest + 1
  'write.load_cancelled_at_least': {
    code: 'invalid_data',
    ru: 'загрузка отменена: строка {line} — {message} (и ещё не меньше {rest}: {why})',
  },
  // Issues.fail(): … нарушение одно, но проверены не все строки
  'write.load_cancelled_maybe_more': {
    code: 'invalid_data',
    ru: 'загрузка отменена: строка {line} — {message} (возможно, не единственная: {why})',
  },
  // причина в why текста отмены (laterUnchecked): порция commitEvery не последняя
  'write.load_later_portions': {
    code: 'invalid_data',
    ru: 'следующие порции не проверялись',
  },
  // причина в why (prepareBatch, { as }): условия ACL проверили пачку, а следующие пачки — нет
  'write.load_later_batches': {
    code: 'invalid_data',
    ru: 'условия ACL следующих пачек не проверялись',
  },
  // причина в why (prepareBatch, pipeline, historyWrite): нарушение нашлось раньше, чем база проверила pattern
  // (его валидатор на TypeScript оставляет базе) у строк, уже прошедших проверку в коде
  'write.load_db_rules_unchecked': {
    code: 'invalid_data',
    ru: 'шаблоны pattern (их проверяет база) проверены не у всех строк',
  },
  // причина в why (checkInDb): проверка базы называет не больше limit строк
  'write.load_db_check_limit': {
    code: 'invalid_data',
    ru: 'проверка базы называет не больше {limit} строк',
  },
  // toList: вход db.load() — не объект «класс → строки», не массив и не поток
  'write.load_bad_input': {
    code: 'invalid_data',
    ru: 'load(): вход — объект «класс → строки», массив или поток строк с $class',
    hint: 'передать объект { Класс: [строки] }, массив строк с $class или их поток (Iterable, AsyncIterable); класс строк без $class — опция class',
  },
  // refOf — значение конца (текст — error нарушений write.load_end_ref и write.load_key_part_ref): строка, но не uuid
  'write.load_end_not_uuid': {
    code: 'invalid_data',
    ru: 'значение конца не uuid',
  },
  // refOf: не строка и не объект с $key или $ext
  'write.load_end_value': {
    code: 'invalid_data',
    ru: 'значение конца — id, { $key } или { $ext }',
  },
  // refOf: у полиморфного конца нет $class цели
  'write.load_end_polymorphic': {
    code: 'invalid_data',
    ru: 'полиморфный конец: укажите $class цели',
  },
  // refOf: класса цели нет в реестре или он абстрактный
  'write.load_target_class': {
    code: 'invalid_data',
    ru: 'класс цели {name} не найден или абстрактный',
  },
  // refOf: $key цели — не список строк по частям ключа (key — части через запятую)
  'write.load_target_key': {
    code: 'invalid_data',
    ru: '$key цели {cls} — список строк ключа [{key}]',
  },
  // refOf: $ext у цели класса с ключом
  'write.load_ext_keyed': {
    code: 'invalid_data',
    ru: '$ext — для класса без ключа, а у {cls} ключ [{key}]',
  },
  // refOf, idOfRow: $ext не строка
  'write.load_ext_string': {
    code: 'invalid_data',
    ru: '$ext — строка',
  },
  // shape — нарушение строки: значение конца со многими целями не массив
  'write.load_end_list': {
    code: 'invalid_data',
    ru: 'конец {role} — список целей',
  },
  // shape: значение конца не годится (error — текст refOf)
  'write.load_end_ref': {
    code: 'invalid_data',
    ru: 'конец {role}: {error}',
  },
  // shape: цель повторяется в списке конца
  'write.load_end_repeat': {
    code: 'invalid_data',
    ru: 'конец {role}: цель повторяется',
  },
  // shape: inc() в данных строки (path — путь к значению)
  'write.load_inc': {
    code: 'invalid_data',
    ru: 'inc() — только в update() ({path})',
  },
  // shape: оператор фильтра в данных строки (path — путь к значению)
  'write.load_filter_op': {
    code: 'invalid_data',
    ru: 'оператор фильтра в данных ({path})',
  },
  // shape: данные не проходят валидатор класса на TypeScript; нарушения — issues строки отчёта
  'write.load_invalid_data': {
    code: 'invalid_data',
    ru: 'данные не проходят описание класса {cls}',
  },
  // shape: у конца со многими целями меньше min
  'write.load_end_too_few': {
    code: 'invalid_data',
    ru: 'у конца {role} слишком мало целей',
  },
  // shape: обязательный конец не задан
  'write.load_end_required': {
    code: 'invalid_data',
    ru: 'обязательный конец {role} не задан',
  },
  // shape: у конца со многими целями больше max
  'write.load_end_too_many': {
    code: 'invalid_data',
    ru: 'у конца {role} слишком много целей',
  },
  // idOfRow — нарушение строки: часть ключа — конец, а его значение не годится (error — текст refOf)
  'write.load_key_part_ref': {
    code: 'invalid_data',
    ru: 'часть ключа {part}: {error}',
  },
  // idOfRow: часть ключа — поле, а значение не строка
  'write.load_key_part_string': {
    code: 'invalid_data',
    ru: 'часть ключа {part} — строка',
  },
  // load(), initialSession(): подключение не может стать владельцем схемы
  'write.load_admin_required': {
    code: 'admin_required',
    ru: 'загрузчику нужен мастер-ключ — роль, которая может стать владельцем схемы (суперпользователь или с SET на роль-владельца)',
  },
  // load({ as }): не uuid
  'write.load_as_not_uuid': {
    code: 'invalid_data',
    ru: 'load({ as }): id аккаунта',
    hint: 'передать в as id (uuid) аккаунта, от имени которого идёт загрузка',
  },
  // load({ as, withHistory })
  'write.load_as_history': {
    code: 'invalid_data',
    ru: 'load({ as }) и режим истории несовместимы: историю импортирует загрузка без as',
    hint: 'историю (withHistory) загружать без as; от имени пользователя — загрузка без истории',
  },
  // load({ withHistory, existing: 'update' })
  'write.load_history_update': {
    code: 'invalid_data',
    ru: "режим истории: existing — 'error' или 'skip' (новую версию существующего объекта пишет загрузка без истории)",
    hint: "новые версии существующих объектов — отдельной загрузкой без withHistory с existing: 'update'",
  },
  // load({ initial, commitEvery })
  'write.load_initial_commit_every': {
    code: 'invalid_data',
    ru: 'первая заливка (initial) несовместима с commitEvery: снятые индексы и TRUNCATE требуют одной транзакции',
    hint: 'убрать commitEvery: первая заливка — всегда одна транзакция; порциями пишет загрузка без initial',
  },
  // load({ initial, existing }): existing не 'error'
  'write.load_initial_existing': {
    code: 'invalid_data',
    ru: "первая заливка (initial): existing — только 'error', в пустой схеме пропускать и обновлять нечего",
    hint: 'убрать existing; пропустить или обновить существующие объекты — загрузкой без initial',
  },
  // load({ initial, as })
  'write.load_initial_as': {
    code: 'invalid_data',
    ru: 'первая заливка (initial) — мастер-ключом, без { as }',
    hint: 'убрать as; от имени пользователя — загрузка без initial',
  },
  // load(): нет ни { tenant }, ни квартиры сессии
  'write.load_no_tenant': {
    code: 'invalid_data',
    ru: 'load(): не задана квартира — { tenant } (CLI: --tenant <квартира>)',
    hint: 'передать load(…, { tenant: id квартиры }) или в CLI --tenant <имя квартиры>',
  },
  // проход 1 — нарушение строки: класса $class нет в реестре
  'write.load_class_not_found': {
    code: 'invalid_class',
    ru: 'класс {name} не найден',
  },
  // проход 1: у строки нет $class (и нет опции class)
  'write.load_no_class': {
    code: 'invalid_class',
    ru: 'нет $class',
  },
  // проход 1: строка класса Class
  'write.load_class_rows': {
    code: 'class_not_loadable',
    ru: 'строки Class задают letopis sync и create — там база компилирует проверку',
  },
  // проход 1: класс абстрактный
  'write.load_class_abstract': {
    code: 'invalid_class',
    ru: 'класс {cls} абстрактный',
  },
  // проход 1, первая заливка: id занят строкой системного класса или прошлой загрузкой сессии
  'write.load_taken': {
    code: 'exists',
    ru: 'объект уже есть в схеме: строка системного класса или запись этой же первой заливки',
  },
  // проход 1: повтор id при duplicates: 'error' (prev — строка, где id был раньше)
  'write.load_duplicate': {
    code: 'duplicate',
    ru: 'id {id} уже был в строке {prev}',
  },
  // loadPortion ({ as }) — нарушение: у пользователя нет права WRITE на класс
  'write.load_no_write': {
    code: 'acl_denied',
    ru: 'нет права WRITE на класс {cls}',
  },
  // check, loadPortion, initialSession — нарушение: цели конца нет, она чужая, не того класса или не видна ({ as })
  'write.load_target_not_found': {
    code: 'target_not_found',
    ru: 'цель конца {role} не найдена',
  },
  // loadPortion, initialSession: владелец ($owner) — не аккаунт
  'write.load_owner_not_found': {
    code: 'target_not_found',
    ru: 'владелец {id} не найден',
  },
  // loadPortion, initialSession: квартиры нет или она выключена
  'write.load_tenant_denied': {
    code: 'tenant_denied',
    ru: 'квартира {tenant} не найдена или выключена',
  },
  // explainTaken (existing: 'error') — нарушение: id занят живым объектом
  'write.load_exists': {
    code: 'exists',
    ru: 'объект уже есть в базе',
  },
  // explainTaken: id занят удалённым объектом
  'write.load_deleted': {
    code: 'deleted',
    ru: 'объект с этим id жил раньше и удалён (existing: update воскресит)',
  },
  // explainTaken: первичный ключ отказал, а занятых id запрос не нашёл
  'write.load_objects_exist': {
    code: 'exists',
    ru: 'загрузка отменена: часть объектов уже есть в базе',
  },
  // check — нарушение строки: Account не в System
  'write.load_account_tenant': {
    code: 'tenant_denied',
    ru: 'аккаунты лежат в System',
  },
  // check: конец Tenant строки member — не квартира строки
  'write.load_member_tenant': {
    code: 'invalid_data',
    ru: 'конец Tenant прописки — квартира строки',
  },
  // check: $tags — не список строк
  // load(): $reason строки — не строка или длиннее 1000 символов
  'write.load_row_reason': {
    code: 'invalid_data',
    ru: '$reason — строка до 1000 символов',
  },
  // load(): $agent строки — не строка, пустая или длиннее 200 символов
  'write.load_row_agent': {
    code: 'invalid_data',
    ru: '$agent — непустая строка до 200 символов',
  },
  'write.load_tags': {
    code: 'invalid_data',
    ru: '$tags — список строк',
  },
  // check: $owner при { as }
  'write.load_as_owner': {
    code: 'invalid_data',
    ru: 'load({ as }): $owner не задаётся — владелец по ownerDefault класса',
  },
  // check: $owner не uuid
  'write.load_owner_id': {
    code: 'invalid_data',
    ru: '$owner — id аккаунта',
  },
  // prepareBatch (existing: 'update') — нарушение: id занят объектом другого класса (was)
  'write.load_other_class': {
    code: 'exists',
    ru: 'объект с этим id уже есть в классе {was}: строка класса {cls} его не правит',
  },
  // flushBatch ({ as }) — нарушение: условие ACL запрещает строку
  'write.load_acl_row': {
    code: 'acl_denied',
    ru: 'строку запрещает условие ACL',
  },
  // flushBatch ({ as }, existing: 'update'): условие ACL запрещает правку — прежние или новые значения
  'write.load_acl_update': {
    code: 'acl_denied',
    ru: 'правку строки запрещает условие ACL',
  },
  // historyWrite — нарушение: $rev версий объекта не подряд от 1 или $at не строка
  'write.load_history_versions': {
    code: 'invalid_data',
    ru: 'режим истории: версии с $rev подряд от 1 и $at — время версии',
  },
  // initialSession: в схеме есть строки, кроме системных классов
  'write.load_not_empty': {
    code: 'not_empty',
    ru: 'первая заливка — только в пустую схему: в entity и log, кроме строк системных классов (Class, Account, member, Resource, rule), ничего быть не должно',
  },
  // tx.ts, hintTxRetry: хвост к тексту взаимной блокировки или ошибки сериализации в явной транзакции (lmsg) — с
  // пробелом и тире в начале; называет me.begin(), поэтому второй раз не дописывается
  'write.tx_retry_hint': {
    code: 'invalid_query',
    ru: ' — откатите транзакцию и повторите весь блок me.begin()',
  },
} satisfies Section<'write'>;
