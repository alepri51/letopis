/**
 * letopis/auth — вход (ADR 0001): консьерж `connect(pass)` со входом жильцов по паролю, коду из письма, ключу,
 * приглашениями и почтальоном; ключи жильца. Нужен модуль входа в доме (`setup()` без `auth: false`).
 */
export { connect, type House, type HouseOptions, type Room, type RoomExtra, type Key, type KeysApi, type KeyInfo, type AccountKeyInfo, type Invite, type Invitation,
  type InviteFrom, type Contact, type ContactAddress, type Letter, type LetterMessage, type Postman } from '../house.js';
export { totpCode } from '../auth.js';
