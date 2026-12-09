"use on demand";
import { type Bytes, kept } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, orderOf } from "../../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { saturatingAddU32 } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type Aim, Ptr, aim, aimed, boxed } from "../../../rust/pointers.ts";
import { callInternal } from "../../../rust/script.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, int, letters, u64, wrapU64 } from "dough";
import { JestRunner, currentFilePrint } from "../../ahead.ts";
import { ThrownJsError, take } from "../../bun-core/global.ts";
import { Destination, printTintedTo } from "../../bun-core/output.ts";
import { CoreString } from "../../bun-core/string/index.ts";
import { TIMESPEC_EPOCH, Timespec, defaultPrngInit } from "../../bun-core/util.ts";
import type { CallbackOrOptions, DescriptionOrCallback } from "../../codegen/generated-bindgen-bun-runtime.ts";
import { CONTEXT_ID_NONE, type ContextId, taskFromBoxed_RunTestsTask } from "../../event-loop/concurrent-task.ts";
import { OwnedTimer, State, Tag } from "../../event-loop/event-loop-timer.ts";
import { JS_LOCAL_UNDEFINED, jsLocalAsClassRef } from "../../jsc/bindgen.ts";
import { eventLoopRunCallbackWithResultAndForcefullyDrainMicrotasks } from "../../jsc/event-loop.ts";
import type { JsException, WrapperGuard } from "../../jsc/index.ts";
import { CreateJSFunctionOptions, jsFunctionCreate } from "../../jsc/jsfunction.ts";
import {
  globalRefFrom,
  jsGlobalObjectHandleRejectedPromises,
  jsGlobalObjectHasException,
  jsGlobalObjectHasPendingTerminationException,
  jsGlobalObjectTakeException,
  jsGlobalObjectThrow,
  jsGlobalObjectTryTakeException,
} from "../../jsc/jsglobal-object.ts";
import {
  Status,
  jsPromiseCreate,
  jsPromiseResolve,
  jsPromiseResult,
  jsPromiseSetHandled,
  jsPromiseStatus,
  jsPromiseToJs,
} from "../../jsc/jspromise.ts";
import {
  jsValueAsClassRef,
  jsValueGetLength,
  jsValueIsCallable,
  jsValueIsEmptyOrUndefinedOrNull,
  jsValueIsObject,
  jsValueWithoutAsyncContext,
} from "../../jsc/jsvalue.ts";
import { Strong, strongCellFrom } from "../../jsc/strong.ts";
import { type VirtualMachine, isBunTest } from "../../jsc/virtual-machine.ts";
import { VecDeque, vecDequeDefault_RefDataValue, vecDequePopFront } from "../../model/alloc/collections/vec-deque.ts";
import { Link, Rc, RcWeakBunTest } from "../../model/alloc/rcs/rc.ts";
import { flush } from "../../model/core/output.ts";
import { bunRemoveTimer } from "../../model/event-loop.ts";
import {
  Bun__BunTest__hook,
  Bun__TestScope__Describe2__bunTestCatch,
  Bun__TestScope__Describe2__bunTestThen,
} from "../../model/jsc/bindgen/made.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import { JSVALUE_UNDEFINED, JSVALUE_ZERO, JSValue } from "../../model/jsc/js-value.ts";
import { virtualMachineGet, virtualMachineTimerInsert, virtualMachineUncaughtException } from "../../model/jsc/virtual-machine.ts";
import type { ZigException } from "../../model/jsc/zig-exception.ts";
import { modelOutsideStringGiven, unitTaken } from "../../model/outside.ts";
import { recordLogMessage } from "../../model/runtime/cli/test-command.ts";
import { virtualMachineRunErrorHandler, virtualMachineWorkerRef } from "../../model/runtime/test-runner.ts";
import { guard as scopeguardGuard } from "../../model/scopeguard.ts";
import { basename } from "../../paths/index.ts";
import {
  type BackRef2,
  RefPtr,
  cellWithTaken,
  cellWithTaken4,
  cellWithTaken5,
  cellWithTaken_VecRefPtrRefDataOptionRefPtrRefDataFn,
  cellWithTaken_VecRefPtrRefDataUnitFn,
  rcDeref,
  refCountInit,
  refCountRcAssertValid_RefData2,
  refCountRcRef_RefData2,
} from "../../ptr/index.ts";
import { type CommandLineReporter, TestFailure } from "../cli/test-command.ts";
import { runtimeState } from "../jsc-hooks.ts";
import { Collection } from "./collection.ts";
import { dumpDescribe, dumpOrder } from "./debug.ts";
import { DoneCallback } from "./done-callback.ts";
import { Execution, type ExecutionSequence, ToFailureOfExecutionSequence, ToOnStackOfExecution } from "./execution.ts";
import { Unclaimed } from "./expect-deferred.ts";
import type { File } from "./jest.ts";
import { ALL_ORDER_RESULT_EMPTY, Config, Order } from "./order.ts";
import { CallbackMode, FunctionKind, InheritedOptions, ParseArgumentsCfg, type ScopeFunctions, parseArguments } from "./scope-functions.ts";
import { Deferred, suiteHook } from "./test-context.ts";
import { Around } from "./test-context-around.ts";
import { type ContextParameter, onceCellContextParameterDefault } from "./test-context-parameter.ts";
import { AppendVec } from "../../sema/util/memory.ts";
import { hash } from "../../wyhash/index.ts";

/**
 * Tags accepted by `generic_hook`. Superset of `DescribeScope.HookTag`
 * (adds `OnTestFinished`).
 */
export const enum GenericHookTag {
  BeforeAll,
  BeforeEach,
  AfterEach,
  AfterAll,
  AroundEach,
  AroundAll,
  OnTestFinished,
  OnTestFailed,
}

/** Indexed by discriminant. */
const TAGS: Lasting<GenericHookTag[]> = [
  GenericHookTag.BeforeAll,
  GenericHookTag.BeforeEach,
  GenericHookTag.AfterEach,
  GenericHookTag.AfterAll,
  GenericHookTag.AroundEach,
  GenericHookTag.AroundAll,
  GenericHookTag.OnTestFinished,
  GenericHookTag.OnTestFailed,
];

const TAGS_AT_HAND: Inline<Lasting<GenericHookTag[]>, 8> = TAGS.slice();

export class ToIsReportingUncaughtOfBunTest extends Ptr<boolean> {
  constructor(private readonly it: BunTest) {
    super();
  }

  get(): boolean {
    return this.it.isReportingUncaught;
  }

  set(x: boolean): void {
    this.it.isReportingUncaught = x;
  }
}

class ToRefCountOfRefData extends Ptr<u32> {
  constructor(private readonly it: RefData) {
    super();
  }

  get(): u32 {
    return this.it.refCount;
  }

  set(x: u32): void {
    this.it.refCount = x;
  }
}

class ToUnhandledFailureOfBunTest extends Ptr<Pinned<TestFailure> | null> {
  constructor(private readonly it: BunTest) {
    super();
  }

  get(): Pinned<TestFailure> | null {
    return this.it.unhandledFailure;
  }

  set(x: Pinned<TestFailure> | null): void {
    this.it.unhandledFailure = x;
  }
}

export function equalsCalling(calling: Calling, calling2: Calling): boolean {
  switch (calling.kind) {
    case CallingKind.Jest:
      return calling2.kind === CallingKind.Jest && calling.done === calling2.done;
    case CallingKind.Vitest:
      return calling2.kind === CallingKind.Vitest && calling.context === calling2.context;
  }
}

export function equalsRefDataValue(refDataValue: RefDataValue, refDataValue2: RefDataValue): boolean {
  switch (refDataValue.kind) {
    case RefDataValueKind.Start:
      return refDataValue2.kind === RefDataValueKind.Start;
    case RefDataValueKind.Collection:
      return refDataValue2.kind === RefDataValueKind.Collection && refDataValue.activeScope === refDataValue2.activeScope;
    case RefDataValueKind.Execution:
      return (
        refDataValue2.kind === RefDataValueKind.Execution &&
        refDataValue.groupIndex === refDataValue2.groupIndex &&
        (refDataValue.entryData === null || refDataValue2.entryData === null
          ? refDataValue.entryData === null && refDataValue2.entryData === null
          : refDataValue.entryData.equals(refDataValue2.entryData))
      );
    case RefDataValueKind.Done:
      return refDataValue2.kind === RefDataValueKind.Done;
  }
}

/**
 * `Strong.create` requires a `&JSGlobalObject`; recover it from the
 * per-thread VM so `ExecutionEntry.create` (which has no global in scope)
 * can box callbacks.
 */
function strongCreate(value: JSValue): Pinned<Strong> {
  "use inline";
  virtualMachineGet();
  return Strong.create(value);
}

export function bunTestCloneActiveStrong(): Pinned<Rc<BunTest, BunTest>> | null {
  "use inline";
  const testRunner = JestRunner();
  if (testRunner === null) return null;
  return testRunner.bunTestRoot.cloneActiveFile();
}

export const enum SignatureKind {
  ScopeFunctions,
  Str,
}
export type Signature =
  | { readonly kind: SignatureKind.ScopeFunctions; readonly value: ScopeFunctions }
  | { readonly kind: SignatureKind.Str; readonly value: Bytes };

export function signatureFmt(self: Signature, f: Formatter): true | null {
  if (self.kind === SignatureKind.ScopeFunctions) {
    f.add(displayed(self.value));
    return true;
  }
  f.add(asUtf8(self.value));
  return true;
}

/**
 * Only requires the runner: hooks are legal in preload scripts (they attach
 * to the root), so the preload check lives in `clone_active_strong`.
 */
function getTestRoot(signature: Signature): Pinned<BunTestRoot> {
  const runner = JestRunner();
  if (runner === null) {
    if (isBunTest[0]) {
      const place = virtualMachineWorkerRef(bunVm()) !== null ? "Worker" : "macro";
      throw new ThrownJsError(jsGlobalObjectThrow(`Cannot use ${formatted(f => signatureFmt(signature, f))} in a ${place}.`));
    }
    throw new ThrownJsError(
      jsGlobalObjectThrow(
        `Cannot use ${formatted(f => signatureFmt(signature, f))} outside of the test runner. Run "bun test" to run tests.`,
      ),
    );
  }
  return runner.bunTestRoot;
}

export function jsFnsCloneActiveStrong(signature: Signature): Pinned<Rc<BunTest, BunTest>> {
  const bunTestRoot = getTestRoot(signature);
  const virtualmachine = bunVm();
  if (virtualmachine.isInPreload) {
    throw new ThrownJsError(jsGlobalObjectThrow(`Cannot use ${formatted(f => signatureFmt(signature, f))} during preload.`));
  }
  const bunTest = bunTestRoot.cloneActiveFile();
  if (bunTest === null) {
    throw new ThrownJsError(jsGlobalObjectThrow(`Cannot use ${formatted(f => signatureFmt(signature, f))} outside of a test file.`));
  }
  return bunTest;
}

export function FromFrom(genericHookTag: GenericHookTag): string {
  switch (genericHookTag) {
    case GenericHookTag.BeforeAll:
      return "beforeAll";
    case GenericHookTag.BeforeEach:
      return "beforeEach";
    case GenericHookTag.AfterEach:
      return "afterEach";
    case GenericHookTag.AfterAll:
      return "afterAll";
    case GenericHookTag.AroundEach:
      return "aroundEach";
    case GenericHookTag.AroundAll:
      return "aroundAll";
    case GenericHookTag.OnTestFinished:
      return "onTestFinished";
    default:
      return "onTestFailed";
  }
}

