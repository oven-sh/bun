"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { caught, failureOf } from "../../rust/core.ts";
import {
  Bun__Bindgen__MySQLConnection__create,
  Bun__Bindgen__MySQLConnection__isInstance,
  Bun__Bindgen__MySQLQuery__create,
  Bun__Bindgen__MySQLQuery__isInstance,
  Bun__Bindgen__PostgresSQLConnection__create,
  Bun__Bindgen__PostgresSQLConnection__isInstance,
  Bun__Bindgen__PostgresSQLQuery__create,
  Bun__Bindgen__PostgresSQLQuery__isInstance,
  JSMySQLQuery,
  PostgresSQLQuery,
  createConnection,
} from "../ahead.ts";
import { ThrownJsError } from "../bun-core/global.ts";
import {
  bool,
  holdToDeclaredType,
  hostFnReturn2,
  hostFnReturn3,
  hostFnReturn_UnitJsErrorFn,
  hostFnReturn_UnitNeverFn,
  toJsUndefined,
} from "../jsc/bindgen.ts";
import { adoptString } from "../jsc/bindgen/extern-types.ts";
import { WrapperGuard } from "../jsc/index.ts";
import { jsValueIsObject } from "../jsc/jsvalue.ts";
import type { WTFStringImplStruct } from "../model/alloc.ts";
import { JsScopeWith, classRefFromExtern, internalFieldAt, setInternalFieldAt } from "../model/jsc/bindgen.ts";
import { externBytesGet } from "../model/jsc/bindgen/extern-types.ts";
import { JSVALUE_ZERO, type JSValue } from "../model/jsc/js-value.ts";
import type { RefPtr } from "../ptr/index.ts";
import { JSMySQLConnection } from "../sql-jsc/mysql/jsmy-sqlconnection.ts";
import { init } from "../sql-jsc/mysql/my-sqlcontext.ts";
import type { PostgresSQLConnection } from "../sql-jsc/postgres/postgres-sqlconnection.ts";
import { PostgresSQLContext } from "../sql-jsc/postgres/postgres-sqlcontext.ts";

export function Bun__Bindgen__Mysql__init(global: true | null, onResolveQuery: JSValue, onRejectQuery: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    init(onResolveQuery, onRejectQuery);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__Mysql__createQuery(
  global: true | null,
  query: Pinned<WTFStringImplStruct> | null,
  values: JSValue,
  pendingValue: JSValue,
  bigint_: boolean,
  simple: boolean,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const query2 = adoptString(query);
    const values2 = values;
    const pendingValue2 = pendingValue;
    const result = caught(() => JSMySQLQuery.createQuery(query2, values2, pendingValue2, bigint_, simple), ThrownJsError);
    const returned = hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
    return holdToDeclaredType(returned, value => Bun__Bindgen__MySQLQuery__isInstance(value), "Mysql.createQuery", "MySQLQuery");
  });
}

export function Bun__Bindgen__Mysql__createConnection(
  global: true | null,
  hostname: Bytes | null,
  port: number,
  username: Bytes | null,
  password: Bytes | null,
  database: Bytes | null,
  sslMode: u8,
  tls: JSValue,
  query: JSValue,
  path: Bytes | null,
  onConnected: JSValue,
  onDisconnected: JSValue,
  idleTimeout: number,
  connectionTimeout: number,
  maxLifetime: number,
  useUnnamedPreparedStatements: JSValue,
  allowPublicKeyRetrieval: boolean,
  onRetire: JSValue,
  foundRows: boolean,
  channelBinding: JSValue,
  columnTransform: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const hostname2 = externBytesGet(hostname);
    const username2 = externBytesGet(username);
    const password2 = externBytesGet(password);
    const database2 = externBytesGet(database);
    const tls2 = tls;
    const query2 = query;
    const path2 = externBytesGet(path);
    const onConnected2 = onConnected;
    const onDisconnected2 = onDisconnected;
    const useUnnamedPreparedStatements2 = useUnnamedPreparedStatements;
    const onRetire2 = onRetire.isEmpty() ? null : onRetire;
    const channelBinding2 = channelBinding;
    const columnTransform2 = columnTransform.isEmpty() ? null : columnTransform;
    const result = caught(
      () =>
        JSMySQLConnection.createConnection(
          hostname2,
          port,
          username2,
          password2,
          database2,
          sslMode,
          tls2,
          query2,
          path2,
          onConnected2,
          onDisconnected2,
          idleTimeout,
          connectionTimeout,
          maxLifetime,
          useUnnamedPreparedStatements2,
          allowPublicKeyRetrieval,
          onRetire2,
          foundRows,
          channelBinding2,
          columnTransform2,
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__MySQLConnection__isInstance(value),
      "Mysql.createConnection",
      "MySQLConnection",
    );
  });
}

