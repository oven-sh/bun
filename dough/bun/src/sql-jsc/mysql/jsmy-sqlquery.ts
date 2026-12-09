"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { type Aim, Ptr } from "../../../rust/pointers.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { ch, letters, u64, wrapU64 } from "dough";
import { itoa } from "../../bun-core/fmt.ts";
import { type JsError, ThrownJsError } from "../../bun-core/global.ts";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { type CoreString, utf8BytesSlice } from "../../bun-core/string/index.ts";
import {
  jsMySQLQueryBindingGetCached,
  jsMySQLQueryBindingSetCached,
  jsMySQLQueryPendingValueGetCached,
  jsMySQLQueryPendingValueSetCached,
  jsMySQLQueryTargetGetCached,
  jsMySQLQueryTargetSetCached,
  jsMySQLQueryWrap,
} from "../../codegen/generated-bindgen-bun-sql-jsc.ts";
import { dropJsMySqlQueryState } from "../../common/members.ts";
import { CONTEXT_ID_NONE } from "../../event-loop/concurrent-task.ts";
import { jsWrapperToJs } from "../../jsc/bindgen.ts";
import { createUtf8ForJs } from "../../jsc/bun-string-jsc.ts";
import { eventLoopRunCallback } from "../../jsc/event-loop.ts";
import { MAX_SAFE_INTEGER } from "../../jsc/index.ts";
import { JSArrayIterator } from "../../jsc/jsarray-iterator.ts";
import {
  jsGlobalObjectTakeException,
  jsGlobalObjectThrowInvalidArgumentType,
  jsGlobalObjectThrowInvalidArgumentTypeValue_U8s4U8s6,
  jsGlobalObjectThrowValue,
  jsGlobalObjectTryTakeException,
} from "../../jsc/jsglobal-object.ts";
import { type JsRef, jsRefEmpty, jsRefTryGet, jsRefUpgrade } from "../../jsc/jsref.ts";
import { coerceFrom, jsValueIsObject, jsValueJsBoolean, jsValueJsNumberFromUint64, jsValueToError } from "../../jsc/jsvalue.ts";
import { JSVALUE_NULL, JSVALUE_UNDEFINED, JSValue } from "../../model/jsc/js-value.ts";
import { newMarkedArgumentBuffer2 } from "../../model/jsc/marked-argument-buffer.ts";
import { virtualMachineGet } from "../../model/jsc/virtual-machine.ts";
import {
  AliasableBox,
  BackRef2,
  OfRefPtrMySQLStatement,
  RefPtr,
  deref,
  destroy_JSMySQLQuery,
  newJsCell,
  newJsCell2,
  newJsCell_JsMySqlQueryState,
  refPtrFromAliasableBoxFn_MySQLStatement,
} from "../../ptr/index.ts";
import { via_jsErrorToMysql_ThrownJsError, virtualMachineSqlState } from "../jsc.ts";
import type { JSMySQLConnection } from "./jsmy-sqlconnection.ts";
import { MySQLStatement, describe } from "./my-sqlstatement.ts";
import { type MySqlValueValue, valueFromJs } from "./my-sqlvalue.ts";
import { mysqlErrorToJs } from "./protocol/any-mysql-error-jsc.ts";
import { undescribedDefault, undescribedPush, undescribedTake } from "../shared/cached-structure.ts";
import { validate } from "../shared/query-ctor-args.ts";
import type { MySQLQueryResult } from "../../sql/mysql/my-sqlquery-result.ts";
import { executeQuery } from "../../sql/mysql/my-sqlrequest.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "../../sql/mysql/protocol/any-my-sqlerror.ts";
import type { ColumnDefinition41 } from "../../sql/mysql/protocol/column-definition41.ts";
import { Execute, setStatementId } from "../../sql/mysql/protocol/prepared-statement.ts";
import { Command } from "../../sql/mysql/session.ts";
import { SQLQueryResultMode } from "../../sql/shared/sqlquery-result-mode.ts";

class ToRefCountOfJSMySQLQuery extends Ptr<u32> {
  constructor(private readonly it: JSMySQLQuery) {
    super();
  }