function genericHookTagAsHookTag(self: GenericHookTag): HookTag | null {
  switch (self) {
    case GenericHookTag.BeforeAll:
      return HookTag.BeforeAll;
    case GenericHookTag.BeforeEach:
      return HookTag.BeforeEach;
    case GenericHookTag.AfterEach:
      return HookTag.AfterEach;
    case GenericHookTag.AfterAll:
      return HookTag.AfterAll;
    case GenericHookTag.AroundEach:
      return HookTag.AroundEach;
    case GenericHookTag.AroundAll:
      return HookTag.AroundAll;
    default:
      return null;
  }
}

/** Per-variant signature string: the tag name plus `"()"`. */
function genericHookTagSig(self: GenericHookTag): Bytes {
  switch (self) {
    case GenericHookTag.BeforeAll:
      return letters("beforeAll()");
    case GenericHookTag.BeforeEach:
      return letters("beforeEach()");
    case GenericHookTag.AfterEach:
      return letters("afterEach()");
    case GenericHookTag.AfterAll:
      return letters("afterAll()");
    case GenericHookTag.AroundEach:
      return letters("aroundEach()");
    case GenericHookTag.AroundAll:
      return letters("aroundAll()");
    case GenericHookTag.OnTestFinished:
      return letters("onTestFinished()");
    default:
      return letters("onTestFailed()");
  }
}

function genericHookTagDeferred(self: GenericHookTag): Deferred | null {
  "use inline";
  if (self === GenericHookTag.OnTestFinished) return Deferred.OnTestFinished;
  if (self === GenericHookTag.OnTestFailed) return Deferred.OnTestFailed;
  return null;
}

function genericHookTagAround(self: GenericHookTag): Around | null {
  "use inline";
  if (self === GenericHookTag.AroundEach) return Around.Each;
  if (self === GenericHookTag.AroundAll) return Around.All;
  return null;
}

function genericHookImpl(
  tag: GenericHookTag,
  flavor: Flavor,
  thisValue: JSValue,
  first: DescriptionOrCallback,
  second: CallbackOrOptions,
  third: CallbackOrOptions,
): void {
  // Run the body in a closure so every error exit funnels through the
  // log below before the group guard closes.
  let result: true | ThrownJsError;
  try {
    const f = (): void => {
      const tagName = FromFrom(tag);
      const sigBytes = genericHookTagSig(tag);
      const args = parseArguments(
        [first, JS_LOCAL_UNDEFINED],
        second,
        third,
        { kind: SignatureKind.Str, value: sigBytes },
        new ParseArgumentsCfg(
          CallbackMode.Require,
          flavor === Flavor.Jest ? FunctionKind.Hook : FunctionKind.VitestHook,
          InheritedOptions.default(),
        ),
      );
      // An around hook's parameters are the same in every flavor.
      const callback = args.callback;
      const calling: Calling =
        genericHookTagAround(tag) !== null
          ? { kind: CallingKind.Vitest, context: true }
          : flavor === Flavor.Vitest
            ? { kind: CallingKind.Vitest, context: true }
            : flavor === Flavor.Jest && callback !== null
              ? { kind: CallingKind.Jest, done: jsValueGetLength(jsValueWithoutAsyncContext(callback)) > 0n }
              : callingDefault();
      // An extended `test` binds its `beforeAll` / `afterAll` / `aroundAll` with its `TestFixtures` as `this`.
      let fixtures: JSValue | null = null;
      const argsCallback = args.callback;
      if (
        (flavor === Flavor.Vitest && (tag === GenericHookTag.BeforeAll || tag === GenericHookTag.AfterAll) && argsCallback !== null) ||
        (tag === GenericHookTag.AroundAll && argsCallback !== null)
      ) {
        fixtures = thisValue.isTestFixtures() ? thisValue : null;
        const contextIndex = bitOf(genericHookTagAround(tag) !== null);
        args.callback = suiteHook(tagName, argsCallback, contextIndex, fixtures !== null);
      }
      const bunTestRoot = getTestRoot({ kind: SignatureKind.Str, value: sigBytes });
      const tagAround = genericHookTagAround(tag);
      const cfg: Pinned<ExecutionEntryCfg> = new ExecutionEntryCfg(
        args.options.timeout,
        calling,
        tagAround !== null ? [tagAround, AroundPhase.SetUp] : null,
        fixtures,
        /* retryCount */ 0,
        /* repeatCount */ 0,
      );
      let kept: Pinned<Rc<BunTest, BunTest>> | null | null = null;
      try {
        const bunTest = bunTestRoot.cloneActiveFileUnlessInPreload(bunVm());
        kept = bunTest;
        if (bunTest === null) {
          if (genericHookTagDeferred(tag) !== null) {
            throw new ThrownJsError(jsGlobalObjectThrow(`Cannot call ${tagName}() in preload. It can only be called inside a test.`));
          }
          const preload = bunTestRoot.getPreload();
          preload.it.value.value.scope.appendHook(
            preload.it.value.value.entries,
            genericHookTagAsHookTag(tag)!,
            args.callback,
            cfg,
            BaseScopeCfg.default(),
            AddedInPhase.Preload,
          );
          return;
        }
        switch (bunTest.it.value.phase) {
          case Phase.Collection:
            if (genericHookTagDeferred(tag) !== null) {
              throw new ThrownJsError(
                jsGlobalObjectThrow(`Cannot call ${tagName}() outside of a test. It can only be called inside a test.`),
              );
            }
            if (fixtures !== null) bunTest.it.value.expectFileScopedFixtures();
            bunTest.it.value
              .activeScope()
              .appendHook(
                bunTest.it.value.entries,
                genericHookTagAsHookTag(tag)!,
                args.callback,
                cfg,
                BaseScopeCfg.default(),
                AddedInPhase.Collection,
              );
            return;
          case Phase.Execution: {
            // Vitest takes a file's hooks when it has collected the file, so one registered by a running test never runs.
            if (flavor === Flavor.Vitest && genericHookTagDeferred(tag) === null) return;
            const active = bunTest.it.value.getCurrentStateData();
            const currentAndValidExecutionSequence = bunTest.it.value.execution.getCurrentAndValidExecutionSequence(active);
            if (currentAndValidExecutionSequence === null) {
              throw new ThrownJsError(
                genericHookTagDeferred(tag) !== null && flavor === Flavor.Vitest
                  ? jsGlobalObjectThrow(
                      `Cannot call ${tagName}() inside a concurrent test. Use the one from the test context: test(name, ({ ${tagName} }) => {})`,
                    )
                  : tag === GenericHookTag.OnTestFinished
                    ? jsGlobalObjectThrow(
                        `Cannot call ${tagName}() here. It cannot be called inside a concurrent test. Use test.serial or remove test.concurrent.`,
                      )
                    : jsGlobalObjectThrow(
                        `Cannot call ${tagName}() here. It cannot be called inside a concurrent test. Call it inside describe() instead.`,
                      ),
              );
            }
            const sequenceRef = currentAndValidExecutionSequence[0];
            const when = genericHookTagDeferred(tag);
            const callback = args.callback;
            if (flavor === Flavor.Vitest && when !== null && callback !== null) {
              if (!(active.kind === RefDataValueKind.Execution && active.entryData !== null)) return;
              const groupIndex = active.groupIndex;
              const entryData = active.entryData;
              if (sequenceRef.testEntry === null) {
                throw new ThrownJsError(jsGlobalObjectThrow(`Cannot call ${tagName}() here. It can only be called inside a test.`));
              }
              sequenceRef.withContext(bunTest, groupIndex, entryData.sequenceIndex);
              sequenceRef.defer(bunTest.it.value, when, callback, cfg.timeout);
              return;
            }
            let appendPoint: SequenceEntryId;
            if (tag === GenericHookTag.AfterAll || tag === GenericHookTag.AfterEach) {
              const activeEntry = sequenceRef.activeEntry;
              let next: SequenceEntryId | null = activeEntry;
              const next2 = (): [SequenceEntryId, Pinned<SequenceEntry>] | null => {
                const id = next;
                if (id === null) return null;
                const sequenceEntry = bunTest.it.value.sequenceEntry(id);
                next = sequenceEntry.next;
                return [id, sequenceEntry];
              };
              let test: u32 | null = null;
              for (let item = next2(); item !== null; item = next2()) {
                const item2 = item[0];
                if (sequenceRef.testEntry === item2) {
                  test = item2;
                  break;
                }
              }
              const appendPoint2 = test ?? activeEntry;
              if (appendPoint2 === null) {
                throw new ThrownJsError(jsGlobalObjectThrow(`Cannot call ${tagName}() here. Call it inside describe() instead.`));
              }
              appendPoint = appendPoint2;
            } else if (tag === GenericHookTag.OnTestFinished) {
              // Find the last entry in the sequence
              let next: SequenceEntryId | null = sequenceRef.activeEntry;
              const next2 = (): [SequenceEntryId, Pinned<SequenceEntry>] | null => {
                const id = next;
                if (id === null) return null;
                const sequenceEntry = bunTest.it.value.sequenceEntry(id);
                next = sequenceEntry.next;
                return [id, sequenceEntry];
              };
              let sum: [u32, Pinned<SequenceEntry>] | null = null;
              for (let item = next2(); item !== null; item = next2()) sum = item;
              if (sum === null) {
                throw new ThrownJsError(jsGlobalObjectThrow(`Cannot call ${tagName}() here. Call it inside a test instead.`));
              }
              const lastEntry = sum[0];
              appendPoint = lastEntry;
            } else {
              throw new ThrownJsError(jsGlobalObjectThrow(`Cannot call ${tagName}() inside a test. Call it inside describe() instead.`));
            }
            const newItem = bunTest.it.value.createSequenceEntry(args.callback, cfg, AddedInPhase.Execution);
            bunTest.it.value.linkAfter(appendPoint, newItem);
            return;
          }
          default:
            throw new ThrownJsError(jsGlobalObjectThrow(`Cannot call ${tagName}() after the test run has completed`));
        }
      } finally {
        if (kept !== null) {
          if (kept !== null) kept.drop();
        }
      }
    };
    f();
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    result = e;
  }
  if (result instanceof ThrownJsError) {
  }
  if (result instanceof ThrownJsError) throw result;
}

/** Every hook is `hook()` with its first argument bound. A separate native function per hook added 42 KB. */
export function createHook(tag: GenericHookTag, flavor: Flavor, thisValue: JSValue): JSValue {
  const name = FromFrom(tag);
  const nameString = CoreString.staticString(name);
  const hook = jsFunctionCreate(name, Bun__BunTest__hook, 1, CreateJSFunctionOptions.default()).withBind(thisValue, nameString, 1, [
    JSValue.jsNumberFromInt32(tag * 2 + flavor),
  ]);
  unitTaken(callInternal("Bun__JSBoundFunction__setName", [hook.given(), modelOutsideStringGiven(nameString)]));
  return hook;
}

export function jsFnsHook(
  thisValue: JSValue,
  hook: u8,
  first: DescriptionOrCallback,
  second: CallbackOrOptions,
  third: CallbackOrOptions,
): void {
  "use inline";
  const flavor = hook % 2 === 0 ? Flavor.Jest : Flavor.Vitest;
  genericHookImpl(TAGS_AT_HAND[Math.trunc(hook / 2)], flavor, thisValue, first, second, third);
}

