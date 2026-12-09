"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { Ref, caught } from "../../rust/core.ts";
import { type Aim, aim, aimed, boxed } from "../../rust/pointers.ts";
import { Vec, type VecLike, pinned } from "../../rust/vec.ts";
import { Ordered, lastingOf } from "dough";
import {
  HTMLBundle,
  OfHtmlBundleRoute,
  OfRefData,
  ServePlugins,
  StatementCache as SqlJscStatementCache,
  StaticRoute,
  Store,
  Summary,
  ThrownSysErrorError,
} from "../ahead.ts";
import type { JsonTape } from "../ast/e.ts";
import type { ReplaceableExport } from "../ast/runtime.ts";
import {
  allocNn,
  destroy as globalDestroy,
  destroy2,
  destroy_AsyncHTTP,
  destroy_GitSubprocess as globalDestroy_GitSubprocess,
  destroy_HtmlBundleRoute,
  destroy_JSMySQLConnection as globalDestroy_JSMySQLConnection,
  destroy_JSMySQLQuery as globalDestroy_JSMySQLQuery,
  destroy_PostgresSQLConnection as globalDestroy_PostgresSQLConnection,
  destroy_PostgresSQLQuery as globalDestroy_PostgresSQLQuery,
  destroy_Process,
  destroy_ServePlugins as globalDestroy_ServePlugins,
  destroy_StaticPipeWriterStateBoxU8s,
  destroy_StaticRoute as globalDestroy_StaticRoute,
  destroy_WebcoreTypesBlob,
  destroy_WebcoreTypesStoreStore,
  take,
} from "../bun-core/global.ts";
import type { CoreString } from "../bun-core/string/index.ts";
import { ArrayHashMap, ArrayHashMapRefPtrProcessUnitByAddress, AutoContext } from "../collections/array-hash-map.ts";
import {
  dropGitSubprocess,
  dropJSMySQLConnection,
  dropJSMySQLQuery,
  dropPostgresSQLConnection,
  dropPostgresSQLQuery,
  dropProcess,
  dropServePlugins,
  dropStaticRoute,
  dropWebcoreTypesStoreStore,
} from "../common/members.ts";
import {
  ownDrop,
  ownDrop_10,
  ownDrop_11,
  ownDrop_13,
  ownDrop_14,
  ownDrop_15,
  ownDrop_2,
  ownDrop_3,
  ownDrop_4,
  ownDrop_5,
  ownDrop_6,
  ownDrop_7,
  ownDrop_8,
  ownDrop_9,
} from "../common/traits.ts";
import type { AsyncHTTP } from "../http/async-http.ts";
import type { ClientSession } from "../http/h2-client/client-session.ts";
import type { Stream } from "../http/h2-client/stream.ts";
import type { HTTPContext } from "../http/httpcontext.ts";
import type { GitSubprocess, Step } from "../install/git-runner.ts";
import type { Task } from "../install/package-manager-task.ts";
import type { Blob } from "../jsc/webcore-types.ts";
import { VecDeque } from "../model/alloc/collections/vec-deque.ts";
import { type Tagged, taggedPtrUnionAsUnchecked, taggedPtrUnionIs } from "../model/ptr/tagged-pointer.ts";
import type { DirInfo } from "../resolver/dir-info.ts";
import type { EntriesOption } from "../resolver/index.ts";
import type { ParkedBuild } from "../runtime/api/jsbundler.ts";
import type { JSTranspiler } from "../runtime/api/jstranspiler.ts";
import type { DeferredScriptRequest } from "../runtime/bake/dev-server/deferred-request.ts";
import { type MemoryPressureWatcher, optionMemoryPressureWatcherDefault } from "../runtime/node/memory-pressure.ts";
import type { PendingResponse, Route, State as HtmlbundleState } from "../runtime/server/htmlbundle.ts";
import type { RefData, RefDataValue } from "../runtime/test-runner/bun-test.ts";
import type { File } from "../runtime/test-runner/jest.ts";
import type { Poller, Process } from "../spawn/process.ts";
import type { State as StaticPipeWriterState } from "../spawn/static-pipe-writer.ts";
import type { JSMySQLConnection } from "../sql-jsc/mysql/jsmy-sqlconnection.ts";
import type { JSMySQLQuery, State as JsmySqlqueryState } from "../sql-jsc/mysql/jsmy-sqlquery.ts";
import type { MySQLStatement } from "../sql-jsc/mysql/my-sqlstatement.ts";
import type { PostgresSQLConnection } from "../sql-jsc/postgres/postgres-sqlconnection.ts";
import type { Place, PostgresSQLQuery } from "../sql-jsc/postgres/postgres-sqlquery.ts";
import type { StatementCache as PostgresSqlstatementStatementCache } from "../sql-jsc/postgres/postgres-sqlstatement.ts";
import type { ReplyEvent, Session } from "../sql/mysql/session.ts";
import type { Statement } from "../sql/postgres/pipeline.ts";

export function deadSocketTagUnionMember(): 0 {
  return 0;
}

/** A `Box` for a value that raw pointers point into: moving a `Box` would invalidate them. */
export class AliasableBox<T_> implements Value {
  constructor(public value: T_) {}

  moved(): AliasableBox<T_> {
    return new AliasableBox<T_>(this.value);
  }

  static new(value: Pinned<StaticPipeWriterState>): Pinned<AliasableBox<Pinned<StaticPipeWriterState>>> {
    return new AliasableBox<Pinned<StaticPipeWriterState>>(value);
  }

  static fromNonNull(ptr: AsyncHTTP): Pinned<AliasableBox<AsyncHTTP>> {
    return new AliasableBox<AsyncHTTP>(ptr);
  }

  /** As `Box.intoRaw`. */
  intoRaw(this: Pinned<AliasableBox<AsyncHTTP>>): AsyncHTTP | null {
    "use inline";
    return this.intoNonNull(ownDrop_3);
  }

  /** As `Box.intoNonNull`. */
  intoNonNull(this: Pinned<AliasableBox<T_>>, drop: (aliasableBox: Pinned<AliasableBox<T_>>) => void): T_ {
    "use inline";
    return this.value;
  }

  /** Invalidates the pointers into the value. */
  intoBox(this: Pinned<AliasableBox<AsyncHTTP>>): AsyncHTTP {
    return take<AsyncHTTP>(this.intoRaw());
  }

  static fromAsyncHTTP(value: AsyncHTTP): Pinned<AliasableBox<AsyncHTTP>> {
    "use inline";
    return new AliasableBox<AsyncHTTP>(value);
  }

  static fromGitSubprocess(value: GitSubprocess): Pinned<AliasableBox<GitSubprocess>> {
    "use inline";
    return new AliasableBox<GitSubprocess>(value);
  }

  static fromRoute(value: Pinned<Route>): Pinned<AliasableBox<Pinned<Route>>> {
    "use inline";
    return new AliasableBox<Pinned<Route>>(value);
  }

