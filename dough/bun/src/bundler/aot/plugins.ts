"use on demand";
"use among threads";
import type { JSObject } from "../../../../bun/rust/script.ts";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, kept } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, pinned, reversePart } from "../../../rust/vec.ts";
import { bitOf } from "dough";
import {
  type LoadRequest,
  type Loaded,
  LoadedKind,
  type ModuleName,
  type Resolution,
  ResolutionKind,
  type ResolveRequest,
  loadedFromFile,
} from "../../aot/load/source-provider.ts";
import { Kind0, Log, type Msg, RANGE_NONE } from "../../ast/index.ts";
import type { Loader } from "../../ast/loader.ts";
import { Target } from "../../ast/target.ts";
import { inMemoryFilesByPath } from "./options.ts";
import {
  type BundleV2,
  type CompletionHandle,
  type FileMap,
  Load,
  type LoadOwner,
  LoadOwnerKind,
  type LoadValue,
  LoadValueKind,
  MiniImportRecord,
  Resolve,
  type ResolveOwner,
  ResolveOwnerKind,
  type ResolveValue,
  ResolveValueKind,
} from "../bundle-v2.ts";
import { DeferredBatch } from "../deferred-batch-task.ts";
import { vecPendingDeferredLoadDefault } from "../../common/answers.ts";
import { OfBuf } from "../../common/manuals.ts";
import { ThrownFailed } from "../../common/records.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { IntoIter } from "../../model/alloc/collections/btree/map.ts";
import { lendTurn } from "../../model/bundler/aot/plugins.ts";
import { FROZEN, type Frozen } from "../../model/bundler/bundle-v2/bv2-impl/api.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { Path, toNative } from "../../paths/index.ts";
import { detachLifetime } from "../../ptr/index.ts";
import { FileSystem } from "../../resolver/index.ts";
import { ShardedMapOfBytes, sharedSortUnstableBy } from "../../sema/util.ts";
import { Condition } from "../../threading/condition.ts";
import { GuardedBy, GuardedBy2 } from "../../threading/guarded.ts";

const FILE_NAMESPACE: Bytes = bytesOf("file");

class WaiterState implements Value {
  constructor(
    public hasDeferred: boolean,
    /** Of the thread that has lent the turn until it is woken. */
    public sleeper: CompletionHandle | null,
    public answer: Answer | null,
  ) {}

  become(this: Pinned<WaiterState>, other: WaiterState): void {
    this.hasDeferred = other.hasDeferred;
    this.sleeper = other.sleeper;
    this.answer = other.answer;
  }

  moved(): WaiterState {
    return new WaiterState(this.hasDeferred, this.sleeper, this.answer);
  }

  static default(): Pinned<WaiterState> {
    return WaiterState.default2();
  }

  static default2(): WaiterState {
    return new WaiterState(false, null, null);
  }
}

const enum AnswerKind {
  Load,
  Resolve,
  Drained,
}
type Answer =
  | { readonly kind: AnswerKind.Load; readonly value: LoadValue }
  | { readonly kind: AnswerKind.Resolve; readonly value: ResolveValue }
  | { readonly kind: AnswerKind.Drained };

const enum WakeReasonKind {
  Answered,
  Deferred,
}
type WakeReason = { readonly kind: WakeReasonKind.Answered; readonly value: Answer } | { readonly kind: WakeReasonKind.Deferred };

export class PluginWaiter implements Value {
  constructor(
    readonly state: Pinned<GuardedBy<Pinned<WaiterState>, never>>,
    readonly changed: Condition,
  ) {}

  static default(): PluginWaiter {
    "use inline";
    return new PluginWaiter(GuardedBy.default_2(WaiterState.default), Condition.default());
  }

  defer(): void {
    using state = this.state.lock();
    state.unsynchronizedValue.hasDeferred = true;
    this.wake(state.unsynchronizedValue);
  }

  answerLoad(value: LoadValue): void {
    this.answer({ kind: AnswerKind.Load, value });
  }

  answerResolve(value: ResolveValue): void {
    this.answer({ kind: AnswerKind.Resolve, value });
  }

  answerDrained(): void {
    this.answer({ kind: AnswerKind.Drained });
  }