export class BunTestRoot implements Value {
  constructor(
    public activeFile: Pinned<Rc<BunTest, BunTest>> | null,
    public preload: Pinned<Rc<Preload, Gc<Ref<Preload>>>> | null,
    /** One per awaited promise; its reactions look it up by address. */
    readonly pendingThenRefs: Inline<Pinned<Vec<Pinned<RefPtr<RefData>>>>>,
    /**
     * Monotonic per-`enterFile` counter. Exposed to JS so per-file module
     * state (node:test root) resets on `--rerun-each` where `Bun.main` is
     * unchanged across iterations.
     */
    public fileGeneration: u32,
  ) {}

  moved(): BunTestRoot {
    return new BunTestRoot(this.activeFile, this.preload, this.pendingThenRefs.moved(), this.fileGeneration);
  }

  static init(): Pinned<BunTestRoot> {
    "use inline";
    return new BunTestRoot(
      /* activeFile */ null,
      /* preload */ null,
      /* pendingThenRefs */ new Vec<Pinned<RefPtr<RefData>>>(),
      /* fileGeneration */ 0,
    );
  }

  getPreload(this: Pinned<BunTestRoot>): Pinned<Rc<Preload, Gc<Ref<Preload>>>> {
    const old = this.preload;
    this.preload = null as Pinned<Rc<Preload, Gc<Ref<Preload>>>> | null;
    let value = old;
    if (value === null) value = Preload.create();
    const result = Rc.another(value.it);
    this.preload = value;
    return result;
  }

  /**
   * Drop preload-level hooks registered in the previous global. The next
   * file's `loadPreloads()` re-registers them against the fresh global.
   */
  resetPreloadForTestIsolation(this: Pinned<BunTestRoot>): void {
    this.preload = null;
  }

  markTimedOut(this: Pinned<BunTestRoot>, groupIndex: usize, timedOut: EntryData): void {
    const timedOut2: RefDataValue = { kind: RefDataValueKind.Execution, groupIndex, entryData: timedOut };
    cellWithTaken_VecRefPtrRefDataUnitFn(this.pendingThenRefs, pendingThenRefs => {
      for (const pending of pendingThenRefs.all()) {
        if (!equalsRefDataValue(pending.value.phase, timedOut2)) continue;
        pending.value.timedOut = true;
      }
    });
  }

  takePendingThenRef(this: Pinned<BunTestRoot>, key: RefData | null): Pinned<RefPtr<RefData>> | null {
    return cellWithTaken_VecRefPtrRefDataOptionRefPtrRefDataFn(this.pendingThenRefs, pendingThenRefs => {
      const all = pendingThenRefs.all();
      const position = positionFrom(0, all.length, i => all[i].asPtr() === key);
      if (position === null) return null;
      return pendingThenRefs.swapRemove(position);
    });
  }

  /** Drops the runner's references before `global_exit()`, which does not unwind to `EnteredFile.drop`. */
  deinitForExit(this: Pinned<BunTestRoot>): void {
    const old = this.activeFile;
    this.activeFile = null;
    if (old !== null) old.drop();
    this.resetPreloadForTestIsolation();
    for (const item of this.pendingThenRefs.taken().all()) item.drop(OfRefData);
  }

  enterFile(
    this: Pinned<BunTestRoot>,
    file: File,
    reporter: Pinned<CommandLineReporter>,
    defaultConcurrent: boolean,
    firstLast: FirstLast,
  ): void {
    this.fileGeneration = (this.fileGeneration + 1) >>> 0;
    const next = Rc.new(BunTest.init(this.getPreload(), this.fileGeneration, file, reporter, defaultConcurrent, firstLast));
    const old = this.activeFile;
    this.activeFile = next;
    if (old !== null) old.drop();
  }

  cloneActiveFileUnlessInPreload(this: Pinned<BunTestRoot>, vm: VirtualMachine): Pinned<Rc<BunTest, BunTest>> | null {
    "use inline";
    if (vm.isInPreload) return null;
    return this.cloneActiveFile();
  }

  cloneActiveFile(this: Pinned<BunTestRoot>): Pinned<Rc<BunTest, BunTest>> | null {
    const old = this.activeFile;
    this.activeFile = null as Pinned<Rc<BunTest, BunTest>> | null;
    const activeFile = old;
    let value2Lives = true;
    try {
      const result = activeFile !== null ? Rc.another(activeFile.it) : null;
      let resultLives = true;
      try {
        value2Lives = false;
        const old = this.activeFile;
        this.activeFile = activeFile;
        if (old !== null) old.drop();
        resultLives = false;
        return result;
      } finally {
        if (resultLives) {
          if (result !== null) result.drop();
        }
      }
    } finally {
      if (value2Lives) {
        if (activeFile !== null) activeFile.drop();
      }
    }
  }

  hasActiveFile(this: Pinned<BunTestRoot>): boolean {
    const old = this.activeFile;
    this.activeFile = null as Pinned<Rc<BunTest, BunTest>> | null;
    const activeFile = old;
    let value2Lives = true;
    try {
      const result = activeFile !== null;
      value2Lives = false;
      const old = this.activeFile;
      this.activeFile = activeFile;
      if (old !== null) old.drop();
      return result;
    } finally {
      if (value2Lives) {
        if (activeFile !== null) activeFile.drop();
      }
    }
  }

  onBeforePrint(this: Pinned<BunTestRoot>): void {
    const old = this.activeFile;
    this.activeFile = null as Pinned<Rc<BunTest, BunTest>> | null;
    let activeFile = old;
    let value2Lives = true;
    let commandLineReporter: Pinned<CommandLineReporter> | null;
    try {
      const f = (activeFile: Ref<Pinned<Rc<BunTest, BunTest>> | null>): Pinned<CommandLineReporter> | null => {
        const rc = activeFile.value;
        if (rc === null) return null;
        return rc.it.value.reporter;
      };
      const ref = new Ref<Pinned<Rc<BunTest, BunTest>> | null>(activeFile);
      const result = f(ref);
      activeFile = ref.value;
      value2Lives = false;
      const old = this.activeFile;
      this.activeFile = activeFile;
      if (old !== null) old.drop();
      commandLineReporter = result;
    } finally {
      if (value2Lives) {
        if (activeFile !== null) activeFile.drop();
      }
    }
    if (commandLineReporter !== null) {
      if (commandLineReporter.reporters.dots) {
        const old = commandLineReporter.lastPrintedDot;
        commandLineReporter.lastPrintedDot = false;
        if (old) {
          printTintedTo(Destination.Stderr, c => `${c.r}\n`);
          flush();
        }
      }
      const header = commandLineReporter.jest.currentFile;
      commandLineReporter.jest.currentFile = null;
      if (header !== null) currentFilePrint(header.title, header.prefix, header.repeatCount, header.repeatIndex);
    }
  }
}

/** Index into `BunTest.scopes` plus one, or `PRELOAD`. */
export type ScopeId = u32;

/** The file's own scope. */
export const SCOPE_ID_ROOT: ScopeId = 1;

/** The parent of `ROOT`. */
const SCOPE_ID_PRELOAD: ScopeId = 0xffffffff;

export function entryIdCmp(self: EntryId, other: EntryId): int {
  return orderOf(self, other);
}

/** Index into `BunTest.entries`, or `Preload.entries` with `PRELOAD_BIT`, plus one. */
export type EntryId = u32;

const ENTRY_ID_PRELOAD_BIT: u32 = (1 << 31) >>> 0;

/** Index into `BunTest.sequenceEntries`, plus one. */
export type SequenceEntryId = u32;

/** The hooks that preload scripts register, which every file runs. */
class Preload implements Value {
  constructor(
    readonly scope: Pinned<DescribeScope>,
    readonly entries: Pinned<AppendVec<Pinned<ExecutionEntry>, 4>>,
  ) {}

  static create(): Pinned<Rc<Preload, Gc<Ref<Preload>>>> {
    return Rc.of<Preload, Gc<Ref<Preload>>>(
      boxed(
        new Preload(
          DescribeScope.create(SCOPE_ID_PRELOAD, BaseScope.init(BaseScopeCfg.default(), null, null, false), InheritedOptions.default()),
          AppendVec.new(4),
        ),
      ),
    );
  }
}

/** An entry's place in a sequence. A `beforeEach` hook has one for each test it runs before. */
export class SequenceEntry implements Value {
  constructor(
    public entry: EntryId,
    public next: SequenceEntryId | null,
    /** if this entry fails, go to the entry 'failure_skip_past.next' */
    public failureSkipPast: SequenceEntryId | null,
    /** When the entry began executing, plus its timeout. `EPOCH` = not set. */
    public timespec: Timespec,
  ) {}
}

/** See `BunTest.scopesFrom`. */
export class ScopeChain implements Value {
  constructor(
    readonly buntest: BunTest,
    public next: ScopeId | null,
  ) {}

  iteratorNext(this: Pinned<ScopeChain>): Pinned<DescribeScope> | null {
    "use inline";
    const scopeId = this.next;
    if (scopeId === null) return null;
    const scope = this.buntest.scope(scopeId);
    this.next = scope.base.parent;
    return scope;
  }
}

export class FirstLast implements Value {
  constructor(
    readonly first: boolean,
    readonly last: boolean,
  ) {}
}

export const enum Phase {
  Collection,
  Execution,
  Done,
}

export class BunTest {
  constructor(
    public inRunLoop: boolean,
    readonly file: File,
    /** `BunTestRoot.fileGeneration` of this run of the file. */
    readonly generation: u32,
    readonly reporter: Pinned<CommandLineReporter>,
    readonly timer: OwnedTimer,
    readonly resultQueue: Inline<Pinned<VecDeque<RefDataValue>>>,
    /** Whether tests in this file should default to concurrent execution */
    readonly defaultConcurrent: boolean,
    readonly firstLast: FirstLast,
    readonly preload: Pinned<Rc<Preload, Gc<Ref<Preload>>>>,
    readonly scopes: Inline<Pinned<AppendVec<Pinned<DescribeScope>, 4>>>,
    readonly entries: Inline<Pinned<AppendVec<Pinned<ExecutionEntry>, 4>>>,
    readonly sequenceEntries: Inline<Pinned<AppendVec<Pinned<SequenceEntry>, 4>>>,
    public wantsWakeup: boolean,
    /** The phase passed to the most recent `runNextTick`. */
    public pendingPhase: RefDataValue,
    /** Set while the global unhandled-error handler reports an error through `onUncaughtException`. */
    public isReportingUncaught: boolean,
    public recordingTarget: RecordingTarget | null,
    public unhandledFailure: Pinned<TestFailure> | null,
    /** True until `TestCommand.run` starts the runner, because the file's module may still be registering tests. */
    public isLoading: boolean,
    /** Callback-less entry that runs last in the file. `deferToFileEnd` links its entries after it. */
    public fileEnd: SequenceEntryId | null,
    readonly unclaimed: Inline<Pinned<Unclaimed>>,
    public phase: Phase,
    readonly collection: Inline<Pinned<Collection>>,
    readonly execution: Inline<Pinned<Execution>>,
  ) {}