  static fromJSMySQLConnection(value: JSMySQLConnection): Pinned<AliasableBox<JSMySQLConnection>> {
    "use inline";
    return new AliasableBox<JSMySQLConnection>(value);
  }

  static fromJSMySQLQuery(value: JSMySQLQuery): Pinned<AliasableBox<JSMySQLQuery>> {
    "use inline";
    return new AliasableBox<JSMySQLQuery>(value);
  }

  static from<T_>(value: T_): Pinned<AliasableBox<T_>> {
    return new AliasableBox<T_>(value);
  }

  static from_2<T_ extends { drop(): void }>(value: T_): Pinned<AliasableBox<T_>> {
    "use inline";
    return new AliasableBox<T_>(value);
  }

  static fromPostgresSQLConnection(value: PostgresSQLConnection): Pinned<AliasableBox<PostgresSQLConnection>> {
    "use inline";
    return new AliasableBox<PostgresSQLConnection>(value);
  }

  static fromPostgresSQLQuery(value: PostgresSQLQuery): Pinned<AliasableBox<PostgresSQLQuery>> {
    "use inline";
    return new AliasableBox<PostgresSQLQuery>(value);
  }

  static fromProcess(value: Process): Pinned<AliasableBox<Process>> {
    "use inline";
    return new AliasableBox<Process>(value);
  }

  static fromServePlugins(value: ServePlugins): Pinned<AliasableBox<ServePlugins>> {
    "use inline";
    return new AliasableBox<ServePlugins>(value);
  }

  static fromStaticRoute(value: Pinned<StaticRoute>): Pinned<AliasableBox<Pinned<StaticRoute>>> {
    "use inline";
    return new AliasableBox<Pinned<StaticRoute>>(value);
  }

  static fromBlob(value: Blob): Pinned<AliasableBox<Blob>> {
    "use inline";
    return new AliasableBox<Blob>(value);
  }

  static fromStore(value: Pinned<Store>): Pinned<AliasableBox<Pinned<Store>>> {
    "use inline";
    return new AliasableBox<Pinned<Store>>(value);
  }

  drop_3(this: Pinned<AliasableBox<AsyncHTTP>>): void {
    destroy_AsyncHTTP(this.value);
  }

  drop_4(this: Pinned<AliasableBox<GitSubprocess>>): void {
    globalDestroy_GitSubprocess(this.value);
  }

  drop_5(this: Pinned<AliasableBox<Pinned<Route>>>): void {
    destroy_HtmlBundleRoute(this.value);
  }

  drop_6(this: Pinned<AliasableBox<JSMySQLConnection>>): void {
    globalDestroy_JSMySQLConnection(this.value);
  }

  drop_7(this: Pinned<AliasableBox<JSMySQLQuery>>): void {
    globalDestroy_JSMySQLQuery(this.value);
  }

  drop(this: Pinned<AliasableBox<T_>>): void {
    globalDestroy<T_>(this.value);
  }

  [Symbol.dispose](this: Pinned<AliasableBox<T_>>): void {
    "use inline";
    this.drop();
  }

  drop_2<T_ extends { drop(): void }>(this: Pinned<AliasableBox<T_>>): void {
    "use inline";
    destroy2<T_>(this.value);
  }

  drop_8(this: Pinned<AliasableBox<PostgresSQLConnection>>): void {
    globalDestroy_PostgresSQLConnection(this.value);
  }

  drop_9(this: Pinned<AliasableBox<PostgresSQLQuery>>): void {
    globalDestroy_PostgresSQLQuery(this.value);
  }

  drop_10(this: Pinned<AliasableBox<Process>>): void {
    destroy_Process(this.value);
  }

  drop_11(this: Pinned<AliasableBox<ServePlugins>>): void {
    globalDestroy_ServePlugins(this.value);
  }

  dropState(this: Pinned<AliasableBox<Pinned<StaticPipeWriterState>>>): void {
    destroy_StaticPipeWriterStateBoxU8s(this.value);
  }

  drop_13(this: Pinned<AliasableBox<Pinned<StaticRoute>>>): void {
    globalDestroy_StaticRoute(this.value);
  }

  drop_14(this: Pinned<AliasableBox<Blob>>): void {
    destroy_WebcoreTypesBlob(this.value);
  }

  drop_15(this: Pinned<AliasableBox<Pinned<Store>>>): void {
    destroy_WebcoreTypesStoreStore(this.value);
  }
}

export function newAliasableBox<T_>(value: T_): T_ {
  return allocNn<T_>(value);
}

export function cellWithTaken_ArrayHashMapU8sU32AutoContextJestFileFn(
  self: Pinned<ArrayHashMap<Bytes, u32>>,
  f: (a: Pinned<ArrayHashMap<Bytes, u32>>) => File,
): File {
  const value = pinned(self.moved());
  self.become(ArrayHashMap.default2<Bytes, u32, AutoContext, typeof AutoContext>(AutoContext));
  const result = f(value);
  self.become(value);
  return result;
}

export function cellWithTaken_JestSummaryUnitFn(self: Pinned<Summary>, f: (a: Pinned<Summary>) => void): void {
  "use inline";
  const value: Pinned<Summary> = self.moved();
  self.become(Summary.default());
  f(value);
  self.become(value);
}

export function cellWithTaken4<U extends { moved(): U; become(other: U): void }, V extends U>(
  self: Pinned<U>,
  f: (a: Pinned<U>) => void,
  default2: () => V,
): void {
  "use inline";
  const value = pinned(self.moved());
  self.become(default2());
  f(value);
  self.become(value);
}

export function cellWithTaken<U>(self: Pinned<Vec<U>>, f: (a: Pinned<Vec<U>>) => void): void {
  "use inline";
  const value = pinned(self.taken());
  f(value);
  self.become(value);
}

export function cellWithTaken5<R>(self: Pinned<VecDeque<RefDataValue>>, f: (a: Pinned<VecDeque<RefDataValue>>) => R): R {
  "use inline";
  const value = pinned(self.moved());
  self.become(VecDeque.default<RefDataValue>());
  const result = f(value);
  self.become(value);
  return result;
}

export function cellWithTaken2<R, U>(self: Pinned<Vec<U>>, f: (a: Pinned<Vec<U>>) => R): R {
  "use inline";
  const value = pinned(self.taken());
  const result = f(value);
  self.become(value);
  return result;
}

export function cellWithTaken_VecRefPtrRefDataOptionRefPtrRefDataFn(
  self: Pinned<Vec<Pinned<RefPtr<RefData>>>>,
  f: (a: Pinned<Vec<Pinned<RefPtr<RefData>>>>) => Pinned<RefPtr<RefData>> | null,
): Pinned<RefPtr<RefData>> | null {
  const value = pinned(self.taken());
  let oldLives = true;
  try {
    const result = f(value);
    let resultLives = true;
    try {
      oldLives = false;
      const old = pinned(self.moved());
      self.become(value);
      for (const item of old.all()) item.drop(OfRefData);
      resultLives = false;
      return result;
    } finally {
      if (resultLives) {
        if (result !== null) result.drop(OfRefData);
      }
    }
  } finally {
    if (oldLives) {
      for (const item of value.all()) item.drop(OfRefData);
    }
  }
}