/** A new JS object, which owns `this`. */
function jsMySQLConnectionToJs(this_: Pinned<RefPtr<JSMySQLConnection>>): JSValue {
  "use inline";
  return Bun__Bindgen__MySQLConnection__create(this_);
}

/** As `toJs`, for code that goes on to use the struct. */
export function jsMySQLConnectionWrap(this_: Pinned<RefPtr<JSMySQLConnection>>): WrapperGuard<JSMySQLConnection> {
  "use inline";
  const native = this_.value;
  return WrapperGuard.fromParts(jsMySQLConnectionToJs(this_), native);
}

/** `null` if the field is empty. */
function jsMySQLConnectionOnconnectGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function jsMySQLConnectionOnconnectSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

/** Reads and clears it. */
export function jsMySQLConnectionOnconnectTakeCached(thisValue: JSValue): JSValue | null {
  "use inline";
  const value = jsMySQLConnectionOnconnectGetCached(thisValue);
  if (value === null) return null;
  jsMySQLConnectionOnconnectSetCached(thisValue, JSVALUE_ZERO);
  return value;
}

/** `null` if the field is empty. */
function jsMySQLConnectionOncloseGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 32);
}

export function jsMySQLConnectionOncloseSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

/** Reads and clears it. */
export function jsMySQLConnectionOncloseTakeCached(thisValue: JSValue): JSValue | null {
  "use inline";
  const value = jsMySQLConnectionOncloseGetCached(thisValue);
  if (value === null) return null;
  jsMySQLConnectionOncloseSetCached(thisValue, JSVALUE_ZERO);
  return value;
}

/** `null` if the field is empty. */
function jsMySQLConnectionOnretireGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 40);
}

export function jsMySQLConnectionOnretireSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 40, value);
}

/** Reads and clears it. */
export function onretireTakeCached(thisValue: JSValue): JSValue | null {
  "use inline";
  const value = jsMySQLConnectionOnretireGetCached(thisValue);
  if (value === null) return null;
  jsMySQLConnectionOnretireSetCached(thisValue, JSVALUE_ZERO);
  return value;
}

/** `null` if the field is empty. */
export function jsMySQLConnectionCheckServerIdentityGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 48);
}

export function jsMySQLConnectionCheckServerIdentitySetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 48, value);
}

/** `null` if the field is empty. */
export function jsMySQLConnectionColumnTransformGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 56);
}

export function jsMySQLConnectionColumnTransformSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 56, value);
}

export function Bun__Bindgen__MySQLConnectionPrototype__close(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<JSMySQLConnection>(this_);
    JSMySQLConnection.close(wrapped.value);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__MySQLConnectionPrototype__flush(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<JSMySQLConnection>(this_);
    JSMySQLConnection.flush(wrapped.value);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__MySQLConnectionPrototype__hold(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<JSMySQLConnection>(this_);
    JSMySQLConnection.hold(wrapped.value);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__MySQLConnectionPrototype__unhold(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<JSMySQLConnection>(this_);
    JSMySQLConnection.unhold(wrapped.value);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__MySQLConnectionPrototypeGetter__inTransaction(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<JSMySQLConnection>(this_);
    return hostFnReturn2<boolean>(wrapped.value.getInTransaction(), value => bool(value));
  });
}

/** A new JS object, which owns `this`. */
function jsMySQLQueryToJs(this_: Pinned<RefPtr<JSMySQLQuery>>): JSValue {
  "use inline";
  return Bun__Bindgen__MySQLQuery__create(this_);
}

/** As `toJs`, for code that goes on to use the struct. */
export function jsMySQLQueryWrap(this_: Pinned<RefPtr<JSMySQLQuery>>): WrapperGuard<JSMySQLQuery> {
  "use inline";
  const native = this_.value;
  return WrapperGuard.fromParts(jsMySQLQueryToJs(this_), native);
}

/** `null` if the field is empty. */
export function jsMySQLQueryPendingValueGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function jsMySQLQueryPendingValueSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

/** `null` if the field is empty. */
export function jsMySQLQueryTargetGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 32);
}

export function jsMySQLQueryTargetSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

/** `null` if the field is empty. */
export function jsMySQLQueryBindingGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 40);
}

export function jsMySQLQueryBindingSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 40, value);
}

export function Bun__Bindgen__MySQLQueryPrototype__cancel(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<JSMySQLQuery>(this_);
    wrapped.value.cancel();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__MySQLQueryPrototype__describeResult(global: true | null, this_: unknown, number: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<JSMySQLQuery>(this_);
    const result = caught(() => wrapped.value.describeResult(number), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value) || value.isNull(), "MySQLQuery.describeResult", "object | null");
  });
}

export function Bun__Bindgen__MySQLQueryPrototype__run(global: true | null, this_: unknown, connection: unknown, query: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<JSMySQLQuery>(this_);
    const this2 = this_;
    const connection2 = classRefFromExtern<JSMySQLConnection>(connection);
    const result = failureOf(() => JSMySQLQuery.doRun(wrapped, this2, connection2.value, query), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__MySQLQueryPrototype__setMode(global: true | null, this_: unknown, mode: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<JSMySQLQuery>(this_);
    const result = failureOf(() => wrapped.value.setMode(mode), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__MySQLQueryPrototype__setPendingValue(global: true | null, this_: unknown, value: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<JSMySQLQuery>(this_);
    const value2 = value;
    wrapped.value.setPendingValueFromJs(value2);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__Postgres__init(
  global: true | null,
  onResolveQuery: JSValue,
  onRejectQuery: JSValue,
  arrayLiteral: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const onRejectQuery2 = onRejectQuery;
    PostgresSQLContext.init(onResolveQuery, onRejectQuery2, arrayLiteral);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__Postgres__createQuery(
  global: true | null,
  query: Pinned<WTFStringImplStruct> | null,
  values: JSValue,
  pendingValue: JSValue,
  bigint_: boolean,
  simple: boolean,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const query2 = adoptString(query);
    const values2 = values;
    const pendingValue2 = pendingValue;
    const result = caught(() => PostgresSQLQuery.createQuery(query2, values2, pendingValue2, bigint_, simple), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__PostgresSQLQuery__isInstance(value),
      "Postgres.createQuery",
      "PostgresSQLQuery",
    );
  });
}

export function Bun__Bindgen__Postgres__createConnection(
  global: true | null,
  hostname: Bytes | null,
  port: number,
  username: Bytes | null,
  password: Bytes | null,
  database: Bytes | null,
  sslMode: u8,
  tls: JSValue,
  query: Bytes | null,
  path: Bytes | null,
  onConnected: JSValue,
  onDisconnected: JSValue,
  idleTimeout: number,
  connectionTimeout: number,
  maxLifetime: number,
  useUnnamedPreparedStatements: boolean,
  allowPublicKeyRetrieval: JSValue,
  onRetire: JSValue,
  foundRows: JSValue,
  channelBinding: u8,
  columnTransform: JSValue,
  scramPassword: Bytes | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const hostname2 = externBytesGet(hostname);
    const username2 = externBytesGet(username);
    const password2 = externBytesGet(password);
    const database2 = externBytesGet(database);
    const tls2 = tls;
    const query2 = externBytesGet(query);
    const path2 = externBytesGet(path);
    const onConnected2 = onConnected;
    const onDisconnected2 = onDisconnected;
    const allowPublicKeyRetrieval2 = allowPublicKeyRetrieval;
    const onRetire2 = onRetire.isEmpty() ? null : onRetire;
    const foundRows2 = foundRows;
    const columnTransform2 = columnTransform.isEmpty() ? null : columnTransform;
    const scramPassword2 = externBytesGet(scramPassword);
    const result = caught(
      () =>
        createConnection(
          hostname2,
          port,
          username2,
          password2,
          database2,
          sslMode,
          tls2,
          query2,
          path2,
          onConnected2,
          onDisconnected2,
          idleTimeout,
          connectionTimeout,
          maxLifetime,
          useUnnamedPreparedStatements,
          allowPublicKeyRetrieval2,
          onRetire2,
          foundRows2,
          channelBinding,
          columnTransform2,
          scramPassword2,
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__PostgresSQLConnection__isInstance(value),
      "Postgres.createConnection",
      "PostgresSQLConnection",
    );
  });
}

/** A new JS object, which owns `this`. */
function jsPostgresSQLConnectionToJs(this_: Pinned<RefPtr<PostgresSQLConnection>>): JSValue {
  "use inline";
  return Bun__Bindgen__PostgresSQLConnection__create(this_);
}

/** As `toJs`, for code that goes on to use the struct. */
export function jsPostgresSQLConnectionWrap(this_: Pinned<RefPtr<PostgresSQLConnection>>): WrapperGuard<PostgresSQLConnection> {
  "use inline";
  const native = this_.value;
  return WrapperGuard.fromParts(jsPostgresSQLConnectionToJs(this_), native);
}

/** `null` if the field is empty. */
function jsPostgresSQLConnectionOnconnectGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function jsPostgresSQLConnectionOnconnectSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

/** Reads and clears it. */
export function jsPostgresSQLConnectionOnconnectTakeCached(thisValue: JSValue): JSValue | null {
  "use inline";
  const value = jsPostgresSQLConnectionOnconnectGetCached(thisValue);
  if (value === null) return null;
  jsPostgresSQLConnectionOnconnectSetCached(thisValue, JSVALUE_ZERO);
  return value;
}

/** `null` if the field is empty. */
function jsPostgresSQLConnectionOncloseGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 32);
}

export function jsPostgresSQLConnectionOncloseSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

/** Reads and clears it. */
export function jsPostgresSQLConnectionOncloseTakeCached(thisValue: JSValue): JSValue | null {
  "use inline";
  const value = jsPostgresSQLConnectionOncloseGetCached(thisValue);
  if (value === null) return null;
  jsPostgresSQLConnectionOncloseSetCached(thisValue, JSVALUE_ZERO);
  return value;
}

/** `null` if the field is empty. */
export function jsPostgresSQLConnectionOnretireGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 40);
}

export function jsPostgresSQLConnectionOnretireSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 40, value);
}

/** `null` if the field is empty. */
export function jsPostgresSQLConnectionCheckServerIdentityGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 48);
}

export function jsPostgresSQLConnectionCheckServerIdentitySetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 48, value);
}

/** `null` if the field is empty. */
export function jsPostgresSQLConnectionColumnTransformGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 56);
}

export function jsPostgresSQLConnectionColumnTransformSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 56, value);
}

/** `null` if the field is empty. */
export function onnotificationGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 64);
}

export function Bun__Bindgen__PostgresSQLConnectionPrototype__close(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLConnection>(this_);
    wrapped.value.doClose();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__PostgresSQLConnectionPrototype__flush(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLConnection>(this_);
    wrapped.value.flush();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__PostgresSQLConnectionPrototype__hold(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLConnection>(this_);
    wrapped.value.hold();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__PostgresSQLConnectionPrototype__ref(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLConnection>(this_);
    wrapped.value.ref();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__PostgresSQLConnectionPrototype__unhold(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLConnection>(this_);
    wrapped.value.unhold();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__PostgresSQLConnectionPrototypeGetter__inTransaction(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLConnection>(this_);
    return hostFnReturn2<boolean>(wrapped.value.getInTransaction(), value => bool(value));
  });
}

export function Bun__Bindgen__PostgresSQLConnectionPrototypeGetter__sasl(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLConnection>(this_);
    return hostFnReturn2<boolean>(wrapped.value.getSasl(), value => bool(value));
  });
}

/** A new JS object, which owns `this`. */
function jsPostgresSQLQueryToJs(this_: Pinned<RefPtr<PostgresSQLQuery>>): JSValue {
  "use inline";
  return Bun__Bindgen__PostgresSQLQuery__create(this_);
}

/** As `toJs`, for code that goes on to use the struct. */
export function jsPostgresSQLQueryWrap(this_: Pinned<RefPtr<PostgresSQLQuery>>): WrapperGuard<PostgresSQLQuery> {
  "use inline";
  const native = this_.value;
  return WrapperGuard.fromParts(jsPostgresSQLQueryToJs(this_), native);
}

/** `null` if the field is empty. */
export function jsPostgresSQLQueryPendingValueGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function jsPostgresSQLQueryPendingValueSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

/** Reads and clears it. */
export function pendingValueTakeCached(thisValue: JSValue): JSValue | null {
  "use inline";
  const value = jsPostgresSQLQueryPendingValueGetCached(thisValue);
  if (value === null) return null;
  jsPostgresSQLQueryPendingValueSetCached(thisValue, JSVALUE_ZERO);
  return value;
}

/** `null` if the field is empty. */
export function jsPostgresSQLQueryTargetGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 32);
}

export function jsPostgresSQLQueryTargetSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

/** `null` if the field is empty. */
export function jsPostgresSQLQueryBindingGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 40);
}

export function jsPostgresSQLQueryBindingSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 40, value);
}

/** `null` if the field is empty. */
export function copyGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 48);
}

export function copySetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 48, value);
}

export function Bun__Bindgen__PostgresSQLQueryPrototype__cancel(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLQuery>(this_);
    wrapped.value.cancel();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__PostgresSQLQueryPrototype__copyDone(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLQuery>(this_);
    wrapped.value.copyDone();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__PostgresSQLQueryPrototype__copyFail(global: true | null, this_: unknown, message: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLQuery>(this_);
    const message2 = externBytesGet(message);
    wrapped.value.copyFail(message2);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__PostgresSQLQueryPrototype__copyResume(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLQuery>(this_);
    wrapped.value.copyResume();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__PostgresSQLQueryPrototype__copyWrite(global: true | null, this_: unknown, chunk: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLQuery>(this_);
    const result = caught(() => wrapped.value.copyWrite(chunk), ThrownJsError);
    return hostFnReturn3<boolean | ThrownJsError, boolean>(result, value => bool(value));
  });
}

export function Bun__Bindgen__PostgresSQLQueryPrototype__describeResult(global: true | null, this_: unknown, number: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLQuery>(this_);
    const result = caught(() => wrapped.value.describeResult(number), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => jsValueIsObject(value) || value.isNull(),
      "PostgresSQLQuery.describeResult",
      "object | null",
    );
  });
}

export function Bun__Bindgen__PostgresSQLQueryPrototype__run(
  global: true | null,
  this_: unknown,
  connection: unknown,
  query: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLQuery>(this_);
    const this2 = this_;
    const connection2 = classRefFromExtern<PostgresSQLConnection>(connection);
    const result = failureOf(() => PostgresSQLQuery.run(wrapped, this2, connection2, query), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__PostgresSQLQueryPrototype__setCopy(
  global: true | null,
  this_: unknown,
  callback: JSValue,
  writable: boolean,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLQuery>(this_);
    const callback2 = callback;
    wrapped.value.setCopy(this_, callback2, writable);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__PostgresSQLQueryPrototype__setMode(global: true | null, this_: unknown, mode: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLQuery>(this_);
    const result = failureOf(() => wrapped.value.setMode(mode), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__PostgresSQLQueryPrototype__setPendingValue(global: true | null, this_: unknown, value: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern<PostgresSQLQuery>(this_);
    const value2 = value;
    wrapped.value.setPendingValue(this_, value2);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}