  static init(
    preload: Pinned<Rc<Preload, Gc<Ref<Preload>>>>,
    generation: u32,
    file: File,
    reporter: Pinned<CommandLineReporter>,
    defaultConcurrent: boolean,
    firstLast: FirstLast,
  ): BunTest {
    const root = BaseScope.init(BaseScopeCfg.default(), null, preload.it.value.value.scope, false);
    root.only = reporter.jest.only ? Only.Contains : Only.No;
    const scopes = pinned(AppendVec.new<Pinned<DescribeScope>, 4>(4));
    scopes.push(DescribeScope.create(SCOPE_ID_ROOT, root, InheritedOptions.default()));
    // `EventLoopTimer` has no `Default`; `initPaused` sets
    // `next = EPOCH, state = PENDING`.
    return new BunTest(
      /* inRunLoop */ false,
      file,
      generation,
      reporter,
      OwnedTimer.initPaused(Tag.BunTest),
      /* resultQueue */ VecDeque.default(),
      defaultConcurrent,
      firstLast,
      preload,
      scopes.moved(),
      /* entries */ AppendVec.new(4),
      /* sequenceEntries */ AppendVec.new(4),
      /* wantsWakeup */ false,
      /* pendingPhase */ { kind: RefDataValueKind.Start },
      /* isReportingUncaught */ false,
      /* recordingTarget */ null,
      /* unhandledFailure */ null,
      /* isLoading */ true,
      /* fileEnd */ null,
      Unclaimed.default().moved(),
      Phase.Collection,
      Collection.init().moved(),
      Execution.init().moved(),
    );
  }

  scope(id: ScopeId): Pinned<DescribeScope> {
    if (id === SCOPE_ID_PRELOAD) return this.preload.it.value.value.scope;
    return this.scopes.get((id - 1) >>> 0);
  }

  entry(id: EntryId): Pinned<ExecutionEntry> {
    const entries = (id & ENTRY_ID_PRELOAD_BIT) !== 0 ? this.preload.it.value.value.entries : this.entries;
    return entries.get((id - 1) & ~ENTRY_ID_PRELOAD_BIT);
  }

  sequenceEntry(id: SequenceEntryId): Pinned<SequenceEntry> {
    return this.sequenceEntries.get((id - 1) >>> 0);
  }

  entryOf(id: SequenceEntryId): Pinned<ExecutionEntry> {
    return this.entry(this.sequenceEntry(id).entry);
  }

  /** `innermost` and the scopes around it, up to the unnamed scopes of the file and of the preload scripts. */
  scopesFrom(innermost: ScopeId | null): Pinned<ScopeChain> {
    return new ScopeChain(this, innermost);
  }

  activeScope(): Pinned<DescribeScope> {
    return this.scope(this.collection.activeScope);
  }

  pushSequenceEntry(entry: EntryId): SequenceEntryId {
    return saturatingAddU32(
      1,
      this.sequenceEntries.push(pinned(new SequenceEntry(entry, /* next */ null, /* failureSkipPast */ null, TIMESPEC_EPOCH))),
    );
  }

  /** For a new `ExecutionEntry` that is in no scope. */
  createSequenceEntry(callback: JSValue | null, cfg: Pinned<ExecutionEntryCfg>, phase: AddedInPhase): SequenceEntryId {
    "use inline";
    const entry = ExecutionEntry.create(null, callback, cfg, null, null, BaseScopeCfg.default(), phase);
    return this.pushSequenceEntry(entry.pushTo(this.entries));
  }

  linkAfter(previous: SequenceEntryId, entry: SequenceEntryId): void {
    "use inline";
    const sequenceentry = this.sequenceEntry(entry);
    const sequenceentry2 = this.sequenceEntry(previous);
    const old = sequenceentry2.next;
    sequenceentry2.next = entry;
    sequenceentry.next = old;
  }

  propagate(child: Pinned<BaseScope>): void {
    if (child.only !== Only.No) {
      // note that we overwrite '.yes' with '.contains' to support only-inside-only
      const iterator = this.scopesFrom(child.parent);
      for (let scope = iterator.iteratorNext(); scope !== null; scope = iterator.iteratorNext()) {
        // already marked
        const old = scope.base.only;
        scope.base.only = Only.Contains;
        if (old === Only.Contains) break;
      }
    }
    if (child.hasCallback) {
      const iterator = this.scopesFrom(child.parent);
      for (let scope = iterator.iteratorNext(); scope !== null; scope = iterator.iteratorNext()) {
        // already marked
        const old = scope.base.hasCallback;
        scope.base.hasCallback = true;
        if (old) break;
      }
    }
  }

  /** Adds a child to the active scope. */
  appendDescribe(nameNotOwned: Bytes | null, base: Pinned<BaseScopeCfg>, inherited: Pinned<InheritedOptions>): ScopeId {
    const parent = this.activeScope();
    const id = saturatingAddU32(1, this.scopes.getLen());
    const child = DescribeScope.create(id, BaseScope.init(base, nameNotOwned, parent, false), inherited);
    this.propagate(child.base);
    this.scopes.push(child);
    cellWithTaken(parent.entries, entries => {
      entries.push({ kind: TestScheduleEntryKind.Describe, value: id });
    });
    return id;
  }

  /** Adds a test to the active scope. */
  appendTest(
    nameNotOwned: Bytes | null,
    callback: JSValue | null,
    cfg: Pinned<ExecutionEntryCfg>,
    parameter: Pinned<Rc<ContextParameter | null, Gc<Ref<ContextParameter | null>>>> | null,
    base: Pinned<BaseScopeCfg>,
  ): void {
    const parent = this.activeScope();
    const entry = ExecutionEntry.create(nameNotOwned, callback, cfg, parameter, parent, base, AddedInPhase.Collection);
    const old = entry.callback;
    entry.callback = null as Pinned<Strong> | null;
    const hasCallback = old !== null;
    entry.callback = old;
    entry.base.hasCallback = hasCallback;
    this.propagate(entry.base);
    const id = entry.pushTo(this.entries);
    cellWithTaken(parent.entries, entries => {
      entries.push({ kind: TestScheduleEntryKind.TestCallback, value: id });
    });
  }

  /** Must be called before the order is generated, or `fileEnd` never runs. */
  expectFileScopedFixtures(): void {
    if (this.fileEnd === null) {
      const cfg = pinned(
        new ExecutionEntryCfg(
          /* timeout */ 0,
          { kind: CallingKind.Vitest, context: false },
          /* around */ null,
          /* fixtures */ null,
          /* retryCount */ 0,
          /* repeatCount */ 0,
        ),
      );
      this.fileEnd = this.createSequenceEntry(null, cfg, AddedInPhase.Collection);
    }
  }

  deferToFileEnd(callback: JSValue, timeout: u32): boolean {
    const fileEnd = this.fileEnd;
    if (fileEnd === null) return false;
    // `fileEnd`'s group is always the last one.
    if (this.phase !== Phase.Execution || this.execution.groupIndex + 1 >= this.execution.groups().length) return false;
    const entry = this.createVitestEntry(callback, timeout);
    const sequenceentry = this.sequenceEntry(entry);
    sequenceentry.failureSkipPast = entry;
    this.linkAfter(fileEnd, entry);
    return true;
  }

  createVitestEntry(callback: JSValue, timeout: u32): SequenceEntryId {
    const cfg = pinned(
      new ExecutionEntryCfg(
        timeout,
        { kind: CallingKind.Vitest, context: false },
        /* around */ null,
        /* fixtures */ null,
        /* retryCount */ 0,
        /* repeatCount */ 0,
      ),
    );
    return this.createSequenceEntry(callback, cfg, AddedInPhase.Execution);
  }

  getCurrentStateData(): RefDataValue {
    switch (this.phase) {
      case Phase.Collection:
        return { kind: RefDataValueKind.Collection, activeScope: this.collection.activeScope };
      case Phase.Execution:
        {
          const activeGroup = this.execution.activeGroup();
          if (activeGroup === null) {
            // No group is active while `ExpectDeferred.stepFileEnd` waits after the last one.
            return { kind: RefDataValueKind.Done };
          }
          const sequences = activeGroup.sequences(this.execution);
          if (sequences.length !== 1) {
            // the current execution entry is not known because we are running a concurrent test
            return { kind: RefDataValueKind.Execution, groupIndex: this.execution.groupIndex, entryData: null };
          }
          const activeSequenceIndex = 0;
          const sequence = sequences[activeSequenceIndex];
          const activeEntry = sequence.activeEntry;
          if (activeEntry === null) {
            // the sequence is completed.
            return { kind: RefDataValueKind.Execution, groupIndex: this.execution.groupIndex, entryData: null };
          }
          return {
            kind: RefDataValueKind.Execution,
            groupIndex: this.execution.groupIndex,
            entryData: new EntryData(activeSequenceIndex, activeEntry, sequence.attempt),
          };
        }
        break;
      default:
        return { kind: RefDataValueKind.Done };
    }
  }

  static ref(this_: Pinned<Rc<BunTest, BunTest>>, phase: RefDataValue): Pinned<RefPtr<RefData>> {
    if (this_.it.link === null) this_.it.link = new Link<BunTest, BunTest>(this_.it);
    return RefPtr.new_2(new RefData(/* buntestWeak */ new RcWeakBunTest(this_.it.link), phase, /* timedOut */ false, refCountInit()));
  }

  static bunTestThenOrCatch(result: JSValue, key: RefData | null, isCatch: boolean): void {
    const testRunner = JestRunner();
    const refdata = testRunner !== null ? testRunner.bunTestRoot.takePendingThenRef(key) : null;
    if (refdata === null) return;
    try {
      const hasOneRef = refdata.value.hasOneRef();
      const shared = refdata.value.buntestWeak.link.to;
      const this_ = shared !== null ? Rc.another(shared) : null;
      if (this_ === null) return;
      using this2: Pinned<Rc<BunTest, BunTest>> = this_;
      if (isCatch && !refdata.value.timedOut) this_.it.value.onUncaughtException(result, true, refdata.value.phase);
      if (!hasOneRef && !isCatch) return;
      if (!isCatch) this_.it.value.adoptTeardown(refdata.value.phase, result);
      this_.it.value.addResult(refdata.value.phase);
      BunTest.runNextTick(refdata.value.buntestWeak, refdata.value.phase);
      return;
    } finally {
      refdata.drop(OfRefData);
    }
  }

  static bunTestThen(value: JSValue, context: RefData | null): void {
    BunTest.bunTestThenOrCatch(value, context, false);
  }

  static bunTestCatch(value: JSValue, context: RefData | null): void {
    BunTest.bunTestThenOrCatch(value, context, true);
  }

  static onDoneError(done: DoneCallback, error: JSValue): void {
    const this_ = bunTestCloneActiveStrong();
    if (this_ !== null) {
      using this2: Pinned<Rc<BunTest, BunTest>> = this_;
      const entry = done.entry;
      const sequence = done.runningSequence(this_.it.value);
      const isRunningTest = sequence !== null && sequence.activeEntry === sequence.testEntry;
      if (isRunningTest) {
        this_.it.value.onUncaughtException(error, false, entry);
        // As for any other uncaught exception: the test is over whatever its callback returns,
        // and `onBeforeExit()` doesn't drain the event loop of a file that failed.
        this_.it.value.addResult(entry);
        if (this_.it.link === null) this_.it.link = new Link<BunTest, BunTest>(this_.it);
        BunTest.runNextTick(new RcWeakBunTest(this_.it.link), entry);
        const virtualmachine = bunVm();
        virtualmachine.unhandledErrorCounter += 1;
        return;
      }
    }
    virtualMachineUncaughtException(bunVm(), error, false);
  }