export function cellWithTaken_VecRefPtrRefDataUnitFn(
  self: Pinned<Vec<Pinned<RefPtr<RefData>>>>,
  f: (a: Pinned<Vec<Pinned<RefPtr<RefData>>>>) => void,
): void {
  const value = pinned(self.taken());
  let oldLives = true;
  try {
    f(value);
    oldLives = false;
    const old = pinned(self.moved());
    self.become(value);
    for (const item of old.all()) item.drop(OfRefData);
    return;
  } finally {
    if (oldLives) {
      for (const item of value.all()) item.drop(OfRefData);
    }
  }
}

export function cellWithTaken_VecU8ResultUsizeSysErrorErrorFn(self: Pinned<Buf>, f: (a: Pinned<Buf>) => usize): usize {
  const value = pinned(self.taken());
  const result = caught(() => f(value), ThrownSysErrorError);
  self.become(value);
  if (result instanceof ThrownSysErrorError) throw result;
  return result;
}

export function cellWithTaken3(self: Pinned<Buf>, f: (a: Pinned<Buf>) => void): void {
  "use inline";
  const value = pinned(self.taken());
  f(value);
  self.become(value);
}

/** As `Box.intoRaw`. */
export function aliasableBoxIntoRaw<T_>(self: T_): T_ | null {
  return aliasableBoxIntoNonNull<T_>(self);
}

export function cellPutBack<T_, U>(self: Aim<T_>, value: T_, drop: (ownedFilePoll: Pinned<U>) => void): void {
  "use inline";
  aim<T_>(self, value);
}

/** As `Box.intoNonNull`. */
function aliasableBoxIntoNonNull<T_>(self: T_): T_ {
  return self;
}

/** Invalidates the pointers into the value. */
export function aliasableBoxIntoBox(self: Pinned<JsonTape>): Pinned<JsonTape> {
  return take<Pinned<JsonTape>>(aliasableBoxIntoRaw(self));
}

/** Valid until `self` is dropped. */
export function aliasableBoxAsPtr_H2ClientStreamStream(self: Pinned<Stream>): Pinned<Stream> | null {
  return self;
}

/** Valid until `self` is dropped. */
export function aliasableBoxAsPtr(): true | null {
  return true;
}

/** SAFETY: the value stays live and in place, and nothing else uses it, for as long as this is used. */
export function uniqueFromRaw<T_>(ptr: T_ | null): T_ {
  return ptr!;
}

export function newJsCell<T_>(value: T_): T_ {
  return value;
}

function newJsCell_ArrayHashMapRefPtrProcessUnitByAddress(
  value: Pinned<ArrayHashMapRefPtrProcessUnitByAddress>,
): Pinned<ArrayHashMapRefPtrProcessUnitByAddress> {
  "use inline";
  return value;
}

export function newJsCell_GitRunnerStep(value: Step): Step {
  "use inline";
  return value;
}

export function newJsCell_HtmlBundleState(value: HtmlbundleState): HtmlbundleState {
  "use inline";
  return value;
}

export function newJsCell_JsMySqlQueryState(value: JsmySqlqueryState): JsmySqlqueryState {
  "use inline";
  return value;
}

export function newJsCell3<T_, U>(value: T_, drop: (fileFile: Pinned<U>) => void): T_ {
  "use inline";
  return value;
}

export function newJsCell_PostgresSqlQueryPlace(value: Place): Place {
  "use inline";
  return value;
}

export function newJsCell_PostgresSqlStatementStatementCache(
  value: Pinned<PostgresSqlstatementStatementCache>,
): Pinned<PostgresSqlstatementStatementCache> {
  "use inline";
  return value;
}

export function newJsCell_ProcessPoller(value: Poller): Poller {
  "use inline";
  return value;
}

function newJsCell_StatementCacheStatementCacheMySQLStatement(
  value: Pinned<SqlJscStatementCache<Pinned<MySQLStatement>>>,
): Pinned<SqlJscStatementCache<Pinned<MySQLStatement>>> {
  "use inline";
  return value;
}

export function newJsCell2<T_ extends VecLike<unknown>>(value: T_): Inline<T_> {
  return value.moved();
}

export function newJsCell_VecBoxU8sAndRefPtrStaticRoute(
  value: Pinned<Vec<[Bytes, Pinned<RefPtr<Pinned<StaticRoute>>>]>>,
): Vec<[Bytes, Pinned<RefPtr<Pinned<StaticRoute>>>]> {
  "use inline";
  return value.moved();
}

export function newJsCell_VecDequeRefPtrJSMySQLQuery(
  value: Pinned<VecDeque<Pinned<RefPtr<JSMySQLQuery>>>>,
): Pinned<VecDeque<Pinned<RefPtr<JSMySQLQuery>>>> {
  "use inline";
  return value;
}

export function newJsCell_VecPendingResponse(value: Pinned<Vec<Pinned<PendingResponse>>>): Vec<Pinned<PendingResponse>> {
  "use inline";
  return value.moved();
}

export function uniqueIntoRaw<T_>(self: T_): T_ | null {
  return uniqueAsPtr<T_>(self);
}

export function uniqueAsPtr<T_>(self: T_): T_ | null {
  return self;
}

export function cellCloned<T_, TClass extends { rcDeref(this_: T_ | null): void; rcRef(this_: T_ | null): void }>(
  self: Aim<Pinned<RefPtr<T_>> | null>,
  classOfT: TClass,
): Pinned<RefPtr<T_>> | null {
  const value = aimed<Pinned<RefPtr<T_>> | null>(self);
  aim<Pinned<RefPtr<T_>> | null>(self, null);
  let oldLives = true;
  try {
    const ptr = value !== null ? value.asPtr() : undefined;
    oldLives = false;
    cellPutBack(self, value, (refPtr: Pinned<RefPtr<T_>>): void => refPtr.drop(classOfT));
    if (ptr === undefined) return null;
    return RefPtr.initRef(ptr, classOfT);
  } finally {
    if (oldLives) {
      if (value !== null) value.drop(classOfT);
    }
  }
}

/**
 * Construct from a shared borrow of the parent. Provenance is
 * `SharedReadOnly`: writes and deallocation through the stored pointer
 * are UB — use the `Mut` constructors for write access.
 */
export function newParentRef<T_>(parent: T_): T_ {
  return parent;
}

export function parentRefAsMutPtr(self: Task): Task | null {
  return self;
}

export function aliasableBoxFrom<T_>(value: T_): T_ {
  return value;
}