  get(): u32 {
    return this.it.refCount;
  }

  set(x: u32): void {
    this.it.refCount = x;
  }
}

class ToThisValueOfJSMySQLQuery extends Ptr<JsRef> {
  constructor(private readonly it: JSMySQLQuery) {
    super();
  }

  get(): JsRef {
    return this.it.thisValue;
  }

  set(x: JsRef): void {
    this.it.thisValue = x;
  }
}

function getRejectedOfState(state: State): boolean {
  switch (state.kind) {
    case StateKind.Preparing:
    case StateKind.Running:
      return state.rejected;
    default:
      unreachable();
  }
}

function withRejectedOfState(state: State, value: boolean): State {
  switch (state.kind) {
    case StateKind.Preparing:
      return { kind: StateKind.Preparing, statement: state.statement, execute: state.execute, rejected: value };
    case StateKind.Running:
      return { kind: StateKind.Running, statement: state.statement, rejected: value, severalStatements: state.severalStatements };
    default:
      unreachable();
  }
}

export class JSMySQLQuery {
  constructor(
    public thisValue: JsRef,
    public refCount: u32,
    readonly globalObject: BackRef2,
    readonly query: CoreString,
    public state: State,
    readonly bigint_: boolean,
    readonly simple: boolean,
    public resultMode: SQLQueryResultMode,
    readonly undescribed: Inline<Pinned<Vec<Pinned<Vec<Pinned<ColumnDefinition41>>> | null>>>,
  ) {}

  jsRef(): Aim<JsRef> {
    return new ToThisValueOfJSMySQLQuery(this);
  }

  static refCountRaw(self: JSMySQLQuery | null): Aim<u32> {
    return new ToRefCountOfJSMySQLQuery(self!);
  }

  static rcDeref(this_: JSMySQLQuery | null): void {
    "use inline";
    deref<JSMySQLQuery, typeof JSMySQLQuery>(this_, JSMySQLQuery, destroy_JSMySQLQuery);
  }

  static rcRef(this_: JSMySQLQuery | null): void {
    this_!.refCount = (this_!.refCount + 1) >>> 0;
  }

  static createQuery(query: CoreString, values: JSValue, pendingValue: JSValue, bigint_: boolean, simple: boolean): JSValue {
    validate(query, values, simple);
    const this_ = RefPtr.newJSMySQLQuery(
      new JSMySQLQuery(
        /* thisValue */ newJsCell<JsRef>(jsRefEmpty()),
        /* refCount */ 1,
        /* globalObject */ BackRef2.new(),
        query,
        newJsCell_JsMySqlQueryState({ kind: StateKind.New }),
        bigint_,
        simple,
        SQLQueryResultMode.Objects,
        newJsCell2<Pinned<Vec<Pinned<Vec<Pinned<ColumnDefinition41>>> | null>>>(
          undescribedDefault<Pinned<Vec<Pinned<ColumnDefinition41>>>>(),
        ),
      ),
    );
    const this2 = jsMySQLQueryWrap(this_);
    const thisValue = this2.wrapper;
    this2.setJsRefWeak();
    jsMySQLQueryBindingSetCached(thisValue, values);
    jsMySQLQueryPendingValueSetCached(thisValue, pendingValue);
    return thisValue;
  }

  static doRun(self: Pinned<RefPtr<JSMySQLQuery>>, thisValue: unknown, connection: JSMySQLConnection, query: JSValue): void {
    if (!jsValueIsObject(query)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentType("run", "query", "Query"));
    // A connection that failed or closed answers nothing: a query queued on it would hold the
    // event loop for ever. The pool hears of a close through `onclose` and stops handing the
    // connection out, except a disposed `Bun.ModuleGraph`'s, which is told nothing.
    if (!connection.isActive())
      throw new ThrownJsError(jsGlobalObjectThrowValue(mysqlErrorToJs(letters("Connection closed"), AnyMysqlErrorError.ConnectionClosed)));
    if (self.value.state.kind !== StateKind.New) return;
    const state: State = { kind: StateKind.Queued };
    const old = self.value.state;
    self.value.state = state;
    dropJsMySqlQueryState(old);
    // Until it ends: the wrapper holds the target, the parameters and the rows.
    jsMySQLQueryTargetSetCached(jsWrapperToJs(thisValue), query);
    self.value.thisValue = jsRefUpgrade(self.value.thisValue);
    connection.enqueueRequest(self.clone(JSMySQLQuery));
  }