  static bunTestDoneCallback(thisValue: JSValue, error: JSValue): void {
    const this_ = jsLocalAsClassRef<DoneCallback, typeof DoneCallback>(thisValue, DoneCallback);
    if (this_ === null) throw new ThrownJsError(jsGlobalObjectThrow("Expected callee to be DoneCallback"));
    const wasError = !jsValueIsEmptyOrUndefinedOrNull(error);
    if (!this_.native.called) {
      // in Bun 1.2.20, this is a no-op
      // in Jest, this is "Expected done to be called once, but it was called multiple times."
      // Vitest does not support done callbacks
      // error is only reported for the first done() call
      if (wasError) BunTest.onDoneError(this_.native, error);
    }
    this_.native.called = true;
    const refIn = this_.native.ref;
    this_.native.ref = null;
    if (refIn === null) return;
    try {
      // dupe the ref and enqueue a task to call the done callback.
      // this makes it so if you do something else after calling done(), the next test doesn't start running until the next tick.
      const hasOneRef = refIn.value.hasOneRef();
      const shouldRun = hasOneRef || wasError;
      if (!shouldRun) return;
      const shared = refIn.value.buntestWeak.link.to;
      const strong = shared !== null ? Rc.another(shared) : null;
      if (strong === null) return;
      using strong2: Pinned<Rc<BunTest, BunTest>> = strong;
      strong.it.value.addResult(refIn.value.phase);
      BunTest.runNextTick(refIn.value.buntestWeak, refIn.value.phase);
      return;
    } finally {
      refIn.drop(OfRefData);
    }
  }

  handleTimeout(): void {
    Execution.killDanglingProcessesOnTimeout(this);
    this.addResult({ kind: RefDataValueKind.Start });
  }

  static bunTestTimeoutCallback(this_: Pinned<Rc<BunTest, BunTest>>, ts: Timespec, vm: VirtualMachine): void {
    this_.it.value.timer.owner = this_.it.value;
    this_.it.value.timer.value.owner = this_.it.value.timer;
    this_.it.value.timer.value.next = TIMESPEC_EPOCH;
    this_.it.value.timer.owner = this_.it.value;
    this_.it.value.timer.value.owner = this_.it.value.timer;
    this_.it.value.timer.value.state = State.PENDING;
    switch (this_.it.value.phase) {
      case Phase.Collection:
        break;
      case Phase.Execution:
        this_.it.value.handleTimeout();
        break;
      default:
        break;
    }
    // Not run inline, because `Bun.spawnSync()` can fire this timer with the timed-out test still on the stack.
    if (this_.it.link === null) this_.it.link = new Link<BunTest, BunTest>(this_.it);
    BunTest.runNextTick(new RcWeakBunTest(this_.it.link), { kind: RefDataValueKind.Done });
  }

  static runNextTick(weak: RcWeakBunTest, phase: RefDataValue): void {
    const vm = bunVm();
    // Check liveness before allocating so the early return doesn't strand a Box.
    const shared = weak.link.to;
    const strong = shared !== null ? Rc.another(shared) : null;
    if (strong === null) return;
    using strong2: Pinned<Rc<BunTest, BunTest>> = strong;
    const task = taskFromBoxed_RunTestsTask(boxed(new RunTestsTask(new RcWeakBunTest(weak.link), globalRefFrom(), phase)));
    strong.it.value.wantsWakeup = true;
    strong.it.value.pendingPhase = phase;
    // The next microtask drain normally runs this. The task is a fallback for a drain that happens with JS on the stack.
    vm.hasPendingTestStep = true;
    // we need to wake up the event loop so autoTick() doesn't wait for 16-100ms because we just enqueued a task
    vm.enqueueTask(task);
    // shouldn't be calling runNextTick after moving on to the next file
    // but just in case
    return;
  }

  /** Runs the step queued by `runNextTick` right away instead of waiting for its task. */
  static runPendingStep(): void {
    "use noinline";
    const strong = bunTestCloneActiveStrong();
    if (strong === null) return;
    using strong2: Pinned<Rc<BunTest, BunTest>> = strong;
    const phase = strong.it.value.pendingPhase;
    // After a termination the exception is still pending, and the caller's next drain reports it.
    let result: true | ThrownJsError;
    try {
      if (strong.it.link === null) strong.it.link = new Link<BunTest, BunTest>(strong.it);
      RunTestsTask.getCall(boxed(new RunTestsTask(new RcWeakBunTest(strong.it.link), globalRefFrom(), phase)));
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
  }

  addResult(result: RefDataValue): void {
    "use inline";
    cellWithTaken4(
      this.resultQueue,
      queue => {
        queue.all.push(result);
      },
      vecDequeDefault_RefDataValue,
    );
  }

  hasQueuedResults(): boolean {
    return cellWithTaken5<boolean>(this.resultQueue, queue => queue.all.length !== queue.head);
  }

  static run(this_: Pinned<Rc<BunTest, BunTest>>): void {
    const old = this_.it.value.inRunLoop;
    this_.it.value.inRunLoop = true;
    if (old) return;
    const guard = pinned(
      scopeguardGuard<true>(true, given => {
        this_.it.value.inRunLoop = false;
      }),
    );
    try {
      let minTimeout = TIMESPEC_EPOCH;
      for (;;) {
        const result = cellWithTaken5(this_.it.value.resultQueue, vecDequePopFront);
        if (result === null) break;
        const phase = this_.it.value.phase;
        let stepResult: StepResult;
        switch (phase) {
          case Phase.Collection:
            stepResult = Collection.step(this_, result);
            break;
          case Phase.Execution:
            stepResult = Execution.step(this_, result);
            break;
          default:
            stepResult = { kind: StepResultKind.Complete };
            break;
        }
        if (stepResult.kind === StepResultKind.Waiting) {
          const timeout2 = stepResult.timeout;
          minTimeout = minTimeout.minIgnoreEpoch(timeout2);
        } else {
          if (this_.it.value.advance() === Advance.Exit) return;
          this_.it.value.addResult({ kind: RefDataValueKind.Start });
        }
      }
      BunTest.updateMinTimeout(this_, minTimeout);
      return;
    } finally {
      guard.drop_5();
    }
  }

  static updateMinTimeout(this_: Pinned<Rc<BunTest, BunTest>>, minTimeout: Timespec): void {
    this_.it.value.timer.owner = this_.it.value;
    this_.it.value.timer.value.owner = this_.it.value.timer;
    const timer = this_.it.value.timer.value;
    // only set the timer if the new timeout is sooner than the current timeout. this unfortunately means that we can't unset an unnecessary timer.
    if (Timespec.orderIgnoreEpoch(minTimeout, timer.next) === -1) {
      if (!timer.next.equals(TIMESPEC_EPOCH)) {
        runtimeState();
        bunRemoveTimer(timer);
      }
      timer.next = minTimeout;
      if (!timer.next.equals(TIMESPEC_EPOCH)) {
        runtimeState();
        virtualMachineTimerInsert(virtualMachineGet(), timer);
      }
    }
  }

  advance(): Advance {
    const result = caught(() => this.advanceInner(), ThrownJsError);
    if (result instanceof ThrownJsError) throw result;
    return result;
  }

  advanceInner(): Advance {
    switch (this.phase) {
      case Phase.Collection: {
        this.phase = Phase.Execution;
        dumpDescribe(this, this.scope(SCOPE_ID_ROOT));
        const jest = this.reporter.jest;
        // Derive a per-file shuffle seed from (seed, file_path) so a
        // file's test order depends only on the path and the printed
        // seed — not on which worker ran it or what files preceded it
        // on that worker. This is what makes --parallel --randomize
        // reproducible via --seed=N.
        // Basename only: path separators and absolute prefixes differ on Windows.
        const seed = wrapU64(hash(basename(this.file.path)) + u64(jest.seed));
        const describescope = this.scope(SCOPE_ID_ROOT);
        const order = Order.init(
          this,
          new Config(describescope.base.only === Only.No && jest.filterRegex === null, jest.randomize ? defaultPrngInit(seed) : null, seed),
        );
        const preload = pinned(this.preload.it.value.value.scope.hooks.moved());
        this.preload.it.value.value.scope.hooks.become(Hooks.default());
        const all = preload.beforeAll.all();
        const preloadAll = preload.afterAll.all();
        const all2 = preload.aroundAll.all();
        let found: boolean = false;
        outer: {
          for (const item of all) {
            if (this.entry(item).fixtures !== null) {
              found = true;
              break outer;
            }
          }
          for (const item of preloadAll) {
            if (this.entry(item).fixtures !== null) {
              found = true;
              break outer;
            }
          }
          for (const item of all2) {
            if (this.entry(item).fixtures !== null) {
              found = true;
              break outer;
            }
          }
        }
        if (found) this.expectFileScopedFixtures();
        const aroundallOrder = this.firstLast.first ? order.generateAllOrder(preload.aroundAll.all(), true) : ALL_ORDER_RESULT_EMPTY;
        const beforeallOrder = this.firstLast.first ? order.generateAllOrder(preload.beforeAll.all(), true) : ALL_ORDER_RESULT_EMPTY;
        order.generateOrderDescribe(SCOPE_ID_ROOT, preload);
        beforeallOrder.setFailureSkipTo(order);
        const afterallOrder = this.firstLast.last ? order.generateAllOrder(preload.afterAll.all(), true) : ALL_ORDER_RESULT_EMPTY;
        afterallOrder.setFailureSkipTo(order);
        aroundallOrder.setFailureSkipTo(order);
        if (this.firstLast.last) order.generateAllOrder(preload.aroundAllTeardown.all(), true);
        this.preload.it.value.value.scope.hooks.become(preload);
        const fileEnd = this.fileEnd;
        if (fileEnd !== null) order.appendGroupOf(fileEnd);
        if (order.shuffled) {
          this.reporter.updateSummary(summary => {
            summary.shuffled = (summary.shuffled + 1) >>> 0;
          });
        }
        this.execution.loadFromOrder(order);
        dumpOrder(this);
        return Advance.Cont;
      }
      case Phase.Execution:
        this.phase = Phase.Done;
        return Advance.Exit;
      default:
        return Advance.Exit;
    }
  }

  /** if sync, the result is returned. if async, None is returned. */
  static runTestCallback(
    this_: Pinned<Rc<BunTest, BunTest>>,
    cfgCallback: JSValue,
    cfgArgs: Lasting<JSValue[]>,
    cfgDoneParameter: boolean,
    cfgData: RefDataValue,
    timeout: Timespec,
  ): RefDataValue | null {
    const vm = bunVm();
    // Don't use Option<JSValue> to make it harder for the conservative stack
    // scanner to miss it.
    let doneArg = JSVALUE_ZERO;
    let doneCallback = JSVALUE_ZERO;
    if (cfgDoneParameter) {
      doneCallback = DoneCallback.createUnbound(cfgData, this_.it.value.generation);
      let result: JSValue | ThrownJsError;
      try {
        result = DoneCallback.getBind(doneCallback);
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownJsError)) {
        const v = result as JSValue;
        doneArg = v;
      } else {
        const e = result.error;
        this_.it.value.onUncaughtException(jsGlobalObjectTakeException(e), false, cfgData);
        // failed to bind done callback
        doneArg = JSVALUE_ZERO;
      }
    }
    // An exception left pending by earlier code would make this call fail, so report it first.
    if (jsGlobalObjectHasException()) {
      this_.it.value.onUncaughtException(jsGlobalObjectTryTakeException(), false, { kind: RefDataValueKind.Start });
    }
    BunTest.updateMinTimeout(this_, timeout);
    const argsSlice: Lasting<JSValue[]> = !doneArg.isEmpty() ? [doneArg] : cfgArgs;
    const entry = cfgData.kind === RefDataValueKind.Execution ? cfgData.entryData : null;
    this_.it.value.execution.onStack = entry;
    const onStack = pinned(new OnStack(new ToOnStackOfExecution(this_.it.value.execution)));
    let onStack2Lives = true;
    try {
      // A callback that takes `done` ends through it: `then()` of what it also returns is not called.
      let result2: JSValue | ThrownJsError;
      try {
        onStack2Lives = false;
        const x = eventLoopRunCallbackWithResultAndForcefullyDrainMicrotasks(
          vm.eventLoop,
          vm.testIsolationState.fileContext,
          cfgCallback,
          JSVALUE_UNDEFINED,
          argsSlice,
          (): void => {
            onStack.drop();
            return;
          },
        );
        result2 = cfgDoneParameter ? x : BunTest.promiseOfThenable(x);
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        result2 = e;
      }
      let result3: JSValue;
      if (!(result2 instanceof ThrownJsError)) {
        const v = result2 as JSValue;
        result3 = v;
      } else {
        this_.it.value.onUncaughtException(jsGlobalObjectTryTakeException(), false, cfgData);
        result3 = JSVALUE_ZERO;
      }
      // Drain unhandled promise rejections.
      for (;;) {
        // Prevent the user's Promise rejection from going into the uncaught promise rejection queue.
        if (!result3.isEmpty()) {
          const promise = result3.asPromise();
          if (promise !== null) {
            if (jsPromiseStatus(promise) === Status.Rejected) jsPromiseSetHandled(promise);
          }
        }
        const prevUnhandledCount = vm.unhandledErrorCounter;
        failureOf(() => jsGlobalObjectHandleRejectedPromises(), ThrownJsError);
        if (vm.unhandledErrorCounter === prevUnhandledCount) break;
      }
      let uncalledDone: WrapperGuard<DoneCallback> | null = null;
      if (!doneCallback.isEmpty() && !result3.isEmpty()) {
        // this should be unreachable, we create DoneCallback above
        const dcbData = jsValueAsClassRef<DoneCallback, typeof DoneCallback>(doneCallback, DoneCallback);
        if (dcbData !== null) {
          if (!dcbData.native.called) {
            // done callback already called or the callback errored; add result immediately
            const next = BunTest.ref(this_, cfgData);
            const old = dcbData.native.ref;
            dcbData.native.ref = next;
            if (old !== null) old.drop(OfRefData);
            uncalledDone = dcbData as WrapperGuard<DoneCallback> | null;
          }
        }
      }
      if (!result3.isEmpty()) {
        // because sometimes we use promise without result
        const promise = result3.asPromise();
        if (promise !== null) {
          switch (jsPromiseStatus(promise)) {
            case Status.Pending: {
              // not immediately resolved; register 'then' to handle the result when it becomes available
              const done: WrapperGuard<DoneCallback> | null = uncalledDone;
              let refPtr: Pinned<RefPtr<RefData>> | null;
              if (done !== null) {
                const old = done.native.ref;
                done.native.ref = null as Pinned<RefPtr<RefData>> | null;
                const ref = old;
                let value2Lives = true;
                try {
                  const refPtr2 = ref !== null ? ref.clone_2(refCountRcAssertValid_RefData2, refCountRcRef_RefData2) : null;
                  let result3Lives = true;
                  try {
                    value2Lives = false;
                    const old = done.native.ref;
                    done.native.ref = ref;
                    if (old !== null) old.drop(OfRefData);
                    result3Lives = false;
                    refPtr = refPtr2;
                  } finally {
                    if (result3Lives) {
                      if (refPtr2 !== null) refPtr2.drop(OfRefData);
                    }
                  }
                } finally {
                  if (value2Lives) {
                    if (ref !== null) ref.drop(OfRefData);
                  }
                }
              } else {
                refPtr = null;
              }
              const thisRef = refPtr ?? BunTest.ref(this_, cfgData);
              let thisRefLives = true;
              try {
                const key = thisRef.asPtr();
                const root = this_.it.value.reporter.jest.bunTestRoot;
                thisRefLives = false;
                cellWithTaken_VecRefPtrRefDataUnitFn(root.pendingThenRefs, pendingThenRefs => {
                  pendingThenRefs.push(thisRef);
                  return;
                });
                result3.withThen(key, Bun__TestScope__Describe2__bunTestThen, Bun__TestScope__Describe2__bunTestCatch);
                // TODO: properly propagate exception upwards
                // completed asynchronously
                return null;
              } finally {
                if (thisRefLives) thisRef.drop(OfRefData);
              }
            }
            case Status.Fulfilled: {
              // Do not register a then callback when it's already fulfilled.
              const value = jsPromiseResult(promise);
              this_.it.value.adoptTeardown(cfgData, value);
              return cfgData;
            }
            default: {
              const value = jsPromiseResult(promise);
              this_.it.value.onUncaughtException(value, true, cfgData);
              // We previously marked it as handled above.
              return cfgData;
            }
          }
        }
      }
      if (uncalledDone !== null) return null;
      if (!result3.isEmpty()) this_.it.value.adoptTeardown(cfgData, result3);
      return cfgData;
    } finally {
      if (onStack2Lives) onStack.drop();
    }
  }