/** Called when the refcount reaches zero. */
export function destructor(this_: Process | null): void {
  "use inline";
  // Default: the allocation came from `heap::alloc` / `Box.intoRaw`;
  // reclaim and drop. Override for pooled / arena-backed types.
  dropProcess(this_!);
}

/** Called when the refcount reaches zero. */
export function destructor_WebcoreTypesStoreStore(this_: Pinned<Store> | null): void {
  "use inline";
  // Default: the allocation came from `heap::alloc` / `Box.intoRaw`;
  // reclaim and drop. Override for pooled / arena-backed types.
  dropWebcoreTypesStoreStore(this_!);
}

/**
 * Wrap a raw `*mut T` with **write provenance** preserved.
 *
 * This is the constructor for sites that will later call
 * `assume_mut`: the pointer must originate from
 * `ptr::from_mut` / `&raw mut` / `Box.intoRaw` so the stored `NonNull`
 * retains permission to write.
 */
export function parentRefFromRawMut<T_>(p: T_ | null): T_ {
  return p!;
}

/**
 * Closure-scoped mutable access. The `&mut T` cannot escape `f`, so the
 * only way to violate the aliasing invariant is for `f` itself to
 * re-enter a path that touches this same cell — which the
 * single-JS-thread model already forbids for the duration of a field
 * mutation. This is the **safe** spelling of `getMut`; use it whenever
 * the mutation does not need to outlive a single expression.
 */
export function jsCellWithMut(self: Pinned<Session>, f: (a: Pinned<Session>) => ReplyEvent): ReplyEvent {
  return f(self);
}

/**
 * Non-owning, non-null back-reference to an object that outlives `self`.
 * For struct fields where the pointee is the owner/parent and is
 * guaranteed live for the holder's entire lifetime (owner-creates-child).
 * `Copy` + `Deref` so call sites read `this.owner.method()` instead of
 * `unsafe { &*self.owner }.method()`.
 */
export class BackRef2 implements Value {
  /**
   * Wrap a reference to the owner. Safe: no lifetime is forged at
   * construction; the back-reference invariant (pointee outlives holder) is
   * the caller's structural guarantee, enforced at the *type* boundary by
   * only ever constructing a `BackRef` from the owner that is creating the
   * holder.
   */
  static new(): BackRef2 {
    return new BackRef2();
  }

  asPtr(): true | null {
    return true;
  }

  static from(): BackRef2 {
    return new BackRef2();
  }
}

/**
 * Non-owning, non-null back-reference to an object that outlives `self`.
 * For struct fields where the pointee is the owner/parent and is
 * guaranteed live for the holder's entire lifetime (owner-creates-child).
 * `Copy` + `Deref` so call sites read `this.owner.method()` instead of
 * `unsafe { &*self.owner }.method()`.
 */
export class BackRef<T_, U> implements Value {
  constructor(readonly first: U) {}

  /**
   * Wrap a reference to the owner. Safe: no lifetime is forged at
   * construction; the back-reference invariant (pointee outlives holder) is
   * the caller's structural guarantee, enforced at the *type* boundary by
   * only ever constructing a `BackRef` from the owner that is creating the
   * holder.
   */
  static new<T_>(r: T_): BackRef<T_, T_> {
    return new BackRef<T_, T_>(r);
  }

  /**
   * Wrap a reference to the owner. Safe: no lifetime is forged at
   * construction; the back-reference invariant (pointee outlives holder) is
   * the caller's structural guarantee, enforced at the *type* boundary by
   * only ever constructing a `BackRef` from the owner that is creating the
   * holder.
   */
  static newEntriesOption(r: EntriesOption): BackRef<EntriesOption, Aim<EntriesOption>> {
    "use inline";
    return new BackRef<EntriesOption, Aim<EntriesOption>>(lastingOf(1, r));
  }

  /**
   * Wrap a reference to the owner. Safe: no lifetime is forged at
   * construction; the back-reference invariant (pointee outlives holder) is
   * the caller's structural guarantee, enforced at the *type* boundary by
   * only ever constructing a `BackRef` from the owner that is creating the
   * holder.
   */
  static newReplaceableExport(r: ReplaceableExport): BackRef<ReplaceableExport, Gc<Ref<ReplaceableExport>>> {
    "use inline";
    return new BackRef<ReplaceableExport, Gc<Ref<ReplaceableExport>>>(boxed(r));
  }

  static newMut<T_>(r: T_): BackRef<T_, T_> {
    return new BackRef<T_, T_>(r);
  }

  /** Wrap a write-capable raw pointer. */
  static fromRawMut(p: Pinned<DirInfo> | null): BackRef<Pinned<DirInfo>, Pinned<DirInfo>> {
    return new BackRef<Pinned<DirInfo>, Pinned<DirInfo>>(p!);
  }

  asPtr<T_>(this: BackRef<T_, T_>): T_ | null {
    return this.first;
  }

  asConstPtr<T_>(this: BackRef<T_, T_>): T_ | null {
    return this.first;
  }

  /**
   * Borrow the pointee.
   *
   * # Safety (encapsulated)
   * Sound under the `BackRef` invariant: the pointee outlives the holder
   * and is at a stable address, so materialising `&T` for any lifetime not
   * exceeding the holder's is valid. The returned borrow is tied to `&self`
   * so it cannot outlive the `BackRef` itself.
   */
  get<T_>(this: BackRef<T_, T_>): T_ {
    return this.first;
  }

  /**
   * Borrow the pointee.
   *
   * # Safety (encapsulated)
   * Sound under the `BackRef` invariant: the pointee outlives the holder
   * and is at a stable address, so materialising `&T` for any lifetime not
   * exceeding the holder's is valid. The returned borrow is tied to `&self`
   * so it cannot outlive the `BackRef` itself.
   */
  getEntriesOption(this: BackRef<EntriesOption, Aim<EntriesOption>>): EntriesOption {
    return aimed<EntriesOption>(this.first);
  }

  /**
   * Borrow the pointee.
   *
   * # Safety (encapsulated)
   * Sound under the `BackRef` invariant: the pointee outlives the holder
   * and is at a stable address, so materialising `&T` for any lifetime not
   * exceeding the holder's is valid. The returned borrow is tied to `&self`
   * so it cannot outlive the `BackRef` itself.
   */
  getRefReplaceableExport(this: BackRef<T_, Gc<Ref<T_>>>): T_ {
    return this.first.value;
  }

  static from<T_>(p: T_): BackRef<T_, T_> {
    return new BackRef<T_, T_>(p);
  }
}

export function taggedPtrUnionGet<Type, U extends number>(self: Tagged | null, tag: () => U): Type | null | undefined {
  "use inline";
  if (taggedPtrUnionIs(self, tag)) return taggedPtrUnionAsUnchecked<Type>(self);
  return undefined;
}