  cancel(): void {
    using entered = virtualMachineGet().enterEventLoopScopeWithoutCheckpoint();
    // The queue drops a request that ended when it gets to it.
    this.rejectWhen(a => {
      return stateCancel(a);
    }, this.errorToJs(AnyMysqlErrorError.QueryCancelled));
  }

  setMode(mode: JSValue): void {
    if (!mode.isNumber()) throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentType("setMode", "mode", "Number"));
    const modeValue = coerceFrom(mode);
    let mode2: SQLQueryResultMode;
    switch (modeValue) {
      case 0:
        mode2 = SQLQueryResultMode.Objects;
        break;
      case 1:
        mode2 = SQLQueryResultMode.Values;
        break;
      case 2:
        mode2 = SQLQueryResultMode.Raw;
        break;
      default:
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentTypeValue_U8s4U8s6(letters("mode"), letters("Number"), mode));
    }
    this.resultMode = mode2;
  }

  setPendingValueFromJs(value: JSValue): void {
    this.setPendingValue(value);
  }

  lastInsertIdToJs(value: u64): JSValue {
    if (value <= wrapU64(MAX_SAFE_INTEGER)) return jsValueJsNumberFromUint64(value);
    if (this.bigint_) return JSValue.fromUint64NoTruncate(value);
    return createUtf8ForJs(itoa(value));
  }

  /** `result.statement`, or the number that `describeResult` makes it for. */
  description(hasColumns: boolean): JSValue {
    const state = this.state;
    if (!(state.kind === StateKind.Running && !state.rejected)) return JSVALUE_NULL;
    const statement = state.statement;
    if (!this.simple) return statement.value.description(this.query, hasColumns);
    const results = this.undescribed;
    return undescribedPush<Pinned<Vec<Pinned<ColumnDefinition41>>>>(results, statement.value.takeColumns(hasColumns));
  }

  describeResult(number: JSValue): JSValue {
    "use inline";
    const results = this.undescribed;
    const columns = undescribedTake(results, number);
    if (columns !== null) return describe(this.query, [], columns.all());
    return JSVALUE_NULL;
  }

  static resolve(self: Pinned<RefPtr<JSMySQLQuery>>, result: MySQLQueryResult): void {
    let selfLives = true;
    try {
      const isLastResult = result.isLastResult;
      // Rejected here; `result()` below has nothing to deliver and ends it at its last result.
      const reject = (err: JsError): JSValue => {
        self.value.rejectWhen(a => {
          return stateDiscardResponse(a);
        }, jsGlobalObjectTakeException(err));
        return JSVALUE_UNDEFINED;
      };
      let lastInsertId: JSValue;
      try {
        lastInsertId = self.value.lastInsertIdToJs(result.lastInsertId);
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        lastInsertId = reject(e.error);
      }
      // `result()` lets go of the statement at the last result.
      let statement: JSValue;
      try {
        statement = self.value.description(result.hasColumns);
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        statement = reject(e.error);
      }
      const ref = new Ref<State>(self.value.state);
      const refResult = stateResult(ref, isLastResult);
      self.value.state = ref.value;
      if (!refResult) return;
      const thisValue = jsRefTryGet(self.value.thisValue);
      if (thisValue === null) return;
      const targetValue = jsMySQLQueryTargetGetCached(thisValue);
      if (targetValue === null) return;
      const vm = virtualMachineGet();
      const function_ = virtualMachineSqlState(vm).mysqlContext.onQueryResolveFn.get();
      if (function_ === null) return;
      const pendingValue = self.value.getPendingValue() ?? JSVALUE_UNDEFINED;
      self.value.setPendingValue(JSVALUE_UNDEFINED);
      eventLoopRunCallback(vm.eventLoop, CONTEXT_ID_NONE, function_, thisValue, [
        targetValue,
        pendingValue,
        JSValue.jsNumber(Number(result.resultCount)),
        jsValueJsBoolean(isLastResult),
        lastInsertId,
        JSValue.jsNumber(Number(result.affectedRows)),
        statement,
      ]);
      return;
    } finally {
      if (selfLives) self.drop(JSMySQLQuery);
    }
  }

  static reject(self: Pinned<RefPtr<JSMySQLQuery>>, err: AnyMysqlErrorError): void {
    "use inline";
    try {
      self.value.rejectWhen(a => {
        return stateFail(a);
      }, self.value.errorToJs(err));
      return;
    } finally {
      self.drop(JSMySQLQuery);
    }
  }

  static rejectUndecodableRow(self: Pinned<RefPtr<JSMySQLQuery>>, err: AnyMysqlErrorError): void {
    try {
      self.value.rejectWhen(a => {
        return stateDiscardResponse(a);
      }, self.value.errorToJs(err));
      return;
    } finally {
      self.drop(JSMySQLQuery);
    }
  }

  static rejectWithJsValue(self: Pinned<RefPtr<JSMySQLQuery>>, err: JSValue): void {
    "use inline";
    try {
      self.value.rejectWhen(a => {
        return stateFail(a);
      }, err);
      return;
    } finally {
      self.drop(JSMySQLQuery);
    }
  }

  errorToJs(err: AnyMysqlErrorError): JSValue {
    const err_ = jsGlobalObjectTryTakeException();
    if (err_ !== null) return err_;
    const instance = mysqlErrorToJs(null, err);
    return instance;
  }

  /**
   * `transition` moves the query to its rejected state, and returns whether
   * a rejection is still to be delivered to JS.
   */
  rejectWhen(transition: (a: Ref<State>) => boolean, err: JSValue): void {
    const ref = new Ref<State>(this.state);
    const result = transition(ref);
    this.state = ref.value;
    if (!result) return;
    const thisValue = jsRefTryGet(this.thisValue);
    if (thisValue === null) return;
    const targetValue = jsMySQLQueryTargetGetCached(thisValue);
    if (targetValue === null) return;
    let jsError: JSValue = jsValueToError(err) ?? err;
    if (jsError.isEmpty()) jsError = mysqlErrorToJs(letters("Query failed"), AnyMysqlErrorError.UnknownError);
    const vm = virtualMachineGet();
    const function_ = virtualMachineSqlState(vm).mysqlContext.onQueryRejectFn.get();
    if (function_ === null) return;
    eventLoopRunCallback(vm.eventLoop, CONTEXT_ID_NONE, function_, thisValue, [targetValue, jsError]);
  }

  /** For one that `isPending`. */
  run(connection: JSMySQLConnection): void {
    const state: State = { kind: StateKind.Binding };
    const held = this.state;
    this.state = state;
    const held2 = held;
    let oldLives = true;
    try {
      if (held.kind === StateKind.Prepared) {
        const { statement, execute } = held;
        oldLives = false;
        let statementLives = true;
        try {
          // With too many parameters, nothing was staged.
          if (!statement.value.parameterCountMatches() || setStatementId(execute.bytes(), statement.value.wire.id) === null)
            throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.WrongNumberOfParametersProvided);
          connection.write(out => {
            out.add(execute.bytes());
          });
          statementLives = false;
          this.setRunning(statement, false);
          return;
        } finally {
          if (statementLives) statement.drop(MySQLStatement);
        }
      }
    } finally {
      if (oldLives) dropJsMySqlQueryState(held2);
    }
    if (this.simple) {
      const query = this.query.toUtf8();
      connection.write(out => {
        executeQuery(utf8BytesSlice(query), out);
      });
      this.setRunning(
        RefPtr.new<Pinned<MySQLStatement>, typeof OfRefPtrMySQLStatement, Pinned<AliasableBox<Pinned<MySQLStatement>>>>(
          MySQLStatement.unprepared(),
          OfRefPtrMySQLStatement,
          AliasableBox.from,
          refPtrFromAliasableBoxFn_MySQLStatement,
        ),
        containsChar(utf8BytesSlice(query), ch(";")),
      );
      return;
    }
    const thisValue = jsRefTryGet(this.thisValue);
    const x = thisValue !== null ? jsMySQLQueryBindingGetCached(thisValue) : null;
    const bindingValue = x ?? JSVALUE_UNDEFINED;
    // `params` is on the malloc heap: `roots` keeps the buffers in it alive.
    newMarkedArgumentBuffer2(roots => {
      const params = pinned(JSMySQLQuery.withBind(bindingValue, roots));
      // A parameter's getter can close the connection, which ends the request.
      if (this.state.kind === StateKind.Binding) this.execute(connection, params.all());
    });
  }

  /** The one step of `run` that runs user JS. */
  static withBind(bindingValue: JSValue, roots: Pinned<Vec<JSValue>>): Vec<MySqlValueValue> {
    const iter = via_jsErrorToMysql_ThrownJsError(() => JSArrayIterator.init(bindingValue));
    const params = pinned(roomy<MySqlValueValue>(iter.len));
    for (;;) {
      const via$jsErrorToMysql$ThrownJsError2: JSValue | null = via_jsErrorToMysql_ThrownJsError(() => iter.next());
      if (via$jsErrorToMysql$ThrownJsError2 === null) break;
      const jsValue = via$jsErrorToMysql$ThrownJsError2;
      params.push(valueFromJs(jsValue, roots));
    }
    return params.moved();
  }

  execute(connection: JSMySQLConnection, params: Lasting<MySqlValueValue[]>): void {
    const query = this.query.toUtf8();
    const statement = connection.cachedStatement(utf8BytesSlice(query), params);
    if (statement !== null) {
      let statementLives = true;
      try {
        const statementId = statement.value.wire.id;
        connection.write(out => {
          new Execute(statementId, params).write(out);
        });
        statementLives = false;
        this.setRunning(statement, false);
        return;
      } finally {
        if (statementLives) statement.drop(MySQLStatement);
      }
    }
    const execute = pinned(new Buf());
    // The server refuses to prepare more than it can count in 16 bits, and says it better.
    if (params.length <= 0xffff) new Execute(0, params).write(execute);
    const state: State = {
      kind: StateKind.Preparing,
      statement: connection.prepareStatement(utf8BytesSlice(query), params),
      execute,
      rejected: false,
    };
    const old = this.state;
    this.state = state;
    dropJsMySqlQueryState(old);
  }

  setRunning(statement: Pinned<RefPtr<Pinned<MySQLStatement>>>, severalStatements: boolean): void {
    const state: State = { kind: StateKind.Running, statement, rejected: false, severalStatements };
    const old = this.state;
    this.state = state;
    dropJsMySqlQueryState(old);
  }

  /** The reply to its COM_STMT_PREPARE is complete. */
  prepared(): void {
    const state: State = { kind: StateKind.Done };
    const held = this.state;
    this.state = state;
    const held2 = held;
    let oldLives = true;
    try {
      if (held.kind === StateKind.Preparing && !held.rejected) {
        const { statement, execute } = held;
        oldLives = false;
        const state: State = { kind: StateKind.Prepared, statement, execute };
        const old = this.state;
        this.state = state;
        dropJsMySqlQueryState(old);
        return;
      }
      return;
    } finally {
      if (oldLives) dropJsMySqlQueryState(held2);
    }
  }

  /** What the server has to answer. */
  writtenCommand(): [Command, Pinned<RefPtr<Pinned<MySQLStatement>>>] | null {
    const state = this.state;
    if (state.kind === StateKind.Preparing) return [Command.Prepare, state.statement.clone(MySQLStatement)];
    if (state.kind === StateKind.Running) return [Command.Execute, state.statement.clone(MySQLStatement)];
    return null;
  }

  isCompleted(): boolean {
    "use inline";
    if (this.state.kind === StateKind.Done) return true;
    return false;
  }

  isInFlight(): boolean {
    "use inline";
    const state = this.state;
    if (state.kind === StateKind.Binding || state.kind === StateKind.Preparing || state.kind === StateKind.Running) return true;
    return false;
  }

  /** It is written, and the next request can be written behind it. */
  canBeFollowed(): boolean {
    "use inline";
    const state = this.state;
    if (state.kind === StateKind.Running && !state.severalStatements) return true;
    return false;
  }

  isPending(): boolean {
    "use inline";
    const state = this.state;
    if (state.kind === StateKind.Queued || state.kind === StateKind.Prepared) return true;
    return false;
  }

  isDiscardingResponse(): boolean {
    "use inline";
    const state = this.state;
    if (state.kind === StateKind.Running && state.rejected) return true;
    return false;
  }

  setPendingValue(result: JSValue): void {
    "use inline";
    const value = jsRefTryGet(this.thisValue);
    if (value !== null) jsMySQLQueryPendingValueSetCached(value, result);
  }

  getPendingValue(): JSValue | null {
    "use inline";
    const value = jsRefTryGet(this.thisValue);
    if (value !== null) return jsMySQLQueryPendingValueGetCached(value);
    return null;
  }
}

