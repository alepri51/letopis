/**
 * Функции модуля входа (lib/sql/auth, ADR 0001) — по ним подключение узнаёт, что на доме без модуля входа вызвали вход:
 * «функции нет» (42883) у такой функции — отказ api.auth_module_missing, а не сырая ошибка базы. Список сверяет с
 * файлами lib/sql/auth `npm run check:modules`.
 */
export const AUTH_FUNCTIONS: ReadonlySet<string> = new Set([
  'auth_ident_free', 'auth_login_cred', 'auth_password_get', 'auth_totp_check', 'auth_totp_on', 'code_check',
  'code_issue', 'code_tenants', 'contact_change', 'contact_confirm', 'contact_get', 'contact_ident',
  'contact_lock', 'contact_of', 'ident_owner', 'invite_accept', 'invite_create', 'invite_from',
  'invite_list', 'invite_open', 'invite_revoke', 'invite_status', 'invite_strike', 'invite_view',
  'key_enroll_totp', 'key_link', 'key_password_own', 'key_set_password', 'key_verify_totp', 'login_code',
  'login_cred', 'login_identity', 'otp_code', 'totp_code',
]);