/**
 * Shared borrow of the parent.
 *
 * Sound under the `ParentRef` invariant: the pointee outlives the holder
 * (by construction or by the caller's `from_raw*` contract). The returned
 * borrow is tied to `&self` so it cannot outlive the `ParentRef`.
 */
export function parentRefGet<T_>(self: T_): T_ {
  return self;
}

export function jsCellDefault<T_>(defaultT_: () => T_): T_ {
  return newJsCell<T_>(defaultT_());
}

export function jsCellDefault_ArrayHashMapRefPtrProcessUnitByAddress(): Pinned<ArrayHashMapRefPtrProcessUnitByAddress> {
  "use inline";
  return newJsCell_ArrayHashMapRefPtrProcessUnitByAddress(ArrayHashMapRefPtrProcessUnitByAddress.default());
}

export function jsCellDefault_OptionMemoryPressureWatcher(): MemoryPressureWatcher | null {
  "use inline";
  return optionMemoryPressureWatcherDefault();
}

export function jsCellDefault_StatementCacheStatementCacheMySQLStatement(): Pinned<SqlJscStatementCache<Pinned<MySQLStatement>>> {
  "use inline";
  return newJsCell_StatementCacheStatementCacheMySQLStatement(SqlJscStatementCache.default2());
}

export function jsCellDefault2<T_ extends VecLike<unknown>>(defaultT_: () => T_): Inline<T_> {
  return newJsCell2<T_>(defaultT_());
}

export function jsCellClone(self: CoreString): CoreString {
  "use inline";
  return newJsCell<CoreString>(self.clone());
}

export function parentRefFrom<T_>(p: T_): T_ {
  return p;
}

export function refCountInit(): u32 {
  return 1;
}

export function refCountRef<T_, TClass extends { getRefCount(self: T_ | null): Aim<u32> | null }>(
  self_: T_ | null,
  classOfT: TClass,
): void {
  "use inline";
  const to = classOfT.getRefCount(self_)!;
  aim<u32>(to, (aimed<u32>(to) + 1) >>> 0);
}

function refCountDeref<T_, TClass extends { getRefCount(self: T_ | null): Aim<u32> | null; destructor(this_: T_ | null): void }>(
  self_: T_ | null,
  classOfT: TClass,
): void {
  const to = classOfT.getRefCount(self_)!;
  // Likely double deref.
  aim<u32>(to, (aimed<u32>(to) - 1) >>> 0);
  if (aimed<u32>(to) === 0) classOfT.destructor(self_);
}

function rcRef<T_, TClass extends { getRefCount(self: T_ | null): Aim<u32> | null }>(this_: T_ | null, classOfT: TClass): void {
  refCountRef<T_, TClass>(this_, classOfT);
}

export function rcDeref<T_, TClass extends { getRefCount(self: T_ | null): Aim<u32> | null; destructor(this_: T_ | null): void }>(
  this_: T_ | null,
  classOfT: TClass,
): void {
  refCountDeref<T_, TClass>(this_, classOfT);
}

function rcAssertValid<T_, TClass extends { getRefCount(self: T_ | null): Aim<u32> | null }>(this_: T_ | null, classOfT: TClass): void {
  const to = classOfT.getRefCount(this_)!;
}

/**
 * Detach a slice borrow from its borrowck lifetime.
 *
 * This is the **local-variable** counterpart to `RawSlice`. Use it when you
 * need to read through a slice while a sibling field is reborrowed `&mut`,
 * and the backing storage is known not to move/realloc for the
 * scope of the returned reference. Unlike `RawSlice`, this is *not* meant for
 * struct fields — it exists so the borrowck-dodge stays a one-liner with the
 * `unsafe` centralised here, rather than laundering the slice through a
 * `RawSlice::new(..).slice()` round-trip that obscures intent.
 */
export function detachLifetime<U>(s: U): U {
  return s;
}

export function threadSafeRefCountInit(): u32 {
  return 1;
}

/**
 * Detach a `&T` borrow from its borrowck lifetime (general `?Sized` form of
 * `detachLifetime`).
 *
 * Replaces the open-coded `unsafe { &*std::ptr::from_ref::<T>(x) }` /
 * `unsafe { &*(&raw const x) }` lifetime-laundering idiom that was once
 * scattered everywhere a raw `*const T` was held across a sibling
 * `&mut self` reborrow (arena handles, SoA columns, self-referential views).
 * Centralising it here makes the call sites grep-able and the safety
 * obligation uniform.
 */
export function detachLifetimeRef<T_>(r: T_): T_ {
  return r;
}

export function threadSafeRefCountRef<T_, TClass extends { getRefCount(self: T_ | null): Lasting<u32[]> | null }>(
  self_: T_ | null,
  classOfT: TClass,
): void {
  "use inline";
  const to = classOfT.getRefCount(self_)!;
  const oldCount = Ordered.add(to, 0, 1);
}

export function threadSafeRefCountDeref<T_, TClass extends { getRefCount(self: T_ | null): Lasting<u32[]> | null }>(
  self_: T_ | null,
  classOfT: TClass,
  destructor: (this_: T_ | null) => void,
): void {
  "use inline";
  const to = classOfT.getRefCount(self_)!;
  const oldCount = Ordered.sub(to, 0, 1);
  if (oldCount === 1) destructor(self_);
}

/** Empty slice. Safe — `b""` is a true `'static` literal. */
export const INTERNED_EMPTY: Bytes = NOTHING;

export function internedIsEmpty(self: Bytes): boolean {
  return self.length === 0;
}

/**
 * Called exactly once when the refcount reaches zero.
 *
 * The default reclaims the allocation as a `Box<Self>` (i.e.
 * `drop(heap::take(this))`); override only when the allocation came from
 * somewhere other than `heap::alloc` / `Box.intoRaw`, or when extra
 * teardown must run before field `Drop` impls.
 */
export function destroy_GitSubprocess(this_: GitSubprocess | null): void {
  dropGitSubprocess(this_!);
}

/**
 * Called exactly once when the refcount reaches zero.
 *
 * The default reclaims the allocation as a `Box<Self>` (i.e.
 * `drop(heap::take(this))`); override only when the allocation came from
 * somewhere other than `heap::alloc` / `Box.intoRaw`, or when extra
 * teardown must run before field `Drop` impls.
 */
export function destroy_JSMySQLConnection(this_: JSMySQLConnection | null): void {
  dropJSMySQLConnection(this_!);
}

/**
 * Called exactly once when the refcount reaches zero.
 *
 * The default reclaims the allocation as a `Box<Self>` (i.e.
 * `drop(heap::take(this))`); override only when the allocation came from
 * somewhere other than `heap::alloc` / `Box.intoRaw`, or when extra
 * teardown must run before field `Drop` impls.
 */
export function destroy_JSMySQLQuery(this_: JSMySQLQuery | null): void {
  dropJSMySQLQuery(this_!);
}