  answer(answer: Answer): void {
    using state = this.state.lock();
    state.unsynchronizedValue.answer = answer;
    // Still locked: once the sleeper has the answer, `shutDown` may free the waiter.
    this.wake(state.unsynchronizedValue);
  }

  wake(state: Pinned<WaiterState>): void {
    "use inline";
    const sleeper = state.sleeper;
    state.sleeper = null;
    if (sleeper !== null) sleeper.turn.answerSent();
    this.changed.broadcast();
  }
}

function pluginWaiterWait(self: PluginWaiter): WakeReason {
  using state = self.state.lock();
  for (;;) {
    const answer = state.unsynchronizedValue.answer;
    state.unsynchronizedValue.answer = null;
    if (answer !== null) return { kind: WakeReasonKind.Answered, value: answer };
    const old = state.unsynchronizedValue.hasDeferred;
    state.unsynchronizedValue.hasDeferred = false;
    if (old) return { kind: WakeReasonKind.Deferred };
    self.changed.waitGuarded(state);
  }
}

function pluginWaiterWaitForAnswer(self: PluginWaiter): Answer {
  using state = self.state.lock();
  for (;;) {
    const answer = state.unsynchronizedValue.answer;
    state.unsynchronizedValue.answer = null;
    if (answer !== null) return answer;
    self.changed.waitGuarded(state);
  }
}

class WaiterPool implements Value {
  constructor(
    readonly all: Inline<Pinned<Vec<Gc<Ref<PluginWaiter>>>>>,
    readonly idle: Inline<Pinned<Vec<Gc<Ref<PluginWaiter>>>>>,
  ) {}

  moved(): WaiterPool {
    return new WaiterPool(this.all.moved(), this.idle.moved());
  }

  static default(): Pinned<WaiterPool> {
    return WaiterPool.default2();
  }

  static default2(): WaiterPool {
    "use inline";
    return new WaiterPool(new Vec<Gc<Ref<PluginWaiter>>>(), new Vec<Gc<Ref<PluginWaiter>>>());
  }

  acquire(this: Pinned<WaiterPool>): Gc<Ref<PluginWaiter>> {
    const waiter = this.idle.length > 0 ? this.idle.pop() : null;
    if (waiter !== null) {
      const next = pinned(WaiterState.default2());
      using made = waiter.value.state.lock();
      made.unsynchronizedValue.become(next);
      return waiter;
    }
    this.all.push(boxed(PluginWaiter.default()));
    const last = this.all.length - 1;
    if (this.all.length === 0) unreachable();
    const box = this.all.room[last];
    return box;
  }
}

class PendingLoad implements Value {
  constructor(
    readonly path: Bytes,
    readonly namespace: Bytes,
    readonly waiter: Gc<Ref<PluginWaiter>>,
  ) {}

  getName(): [Bytes, Bytes] {
    return [this.namespace, this.path];
  }
}

export class PendingDeferredLoad implements Value {
  unused: u8 = 0;

  constructor(
    readonly pending: PendingLoad,
    readonly defaultLoader: Loader,
    readonly file: Cow<Bytes, Pinned<Buf>> | null,
  ) {}
}

export class PluginRequests implements Value {
  constructor(
    readonly plugins: JSObject,
    readonly completion: CompletionHandle,
    readonly post: Inline<Pinned<GuardedBy2<BundleV2>>>,
    readonly waiters: Inline<Pinned<GuardedBy<Pinned<WaiterPool>, WaiterPool>>>,
    readonly deferred: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<PendingDeferredLoad>>>, Vec<Pinned<PendingDeferredLoad>>>>>,
    readonly drainWaiter: Gc<Ref<PluginWaiter>>,
    readonly writtenKeys: Inline<Pinned<HashMap<Pinned<Buf>, Bytes, typeof OfBuf>>>,
    readonly specifiersMatched: ShardedMapOfBytes<boolean>,
    readonly filesMatched: ShardedMapOfBytes<boolean>,
  ) {}