/** `rejected`: JS has its answer. The rest of the server's is read and dropped. */
export const enum StateKind {
  New,
  Queued,
  /** Its parameters are being read. */
  Binding,
  Preparing,
  Prepared,
  Running,
  Done,
}
export type State =
  | { readonly kind: StateKind.New }
  | { readonly kind: StateKind.Queued }
  | { readonly kind: StateKind.Binding }
  | {
      readonly kind: StateKind.Preparing;
      readonly statement: Pinned<RefPtr<Pinned<MySQLStatement>>>;
      readonly execute: Pinned<Buf>;
      readonly rejected: boolean;
    }
  | { readonly kind: StateKind.Prepared; readonly statement: Pinned<RefPtr<Pinned<MySQLStatement>>>; readonly execute: Pinned<Buf> }
  | {
      readonly kind: StateKind.Running;
      readonly statement: Pinned<RefPtr<Pinned<MySQLStatement>>>;
      readonly rejected: boolean;
      readonly severalStatements: boolean;
    }
  | { readonly kind: StateKind.Done };

function stateResult(self: Ref<State>, isLastResult: boolean): boolean {
  const x = self.value;
  if (x.kind !== StateKind.Running) return false;
  const rejected = x.rejected;
  if (isLastResult) {
    const next: State = { kind: StateKind.Done };
    dropJsMySqlQueryState(self.value);
    self.value = next;
  }
  return !rejected;
}

