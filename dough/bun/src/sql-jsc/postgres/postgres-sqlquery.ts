"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { type Aim, Ptr } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { ThrownJsError } from "../../bun-core/global.ts";
import { type CoreString, type Utf8Bytes, utf8BytesSlice } from "../../bun-core/string/index.ts";
import {
  copySetCached,
  jsPostgresSQLQueryBindingGetCached,
  jsPostgresSQLQueryBindingSetCached,
  jsPostgresSQLQueryPendingValueGetCached,
  jsPostgresSQLQueryPendingValueSetCached,
  jsPostgresSQLQueryTargetGetCached,
  jsPostgresSQLQueryTargetSetCached,
  jsPostgresSQLQueryWrap,
  pendingValueTakeCached,
} from "../../codegen/generated-bindgen-bun-sql-jsc.ts";
import { undescribedDefault } from "../../common/answers.ts";
import { dropPostgresSqlConnectionSeat, dropPostgresSqlQueryPlace } from "../../common/members.ts";
import { CONTEXT_ID_NONE } from "../../event-loop/concurrent-task.ts";
import { keepAliveRef } from "../../io/keep-alive.ts";
import type { ArrayBuffer } from "../../jsc/array-buffer.ts";
import { jsWrapperToJs } from "../../jsc/bindgen.ts";
import { eventLoopRunCallback } from "../../jsc/event-loop.ts";
import {
  jsGlobalObjectThrowInvalidArgumentType,
  jsGlobalObjectThrowInvalidArgumentTypeValueOneOf,
  jsGlobalObjectThrowInvalidArgumentTypeValue_U8s4U8s6,
  jsGlobalObjectThrowValue,
} from "../../jsc/jsglobal-object.ts";
import { type JsRef, jsRefDowngrade, jsRefEmpty, jsRefTryGet, jsRefUpgrade } from "../../jsc/jsref.ts";
import {
  coerceFrom,
  jsValueFromBoolean,
  jsValueIsCallable,
  jsValueIsObject,
  jsValueIsString,
  jsValueToError,
  jsValueToUtf8,
} from "../../jsc/jsvalue.ts";
import { JSVALUE_NULL, JSVALUE_UNDEFINED, JSVALUE_ZERO, JSValue } from "../../model/jsc/js-value.ts";
import { virtualMachineGet } from "../../model/jsc/virtual-machine.ts";
import { guard } from "../../model/scopeguard.ts";
import { RefPtr, deref, destroy_PostgresSQLQuery, jsCellDefault2, newJsCell, newJsCell_PostgresSqlQueryPlace } from "../../ptr/index.ts";
import { virtualMachineSqlState } from "../jsc.ts";
import { commandTagToJsNumber, commandTagToJsTag } from "./command-tag-jsc.ts";
import { copyFailMessage, startsWithCopy } from "./copy-stream.ts";
import { postgresErrorToJs } from "./error-jsc.ts";
import { declaredTypes, needsParameterTypes } from "./postgres-request.ts";
import { OfPostgresSQLConnection, PostgresSQLConnection, type Seat, ToPollRefOfPostgresSQLConnection } from "./postgres-sqlconnection.ts";
import { Columns, describe } from "./postgres-sqlstatement.ts";
import { undescribedPush, undescribedTake } from "../shared/cached-structure.ts";
import { validate } from "../shared/query-ctor-args.ts";
import { AnyPostgresError } from "../../sql/postgres/any-postgres-error.ts";
import { commandTagInit } from "../../sql/postgres/command-tag.ts";
import { type Protocol, ProtocolKind, type Statement } from "../../sql/postgres/pipeline.ts";
import type { FieldDescription } from "../../sql/postgres/protocol/field-description.ts";
import { ResultFormats } from "../../sql/postgres/types/tag.ts";
import { SQLQueryResultMode } from "../../sql/shared/sqlquery-result-mode.ts";

class ToRefCountOfPostgresSQLQuery extends Ptr<u32> {
  constructor(private readonly it: PostgresSQLQuery) {
    super();
  }