  /** A promise that follows `returned` if it's a thenable other than a promise. Otherwise `returned`. */
  static promiseOfThenable(returned: JSValue): JSValue {
    if (!jsValueIsObject(returned) || returned.asPromise() !== null) return returned;
    // Reads `then` once. Only a value without a callable `then` fulfills the promise right away.
    const promise = jsPromiseCreate();
    jsPromiseResolve(promise, returned);
    return jsPromiseStatus(promise) === Status.Fulfilled ? returned : jsPromiseToJs(promise);
  }

  /** Vitest runs a function returned by `beforeEach` / `beforeAll` after the matching after-hooks. */
  adoptTeardown(data: RefDataValue, returned: JSValue): void {
    if (!jsValueIsCallable(returned)) return;
    const currentAndValidExecutionSequence = this.execution.getCurrentAndValidExecutionSequence(data);
    if (currentAndValidExecutionSequence === null) return;
    const sequence = currentAndValidExecutionSequence[0];
    const activeEntry = sequence.activeEntry;
    if (activeEntry === null) return;
    const hook = this.entryOf(activeEntry);
    if (!callingIsVitest(hook.calling)) return;
    if (sequence.testEntry === null) {
      const { teardown: slot, around: x } = hook;
      if (slot !== null && x === null) {
        const executionentry = this.entry(slot);
        executionentry.callback = strongCreate(returned);
        return;
      }
      return;
    }
    if (sequence.testFollows(this, activeEntry)) sequence.defer(this, Deferred.Teardown, returned, hook.timeout);
  }

  /** The `aroundAll` hook `hook` called `runSuite()`. */
  enterAroundAll(hook: Pinned<ExecutionEntry>, tearDown: JSValue, asyncContext: JSValue): void {
    const slot = hook.teardown;
    const scope = hook.base.parent;
    if (slot !== null && scope !== null) {
      const executionentry = this.entry(slot);
      executionentry.callback = strongCreate(tearDown);
      const describescope = this.scope(scope);
      describescope.asyncContext = strongCreate(asyncContext);
    }
  }

  /** called from the uncaught exception handler, or if a test callback rejects or throws an error */
  onUncaughtException(exception: JSValue | null, isRejection: boolean, userData: RefDataValue): void {
    const phase = this.phase;
    let handleStatus: HandleUncaughtExceptionResult;
    switch (phase) {
      case Phase.Collection:
        handleStatus = Collection.handleUncaughtException(this, userData);
        break;
      case Phase.Done:
        handleStatus = HandleUncaughtExceptionResult.ShowUnhandledErrorBetweenTests;
        break;
      default:
        handleStatus = Execution.handleUncaughtException(this, userData);
        break;
    }
    // The ended error just unwinds a test that's already over. Inside a running test it's still a normal failure.
    if (
      handleStatus === HandleUncaughtExceptionResult.ShowUnhandledErrorBetweenTests &&
      exception !== null &&
      this.unclaimed.isEndedError(exception)
    )
      return;
    if (this.phase === Phase.Execution && exception !== null) {
      const result = failureOf(() => Execution.recordError(this, userData, exception), ThrownJsError);
      if (result instanceof ThrownJsError) {
        const err = result.error;
        virtualMachineRunErrorHandler(bunVm(), jsGlobalObjectTakeException(err), null);
      }
    }
    // do not print error, it was already consumed
    if (handleStatus === HandleUncaughtExceptionResult.HideError) return;
    // the exception should not be visible (eg m_terminationException)
    if (exception === null) return;
    const recordingTarget: RecordingTarget | null = !this.reporter.jest.reportsToJunit
      ? null
      : handleStatus === HandleUncaughtExceptionResult.ShowHandledError
        ? { kind: RecordingTargetKind.Sequence, value: userData }
        : { kind: RecordingTargetKind.Unhandled };
    this.reporter.jest.bunTestRoot.onBeforePrint();
    if (
      handleStatus === HandleUncaughtExceptionResult.ShowUnhandledErrorBetweenTests ||
      handleStatus === HandleUncaughtExceptionResult.ShowUnhandledErrorInDescribe
    ) {
      const old = this.reporter.jest.unhandledErrorsBetweenTests;
      this.reporter.jest.unhandledErrorsBetweenTests = (old + 1) >>> 0;
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}\n${c.b}${c.d}#${c.r} ${c.red}${c.b}Unhandled error${c.r}${c.d} between tests${c.r}\n${c.d}-------------------------------${c.r}\n`,
      );
      flush();
    }
    // A getter of `exception` can report another error while this one is printed.
    const outerTarget = this.recordingTarget;
    this.recordingTarget = recordingTarget;
    const outerFailure = this.unhandledFailure;
    this.unhandledFailure = null as Pinned<TestFailure> | null;
    bunTestPrintError(bunVm(), exception, null);
    const slot = this.recordingSlot();
    if (slot !== null) {
      const old = aimed<Pinned<TestFailure> | null>(slot);
      aim<Pinned<TestFailure> | null>(slot, null);
      let failure = old;
      const ref = new Ref<Pinned<TestFailure> | null>(failure);
      recordLogMessage(ref, exception);
      failure = ref.value;
      if (failure !== null && handleStatus === HandleUncaughtExceptionResult.ShowHandledError)
        failure.uncaught ||= this.isReportingUncaught;
      aim<Pinned<TestFailure> | null>(slot, failure);
    }
    this.recordingTarget = outerTarget;
    const failure = this.unhandledFailure;
    this.unhandledFailure = outerFailure;
    if (failure !== null) this.reporter.recordUnhandledError(this.file.path, failure);
    if (
      handleStatus === HandleUncaughtExceptionResult.ShowUnhandledErrorBetweenTests ||
      handleStatus === HandleUncaughtExceptionResult.ShowUnhandledErrorInDescribe
    ) {
      printTintedTo(Destination.Stderr, c => `${c.r}${c.d}-------------------------------${c.r}\n\n`);
    }
    flush();
  }

  recordingSlot(): Aim<Pinned<TestFailure> | null> | null {
    const recordingTarget = this.recordingTarget;
    if (recordingTarget === null) return null;
    if (recordingTarget.kind === RecordingTargetKind.Sequence) {
      const data = recordingTarget.value;
      const executionSequence = refDataValueSequence(data, this);
      if (executionSequence === null) return null;
      return new ToFailureOfExecutionSequence(executionSequence);
    }
    return new ToUnhandledFailureOfBunTest(this);
  }
}

