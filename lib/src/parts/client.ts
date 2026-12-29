/**
 * letopis/client — SDK квартиры (ADR 0001): `connectRoom({ dsn, schema, apiKey | token })` и цепочки по классам — без
 * консьержа, установщика и модуля входа (их эта часть не загружает: проверяет check:package).
 */
export { connectRoom, type RoomConnectOptions } from '../client.js';
export { or, loose, type Db, type DbBase, type DbCore, type DbTx, type TypedDb, type Batch } from '../core.js';
export { ne, gt, gte, lt, lte, between, inList, like, ilike, starts, ends, has, hasAny, hasAll, exists, isNull, not, isOp } from '../ops.js';
export { inc, isInc, type DeleteOptions, type Expected, type IncMarker, type RestoreOptions, type WriteRow } from '../write.js';
export { cursorOf } from '../sql.js';
export { uuidv5, v5Name, v5Id, idOf, type KeyedClass } from '../uuid.js';
export { LetopisError, ValidationError, type Issue } from '../errors.js';
export type { Chain, ChainCore, ChainRef, StepFn } from '../chain.js';
export type { Row, Path, Filter, FieldFilter, Cursor, QueryEvent, Op, Scalar, LogOptions } from '../types.js';
export type { AnyModelLike, RowOf, TypedChain, StepsOf } from '../typed.js';
export type { WatchOptions, WatchEvent, Subscription } from '../watch.js';
