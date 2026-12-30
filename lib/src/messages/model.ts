/**
 * Раздел model: model.ts, registry.ts, sync.ts, cli.ts, validate.ts, jsonschema.ts, uuid.ts — модели, реестр, CLI,
 * валидатор и JSON Schema на TypeScript.
 */
import type { Section } from './types.js';

export const model = {
  // model.ts, End: конец без классов цели — one() или many() без целей
  'model.end_no_targets': {
    code: 'invalid_class',
    ru: 'у конца должен быть хотя бы один класс цели',
  },
  // model.ts, makeModel: имя класса — не буквы, цифры и _ (до 63 знаков, не с цифры)
  'model.class_name_invalid': {
    code: 'invalid_class',
    ru: 'имя класса {name} недопустимо',
  },
  // model.ts, makeModel: имя хаба — из RESERVED_CLASS_NAMES
  'model.hub_name_reserved': {
    code: 'invalid_class',
    ru: 'hub(): имя {name} занято методом цепочки или корня db — шаг с таким именем до класса не дойдёт',
    hint: 'дать классу другое имя: зарезервированные имена — в README, «Справочник API → Зарезервированные имена»',
  },
  // model.ts, makeModel: поле модели начинается с $
  'model.field_name_dollar': {
    code: 'invalid_class',
    ru: '{cls}: имя поля {field} начинается с $ — так загрузчик помечает служебные ключи',
  },
  // model.ts, makeModel: роль конца — не буквы, цифры и _
  'model.end_name_invalid': {
    code: 'invalid_class',
    ru: '{cls}: имя конца {role} недопустимо',
  },
  // model.ts, makeModel: поле ключа — не строка или необязательное
  'model.key_field_type': {
    code: 'invalid_class',
    ru: '{cls}: поле ключа {field} должно быть обязательной строкой',
  },
  // model.ts, makeModel: конец ключа множественный или необязательный
  'model.key_end_type': {
    code: 'invalid_class',
    ru: '{cls}: конец ключа {end} должен быть обязательным и одиночным',
  },
  // model.ts, makeModel: в key — имя, которого нет ни среди полей, ни среди концов (с предками)
  'model.key_unknown_name': {
    code: 'invalid_class',
    ru: '{cls}: ключ ссылается на неизвестное поле или конец {name}',
  },
  // model.ts, makeModel: onDelete unset у обязательного конца (или у конца с min больше нуля)
  'model.unset_required_end': {
    code: 'invalid_class',
    ru: '{cls}: onDelete unset недопустим для обязательного конца {end}',
  },

  // jsonschema.ts, normalizeSchema: имя в начале текста ошибок, когда where не задан (часть текста, не ошибка)
  'model.schema_default_where': {
    code: 'invalid_class',
    ru: 'модель',
  },
  // jsonschema.ts, normalizeSchema: $ref не на определение из $defs (definitions)
  'model.schema_ref_unsupported': {
    code: 'invalid_class',
    ru: '{where}: ссылка {ref} не поддерживается (только #/$defs/…)',
  },
  // jsonschema.ts, normalizeSchema: $ref по кругу; cycle — имена определений через стрелку
  'model.schema_recursive': {
    code: 'invalid_class',
    ru: '{where}: рекурсивная модель через {cycle}',
  },
  // jsonschema.ts, normalizeSchema: $ref на определение, которого нет
  'model.schema_def_not_found': {
    code: 'invalid_class',
    ru: '{where}: определение {name} не найдено',
  },
  // jsonschema.ts, normalizeSchema: узел описания — не объект и не true; node — путь вида $.a.b
  'model.schema_node_not_object': {
    code: 'invalid_class',
    ru: '{where}: описание узла {node} — не объект',
  },
  // jsonschema.ts, normalizeSchema: ключевое слово JSON Schema вне подмножества базы
  'model.schema_keyword_unsupported': {
    code: 'invalid_class',
    ru: '{where}: ключевое слово {keyword} не поддерживается (узел {node})',
  },
  // jsonschema.ts, normalizeSchema: format не из uuid, date, date-time, email
  'model.schema_format_unsupported': {
    code: 'invalid_class',
    ru: '{where}: format {format} не поддерживается (узел {node})',
  },
  // jsonschema.ts, normalizeSchema с topLevel: поле верхнего уровня начинается с $
  'model.schema_field_dollar': {
    code: 'invalid_class',
    ru: '{where}: имя поля {field} начинается с $ — так загрузчик помечает служебные ключи',
  },
  // jsonschema.ts, translatePattern: обратная косая черта последним знаком шаблона
  'model.pattern_trailing_backslash': {
    code: 'invalid_class',
    ru: '{where}: шаблон {pattern} несовместим с регулярными выражениями PostgreSQL (обратная косая черта в конце шаблона)',
  },
  // jsonschema.ts, translatePattern: \D, \W, \S внутри [ ]; escape — сама последовательность
  'model.pattern_escape_in_set': {
    code: 'invalid_class',
    ru: '{where}: шаблон {pattern} несовместим с регулярными выражениями PostgreSQL ({escape} внутри набора [ ] не переводится)',
  },
  // jsonschema.ts, translatePattern: \b, \B; escape — сама последовательность
  'model.pattern_word_boundary': {
    code: 'invalid_class',
    ru: '{where}: шаблон {pattern} несовместим с регулярными выражениями PostgreSQL ({escape} в PostgreSQL значит другое)',
  },
  // jsonschema.ts, translatePattern: \p и \P
  'model.pattern_unicode_property': {
    code: 'invalid_class',
    ru: '{where}: шаблон {pattern} несовместим с регулярными выражениями PostgreSQL (\\p{…} не поддерживается)',
  },
  // jsonschema.ts, translatePattern: \k и \1–\9
  'model.pattern_backreference': {
    code: 'invalid_class',
    ru: '{where}: шаблон {pattern} несовместим с регулярными выражениями PostgreSQL (обратные ссылки не поддерживаются)',
  },
  // jsonschema.ts, translatePattern: именованная группа (?<имя>…)
  'model.pattern_named_group': {
    code: 'invalid_class',
    ru: '{where}: шаблон {pattern} несовместим с регулярными выражениями PostgreSQL (именованные группы не поддерживаются)',
  },

  // validate.ts, compileValidator: узел описания — не объект и не true; node — путь узла массивом JSON
  'model.validator_node_not_object': {
    code: 'invalid_class',
    ru: 'описание узла {node} — не объект (узел {node})',
  },
  // validate.ts, compileValidator: ключевое слово вне подмножества (не x-…)
  'model.validator_keyword_unsupported': {
    code: 'invalid_class',
    ru: 'ключевое слово {keyword} не поддерживается (узел {node})',
  },
  // validate.ts, compileValidator: type не из integer, number, string, boolean, object, array, null
  'model.validator_unknown_type': {
    code: 'invalid_class',
    ru: 'неизвестный тип в узле {node} (узел {node})',
  },
  // validate.ts, compileValidator: enum или const с объектами внутри ветки anyOf или oneOf
  'model.validator_enum_objects_in_any_of': {
    code: 'invalid_class',
    ru: 'перечисление объектов внутри anyOf не поддерживается (узел {node})',
  },
  // validate.ts, compileValidator: pattern неверен уже для JavaScript; pattern — шаблон в JSON
  'model.validator_bad_pattern': {
    code: 'invalid_class',
    ru: 'pattern {pattern} — неверное регулярное выражение (узел {node})',
  },
  // validate.ts, compileValidator: format не из uuid, date, date-time, email
  'model.validator_format_unsupported': {
    code: 'invalid_class',
    ru: 'format {format} не поддерживается (узел {node})',
  },
  // validate.ts, compileValidator: format date или date-time внутри ветки anyOf или oneOf
  'model.validator_format_in_any_of': {
    code: 'invalid_class',
    ru: 'format {format} внутри anyOf не поддерживается (узел {node})',
  },
  // validate.ts, compileValidator: minLength или maxLength внутри ветки anyOf или oneOf
  'model.validator_string_length_in_any_of': {
    code: 'invalid_class',
    ru: 'длина строки внутри anyOf не поддерживается (узел {node})',
  },
  // validate.ts, compileValidator: uniqueItems внутри ветки anyOf или oneOf
  'model.validator_unique_items_in_any_of': {
    code: 'invalid_class',
    ru: 'uniqueItems внутри anyOf не поддерживается (узел {node})',
  },
  // validate.ts, compileValidator: minProperties или maxProperties внутри ветки anyOf или oneOf
  'model.validator_min_properties_in_any_of': {
    code: 'invalid_class',
    ru: 'minProperties внутри anyOf не поддерживается (узел {node})',
  },
  // validate.ts, compileValidator: сообщения нарушений issues[].message — тексты не для ошибки (lmsg), те же, что у базы
  'model.issue_enum': {
    code: 'invalid_data',
    ru: 'значение не из перечисления: допустимо {values}',
  },
  // лишний ключ объекта (additionalProperties: false); keys — имена лишних ключей через запятую
  'model.issue_additional': {
    code: 'invalid_data',
    ru: 'лишний ключ {keys}',
  },
  'model.issue_date': {
    code: 'invalid_data',
    ru: 'такой даты не бывает',
  },
  // minLength, maxLength: limit — граница из описания (длина в символах)
  'model.issue_string_too_short': {
    code: 'invalid_data',
    ru: 'длина строки меньше {limit}',
  },
  'model.issue_string_too_long': {
    code: 'invalid_data',
    ru: 'длина строки больше {limit}',
  },
  'model.issue_unique_items': {
    code: 'invalid_data',
    ru: 'элементы повторяются',
  },
  'model.issue_property_count': {
    code: 'invalid_data',
    ru: 'число ключей вне границ',
  },
  'model.issue_rule': {
    code: 'invalid_data',
    ru: 'нарушено правило {keyword}',
  },

  // registry.ts, Registry.resolve: класса нет в реестре сессии ни по имени, ни по алиасу
  'model.class_not_found': {
    code: 'invalid_class',
    ru: 'класс {name} не найден',
  },

  // sync.ts, syncModels: модель хаба с именем из RESERVED_CLASS_NAMES, собранная мимо hub(), — отказ до записи
  'model.sync_hub_name_reserved': {
    code: 'invalid_class',
    ru: 'syncModels: имя хаба {name} занято методом цепочки или корня db — шаг с таким именем до класса не дойдёт',
    hint: 'дать классу другое имя: зарезервированные имена — в README, «Справочник API → Зарезервированные имена»',
  },
  // sync.ts, syncModels: роль конца модели занята системным классом (member: User, Tenant → Account; rule: Group,
  // Object → Resource) и ведёт на другой класс — отказ до записи (база отклонила бы sql-write.end_other_class)
  'model.end_role_system': {
    code: 'invalid_class',
    ru: 'syncModels: имя роли {end} в классе {model} занято системным классом {cls} (там {end} ведёт на {target}) — выберите другое имя роли, например Team вместо Group',
    hint: 'переименовать роль конца: имена ролей User, Tenant (системный класс member, ведут на Account), Group, Object (системный класс rule, ведут на Resource) можно брать, только если конец ведёт туда же; список — в README, «Зарезервированные имена»',
  },
  // sync.ts, syncModels: роль конца модели уже ведёт на другой класс в другом классе квартиры или System (или в другой
  // модели того же вызова) — отказ до записи (база отклонила бы sql-write.end_other_class)
  'model.end_role_taken': {
    code: 'invalid_class',
    ru: 'syncModels: роль {end} в классе {model} ведёт на {mine}, а в классе {cls} — на {target}: имя роли одно на все классы квартиры и общие классы дома (это имя шага цепочки)',
    hint: 'дать роли другое имя или направить её на тот же класс, что и в другом классе',
  },
  // sync.ts, syncModels: родители замыкают круг; cycle — имена моделей через стрелку
  'model.models_cycle': {
    code: 'invalid_class',
    ru: 'syncModels: модели зависят друг от друга по кругу: {cycle} — родителя база ждёт раньше класса',
  },
  // sync.ts, generateTypes: имя класса (например, созданного данными) — не идентификатор TypeScript
  'model.types_class_name': {
    code: 'invalid_class',
    ru: 'types: имя класса {name} не годится для идентификатора TypeScript',
  },

  // uuid.ts, uuidv5: пространство имён (квартира) — не uuid
  'model.v5_namespace_not_uuid': {
    code: 'invalid_data',
    ru: 'пространство имён v5 — не uuid: {ns}',
    hint: 'пространство имён v5 — id квартиры (uuid): idOf(класс, ключ, { tenant })',
  },
  // uuid.ts, idOf: у класса нет ключа
  'model.class_no_key': {
    code: 'no_key',
    ru: 'у класса {cls} нет ключа: id выдаёт база при создании',
  },
  // uuid.ts, idOf: часть ключа не задана или не строка; detail.key — части ключа класса
  'model.key_part_not_string': {
    code: 'invalid_data',
    ru: 'idOf({cls}): часть ключа {part} должна быть строкой',
    hint: 'передать каждую часть ключа строкой (части — в detail.key): у поля — его значение, у конца — id цели',
  },
  // uuid.ts, idOf: значение конца в ключе — не uuid
  'model.key_end_not_uuid': {
    code: 'invalid_data',
    ru: 'idOf({cls}): конец {end} — не uuid',
    hint: 'значение конца в ключе — id цели (uuid)',
  },

  // cli.ts, mcp: letopis mcp без пропуска (--pass, LETOPIS_PASS) или без ключа жильца (--api-key, LETOPIS_KEY)
  'model.mcp_token_required': {
    code: 'user_session_required',
    ru: 'letopis mcp — нужны пропуск дома (--pass или LETOPIS_PASS) и ключ API жильца (--api-key или LETOPIS_KEY): агент работает только как жилец',
    hint: 'передать пропуск, который вернул setup(), и ключ API жильца, выпущенный me.keys.issueApiKey()',
  },
  // cli.ts, main: отчёт letopis sync (lmsg) — тексты не для ошибки, код не печатается. Итог: сухой прогон и с --apply;
  // числа классов по группам
  'model.cli_sync_dry_run': {
    code: 'invalid_query',
    ru: 'сухой прогон: создать {created}, изменить {updated}, без изменений {unchanged}, системных {skipped}',
  },
  'model.cli_sync_applied': {
    code: 'invalid_query',
    ru: 'применено: создать {created}, изменить {updated}, без изменений {unchanged}, системных {skipped}',
  },
  // строки групп; names — классы через запятую
  'model.cli_sync_list_create': {
    code: 'invalid_query',
    ru: 'создать: {names}',
  },
  'model.cli_sync_list_update': {
    code: 'invalid_query',
    ru: 'изменить: {names}',
  },
  'model.cli_sync_list_system': {
    code: 'invalid_query',
    ru: 'системные (меняет установка): {names}',
  },
  // правило Zod (refine, transform), которого нет в базе; kind — вид правила, path — где оно
  // cli.ts, letopis sync --apply: построены или сняты индексы поиска по части слова
  'model.cli_sync_search': {
    code: 'invalid_query',
    ru: 'индексы поиска по части слова: построено {created}, снято {dropped}',
  },
  'model.cli_sync_lost': {
    code: 'invalid_query',
    ru: 'правило {kind} в {path} проверяется только в библиотеке — в базе его нет',
  },
  // cli.ts, main: ошибка разбора аргументов (node:util parseArgs) — текст по-русски вместо английского текста Node (lmsg,
  // код не печатается; выход с кодом 2). flag — флаг, как его передали (--aply, -x); arg — лишний аргумент
  'model.cli_unknown_flag': {
    code: 'invalid_query',
    ru: 'неизвестный флаг {flag}; см. letopis --help',
  },
  'model.cli_flag_needs_value': {
    code: 'invalid_query',
    ru: 'флагу {flag} нужно значение: {flag} <значение> или {flag}=<значение>; см. letopis --help',
  },
  'model.cli_flag_no_value': {
    code: 'invalid_query',
    ru: 'флаг {flag} не принимает значения — уберите «=…» после него; см. letopis --help',
  },
  'model.cli_unexpected_arg': {
    code: 'invalid_query',
    ru: 'лишний аргумент {arg}; см. letopis --help',
  },
  // export.ts, exportTenant: схемы нет в базе
  'model.export_no_house': {
    code: 'target_not_found',
    ru: 'дома {schema} в этой базе нет: проверьте --schema и строку подключения',
  },
  // export.ts, exportTenant: ревизия движка дома не из тех, что выгрузка умеет читать
  'model.export_revision': {
    code: 'invalid_data',
    ru: 'дом {schema} ревизии движка {rev}: выгрузка читает дома ревизий {known}',
    hint: 'выгрузите дом пакетом той версии letopis, которая его построила, или обновите пакет',
  },
  // cli.ts, letopis demolish: снос необратим — имя дома ещё раз флагом --confirm
  'model.cli_demolish_confirm': {
    code: 'invalid_query',
    ru: 'снос дома {house} удаляет все его данные без возврата: повторите имя дома флагом --confirm {house}',
  },
  // sync.ts, generateTypes: пометка в первой строке файла типов (после «// ») — текст не для ошибки
  'model.types_header': {
    code: 'invalid_query',
    ru: 'Сгенерировано letopis types — не править руками.',
  },
  // sync.ts, syncModels: в модели есть преобразование Zod (.trim(), .toLowerCase(), .transform(), z.preprocess …) — база
  // и валидатор letopis его не исполняют, данные записались бы как есть; rules — пути и виды через запятую
  'model.transform_unsupported': {
    code: 'invalid_class',
    ru: 'в модели есть преобразования Zod, а при записи их никто не исполняет — значение записалось бы как есть; поля с преобразованием: {rules}',
    hint: 'уберите из модели .trim(), .toLowerCase(), .transform(), z.preprocess() и .pipe() и приводите значение в коде приложения до записи (например, name.trim()); проверку без изменения значения дают .regex(), .min(), .refine()',
  },
} satisfies Section<'model'>;