  static new(bundle: BundleV2): PluginRequests {
    const workingDirectory = FileSystem.get().topLevelDir();
    const fileMap = bundle.fileMap;
    const all: Lasting<Pinned<FileMap>[]> = fileMap !== null ? [fileMap] : [];
    const plugins = bundle.plugins!;
    const completion = bundle.completion!;
    const x = GuardedBy2.new(bundle);
    const x2 = GuardedBy.default<Pinned<WaiterPool>, WaiterPool>(WaiterPool.default);
    const x3 = GuardedBy.default_2<Pinned<Vec<Pinned<PendingDeferredLoad>>>, Vec<Pinned<PendingDeferredLoad>>>(
      vecPendingDeferredLoadDefault,
    );
    const drainWaiter = boxed(PluginWaiter.default());
    const map = pinned(HashMap.default2<Pinned<Buf>, Bytes, typeof OfBuf>(OfBuf));
    for (const part of all) {
      const self = pinned(inMemoryFilesByPath(part, workingDirectory));
      const bufs = self.keys.all();
      const vec = pinned(new Vec<Pinned<Buf>>());
      for (const part of bufs) {
        for (const item of part.all()) vec.push(item);
      }
      reversePart(vec.room, 0, vec.length);
      const bytess = self.values.all();
      const all2 = pinned(new Vec<[Bytes, Bytes]>());
      for (const part of bytess) {
        for (const item of part.all()) all2.push(item);
      }
      reversePart(all2.room, 0, all2.length);
      const iterator: Pinned<IntoIter<Pinned<Buf>, [Bytes, Bytes]>> = new IntoIter<Pinned<Buf>, [Bytes, Bytes]>(vec.moved(), all2.moved());
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const k = next[0];
        const v = kept(next[1][0]);
        map.insert(k, v);
      }
    }
    return new PluginRequests(
      plugins,
      completion,
      /* post */ x.moved(),
      /* waiters */ x2.moved(),
      /* deferred */ x3.moved(),
      drainWaiter,
      /* writtenKeys */ map.moved(),
      /* specifiersMatched */ new ShardedMapOfBytes<boolean>(),
      /* filesMatched */ new ShardedMapOfBytes<boolean>(),
    );
  }

  resolve(this: Pinned<PluginRequests>, request: ResolveRequest, log: Log): Resolution {
    if (!this.hasResolvePlugin(request.specifier)) return { kind: ResolutionKind.NotHandled };
    const toldPath = this.toldPath(request.importer);
    const sourceFile = detachLifetime(cowDeref_U8s(toldPath));
    const specifier = detachLifetime(request.specifier);
    const record = pinned(
      new MiniImportRecord(
        request.kind,
        sourceFile,
        FILE_NAMESPACE,
        specifier,
        /* importerSourceIndex */ 0xffffffff,
        /* importRecordIndex */ 0,
        RANGE_NONE,
        Target.Bun,
        /* loader */ null,
      ),
    );
    const made = this.waiters.lock();
    let pluginWaiter: Gc<Ref<PluginWaiter>>;
    try {
      pluginWaiter = made.unsynchronizedValue.acquire();
    } finally {
      made.drop();
    }
    const waiter = pluginWaiter;
    this.withBundle(bundle => {
      const resolve = Resolve.init(bundle, record);
      resolve.owner = { kind: ResolveOwnerKind.Waiter, value: waiter } as ResolveOwner;
      Resolve.dispatch(resolve, bundle);
    });
    const answer = this.waitForAnswer(waiter.value);
    {
      using made = this.waiters.lock();
      made.unsynchronizedValue.idle.push(waiter);
    }
    if (answer.kind === AnswerKind.Resolve) return resolutionFromValue(answer.value, log);
    unreachable();
  }

  hasResolvePlugin(this: Pinned<PluginRequests>, specifier: Bytes): boolean {
    const isMatched = this.specifiersMatched.get(specifier);
    if (isMatched !== null) return isMatched;
    const path = pinned(Path.initWithNamespace(specifier, FILE_NAMESPACE));
    const it = this.getPlugins();
    const made = FROZEN.lock();
    let frozen: Pinned<Frozen> | null;
    try {
      frozen = made.unsynchronizedValue.all().find(item => item.of === it) ?? null;
    } finally {
      made.drop();
    }
    const isMatched2 = frozen === null || frozen.hasMatch(path, false);
    return this.specifiersMatched.insert(specifier, isMatched2);
  }

  toldPath(this: Pinned<PluginRequests>, module: ModuleName): Cow<Bytes, Pinned<Buf>> {
    if (!isSame(module.namespace, FILE_NAMESPACE)) return { kind: CowKind.Borrowed, value: module.path };
    const key = this.writtenKeys.lookUpBytes(module.path);
    if (key !== undefined) {
      return { kind: CowKind.Borrowed, value: key };
    }
    // The compiler writes `C:/a/b.ts`. A filter may be written for `C:\a\b.ts`.
    return toNative(module.path);
  }

  hasLoadPlugin(this: Pinned<PluginRequests>, module: ModuleName): boolean {
    const toldPath = this.toldPath(module);
    const path = pinned(Path.initWithNamespace(cowDeref_U8s(toldPath), module.namespace));
    if (!isSame(module.namespace, FILE_NAMESPACE)) {
      const it = this.getPlugins();
      const made = FROZEN.lock();
      let frozen: Pinned<Frozen> | null;
      try {
        frozen = made.unsynchronizedValue.all().find(item => item.of === it) ?? null;
      } finally {
        made.drop();
      }
      return frozen === null || frozen.hasMatch(path, true);
    }
    const isMatched = this.filesMatched.get(module.path);
    if (isMatched !== null) return isMatched;
    const it = this.getPlugins();
    const made = FROZEN.lock();
    let frozen: Pinned<Frozen> | null;
    try {
      frozen = made.unsynchronizedValue.all().find(item => item.of === it) ?? null;
    } finally {
      made.drop();
    }
    const isMatched2 = frozen === null || frozen.hasMatch(path, true);
    return this.filesMatched.insert(module.path, isMatched2);
  }

  load(this: Pinned<PluginRequests>, request: LoadRequest, log: Log): Loaded {
    if (!this.hasLoadPlugin(request.module)) return loadedFromFile(request.readFile(), request.defaultLoader);
    const pending = this.postLoad(request);
    const waiter = pending.waiter.value;
    const turn = lendTurn(waiter, this.completion, pluginWaiterWait);
    if (turn.kind === WakeReasonKind.Answered) {
      const answer = turn.value;
      this.releaseLoad(pending);
      return loadedFromValue(loadValue(answer), request.readFile, request.defaultLoader, log);
    }
    const file = request.readFile();
    {
      using made = this.deferred.lock();
      made.unsynchronizedValue.push(new PendingDeferredLoad(pending, request.defaultLoader, file));
    }
    return { kind: LoadedKind.Deferred };
  }

  finishDeferredLoads(this: Pinned<PluginRequests>, log: Log): Vec<[Pinned<Buf>, Pinned<Buf>, Loaded | ThrownFailed]> {
    const made = this.deferred.lock();
    let deferred: Pinned<Vec<Pinned<PendingDeferredLoad>>>;
    try {
      deferred = pinned(made.unsynchronizedValue.taken());
    } finally {
      made.drop();
    }
    if (deferred.length === 0) return new Vec<[Pinned<Buf>, Pinned<Buf>, Loaded | ThrownFailed]>();
    this.drainDeferPromises();
    sharedSortUnstableBy(deferred.all(), (left, right) => {
      const name = left.pending.getName();
      const rightName = right.pending.getName();
      return orderOfBytes(name[0], rightName[0]) || orderOfBytes(name[1], rightName[1]);
    });
    const all = deferred.all();
    const vec = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>, Loaded | ThrownFailed]>());
    vec.reserve(all.length);
    for (const item of all) vec.push(this.finishDeferredLoad(item, log));
    return vec.moved();
  }

  shutDown(this: Pinned<PluginRequests>): void {
    "use inline";
    const scratch = Log.init();
    pinned(this.finishDeferredLoads(scratch));
  }

  getPlugins(this: Pinned<PluginRequests>): JSObject {
    return this.plugins;
  }

  withBundle(this: Pinned<PluginRequests>, work: (a: BundleV2) => void): void {
    "use inline";
    using bundle = this.post.lock();
    work(bundle.unsynchronizedValue);
  }

  waitForAnswer(this: Pinned<PluginRequests>, waiter: PluginWaiter): Answer {
    return lendTurn<Answer>(waiter, this.completion, pluginWaiterWaitForAnswer);
  }

  postLoad(this: Pinned<PluginRequests>, request: LoadRequest): PendingLoad {
    const made = this.waiters.lock();
    let waiter: Gc<Ref<PluginWaiter>>;
    try {
      waiter = made.unsynchronizedValue.acquire();
    } finally {
      made.drop();
    }
    const toldPath = this.toldPath(request.module);
    const buf: Pinned<Buf> = toldPath.kind === CowKind.Borrowed ? Buf.of(toldPath.value) : toldPath.value;
    const owner: LoadOwner = {
      kind: LoadOwnerKind.Waiter,
      waiter,
      path: buf.bytes(),
      namespace: kept(request.module.namespace),
    };
    this.withBundle(bundle => {
      Load.dispatch(Load.init(bundle, owner), bundle);
      return;
    });
    return new PendingLoad(kept(request.module.path), kept(request.module.namespace), waiter);
  }

  releaseLoad(this: Pinned<PluginRequests>, pending: PendingLoad): [Pinned<Buf>, Pinned<Buf>] {
    {
      using made = this.waiters.lock();
      made.unsynchronizedValue.idle.push(pending.waiter);
    }
    return [Buf.of(pending.namespace), Buf.of(pending.path)];
  }

  drainDeferPromises(this: Pinned<PluginRequests>): void {
    const box = this.drainWaiter;
    this.withBundle(bundle => {
      bundle.drainDeferTask.waiter = box;
      DeferredBatch.schedule(bundle);
    });
    if (pluginWaiterWaitForAnswer(this.drainWaiter.value).kind === AnswerKind.Drained) return;
    unreachable();
  }

  finishDeferredLoad(
    this: Pinned<PluginRequests>,
    entry: Pinned<PendingDeferredLoad>,
    log: Log,
  ): [Pinned<Buf>, Pinned<Buf>, Loaded | ThrownFailed] {
    const { pending, defaultLoader, file } = entry;
    const value = loadValue(this.waitForAnswer(pending.waiter.value));
    const [namespace, path]: [Pinned<Buf>, Pinned<Buf>] = this.releaseLoad(pending);
    const loaded = caught(() => loadedFromValue(value, () => file, defaultLoader, log), ThrownFailed);
    return [namespace, path, loaded];
  }
}