/** Where `BunTest.record_printed_error` puts the errors that are printed. */
const enum RecordingTargetKind {
  Sequence,
  Unhandled,
}
type RecordingTarget =
  { readonly kind: RecordingTargetKind.Sequence; readonly value: RefDataValue } | { readonly kind: RecordingTargetKind.Unhandled };

/** `VirtualMachine.onPrintErrorZigException` */
export function bunTestRecordPrintedError(exception: Pinned<ZigException>): void {
  const this_ = bunTestCloneActiveStrong();
  if (this_ !== null) {
    using this2: Pinned<Rc<BunTest, BunTest>> = this_;
    const slot = this_.it.value.recordingSlot();
    if (slot !== null) {
      const old = aimed<Pinned<TestFailure> | null>(slot);
      aim<Pinned<TestFailure> | null>(slot, null);
      let value = old;
      value = TestFailure.record(value, exception);
      aim<Pinned<TestFailure> | null>(slot, value);
    }
  }
}

class OnStack implements Value {
  unused: u8 = 0;

  constructor(readonly cell: Aim<EntryData | null>) {}

  drop(this: Pinned<OnStack>): void {
    aim<EntryData | null>(this.cell, null);
  }

  [Symbol.dispose](this: Pinned<OnStack>): void {
    "use inline";
    this.drop();
  }
}