/**
 * Called exactly once when the refcount reaches zero.
 *
 * The default reclaims the allocation as a `Box<Self>` (i.e.
 * `drop(heap::take(this))`); override only when the allocation came from
 * somewhere other than `heap::alloc` / `Box.intoRaw`, or when extra
 * teardown must run before field `Drop` impls.
 */
function destroy<Self>(this_: Self | null): void {
  "use inline";
}

/**
 * Called exactly once when the refcount reaches zero.
 *
 * The default reclaims the allocation as a `Box<Self>` (i.e.
 * `drop(heap::take(this))`); override only when the allocation came from
 * somewhere other than `heap::alloc` / `Box.intoRaw`, or when extra
 * teardown must run before field `Drop` impls.
 */
export function destroy_ParkedBuild(this_: ParkedBuild | null): void {
  "use inline";
  this_!.drop();
}

/**
 * Called exactly once when the refcount reaches zero.
 *
 * The default reclaims the allocation as a `Box<Self>` (i.e.
 * `drop(heap::take(this))`); override only when the allocation came from
 * somewhere other than `heap::alloc` / `Box.intoRaw`, or when extra
 * teardown must run before field `Drop` impls.
 */
export function destroy_PostgresSQLConnection(this_: PostgresSQLConnection | null): void {
  dropPostgresSQLConnection(this_!);
}

/**
 * Called exactly once when the refcount reaches zero.
 *
 * The default reclaims the allocation as a `Box<Self>` (i.e.
 * `drop(heap::take(this))`); override only when the allocation came from
 * somewhere other than `heap::alloc` / `Box.intoRaw`, or when extra
 * teardown must run before field `Drop` impls.
 */
export function destroy_PostgresSQLQuery(this_: PostgresSQLQuery | null): void {
  dropPostgresSQLQuery(this_!);
}

/**
 * Called exactly once when the refcount reaches zero.
 *
 * The default reclaims the allocation as a `Box<Self>` (i.e.
 * `drop(heap::take(this))`); override only when the allocation came from
 * somewhere other than `heap::alloc` / `Box.intoRaw`, or when extra
 * teardown must run before field `Drop` impls.
 */
export function destroy_ServePlugins(this_: ServePlugins | null): void {
  dropServePlugins(this_!);
}

/**
 * Called exactly once when the refcount reaches zero.
 *
 * The default reclaims the allocation as a `Box<Self>` (i.e.
 * `drop(heap::take(this))`); override only when the allocation came from
 * somewhere other than `heap::alloc` / `Box.intoRaw`, or when extra
 * teardown must run before field `Drop` impls.
 */
export function destroy_StaticRoute(this_: Pinned<StaticRoute> | null): void {
  dropStaticRoute(this_!);
}

/**
 * Decrement the intrusive refcount; runs `destroy` when
 * it reaches zero.
 *
 * Takes a raw `*mut Self` (not `&self`) so the pointer retains the full
 * write provenance from `heap::alloc`; routing through `&self` and
 * casting back to `*mut` would be UB under Stacked Borrows when
 * `heap::take` reclaims the allocation in `destroy`.
 */
export function deref<Self, SelfClass extends { refCountRaw(self: Self | null): Aim<u32> }>(
  this_: Self | null,
  classOfSelf: SelfClass,
  destroy: (this_: Self | null) => void,
): void {
  "use inline";
  const rc = classOfSelf.refCountRaw(this_);
  const n = (aimed<u32>(rc) - 1) >>> 0;
  aim<u32>(rc, n);
  if (n === 0) destroy(this_);
}

/**
 * An owned strong reference to an intrusively refcounted `T` (`RefCount`,
 * `ThreadSafeRefCount`, or `CellRefCounted`).
 *
 * Holding a `RefPtr` *is* holding one ref: `Drop` releases it (destroying `T`
 * if it was the last), `Clone` takes another. To hand the ref to a raw-pointer
 * consumer (a JS wrapper, a uws userdata slot) use
 * `intoRaw` and reclaim it later with
 * `fromRaw`.
 */
export class RefPtr<T_> implements Value {
  constructor(public value: T_) {}

  moved(): RefPtr<T_> {
    return new RefPtr<T_>(this.value);
  }