  get(): u32 {
    return this.it.refCount;
  }

  set(x: u32): void {
    this.it.refCount = x;
  }
}

class ToThisValueOfPostgresSQLQuery extends Ptr<JsRef> {
  constructor(private readonly it: PostgresSQLQuery) {
    super();
  }

  get(): JsRef {
    return this.it.thisValue;
  }

  set(x: JsRef): void {
    this.it.thisValue = x;
  }
}

export class PostgresSQLQuery {
  constructor(
    public place: Place,
    readonly query: CoreString,
    readonly undescribed: Inline<Pinned<Vec<[Lasting<u32[]>, Pinned<Vec<Pinned<FieldDescription>>>] | null>>>,
    public thisValue: JsRef,
    public refCount: u32,
    readonly bigint_: boolean,
    readonly simple: boolean,
    /** See `PostgresRequest::stageParameters`. */
    public staged: boolean,
    /** What its Bind asked for. */
    public formats: ResultFormats,
    public copy_: CopyStream,
    public resultMode: SQLQueryResultMode,
  ) {}

  jsRef(): Aim<JsRef> {
    return new ToThisValueOfPostgresSQLQuery(this);
  }

  static refCountRaw(self: PostgresSQLQuery | null): Aim<u32> {
    return new ToRefCountOfPostgresSQLQuery(self!);
  }

  static rcDeref(this_: PostgresSQLQuery | null): void {
    "use inline";
    deref<PostgresSQLQuery, typeof PostgresSQLQuery>(this_, PostgresSQLQuery, destroy_PostgresSQLQuery);
  }

  static rcRef(this_: PostgresSQLQuery | null): void {
    this_!.refCount = (this_!.refCount + 1) >>> 0;
  }

  seat(): Seat | null {
    "use inline";
    const place = this.place;
    if (place.kind === PlaceKind.Queued) return place.value.clone();
    return null;
  }

  leaveQueue(): void {
    "use inline";
    const place: Place = { kind: PlaceKind.Ended };
    const old = this.place;
    this.place = place;
    dropPostgresSqlQueryPlace(old);
  }

  getTarget(cleanTarget: boolean): JSValue | null {
    const thisValue = jsRefTryGet(this.thisValue);
    if (thisValue === null) return null;
    const target = jsPostgresSQLQueryTargetGetCached(thisValue);
    if (target === null) return null;
    if (cleanTarget) jsPostgresSQLQueryTargetSetCached(thisValue, JSVALUE_ZERO);
    return target;
  }

  /** In the place of the rows, until `ReadyForQuery`. */
  keepError(err: JSValue): void {
    const thisValue = jsRefTryGet(this.thisValue);
    if (thisValue !== null) jsPostgresSQLQueryPendingValueSetCached(thisValue, err);
  }

  keptError(): JSValue | null {
    const thisValue = jsRefTryGet(this.thisValue);
    if (thisValue === null) return null;
    return jsPostgresSQLQueryPendingValueGetCached(thisValue);
  }

  /** Does nothing a second time. */
  static reject(self: Pinned<RefPtr<PostgresSQLQuery>>, err: JSValue): void {
    let selfLives = true;
    try {
      const thisValue = jsRefTryGet(self.value.thisValue);
      if (thisValue === null) return;
      const downgrade = pinned(
        guard<true>(true, given => {
          self.value.thisValue = jsRefDowngrade(self.value.thisValue);
        }),
      );
      try {
        const targetValue = self.value.getTarget(true);
        if (targetValue === null) return;
        const vm = virtualMachineGet();
        const function_ = virtualMachineSqlState(vm).postgresqlContext.onQueryRejectFn.get();
        if (function_ === null) return;
        eventLoopRunCallback(vm.eventLoop, CONTEXT_ID_NONE, function_, thisValue, [targetValue, jsValueToError(err) ?? err]);
        return;
      } finally {
        downgrade.drop_5();
      }
    } finally {
      if (selfLives) self.drop(PostgresSQLQuery);
    }
  }