/** Prints `error`, then prints any exception the error's getters or `toString` threw during the print. */
export function bunTestPrintError(vm: VirtualMachine, error: JSValue, exceptionList: Pinned<Vec<JsException>> | null): void {
  virtualMachineRunErrorHandler(vm, error, exceptionList);
  // `BunTest.run` and `runTestCallback` clear termination exceptions.
  if (jsGlobalObjectHasPendingTerminationException()) return;
  const left = jsGlobalObjectTryTakeException();
  if (left === null) return;
  virtualMachineRunErrorHandler(vm, left, null);
  // Printing this one could throw again, so just print a note.
  if (!jsGlobalObjectHasPendingTerminationException() && jsGlobalObjectTryTakeException() !== null) {
    printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} printing the error above threw another error\n`);
    flush();
  }
}

export class EntryData implements Value {
  constructor(
    readonly sequenceIndex: usize,
    readonly entry: SequenceEntryId | null,
    readonly attempt: u32,
  ) {}

  equals(entryData: EntryData): boolean {
    return this.sequenceIndex === entryData.sequenceIndex && this.entry === entryData.entry && this.attempt === entryData.attempt;
  }
}

/** Holds ids into one `BunTest`. */
export const enum RefDataValueKind {
  Start,
  Collection,
  Execution,
  Done,
}
export type RefDataValue =
  | { readonly kind: RefDataValueKind.Start }
  | { readonly kind: RefDataValueKind.Collection; readonly activeScope: ScopeId }
  | { readonly kind: RefDataValueKind.Execution; readonly groupIndex: usize; readonly entryData: EntryData | null }
  | { readonly kind: RefDataValueKind.Done };

export function refDataValueSequence(self: RefDataValue, buntest: BunTest): Pinned<ExecutionSequence> | null {
  if (self.kind !== RefDataValueKind.Execution) return null;
  const { groupIndex, entryData } = self;
  if (entryData === null) return null;
  const all = buntest.execution.groups();
  if (groupIndex >= all.length) return null;
  const group = all[groupIndex];
  return group.sequences(buntest.execution)[entryData.sequenceIndex];
}

export function refDataValueEntry(self: RefDataValue, buntest: BunTest): SequenceEntryId | null {
  if (self.kind !== RefDataValueKind.Execution) return null;
  if (buntest.phase !== Phase.Execution) return null;
  const currentAndValidExecutionSequence = buntest.execution.getCurrentAndValidExecutionSequence(self);
  if (currentAndValidExecutionSequence === null) return null;
  const theSequence = currentAndValidExecutionSequence[0];
  return theSequence.activeEntry;
}

export class RefData {
  constructor(
    readonly buntestWeak: RcWeakBunTest,
    readonly phase: RefDataValue,
    /** The callback ran into its time limit. As in Vitest and Jest, a later rejection of its promise isn't an error. */
    public timedOut: boolean,
    public refCount: u32,
  ) {}

  static getRefCount(self: RefData | null): Aim<u32> | null {
    return new ToRefCountOfRefData(self!);
  }

  static destructor(this_: RefData | null): void {
    take(this_).drop();
  }

  drop(): void {
    "use inline";
  }

  [Symbol.dispose](): void {
    "use inline";
    this.drop();
  }

  hasOneRef(): boolean {
    return this.refCount === 1;
  }

  bunTest(): Pinned<Rc<BunTest, BunTest>> | null {
    "use inline";
    const shared = this.buntestWeak.link.to;
    return shared !== null ? Rc.another(shared) : null;
  }
}

export class RunTestsTask implements Value {
  constructor(
    readonly weak: RcWeakBunTest,
    readonly globalThis: BackRef2,
    readonly phase: RefDataValue,
  ) {}

  static get TAG(): 41 {
    return 41;
  }

  static getCall(self: Gc<Ref<RunTestsTask>>): void {
    // Box drops at end of scope; the Weak drops with it.
    const shared = self.value.weak.link.to;
    const strong = shared !== null ? Rc.another(shared) : null;
    if (strong === null) return;
    using strong2: Pinned<Rc<BunTest, BunTest>> = strong;
    // Never run tests while the file loads. `TestCommand.run` drains the queue later.
    if (strong.it.value.isLoading) return;
    const result = failureOf(() => BunTest.run(strong), ThrownJsError);
    if (result instanceof ThrownJsError) {
      const e = result.error;
      // A termination is the tick's to fold, not a test failure.
      if (jsGlobalObjectHasPendingTerminationException()) throw new ThrownJsError(e);
      strong.it.value.onUncaughtException(jsGlobalObjectTakeException(e), false, self.value.phase);
    }
  }

  /** Enters no context. */
  context(): ContextId {
    return CONTEXT_ID_NONE;
  }
}

export const enum HandleUncaughtExceptionResult {
  HideError,
  ShowHandledError,
  ShowUnhandledErrorBetweenTests,
  ShowUnhandledErrorInDescribe,
}

export const enum StepResultKind {
  Waiting,
  Complete,
}
export type StepResult = { readonly kind: StepResultKind.Waiting; readonly timeout: Timespec } | { readonly kind: StepResultKind.Complete };

const enum Advance {
  Cont,
  Exit,
}

export const enum ConcurrentMode {
  Inherit,
  No,
  Yes,
}

export const enum Flavor {
  /** "bun:test", "@jest/globals" */
  Jest,
  Vitest,
}

export const enum CallingKind {
  Jest,
  Vitest,
}
export type Calling =
  { readonly kind: CallingKind.Jest; readonly done: boolean } | { readonly kind: CallingKind.Vitest; readonly context: boolean };

function callingDefault(): Calling {
  return { kind: CallingKind.Jest, done: false };
}

export function callingIsVitest(self: Calling): boolean {
  "use inline";
  if (self.kind === CallingKind.Vitest) return true;
  return false;
}

/** An around hook runs in two entries. See `AroundHook`. */
export const enum AroundPhase {
  /** Until the hook calls `runTest()` or `runSuite()`. */
  SetUp,
  /** After the promise that call returned has resolved. */
  TearDown,
}

export class BaseScopeCfg implements Value {
  constructor(
    readonly flavor: Flavor,
    public selfConcurrent: ConcurrentMode,
    public selfMode: ScopeMode,
    public selfOnly: boolean,
    public selfShuffle: boolean,
    public testIdForDebugger: i32,
    public lineNo: u32,
  ) {}

  copy(): BaseScopeCfg {
    return new BaseScopeCfg(
      this.flavor,
      this.selfConcurrent,
      this.selfMode,
      this.selfOnly,
      this.selfShuffle,
      this.testIdForDebugger,
      this.lineNo,
    );
  }

  static default(): Pinned<BaseScopeCfg> {
    "use inline";
    return new BaseScopeCfg(
      Flavor.Jest,
      /* selfConcurrent */ ConcurrentMode.Inherit,
      /* selfMode */ ScopeMode.Normal,
      /* selfOnly */ false,
      /* selfShuffle */ false,
      /* testIdForDebugger */ 0,
      /* lineNo */ 0,
    );
  }

  /** returns None if the other already has the value */
  extend(this: Pinned<BaseScopeCfg>, other: Pinned<BaseScopeCfg>): Pinned<BaseScopeCfg> | null {
    const result = pinned(this.copy());
    if (other.selfConcurrent !== ConcurrentMode.Inherit) {
      if (result.selfConcurrent !== ConcurrentMode.Inherit) return null;
      result.selfConcurrent = other.selfConcurrent as ConcurrentMode;
    }
    if (other.selfMode !== ScopeMode.Normal) {
      if (result.selfMode !== ScopeMode.Normal) return null;
      result.selfMode = other.selfMode as ScopeMode;
    }
    if (other.selfOnly) {
      if (result.selfOnly) return null;
      result.selfOnly = true;
    }
    result.selfShuffle ||= other.selfShuffle;
    return result.copy();
  }
}

export const enum ScopeMode {
  Normal,
  Skip,
  Todo,
  /** Jest's `test.failing`, which passes only if the test callback itself throws. */
  Failing,
  /** Vitest's `test.fails`. See `ExecutionSequence.flipFails`. */
  Fails,
  FilteredOut,
}

/** Lowercase variant name (e.g. "skip", "filtered_out") for labels/diagnostics. */
export function scopeModeTagName(self: ScopeMode): string {
  "use inline";
  switch (self) {
    case ScopeMode.Normal:
      return "normal";
    case ScopeMode.Skip:
      return "skip";
    case ScopeMode.Todo:
      return "todo";
    case ScopeMode.Failing:
      return "failing";
    case ScopeMode.Fails:
      return "fails";
    default:
      return "filtered_out";
  }
}

export const enum Only {
  No,
  Contains,
  Yes,
}

export class BaseScope implements Value {
  constructor(
    public parent: ScopeId | null,
    readonly name: Bytes | null,
    readonly concurrent: boolean,
    readonly mode: ScopeMode,
    public only: Only,
    public hasCallback: boolean,
    /** this value is 0 unless the debugger is active and the scope has a debugger id */
    public testIdForDebugger: i32,
    /** only available if using junit reporter, otherwise 0 */
    readonly lineNo: u32,
  ) {}

  moved(): BaseScope {
    return new BaseScope(
      this.parent,
      this.name,
      this.concurrent,
      this.mode,
      this.only,
      this.hasCallback,
      this.testIdForDebugger,
      this.lineNo,
    );
  }

  static init(
    cfg: Pinned<BaseScopeCfg>,
    nameNotOwned: Bytes | null,
    parent: Pinned<DescribeScope> | null,
    hasCallback: boolean,
  ): Pinned<BaseScope> {
    const parentBase = parent !== null ? parent.base : null;
    const name = nameNotOwned !== null ? kept(nameNotOwned) : null;
    const selfConcurrent = cfg.selfConcurrent;
    let concurrent: boolean;
    switch (selfConcurrent) {
      case ConcurrentMode.Yes:
        concurrent = true;
        break;
      case ConcurrentMode.No:
        concurrent = false;
        break;
      default:
        concurrent = parentBase !== null && parentBase.concurrent;
        break;
    }
    return new BaseScope(
      parent !== null ? parent.id : null,
      name,
      concurrent,
      parentBase !== null ? (parentBase.mode !== ScopeMode.Normal ? parentBase.mode : cfg.selfMode) : cfg.selfMode,
      cfg.selfOnly ? Only.Yes : Only.No,
      hasCallback,
      cfg.testIdForDebugger,
      cfg.lineNo,
    );
  }
}

export class Hooks implements Value {
  constructor(
    readonly beforeAll: Inline<Pinned<Vec<EntryId>>>,
    readonly beforeEach: Inline<Pinned<Vec<EntryId>>>,
    readonly afterEach: Inline<Pinned<Vec<EntryId>>>,
    /** Ends with the `teardown` slots of the Vitest hooks in `beforeAll`, in reverse order. */
    readonly afterAll: Inline<Pinned<Vec<EntryId>>>,
    public teardownSlotsInAfterAll: usize,
    readonly aroundEach: Inline<Pinned<Vec<EntryId>>>,
    readonly aroundAll: Inline<Pinned<Vec<EntryId>>>,
    /** The `teardown` slots of `aroundAll`, in reverse order. */
    readonly aroundAllTeardown: Inline<Pinned<Vec<EntryId>>>,
  ) {}

  moved(): Hooks {
    return new Hooks(
      this.beforeAll.moved(),
      this.beforeEach.moved(),
      this.afterEach.moved(),
      this.afterAll.moved(),
      this.teardownSlotsInAfterAll,
      this.aroundEach.moved(),
      this.aroundAll.moved(),
      this.aroundAllTeardown.moved(),
    );
  }

  become(this: Pinned<Hooks>, other: Hooks): void {
    this.beforeAll.become(other.beforeAll);
    this.beforeEach.become(other.beforeEach);
    this.afterEach.become(other.afterEach);
    this.afterAll.become(other.afterAll);
    this.teardownSlotsInAfterAll = other.teardownSlotsInAfterAll;
    this.aroundEach.become(other.aroundEach);
    this.aroundAll.become(other.aroundAll);
    this.aroundAllTeardown.become(other.aroundAllTeardown);
  }

  static default(): Pinned<Hooks> {
    "use inline";
    return new Hooks(
      /* beforeAll */ new Vec<u32>(),
      /* beforeEach */ new Vec<u32>(),
      /* afterEach */ new Vec<u32>(),
      /* afterAll */ new Vec<u32>(),
      /* teardownSlotsInAfterAll */ 0,
      /* aroundEach */ new Vec<u32>(),
      /* aroundAll */ new Vec<u32>(),
      /* aroundAllTeardown */ new Vec<u32>(),
    );
  }

  entriesMut(this: Pinned<Hooks>, tag: HookTag): Pinned<Vec<EntryId>> {
    switch (tag) {
      case HookTag.BeforeAll:
        return this.beforeAll;
      case HookTag.BeforeEach:
        return this.beforeEach;
      case HookTag.AfterEach:
        return this.afterEach;
      case HookTag.AfterAll:
        return this.afterAll;
      case HookTag.AroundEach:
        return this.aroundEach;
      default:
        return this.aroundAll;
    }
  }
}

export class DescribeScope implements Value {
  constructor(
    readonly id: ScopeId,
    readonly base: Inline<Pinned<BaseScope>>,
    readonly entries: Inline<Pinned<Vec<TestScheduleEntry>>>,
    /** `Order` consumes the hooks of a file's scopes. */
    readonly hooks: Inline<Pinned<Hooks>>,
    /** What `test_context_around::captureAsyncContext()` returned when an `aroundAll` hook last called `runSuite()`. */
    public asyncContext: Pinned<Strong> | null,
    /** if true, the describe callback threw an error. do not run any tests declared in this scope. */
    public failed: boolean,
    public task: Pinned<Strong> | null,
    readonly inherited: Pinned<InheritedOptions>,
  ) {}

  static create(id: ScopeId, base: Pinned<BaseScope>, inherited: Pinned<InheritedOptions>): Pinned<DescribeScope> {
    return new DescribeScope(
      id,
      base.moved(),
      /* entries */ new Vec<TestScheduleEntry>(),
      Hooks.default().moved(),
      /* asyncContext */ null,
      /* failed */ false,
      /* task */ null,
      inherited,
    );
  }

  /** `entries`: `Preload.entries` for the preload scope, else `BunTest.entries`. */
  appendHook(
    this: Pinned<DescribeScope>,
    entries: Pinned<AppendVec<Pinned<ExecutionEntry>, 4>>,
    tag: HookTag,
    callback: JSValue | null,
    cfg: Pinned<ExecutionEntryCfg>,
    base: Pinned<BaseScopeCfg>,
    phase: AddedInPhase,
  ): void {
    const entry = ExecutionEntry.create(null, callback, cfg, null, this, base, phase);
    // `create` drops the callback in a skipped scope, and a hook entry without one would be reported as a test.
    const old = entry.callback;
    entry.callback = null as Pinned<Strong> | null;
    const result = old !== null;
    entry.callback = old;
    if (!result) return;
    const vitest = callingIsVitest(cfg.calling);
    const createSlot = (around: [Around, AroundPhase] | null): EntryId => {
      const slotCfg = pinned(
        new ExecutionEntryCfg(
          cfg.timeout,
          { kind: CallingKind.Vitest, context: false },
          around,
          /* fixtures */ null,
          /* retryCount */ 0,
          /* repeatCount */ 0,
        ),
      );
      return ExecutionEntry.create(null, null, slotCfg, null, this, base, phase).pushTo(entries);
    };
    const hooks = pinned(this.hooks.moved());
    this.hooks.become(Hooks.default());
    const firstTeardownSlot = hooks.afterAll.length - hooks.teardownSlotsInAfterAll;
    if (tag === HookTag.BeforeAll && vitest) {
      const slot = createSlot(null);
      hooks.afterAll.insert(firstTeardownSlot, slot);
      hooks.teardownSlotsInAfterAll++;
      entry.teardown = slot;
    } else if (tag === HookTag.AroundAll) {
      const slot = createSlot([Around.All, AroundPhase.TearDown]);
      hooks.aroundAllTeardown.insert(0, slot);
      entry.teardown = slot;
    }
    const entry2 = entry.pushTo(entries);
    if ((tag === HookTag.AfterEach || tag === HookTag.AfterAll) && vitest) {
      // Vitest runs a scope's after-hooks in reverse registration order.
      hooks.entriesMut(tag).insert(0, entry2);
    } else if (tag === HookTag.AfterAll) {
      hooks.afterAll.insert(firstTeardownSlot, entry2);
    } else {
      hooks.entriesMut(tag).push(entry2);
    }
    this.hooks.become(hooks);
  }
}

const enum HookTag {
  BeforeAll,
  BeforeEach,
  AfterEach,
  AfterAll,
  AroundEach,
  AroundAll,
}

export class ExecutionEntryCfg implements Value {
  constructor(
    /** 0 = unlimited timeout */
    public timeout: u32,
    readonly calling: Calling,
    readonly around: [Around, AroundPhase] | null,
    readonly fixtures: JSValue | null,
    /** Number of times to retry a failed test (0 = no retries) */
    readonly retryCount: u32,
    /** Number of times to repeat a test (0 = run once, 1 = run twice, etc.) */
    readonly repeatCount: u32,
  ) {}
}

export const enum AddedInPhase {
  Preload,
  Collection,
  Execution,
}

export class ExecutionEntry implements Value {
  constructor(
    readonly base: Inline<Pinned<BaseScope>>,
    public callback: Pinned<Strong> | null,
    /** 0 = unlimited timeout */
    readonly timeout: u32,
    readonly calling: Calling,
    readonly around: [Around, AroundPhase] | null,
    readonly fixtures: Pinned<Strong> | null,
    readonly parameter: Pinned<Rc<ContextParameter | null, Gc<Ref<ContextParameter | null>>>> | null,
    readonly addedInPhase: AddedInPhase,
    /** Number of times to retry a failed test (0 = no retries) */
    readonly retryCount: u32,
    /** Number of times to repeat a test (0 = run once, 1 = run twice, etc.) */
    readonly repeatCount: u32,
    /** An entry with no callback until this Vitest `beforeAll` returns a function, or this `aroundAll` calls `runSuite()`. */
    public teardown: EntryId | null,
  ) {}

  static create(
    nameNotOwned: Bytes | null,
    cb: JSValue | null,
    cfg: Pinned<ExecutionEntryCfg>,
    parameter: Pinned<Rc<ContextParameter | null, Gc<Ref<ContextParameter | null>>>> | null,
    parent: Pinned<DescribeScope> | null,
    base: Pinned<BaseScopeCfg>,
    phase: AddedInPhase,
  ): Pinned<ExecutionEntry> {
    const base2 = BaseScope.init(base, nameNotOwned, parent, cb !== null);
    let callback: JSValue | null;
    if (cb !== null) {
      const mode = base2.mode;
      let holds: boolean;
      if (mode === ScopeMode.Skip) {
        holds = false;
      } else if (mode === ScopeMode.Todo) {
        const testRunner = JestRunner();
        holds = testRunner !== null && testRunner.runTodo;
      } else {
        holds = true;
      }
      callback = holds ? cb : null;
    } else {
      callback = null;
    }
    const strong = strongCellFrom(callback !== null ? strongCreate(callback) : null);
    const x = callback !== null ? cfg.fixtures : null;
    return new ExecutionEntry(
      base2.moved(),
      /* callback */ strong,
      cfg.timeout,
      cfg.calling,
      cfg.around,
      /* fixtures */ x !== null ? strongCreate(x) : null,
      parameter ??
        (callingIsVitest(cfg.calling) && phase !== AddedInPhase.Execution
          ? Rc.default_3<ContextParameter | null>(onceCellContextParameterDefault)
          : null),
      phase,
      cfg.retryCount,
      cfg.repeatCount,
      /* teardown */ null,
    );
  }

  pushTo(this: Pinned<ExecutionEntry>, entries: Pinned<AppendVec<Pinned<ExecutionEntry>, 4>>): EntryId {
    const preloadBit = this.addedInPhase === AddedInPhase.Preload ? ENTRY_ID_PRELOAD_BIT : 0;
    return (saturatingAddU32(1, entries.push(this)) | preloadBit) >>> 0;
  }
}

export const enum TestScheduleEntryKind {
  Describe,
  TestCallback,
}
export type TestScheduleEntry =
  | { readonly kind: TestScheduleEntryKind.Describe; readonly value: ScopeId }
  | { readonly kind: TestScheduleEntryKind.TestCallback; readonly value: EntryId };

export class OfRefData {
  static getRefCount(self: RefData | null): Aim<u32> | null {
    "use inline";
    return RefData.getRefCount(self);
  }

  static destructor(this_: RefData | null): void {
    "use inline";
    return RefData.destructor(this_);
  }

  static rcDeref(this_: RefData | null): void {
    "use inline";
    return rcDeref<RefData, typeof OfRefData>(this_, OfRefData);
  }
}