  swapWith(this: Pinned<RefPtr<T_>>, other: Pinned<RefPtr<T_>>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  become(this: Pinned<RefPtr<T_>>, other: RefPtr<T_>): void {
    this.value = other.value;
  }

  drop<TClass extends { rcDeref(this_: T_ | null): void }>(this: Pinned<RefPtr<T_>>, classOfT: TClass): void {
    "use inline";
    classOfT.rcDeref(this.value);
  }

  /**
   * Allocate `value` on the heap and own its initial ref (its embedded count
   * starts at 1).
   */
  static new<T_, ItsClass, U>(
    value: T_,
    classOfIts: ItsClass,
    fromU: (value: T_) => U,
    from2: (value: U) => Pinned<RefPtr<T_>>,
  ): Pinned<RefPtr<T_>> {
    "use inline";
    return RefPtr.from<T_, ItsClass, U>(value, classOfIts, fromU, from2);
  }

  /**
   * Allocate `value` on the heap and own its initial ref (its embedded count
   * starts at 1).
   */
  static newGitSubprocess(value: GitSubprocess): Pinned<RefPtr<GitSubprocess>> {
    "use inline";
    return RefPtr.fromGitSubprocess(value);
  }

  /**
   * Allocate `value` on the heap and own its initial ref (its embedded count
   * starts at 1).
   */
  static newRoute(value: Pinned<Route>): Pinned<RefPtr<Pinned<Route>>> {
    "use inline";
    return RefPtr.fromRoute(value);
  }

  /**
   * Allocate `value` on the heap and own its initial ref (its embedded count
   * starts at 1).
   */
  static newJSMySQLConnection(value: JSMySQLConnection): Pinned<RefPtr<JSMySQLConnection>> {
    "use inline";
    return RefPtr.fromJSMySQLConnection(value);
  }

  /**
   * Allocate `value` on the heap and own its initial ref (its embedded count
   * starts at 1).
   */
  static newJSMySQLQuery(value: JSMySQLQuery): Pinned<RefPtr<JSMySQLQuery>> {
    "use inline";
    return RefPtr.fromJSMySQLQuery(value);
  }

  /**
   * Allocate `value` on the heap and own its initial ref (its embedded count
   * starts at 1).
   */
  static new_2<T_ extends { drop(): void }>(value: T_): Pinned<RefPtr<T_>> {
    "use inline";
    return RefPtr.from_2(value);
  }

  /**
   * Allocate `value` on the heap and own its initial ref (its embedded count
   * starts at 1).
   */
  static newPostgresSQLConnection(value: PostgresSQLConnection): Pinned<RefPtr<PostgresSQLConnection>> {
    "use inline";
    return RefPtr.fromPostgresSQLConnection(value);
  }

  /**
   * Allocate `value` on the heap and own its initial ref (its embedded count
   * starts at 1).
   */
  static newPostgresSQLQuery(value: PostgresSQLQuery): Pinned<RefPtr<PostgresSQLQuery>> {
    "use inline";
    return RefPtr.fromPostgresSQLQuery(value);
  }

  /**
   * Allocate `value` on the heap and own its initial ref (its embedded count
   * starts at 1).
   */
  static newProcess(value: Process): Pinned<RefPtr<Process>> {
    "use inline";
    return RefPtr.fromProcess(value);
  }

  /**
   * Allocate `value` on the heap and own its initial ref (its embedded count
   * starts at 1).
   */
  static newServePlugins(value: ServePlugins): Pinned<RefPtr<ServePlugins>> {
    "use inline";
    return RefPtr.fromServePlugins(value);
  }

  /**
   * Allocate `value` on the heap and own its initial ref (its embedded count
   * starts at 1).
   */
  static newStaticRoute(value: Pinned<StaticRoute>): Pinned<RefPtr<Pinned<StaticRoute>>> {
    "use inline";
    return RefPtr.fromStaticRoute(value);
  }

  /**
   * Allocate `value` on the heap and own its initial ref (its embedded count
   * starts at 1).
   */
  static newBlob(value: Blob): Pinned<RefPtr<Blob>> {
    "use inline";
    return RefPtr.fromBlob(value);
  }

  /**
   * Allocate `value` on the heap and own its initial ref (its embedded count
   * starts at 1).
   */
  static newStore(value: Pinned<Store>): Pinned<RefPtr<Pinned<Store>>> {
    "use inline";
    return RefPtr.fromStore(value);
  }

  /** Take a new ref on `*raw_ptr`. */
  static initRef<T_, TClass extends { rcRef(this_: T_ | null): void }>(rawPtr: T_ | null, classOfT: TClass): Pinned<RefPtr<T_>> {
    "use inline";
    classOfT.rcRef(rawPtr);
    return new RefPtr<T_>(rawPtr!);
  }

  /** Take a new ref on `*raw_ptr`. */
  static initRef_2<T_>(
    rawPtr: T_ | null,
    rcAssertValid: (this_: T_ | null) => void,
    rcRef: (this_: T_ | null) => void,
  ): Pinned<RefPtr<T_>> {
    "use inline";
    rcAssertValid(rawPtr);
    rcRef(rawPtr);
    return new RefPtr<T_>(rawPtr!);
  }

  /**
   * Take ownership of a ref the caller already holds on `*raw_ptr`, without
   * incrementing. Inverse of `intoRaw` (`Arc::fromRaw`
   * semantics).
   */
  static fromRaw_2<T_, TClass extends { getRefCount(self: T_ | null): Aim<u32> | null }>(
    rawPtr: T_ | null,
    classOfT: TClass,
  ): Pinned<RefPtr<T_>> {
    "use inline";
    rcAssertValid(rawPtr, classOfT);
    return new RefPtr<T_>(rawPtr!);
  }

  /**
   * Take ownership of a ref the caller already holds on `*raw_ptr`, without
   * incrementing. Inverse of `intoRaw` (`Arc::fromRaw`
   * semantics).
   */
  static fromRaw<T_>(rawPtr: T_ | null): Pinned<RefPtr<T_>> {
    return new RefPtr<T_>(rawPtr!);
  }

  /**
   * Give up ownership of the ref without decrementing; whoever holds the
   * returned pointer now owns it. Inverse of `fromRaw`
   * (`Arc::intoRaw` semantics).
   */
  intoRaw_2(this: Pinned<RefPtr<T_>>): T_ | null {
    return this.intoNonNull_2();
  }

  /**
   * Give up ownership of the ref without decrementing; whoever holds the
   * returned pointer now owns it. Inverse of `fromRaw`
   * (`Arc::intoRaw` semantics).
   */
  intoRaw<TClass extends { rcDeref(this_: T_ | null): void }>(this: Pinned<RefPtr<T_>>, classOfT: TClass): T_ | null {
    "use inline";
    return this.intoNonNull(classOfT);
  }

  /** `intoRaw` as a `NonNull`. */
  intoNonNull_2(this: Pinned<RefPtr<T_>>): T_ {
    return this.value;
  }

  /** `intoRaw` as a `NonNull`. */
  intoNonNull<TClass extends { rcDeref(this_: T_ | null): void }>(this: Pinned<RefPtr<T_>>, classOfT: TClass): T_ {
    "use inline";
    return this.value;
  }

  /**
   * The pointee's address without affecting the refcount (`Arc::asPtr`).
   * It carries the allocation's own provenance, so it may be threaded back
   * through APIs that eventually free it, provided a ref is held meanwhile.
   *
   * This is the only sanctioned way to mutate the pointee: `RefPtr` is a
   * shared-ownership handle, so a `&mut T` accessor would alias any other
   * live `RefPtr`/`&T` to the same allocation.
   */
  asPtr(this: Pinned<RefPtr<T_>>): T_ | null {
    return this.value;
  }

  static from<T_, ItsClass, U>(
    value: T_,
    classOfIts: ItsClass,
    fromU: (value: T_) => U,
    from2: (value: U) => Pinned<RefPtr<T_>>,
  ): Pinned<RefPtr<T_>> {
    return from2(fromU(value));
  }

  static fromGitSubprocess(value: GitSubprocess): Pinned<RefPtr<GitSubprocess>> {
    return RefPtr.from2(AliasableBox.fromGitSubprocess(value), ownDrop_4);
  }

  static fromRoute(value: Pinned<Route>): Pinned<RefPtr<Pinned<Route>>> {
    return RefPtr.from2(AliasableBox.fromRoute(value), ownDrop_5);
  }

  static fromJSMySQLConnection(value: JSMySQLConnection): Pinned<RefPtr<JSMySQLConnection>> {
    return RefPtr.from2(AliasableBox.fromJSMySQLConnection(value), ownDrop_6);
  }

  static fromJSMySQLQuery(value: JSMySQLQuery): Pinned<RefPtr<JSMySQLQuery>> {
    return RefPtr.from2(AliasableBox.fromJSMySQLQuery(value), ownDrop_7);
  }

  static from_2<U extends { drop(): void }>(value: U): Pinned<RefPtr<U>> {
    return RefPtr.from2(AliasableBox.from_2(value), ownDrop_2);
  }

  static fromPostgresSQLConnection(value: PostgresSQLConnection): Pinned<RefPtr<PostgresSQLConnection>> {
    return RefPtr.from2(AliasableBox.fromPostgresSQLConnection(value), ownDrop_8);
  }

  static fromPostgresSQLQuery(value: PostgresSQLQuery): Pinned<RefPtr<PostgresSQLQuery>> {
    return RefPtr.from2(AliasableBox.fromPostgresSQLQuery(value), ownDrop_9);
  }

  static fromProcess(value: Process): Pinned<RefPtr<Process>> {
    return RefPtr.from2(AliasableBox.fromProcess(value), ownDrop_10);
  }

  static fromServePlugins(value: ServePlugins): Pinned<RefPtr<ServePlugins>> {
    return RefPtr.from2(AliasableBox.fromServePlugins(value), ownDrop_11);
  }

  static fromStaticRoute(value: Pinned<StaticRoute>): Pinned<RefPtr<Pinned<StaticRoute>>> {
    return RefPtr.from2(AliasableBox.fromStaticRoute(value), ownDrop_13);
  }

  static fromBlob(value: Blob): Pinned<RefPtr<Blob>> {
    return RefPtr.from2(AliasableBox.fromBlob(value), ownDrop_14);
  }

  static fromStore(value: Pinned<Store>): Pinned<RefPtr<Pinned<Store>>> {
    return RefPtr.from2(AliasableBox.fromStore(value), ownDrop_15);
  }

  static from2_2<T_>(value: T_): Pinned<RefPtr<T_>> {
    "use inline";
    const ptr = aliasableBoxIntoNonNull(value);
    return new RefPtr<T_>(ptr);
  }

  static from2<T_>(value: Pinned<AliasableBox<T_>>, drop: (aliasableBox: Pinned<AliasableBox<T_>>) => void): Pinned<RefPtr<T_>> {
    "use inline";
    const ptr = value.intoNonNull(drop);
    return new RefPtr<T_>(ptr);
  }

  /** Takes another ref on the same allocation. */
  clone<TClass extends { rcRef(this_: T_ | null): void }>(this: Pinned<RefPtr<T_>>, classOfT: TClass): Pinned<RefPtr<T_>> {
    return RefPtr.initRef(this.value, classOfT);
  }

  /** Takes another ref on the same allocation. */
  clone_2(this: Pinned<RefPtr<T_>>, rcAssertValid: (this_: T_ | null) => void, rcRef: (this_: T_ | null) => void): Pinned<RefPtr<T_>> {
    "use inline";
    return RefPtr.initRef_2<T_>(this.value, rcAssertValid, rcRef);
  }
}

export class ThrownRefPtrPostgresSQLConnection {
  constructor(readonly error: Pinned<RefPtr<PostgresSQLConnection>>) {}
}

export class OfRefPtrMySQLStatement {
  static from2_2(value2: Pinned<AliasableBox<Pinned<MySQLStatement>>>): Pinned<RefPtr<Pinned<MySQLStatement>>> {
    "use inline";
    return RefPtr.from2<Pinned<MySQLStatement>>(value2, ownDrop);
  }
}

export class OfRefPtrPipelineStatementPostgresSqlStatementE {
  static from2_2(value2: Pinned<AliasableBox<Pinned<Statement>>>): Pinned<RefPtr<Pinned<Statement>>> {
    "use inline";
    return RefPtr.from2<Pinned<Statement>>(value2, ownDrop);
  }
}

export function cellRefCountedDestroy_PipelineStatementPostgresSqlStatementErrorJsd0r0ym2(this_: Pinned<Statement> | null): void {
  return destroy<Pinned<Statement>>(this_);
}

export function refPtrFromAliasableBoxFn_PipelineStatementPostgresSqlStatementErrorJsd0r0ym(
  value: Pinned<AliasableBox<Pinned<Statement>>>,
): Pinned<RefPtr<Pinned<Statement>>> {
  return RefPtr.from2(value, ownDrop);
}

export function refCountRcAssertValid_HtmlBundleRoute2(this_: Pinned<Route> | null): void {
  return rcAssertValid<Pinned<Route>, typeof OfHtmlBundleRoute>(this_, OfHtmlBundleRoute);
}

export function refCountRcRef_HtmlBundleRoute2(this_: Pinned<Route> | null): void {
  return rcRef<Pinned<Route>, typeof OfHtmlBundleRoute>(this_, OfHtmlBundleRoute);
}

export function refPtrFromAliasableBoxFn_MySQLStatement(
  value: Pinned<AliasableBox<Pinned<MySQLStatement>>>,
): Pinned<RefPtr<Pinned<MySQLStatement>>> {
  return RefPtr.from2(value, ownDrop);
}

export function cellRefCountedDestroy_MySQLStatement2(this_: Pinned<MySQLStatement> | null): void {
  return destroy<Pinned<MySQLStatement>>(this_);
}

export function refPtrDrop_WebcoreTypesStoreStore(refPtr: Pinned<RefPtr<Pinned<Store>>>): void {
  return refPtr.drop<typeof Store>(Store);
}

export function aliasableBoxFrom_HTMLBundle2(value: HTMLBundle): HTMLBundle {
  return aliasableBoxFrom<HTMLBundle>(value);
}

export function refPtrDrop_ServePlugins(refPtr: Pinned<RefPtr<ServePlugins>>): void {
  return refPtr.drop<typeof ServePlugins>(ServePlugins);
}

export function refCountRcAssertValid_RefData2(this_: RefData | null): void {
  return rcAssertValid<RefData, typeof OfRefData>(this_, OfRefData);
}

export function refCountRcRef_RefData2(this_: RefData | null): void {
  return rcRef<RefData, typeof OfRefData>(this_, OfRefData);
}

export function refPtrClone_StaticRoute(refPtr: Pinned<RefPtr<Pinned<StaticRoute>>>): Pinned<RefPtr<Pinned<StaticRoute>>> {
  return refPtr.clone(StaticRoute);
}

export function refPtrClone_HtmlBundleRoute(refPtr: Pinned<RefPtr<Pinned<Route>>>): Pinned<RefPtr<Pinned<Route>>> {
  return refPtr.clone_2(refCountRcAssertValid_HtmlBundleRoute2, refCountRcRef_HtmlBundleRoute2);
}

export function aliasableBoxFrom_H2ClientClientSessionClientSession2(value: ClientSession): ClientSession {
  return aliasableBoxFrom<ClientSession>(value);
}

export function aliasableBoxFrom_HTTPContextTrue2(value: Pinned<HTTPContext<true>>): Pinned<HTTPContext<true>> {
  return aliasableBoxFrom<Pinned<HTTPContext<true>>>(value);
}

export function aliasableBoxFrom_DeferredScriptRequest2(value: Pinned<DeferredScriptRequest>): Pinned<DeferredScriptRequest> {
  return aliasableBoxFrom<Pinned<DeferredScriptRequest>>(value);
}

export function aliasableBoxFrom_JSTranspiler2(value: JSTranspiler): JSTranspiler {
  return aliasableBoxFrom<JSTranspiler>(value);
}

export function refCountRcAssertValid_HTMLBundle2(this_: HTMLBundle | null): void {
  return rcAssertValid<HTMLBundle, typeof HTMLBundle>(this_, HTMLBundle);
}

export function refCountRcRef_HTMLBundle2(this_: HTMLBundle | null): void {
  return rcRef<HTMLBundle, typeof HTMLBundle>(this_, HTMLBundle);
}