  static allowGc(thisValue: JSValue): void {
    if (thisValue.isEmpty()) return;
    jsPostgresSQLQueryBindingSetCached(thisValue, JSVALUE_ZERO);
    jsPostgresSQLQueryPendingValueSetCached(thisValue, JSVALUE_ZERO);
    jsPostgresSQLQueryTargetSetCached(thisValue, JSVALUE_ZERO);
  }

  /** The last call has no `statement`: it ends the query and brings no result. */
  static onResult(self: Pinned<RefPtr<PostgresSQLQuery>>, commandTagStr: Bytes, statement: Pinned<Statement> | null): void {
    const isLast = statement === null;
    const tag = commandTagInit(commandTagStr);
    const jsTag = commandTagToJsTag(tag);
    let statement2: JSValue;
    if (statement !== null && statement.isNamed()) {
      statement2 = statement.columns.description(self.value.query, statement.getDescribed());
    } else if (statement !== null) {
      // The next result starts with no fields: a command without rows has no RowDescription.
      const described = statement.takeDescribed();
      const value = Columns.default2();
      const slot = statement.columns;
      slot.swapWith(value);
      const result = value.fields;
      const results = self.value.undescribed;
      statement2 = undescribedPush(results, [described, result]);
    } else {
      statement2 = JSVALUE_NULL;
    }
    const thisValue = jsRefTryGet(self.value.thisValue);
    if (thisValue === null) return;
    const last = pinned(
      guard<true>(true, given => {
        if (isLast) {
          PostgresSQLQuery.allowGc(thisValue);
          self.value.thisValue = jsRefDowngrade(self.value.thisValue);
          return;
        }
      }),
    );
    try {
      const targetValue = self.value.getTarget(isLast);
      if (targetValue === null) return;
      const vm = virtualMachineGet();
      const function_ = virtualMachineSqlState(vm).postgresqlContext.onQueryResolveFn.get();
      if (function_ === null) return;
      const eventLoop = vm.eventLoop;
      eventLoopRunCallback(eventLoop, CONTEXT_ID_NONE, function_, thisValue, [
        targetValue,
        pendingValueTakeCached(thisValue) ?? JSVALUE_UNDEFINED,
        jsTag,
        commandTagToJsNumber(tag),
        jsValueFromBoolean(isLast),
        statement2,
      ]);
      return;
    } finally {
      last.drop_5();
    }
  }

  /** `result.statement` of the result for which `onResult` gave this number instead. */
  describeResult(number: JSValue): JSValue {
    const results = this.undescribed;
    const fieldDescriptions = undescribedTake<[Lasting<u32[]>, Pinned<Vec<Pinned<FieldDescription>>>]>(results, number);
    if (fieldDescriptions !== null) {
      const [parameters, fields] = fieldDescriptions;
      return describe(this.query, parameters, fields.all());
    }
    return JSVALUE_NULL;
  }

  static createQuery(query: CoreString, values: JSValue, pendingValue: JSValue, bigint_: boolean, simple: boolean): JSValue {
    validate(query, values, simple);
    const this_ = RefPtr.newPostgresSQLQuery(
      new PostgresSQLQuery(
        newJsCell_PostgresSqlQueryPlace({ kind: PlaceKind.New }),
        query,
        jsCellDefault2(undescribedDefault),
        /* thisValue */ newJsCell<JsRef>(jsRefEmpty()),
        /* refCount */ 1,
        bigint_,
        simple,
        /* staged */ false,
        ResultFormats.Text,
        CopyStream.None,
        SQLQueryResultMode.Objects,
      ),
    );
    const this2 = jsPostgresSQLQueryWrap(this_);
    const thisValue = this2.wrapper;
    this2.setJsRefWeak();
    jsPostgresSQLQueryBindingSetCached(thisValue, values);
    jsPostgresSQLQueryPendingValueSetCached(thisValue, pendingValue);
    return thisValue;
  }

  isCopyStatement(): boolean {
    return startsWithCopy(this.query);
  }