function stateFail(self: Ref<State>): boolean {
  const rest = self.value;
  self.value = { kind: StateKind.Done } as State;
  switch (rest.kind) {
    case StateKind.New:
    case StateKind.Queued:
    case StateKind.Binding:
    case StateKind.Prepared: {
      const rest2: State = rest;
      try {
        return true;
      } finally {
        dropJsMySqlQueryState(rest2);
      }
    }
    case StateKind.Preparing: {
      const rejected = rest.rejected;
      const rest2: State = rest;
      try {
        return !rejected;
      } finally {
        dropJsMySqlQueryState(rest2);
      }
    }
    case StateKind.Running: {
      const rejected = rest.rejected;
      const rest2: State = rest;
      try {
        return !rejected;
      } finally {
        dropJsMySqlQueryState(rest2);
      }
    }
    case StateKind.Done:
      return false;
  }
}

/** Stays in flight: the rest of the response would go to the next request. */
function stateDiscardResponse(self: Ref<State>): boolean {
  "use inline";
  const x = self.value;
  if (x.kind === StateKind.Preparing || x.kind === StateKind.Running) {
    const old = getRejectedOfState(self.value);
    self.value = withRejectedOfState(self.value, true);
    return !old;
  }
  return stateFail(self);
}

/** The server runs a query that it has to its end: only an unwritten one is cancelled. */
function stateCancel(self: Ref<State>): boolean {
  return self.value.kind !== StateKind.Running && stateDiscardResponse(self);
}
