"use on demand";
import { zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { type Aim, aim, aimed } from "../../rust/pointers.ts";
import { hooks } from "../ahead.ts";
import { JsError, ThrownJsError } from "../bun-core/global.ts";
import { isIpHost, stripIpv6Brackets } from "../bun-core/ip-address.ts";
import {
  ERROR_CODE_BORINGSSL,
  ERROR_CODE_ERR_CRYPTO_OPERATION_FAILED,
  ERROR_CODE_OUT_OF_RANGE,
  type ErrorBuilder,
} from "../codegen/error-code.generated.ts";
import { CONTEXT_ID_NONE } from "../event-loop/concurrent-task.ts";
import type { SSLConfig } from "../http/ssl-config.ts";
import { eventLoopRunCallback } from "../jsc/event-loop.ts";
import { jsGlobalObjectErr } from "../jsc/jsglobal-object.ts";
import type { VirtualMachine } from "../jsc/virtual-machine.ts";
import { errorString } from "../model/boringssl-sys.ts";
import { postTask } from "../model/event-loop.ts";
import { JSVALUE_UNDEFINED, type JSValue } from "../model/jsc/js-value.ts";
import { virtualMachineGet } from "../model/jsc/virtual-machine.ts";
import { RefPtr, jsCellDefault } from "../ptr/index.ts";
import { JSMySQLConnection } from "./mysql/jsmy-sqlconnection.ts";
import { MySQLContext } from "./mysql/my-sqlcontext.ts";
import { OfPostgresSQLConnection, type PostgresSQLConnection } from "./postgres/postgres-sqlconnection.ts";
import { PostgresSQLContext } from "./postgres/postgres-sqlcontext.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "../sql/mysql/protocol/any-my-sqlerror.ts";
import { AnyPostgresError, ThrownAnyPostgresError } from "../sql/postgres/any-postgres-error.ts";
import { CreateBunSocketErrorT } from "../uws-sys/index.ts";
import type { BunSocketContextOptions } from "../uws-sys/socket-context.ts";

export function jsErrorToPostgres(e: JsError): AnyPostgresError {
  "use inline";
  if (e === JsError.Thrown || e === JsError.Terminated) return AnyPostgresError.JSError;
  return AnyPostgresError.OutOfMemory;
}

export function jsErrorToMysql(e: JsError): AnyMysqlErrorError {
  "use inline";
  if (e === JsError.Thrown || e === JsError.Terminated) return AnyMysqlErrorError.JSError;
  return AnyMysqlErrorError.OutOfMemory;
}

/** `SQLErrorClass` in SQLError.cpp. */
export const enum SQLErrorClass {
  Postgres,
  MySQL,
}

/**
 * `BoringSSL.ERR_toJS` — formats the packed error code into a JS Error with
 * code `BORINGSSL`. Body mirrors `err_to_js`
 * (unreachable from here without a cycle).
 */
function boringsslErrToJs(errCode: u32): JSValue {
  const outbuf = zeros(129);
  const errorMessage = errorString(errCode, outbuf);
  if (errorMessage.length === 0) {
    return jsGlobalObjectErr(ERROR_CODE_BORINGSSL, `An unknown BoringSSL error occurred: ${errCode}`).toJs();
  }
  return jsGlobalObjectErr(ERROR_CODE_BORINGSSL, `BoringSSL ${asUtf8(errorMessage)}`).toJs();
}

export function createBunSocketErrorToJs(err: CreateBunSocketErrorT): JSValue {
  const queued = 0;
  switch (err) {
    case CreateBunSocketErrorT.none:
      // `us_ssl_ctx_from_options` only sets *err for the CA/cipher cases;
      // bad cert/key/DH return NULL with `.none` and the detail is on the
      // BoringSSL error queue. Surfacing it here keeps every
      // `getOrCreateOpts(...) orelse return err.toJS()` site correct.
      return boringsslErrToJs(queued);
    case CreateBunSocketErrorT.load_ca_file:
      return jsGlobalObjectErr(ERROR_CODE_BORINGSSL, "Failed to load CA file").toJs();
    case CreateBunSocketErrorT.invalid_ca_file:
      return jsGlobalObjectErr(ERROR_CODE_BORINGSSL, "Invalid CA file").toJs();
    case CreateBunSocketErrorT.invalid_ca:
      return jsGlobalObjectErr(ERROR_CODE_BORINGSSL, "Invalid CA").toJs();
    case CreateBunSocketErrorT.invalid_ciphers:
      return jsGlobalObjectErr(ERROR_CODE_BORINGSSL, "Invalid ciphers").toJs();
    case CreateBunSocketErrorT.invalid_crl:
      return jsGlobalObjectErr(ERROR_CODE_ERR_CRYPTO_OPERATION_FAILED, "Failed to parse CRL").toJs();
    default:
      return jsGlobalObjectErr(ERROR_CODE_ERR_CRYPTO_OPERATION_FAILED, "Failed to set ECDH curve").toJs();
  }
}

export function jsGlobalObjectErrOutOfRange(args: string): ErrorBuilder {
  return jsGlobalObjectErr(ERROR_CODE_OUT_OF_RANGE, args);
}

export class SqlRuntimeHooks implements Value {
  constructor(
    /** `&runtimeState().sqlRare` — this crate's `RareData` storage. */
    readonly sqlRare: (a: VirtualMachine) => Pinned<RareData>,
    /** Parses a JS TLS-options object. `null` if it threw. */
    readonly sslConfigFromJs: (a: JSValue) => Pinned<SSLConfig> | null,
  ) {}
}

/**
 * Per-VM SQL state — the concrete crate::mysql::MySQLContext /
 * crate::postgres::PostgresSQLContext.
 * The bun_jsc::rare_data::RareData slots for these are opaque
 * (cycle break: bun_jsc cannot name bun_sql_jsc types), so the storage lives
 * in bun_runtime::jsc_hooks::RuntimeState.sql_rare and is reached via
 * [VirtualMachineSqlExt::sql_state].
 */
export class RareData implements Value {
  constructor(
    readonly mysqlContext: Inline<Pinned<MySQLContext>>,
    readonly postgresqlContext: Inline<Pinned<PostgresSQLContext>>,
  ) {}

  static default(): Pinned<RareData> {
    return new RareData(jsCellDefault(MySQLContext.default2).moved(), jsCellDefault(PostgresSQLContext.default2).moved());
  }
}

export function virtualMachineSqlState(self: VirtualMachine): Pinned<RareData> {
  return hooks().sqlRare(self);
}

/** What `callback` throws is reported, not returned. */
export function runCallback(callback: JSValue, arguments_: Lasting<JSValue[]>): void {
  "use inline";
  eventLoopRunCallback(virtualMachineGet().eventLoop, CONTEXT_ID_NONE, callback, JSVALUE_UNDEFINED, arguments_);
}

export function registerAutoFlusher<
  Self extends { autoFlushAutoFlushRegistered(): Aim<boolean>; canFlush(): boolean; autoFlushVm(): VirtualMachine },
>(self: Self, registerAutoFlusherRun_JSMySQLConnection: (ctx: unknown) => boolean): void {
  const to = self.autoFlushAutoFlushRegistered();
  if (!aimed<boolean>(to) && self.canFlush()) {
    const tasks = self.autoFlushVm().eventLoop.deferredTasks;
    postTask(tasks, self, registerAutoFlusherRun_JSMySQLConnection);
    const to2 = self.autoFlushAutoFlushRegistered();
    aim<boolean>(to2, true);
  }
}

function registerAutoFlusherRun<T_, TClass extends { onAutoFlush(self: Pinned<RefPtr<T_>>): boolean; rcRef(this_: T_ | null): void }>(
  ctx: unknown,
  classOfT: TClass,
): boolean {
  return classOfT.onAutoFlush(RefPtr.initRef(ctx as T_ | null, classOfT));
}

export function unregisterAutoFlusher(self: PostgresSQLConnection): void {
  const to = self.autoFlushAutoFlushRegistered();
  const old = aimed<boolean>(to);
  aim<boolean>(to, false);
  if (old) {
    const tasks = self.autoFlushVm().eventLoop.deferredTasks;
    tasks.unregisterTask(self);
  }
}

/** The SNI hostname. */
function sslConfigServerName(self: Pinned<SSLConfig> | null): Bytes | null {
  "use inline";
  if (self === null) return null;
  return self.serverNameCstr();
}

/** `serverName` as the name a certificate carries: an IPv6 literal without its brackets. Empty when unset. */
export function sslConfigServerNameBytes(self: Pinned<SSLConfig> | null): Bytes {
  "use inline";
  const name = sslConfigServerName(self) ?? NOTHING;
  return stripIpv6Brackets(name);
}

/** `SSLConfig.rejectUnauthorized` — non-zero rejects on verify error. */
export function sslConfigRejectUnauthorized(self: Pinned<SSLConfig> | null): i32 {
  return self !== null ? self.rejectUnauthorized : 0;
}

/** `serverName` as SNI. `null` when unset or an IP literal, bracketed or not (RFC 6066 section 3). */
export function sslConfigSni(self: Pinned<SSLConfig> | null): Bytes | null {
  const name = sslConfigServerName(self);
  if (name === null) return null;
  const bare = stripIpv6Brackets(name);
  const bracketed = bare.length !== name.length;
  return !bracketed && !isIpHost(bare) ? name : null;
}

export function sslConfigFromJs(value: JSValue): Pinned<SSLConfig> | null {
  "use inline";
  const config = hooks().sslConfigFromJs(value);
  if (config === null) throw new ThrownJsError(JsError.Thrown);
  return config;
}

/**
 * `SSLConfig.asUSocketsForClientVerification` — projects to the
 * `#[repr(C)]` `us_bun_socket_context_options_t` for client mode
 * (request_cert=1, reject_unauthorized=0; SQL re-verifies hostname
 * itself).
 */
export function sslConfigAsUsocketsForClientVerification(self: Pinned<SSLConfig> | null): Pinned<BunSocketContextOptions> | null {
  "use inline";
  if (self === null) return null;
  return self.asUsocketsForClientVerification();
}

export function registerAutoFlusherRun_PostgresSQLConnection2(ctx: unknown): boolean {
  return registerAutoFlusherRun<PostgresSQLConnection, typeof OfPostgresSQLConnection>(ctx, OfPostgresSQLConnection);
}

export function registerAutoFlusherRun_JSMySQLConnection2(ctx: unknown): boolean {
  return registerAutoFlusherRun<JSMySQLConnection, typeof JSMySQLConnection>(ctx, JSMySQLConnection);
}

export function via_jsErrorToMysql_ThrownJsError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    throw new ThrownAnyMysqlErrorError(jsErrorToMysql(e.error));
  }
}

export function via_jsErrorToPostgres_ThrownJsError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    throw new ThrownAnyPostgresError(jsErrorToPostgres(e.error));
  }
}