  copySeat(open: CopyStream): Seat | null {
    const seat = this.seat();
    if (seat !== null) {
      const running = seat.session.value.pipeline.running(seat.turn);
      if (this.copy_ === open && running !== null && !running.isRejected()) return seat;
      dropPostgresSqlConnectionSeat(seat);
      return null;
    }
    return null;
  }

  endCopyIn(failure: Bytes | null): void {
    const seat = this.copySeat(CopyStream.WritableOpen);
    if (seat !== null) {
      try {
        this.copy_ = CopyStream.None;
        seat.session.value.writeCopyEnd(failure);
        return;
      } finally {
        dropPostgresSqlConnectionSeat(seat);
      }
    }
  }

  /** A backend waiting for room in an unread socket ignores a CancelRequest. */
  cancelCopy(): void {
    const copySeat = this.copySeat(CopyStream.ReadableOpen);
    if (copySeat !== null) {
      const session = copySeat.session;
      const turn = copySeat.turn;
      try {
        session.value.setReading(true);
        session.value.rejectInFlight(turn, session.value.cancelledError(null));
        return;
      } finally {
        session.drop(OfPostgresSQLConnection);
      }
    }
  }

  setCopy(thisValue: unknown, callback: JSValue, writable: boolean): void {
    let copy_: CopyStream;
    let callback2: JSValue;
    if (!jsValueIsCallable(callback)) {
      copy_ = CopyStream.None;
      callback2 = JSVALUE_ZERO;
    } else if (writable) {
      copy_ = CopyStream.Writable;
      callback2 = callback;
    } else {
      copy_ = CopyStream.Readable;
      callback2 = callback;
    }
    copySetCached(jsWrapperToJs(thisValue), callback2);
    this.copy_ = copy_;
  }

  setPendingValue(thisValue: unknown, value: JSValue): void {
    jsPostgresSQLQueryPendingValueSetCached(jsWrapperToJs(thisValue), value);
  }