function loadValue(answer: Answer): LoadValue {
  "use inline";
  if (answer.kind === AnswerKind.Load) return answer.value;
  unreachable();
}

function resolutionFromValue(value: ResolveValue, log: Log): Resolution {
  switch (value.kind) {
    case ResolveValueKind.NoMatch:
      return { kind: ResolutionKind.NotHandled };
    case ResolveValueKind.Success: {
      const success = value.value;
      if (success.external) return { kind: ResolutionKind.External, specifier: pinned(Buf.of(success.path)) };
      const success2 = value.value;
      return {
        kind: ResolutionKind.Module,
        namespace: success2.namespace.length === 0 ? pinned(Buf.of(FILE_NAMESPACE)) : pinned(Buf.of(success2.namespace)),
        path: pinned(Buf.of(success2.path)),
      };
    }
    case ResolveValueKind.Err: {
      const message = value.value;
      recordMessage(message, log);
      return { kind: ResolutionKind.NotHandled };
    }
    case ResolveValueKind.Pending:
      unreachable();
  }
}

function loadedFromValue(value: LoadValue, readFile: () => Cow<Bytes, Pinned<Buf>> | null, defaultLoader: Loader, log: Log): Loaded {
  switch (value.kind) {
    case LoadValueKind.Success: {
      const success = value.value;
      return {
        kind: LoadedKind.Source,
        contents: { kind: CowKind.Owned, value: pinned(Buf.of(success.sourceCode)) },
        loader: success.loader,
        isFromPlugin: true,
      };
    }
    case LoadValueKind.NoMatch:
      return loadedFromFile(readFile(), defaultLoader);
    case LoadValueKind.Err: {
      const message = value.value;
      recordMessage(message, log);
      return loadedFromFile(readFile(), defaultLoader);
    }
    case LoadValueKind.Pending:
      unreachable();
  }
}

function recordMessage(message: Msg, log: Log): void {
  const kind = message.kind;
  log.msgs.push(message);
  log.errors = (log.errors + bitOf(kind === Kind0.Err)) >>> 0;
  log.warnings = (log.warnings + bitOf(kind === Kind0.Warn)) >>> 0;
  if (kind === Kind0.Err) throw new ThrownFailed(true);
}