  setMode(mode: JSValue): void {
    if (!mode.isNumber()) throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentType("setMode", "mode", "Number"));
    const mode2 = coerceFrom(mode);
    let resultMode: SQLQueryResultMode;
    switch (mode2) {
      case 0:
        resultMode = SQLQueryResultMode.Objects;
        break;
      case 1:
        resultMode = SQLQueryResultMode.Values;
        break;
      case 2:
        resultMode = SQLQueryResultMode.Raw;
        break;
      default:
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentTypeValue_U8s4U8s6(letters("mode"), letters("Number"), mode));
    }
    this.resultMode = resultMode;
  }

  copyWrite(chunk: JSValue): boolean {
    let text: Utf8Bytes;
    let buffer: Pinned<ArrayBuffer>;
    let bytes: Bytes;
    if (jsValueIsString(chunk)) {
      text = jsValueToUtf8(chunk);
      bytes = utf8BytesSlice(text);
    } else {
      const view = chunk.asArrayBuffer();
      if (view !== null) {
        buffer = view.copy();
        bytes = buffer.byteSlice();
      } else {
        throw new ThrownJsError(
          jsGlobalObjectThrowInvalidArgumentTypeValueOneOf("chunk", "string, TypedArray, DataView, or ArrayBuffer", chunk),
        );
      }
    }
    const bytes2 = bytes;
    const copySeat = this.copySeat(CopyStream.WritableOpen);
    if (copySeat === null) return true;
    const f = (seat: Seat): Pinned<RefPtr<PostgresSQLConnection>> => {
      return seat.session;
    };
    const refPtr: Pinned<RefPtr<PostgresSQLConnection>> | null = f(copySeat);
    if (refPtr === null) return true;
    const f2 = (connection: Pinned<RefPtr<PostgresSQLConnection>>): boolean => {
      try {
        return connection.value.writeCopyChunk(bytes2);
      } finally {
        connection.drop(OfPostgresSQLConnection);
      }
    };
    return f2(refPtr);
  }

  static run(
    self: Pinned<RefPtr<PostgresSQLQuery>>,
    thisValue: unknown,
    connection: Pinned<RefPtr<PostgresSQLConnection>>,
    query: JSValue,
  ): void {
    if (!jsValueIsObject(query)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentType("run", "query", "Query"));
    const thisValue2 = jsWrapperToJs(thisValue);
    const bindingValue = jsPostgresSQLQueryBindingGetCached(thisValue2) ?? JSValue.default();
    // Reading the values can run user code, so it comes before any look at the connection's state.
    let declared: Pinned<Vec<u32 | null>> = new Vec<u32 | null>();
    let protocol: Protocol = { kind: ProtocolKind.Simple };
    if (!self.value.simple) {
      declared = declaredTypes(bindingValue);
      const describeFirst = connection.value.namesStatements() || needsParameterTypes(bindingValue);
      // What is written behind a COPY FROM STDIN is its data, and nothing is written behind a simple query.
      if (self.value.isCopyStatement()) declared.length = 0;
      else protocol = { kind: ProtocolKind.Extended, describeFirst: describeFirst && declared.length !== 0 } as Protocol;
    }
    if (declared.length > 0xffff)
      throw new ThrownJsError(jsGlobalObjectThrowValue(postgresErrorToJs(null, AnyPostgresError.TooManyParameters)));
    // That code can have called `cancel()` or `run()`.
    if (self.value.place.kind !== PlaceKind.New) throw new ThrownJsError(jsGlobalObjectThrowValue(connection.value.cancelledError(null)));
    // A connection that failed or closed answers nothing: a query queued on it would hold the
    // event loop for ever. The pool hears of a close through `onclose` and stops handing the
    // connection out, except a disposed `Bun.ModuleGraph`'s, which is told nothing.
    if (connection.value.isClosed())
      throw new ThrownJsError(jsGlobalObjectThrowValue(postgresErrorToJs(letters("Connection closed"), AnyPostgresError.ConnectionClosed)));
    const seat = PostgresSQLConnection.enqueue(connection, self, declared.all(), protocol);
    const place: Place = { kind: PlaceKind.Queued, value: seat };
    const old = self.value.place;
    self.value.place = place;
    dropPostgresSqlQueryPlace(old);
    // Request is enqueued: keep the event loop alive until the server responds.
    keepAliveRef(new ToPollRefOfPostgresSQLConnection(connection.value));
    self.value.thisValue = jsRefUpgrade(self.value.thisValue);
    jsPostgresSQLQueryTargetSetCached(thisValue2, query);
    connection.value.advance();
    connection.value.flushDataAndResetTimeout();
    // advance() can reject this request with nothing sent: no reply releases the ref then.
    connection.value.updatePollRef();
  }

  copyDone(): void {
    this.endCopyIn(null);
  }

  copyFail(message: Bytes): void {
    this.endCopyIn(copyFailMessage(message));
  }

  copyResume(): void {
    "use inline";
    const copySeat = this.copySeat(CopyStream.ReadableOpen);
    if (copySeat !== null) {
      const connection = copySeat.session;
      try {
        connection.value.setReading(true);
        return;
      } finally {
        connection.drop(OfPostgresSQLConnection);
      }
    }
  }

  cancel(): void {
    const seat = this.seat();
    if (seat !== null) {
      try {
        seat.cancel();
        return;
      } finally {
        dropPostgresSqlConnectionSeat(seat);
      }
    }
    // `run` refuses it from here on.
    const place: Place = { kind: PlaceKind.Ended };
    const old = this.place;
    this.place = place;
    dropPostgresSqlQueryPlace(old);
  }
}

export const enum PlaceKind {
  New,
  Queued,
  Ended,
}
export type Place =
  { readonly kind: PlaceKind.New } | { readonly kind: PlaceKind.Queued; readonly value: Seat } | { readonly kind: PlaceKind.Ended };

/** The stream that `readable()` or `writable()` made for the request. See CopyStream.rs. */
export const enum CopyStream {
  None,
  Readable,
  /** Between CopyOutResponse and CopyDone. */
  ReadableOpen,
  Writable,
  /** Between CopyInResponse and the CopyDone or CopyFail that the stream ends with. */
  WritableOpen,
}
