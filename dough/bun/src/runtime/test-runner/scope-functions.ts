"use on demand";
import { Buf, trimAscii, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed, formatted, u32OfFloat } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { usizeOf } from "../../../rust/integers.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { JestRunner, captureTestLineNumber, formatLabel, formatVitestName, formatVitestTitle } from "../../ahead.ts";
import { isCi } from "../../bun-core/ci-info.ts";
import { FormatDouble, quote } from "../../bun-core/fmt.ts";
import { type JsError, ThrownJsError } from "../../bun-core/global.ts";
import { indexOfCharUsize, split, splitAny } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { CoreString, stringViewFromBytes, utf8BytesIntoVec, utf8BytesSlice } from "../../bun-core/string/index.ts";
import { Bun__JSValue__setPrototypeDirect } from "../../codegen/cpp.ts";
import {
  type CallbackOrOptions,
  CallbackOrOptionsKind,
  type DescriptionOrCallback,
  DescriptionOrCallbackKind,
  RetryKind,
  boundGetCached,
  boundSetCached,
  eachSetCached,
  jsScopeFunctionsFixturesSetCached,
  jsScopeFunctionsFromJs,
} from "../../codegen/generated-bindgen-bun-runtime.ts";
import { intoJsWrapper, jsLocalAsClassRef, jsWrapperToJs } from "../../jsc/bindgen.ts";
import { TestType } from "../../jsc/debugger.ts";
import type { WrapperGuard } from "../../jsc/index.ts";
import { CreateJSFunctionOptions, jsFunctionCreate } from "../../jsc/jsfunction.ts";
import { jsGlobalObjectCreateErrorInstance, jsGlobalObjectThrow, jsGlobalObjectThrowInvalidArguments } from "../../jsc/jsglobal-object.ts";
import {
  jsValueArrayIterator,
  jsValueCreateEmptyArray,
  jsValueCreateEmptyObject,
  jsValueGetClassName,
  jsValueGetIndex,
  jsValueGetLength,
  jsValueGetName,
  jsValueGetOwn,
  jsValueGetPrototype,
  jsValueIsArray,
  jsValueIsClass,
  jsValuePush,
  jsValuePutMayBeIndex,
  jsValueToUtf8,
  jsValueWithAsyncContextIfNeeded,
  jsValueWithoutAsyncContext,
} from "../../jsc/jsvalue.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import { cloneUtf8 } from "../../model/core/string.ts";
import { Bun__Bindgen__ScopeFunctions__create, Bun__ScopeFunctions__callAsFunction } from "../../model/jsc/bindgen/made.ts";
import { isEnabled, reportTestFound } from "../../model/jsc/debugger.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import { JSVALUE_UNDEFINED, JSVALUE_ZERO, type JSValue } from "../../model/jsc/js-value.ts";
import { markedArgumentBufferAppend, newMarkedArgumentBuffer2 } from "../../model/jsc/marked-argument-buffer.ts";
import { regularExpressionMatches } from "../../model/yarr.ts";
import {
  BaseScopeCfg,
  type BunTest,
  type Calling,
  CallingKind,
  ConcurrentMode,
  ExecutionEntryCfg,
  Flavor,
  GenericHookTag,
  Phase,
  ScopeMode,
  type Signature,
  SignatureKind,
  bunTestCloneActiveStrong,
  createHook,
  jsFnsCloneActiveStrong,
  scopeModeTagName,
  signatureFmt,
} from "./bun-test.ts";
import { Collection } from "./collection.ts";
import { showUnquoted } from "./expect.ts";
import { rejecting } from "./test-context.ts";
import { TestFixtures } from "./test-context-fixtures.ts";
import { type ContextParameter, ContextParameterKind, TEXT_LEFT_OUT, contextParameterOf } from "./test-context-parameter.ts";

const MODE_PRECEDENCE_TABLE: Inline<Bytes, 6> = new Uint8Array([0, 3, 2, 1, 1, 3]);

function FromFrom(mode: Mode): string {
  "use inline";
  if (mode === Mode.Describe) return "describe";
  return "test";
}

export const enum Mode {
  Describe,
  Test,
}

export class ScopeFunctions {
  constructor(
    readonly mode: Mode,
    readonly cfg: Inline<Pinned<BaseScopeCfg>>,
    /**
     * typically `.zero`. not Strong.Optional because codegen visits the C++ `m_each`
     * WriteBarrier on the JS wrapper (see `internalFields: ["each"]` in jest.bind.ts). This
     * field is kept in sync with that slot via `js::eachSetCached` in `createUnbound`.
     */
    readonly each: JSValue,
    readonly rows: Rows,
    /** The `TestFixtures` from `test.extend()`, else `.zero`. Kept alive the same way as `each`. */
    readonly fixtures: JSValue,
  ) {}

  static new(mode: Mode, cfg: Pinned<BaseScopeCfg>): ScopeFunctions {
    "use inline";
    return new ScopeFunctions(mode, cfg.copy(), /* each */ JSVALUE_ZERO, Rows.Each, /* fixtures */ JSVALUE_ZERO);
  }

  getSkip(): JSValue {
    "use inline";
    return this.genericExtend(
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.Inherit,
        /* selfMode */ ScopeMode.Skip,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("get .skip"),
      "skip",
    );
  }

  getTodo(): JSValue {
    "use inline";
    return this.genericExtend(
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.Inherit,
        /* selfMode */ ScopeMode.Todo,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("get .todo"),
      "todo",
    );
  }

  getFailing(): JSValue {
    "use inline";
    return this.genericExtend(
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.Inherit,
        /* selfMode */ ScopeMode.Failing,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("get .failing"),
      "failing",
    );
  }

  getFails(): JSValue {
    "use inline";
    return this.genericExtend(
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.Inherit,
        /* selfMode */ ScopeMode.Fails,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("get .fails"),
      "fails",
    );
  }

  getShuffle(): JSValue {
    "use inline";
    if (this.mode === Mode.Test) return JSVALUE_UNDEFINED;
    return this.genericExtend(
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.Inherit,
        /* selfMode */ ScopeMode.Normal,
        /* selfOnly */ false,
        /* selfShuffle */ true,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("get .shuffle"),
      "shuffle",
    );
  }

  getConcurrent(): JSValue {
    "use inline";
    return this.genericExtend(
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.Yes,
        /* selfMode */ ScopeMode.Normal,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("get .concurrent"),
      "concurrent",
    );
  }

  getSerial(): JSValue {
    "use inline";
    return this.genericExtend(
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.No,
        /* selfMode */ ScopeMode.Normal,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("get .serial"),
      "serial",
    );
  }

  getSequential(): JSValue {
    "use inline";
    return this.genericExtend(
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.No,
        /* selfMode */ ScopeMode.Normal,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("get .sequential"),
      "sequential",
    );
  }

  getOnly(): JSValue {
    "use inline";
    return this.genericExtend(
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.Inherit,
        /* selfMode */ ScopeMode.Normal,
        /* selfOnly */ true,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("get .only"),
      "only",
    );
  }

  if(condition: boolean): JSValue {
    "use inline";
    return this.genericIf(
      condition,
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.Inherit,
        /* selfMode */ ScopeMode.Skip,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("call .if()"),
      true,
      "if",
    );
  }

  runIf(condition: boolean): JSValue {
    "use inline";
    return this.genericIf(
      condition,
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.Inherit,
        /* selfMode */ ScopeMode.Skip,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("call .runIf()"),
      true,
      "runIf",
    );
  }

  skipIf(condition: boolean): JSValue {
    "use inline";
    return this.genericIf(
      condition,
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.Inherit,
        /* selfMode */ ScopeMode.Skip,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("call .skipIf()"),
      false,
      "skipIf",
    );
  }

  todoIf(condition: boolean): JSValue {
    "use inline";
    return this.genericIf(
      condition,
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.Inherit,
        /* selfMode */ ScopeMode.Todo,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("call .todoIf()"),
      false,
      "todoIf",
    );
  }

  failingIf(condition: boolean): JSValue {
    "use inline";
    return this.genericIf(
      condition,
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.Inherit,
        /* selfMode */ ScopeMode.Failing,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("call .failingIf()"),
      false,
      "failingIf",
    );
  }

  concurrentIf(condition: boolean): JSValue {
    "use inline";
    return this.genericIf(
      condition,
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.Yes,
        /* selfMode */ ScopeMode.Normal,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("call .concurrentIf()"),
      false,
      "concurrentIf",
    );
  }

  serialIf(condition: boolean): JSValue {
    "use inline";
    return this.genericIf(
      condition,
      new BaseScopeCfg(
        Flavor.Jest,
        /* selfConcurrent */ ConcurrentMode.No,
        /* selfMode */ ScopeMode.Normal,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
      letters("call .serialIf()"),
      false,
      "serialIf",
    );
  }

  withEach(table: JSValue, values: Lasting<JSValue[]>): JSValue {
    "use inline";
    return this.withRows(table, values, Rows.Each, this.cfg.flavor, "each");
  }

  /** `.for()` and `.extend()` use Vitest semantics even when `this` came from "bun:test". */
  for(table: JSValue, values: Lasting<JSValue[]>): JSValue {
    "use inline";
    return this.withRows(table, values, Rows.For, Flavor.Vitest, "for");
  }

  extend(name: JSValue, options: JSValue, value: JSValue): JSValue {
    const fixtures = this.defineFixtures([name, options, value], "test.extend()", false);
    const cfg = pinned(
      new BaseScopeCfg(
        Flavor.Vitest,
        /* selfConcurrent */ ConcurrentMode.Inherit,
        /* selfMode */ ScopeMode.Normal,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
    );
    const base = ScopeFunctions.new(Mode.Test, cfg);
    return createBound(new ScopeFunctions(base.mode, base.cfg.copy(), base.each, base.rows, fixtures), "test");
  }

  override(thisValue: unknown, name: JSValue, options: JSValue, value: JSValue): JSValue {
    if (this.fixtures.isEmpty())
      throw new ThrownJsError(jsGlobalObjectThrow("test.override() can only be called on a function that test.extend() returned"));
    this.defineFixtures([name, options, value], "test.override()", true);
    return boundGetCached(jsWrapperToJs(thisValue)) ?? JSVALUE_UNDEFINED;
  }

  defineFixtures(arguments_: [JSValue, JSValue, JSValue], signature: string, isOverride: boolean): JSValue {
    if (this.mode === Mode.Describe) {
      throw new ThrownJsError(jsGlobalObjectThrow(`${signature} cannot be called on ${displayed(this)}`));
    }
    const buntest = bunTestCloneActiveStrong();
    try {
      const collecting = buntest !== null && buntest.it.value.phase === Phase.Collection ? buntest.it.value : null;
      if (isOverride && buntest !== null && collecting === null) {
        throw new ThrownJsError(jsGlobalObjectThrow(`Cannot call ${signature} inside a test. Call it inside describe() instead.`));
      }
      return TestFixtures.define(arguments_, signature, this.fixtures, collecting, isOverride);
    } finally {
      if (buntest !== null) buntest.drop();
    }
  }

  hook(tag: GenericHookTag): JSValue {
    "use inline";
    if (this.mode === Mode.Describe) return JSVALUE_UNDEFINED;
    const thisValue = this.fixtures.isEmpty() ? JSVALUE_UNDEFINED : this.fixtures;
    return createHook(tag, this.cfg.flavor, thisValue);
  }

  getBeforeAll(): JSValue {
    "use inline";
    return this.hook(GenericHookTag.BeforeAll);
  }

  getBeforeEach(): JSValue {
    "use inline";
    return this.hook(GenericHookTag.BeforeEach);
  }

  getAfterEach(): JSValue {
    "use inline";
    return this.hook(GenericHookTag.AfterEach);
  }

  getAfterAll(): JSValue {
    "use inline";
    return this.hook(GenericHookTag.AfterAll);
  }

  getAroundEach(): JSValue {
    "use inline";
    return this.hook(GenericHookTag.AroundEach);
  }

  getAroundAll(): JSValue {
    "use inline";
    return this.hook(GenericHookTag.AroundAll);
  }

  getDescribe(): JSValue {
    if (this.mode === Mode.Describe) return JSVALUE_UNDEFINED;
    const cfg = pinned(
      new BaseScopeCfg(
        this.cfg.flavor,
        /* selfConcurrent */ ConcurrentMode.Inherit,
        /* selfMode */ ScopeMode.Normal,
        /* selfOnly */ false,
        /* selfShuffle */ false,
        /* testIdForDebugger */ 0,
        /* lineNo */ 0,
      ),
    );
    return createBound(ScopeFunctions.new(Mode.Describe, cfg), "describe");
  }

  /** A tagged template call passes its substitutions as `values`. */
  withRows(array: JSValue, values: Lasting<JSValue[]>, rows: Rows, flavor: Flavor, name: string): JSValue {
    if (array.isUndefinedOrNull() || !jsValueIsArray(array)) {
      throw new ThrownJsError(jsGlobalObjectThrow(`Expected array, got ${formatted(f => showUnquoted(array)(f))}`));
    }
    if (!this.each.isEmpty()) {
      throw new ThrownJsError(jsGlobalObjectThrow(`Cannot ${name} on ${displayed(this)}`));
    }
    const array2 = templateRows(array, values, flavor) ?? array;
    const cfg = pinned(
      new BaseScopeCfg(
        flavor,
        this.cfg.selfConcurrent,
        this.cfg.selfMode,
        this.cfg.selfOnly,
        this.cfg.selfShuffle,
        this.cfg.testIdForDebugger,
        this.cfg.lineNo,
      ),
    );
    return createBound(new ScopeFunctions(this.mode, cfg.copy(), /* each */ array2, rows, this.fixtures), name);
  }

  enqueueDescribeOrTestCallback(
    bunTest: BunTest,
    callback: JSValue | null,
    description: Bytes | null,
    options: Pinned<ParseArgumentsOptions>,
    calling: Calling,
    parameter: Pinned<Rc<ContextParameter | null, Gc<Ref<ContextParameter | null>>>> | null,
    lineNo: u32,
  ): void {
    // only allow in collection phase
    // ok
    switch (bunTest.phase) {
      case Phase.Collection:
        break;
      case Phase.Execution:
        throw new ThrownJsError(jsGlobalObjectThrow(`Cannot call ${displayed(this)}() inside a test. Call it inside describe() instead.`));
      default:
        throw new ThrownJsError(jsGlobalObjectThrow(`Cannot call ${displayed(this)}() after the test run has completed`));
    }
    // handle test reporter agent for debugger
    const vm = bunVm();
    let testIdForDebugger: i32 = 0;
    const debugger_ = vm.debugger_;
    if (debugger_ !== null) {
      if (isEnabled(debugger_.testReporterAgent)) {
        debugger_.testReporterAgent.nextTestId = (debugger_.testReporterAgent.nextTestId + 1) | 0;
        const id = debugger_.testReporterAgent.nextTestId;
        const name = stringViewFromBytes(description ?? letters("(unnamed)"));
        const describescope = bunTest.activeScope();
        const describescopeParentId = describescope.base.testIdForDebugger;
        const parentId = describescopeParentId === 0 ? -1 : describescopeParentId;
        const mode = this.mode;
        reportTestFound(debugger_.testReporterAgent, id, name, mode === Mode.Describe ? TestType.Describe : TestType.Test, parentId);
        testIdForDebugger = id;
      }
    }
    const base = pinned(this.cfg.copy());
    const fails = options.inherited.fails;
    options.modifiers.withApply(base, fails !== null && this.mode === Mode.Test ? fails : null);
    if (
      callback === null &&
      (base.selfMode === ScopeMode.Normal || base.selfMode === ScopeMode.Failing || base.selfMode === ScopeMode.Fails)
    )
      base.selfMode = ScopeMode.Todo;
    base.lineNo = lineNo;
    base.testIdForDebugger = testIdForDebugger;
    // Use the file's default concurrent setting (determined once when entering the file)
    // or the global concurrent flag from the runner
    if (bunTest.defaultConcurrent || bunTest.reporter.jest.concurrent) {
      // Only set to concurrent if still inheriting
      if (base.selfConcurrent === ConcurrentMode.Inherit) base.selfConcurrent = ConcurrentMode.Yes as ConcurrentMode;
    }
    if (this.mode === Mode.Describe) {
      let inherited: Pinned<InheritedOptions>;
      if (this.cfg.flavor === Flavor.Vitest) {
        inherited = options.inherited;
      } else {
        const result = bunTest.activeScope();
        inherited = new InheritedOptions(
          result.inherited.timeout,
          result.inherited.retry,
          result.inherited.repeats,
          result.inherited.fails,
          options.inherited.shuffle,
        );
      }
      const newScope = bunTest.appendDescribe(description, base, inherited);
      Collection.enqueueDescribeCallback(bunTest, newScope, callback);
    } else {
      // check for filter match
      let matchesFilter: boolean = true;
      const filterRegex = bunTest.reporter.jest.filterRegex;
      if (filterRegex !== null) {
        const filterBuffer = pinned(bunTest.collection.filterBuffer.taken());
        const len = pinned(new Measure(0));
        filterNames(len, description, bunTest);
        filterBuffer.resize(len.len, 0);
        const rem = pinned(new Write(filterBuffer.bytes()));
        filterNames(rem, description, bunTest);
        const str = stringViewFromBytes(filterBuffer.bytes());
        matchesFilter = regularExpressionMatches(filterRegex, str);
        filterBuffer.length = 0;
        bunTest.collection.filterBuffer.become(filterBuffer);
      }
      if (!matchesFilter) base.selfMode = ScopeMode.FilteredOut as ScopeMode;
      let callback2: JSValue | null = matchesFilter ? callback : null;
      let parameterOfCallback: Pinned<Rc<ContextParameter | null, Gc<Ref<ContextParameter | null>>>> | null = null;
      if (parameter !== null && callback2 !== null) {
        let call: string;
        let ordinal: string;
        if (this.each.isEmpty()) {
          call = "()";
          ordinal = "first";
        } else {
          call = "";
          ordinal = "second";
        }
        const why = "fixtures are chosen by the properties it destructures";
        const box = parameter.it.value;
        const contextParameter = box.value ?? { kind: ContextParameterKind.Absent };
        let error: JSValue | null;
        switch (contextParameter.kind) {
          case ContextParameterKind.Absent:
          case ContextParameterKind.Properties:
            error = null;
            break;
          case ContextParameterKind.RestProperty:
            error = jsGlobalObjectCreateErrorInstance(
              `${displayed(this)}${call} expects the ${ordinal} parameter of its callback not to have a rest property: ${why}`,
            );
            break;
          case ContextParameterKind.Other:
            if (contextParameter.value !== null) {
              const received = contextParameter.value;
              error = jsGlobalObjectCreateErrorInstance(
                `${displayed(this)}${call} expects the ${ordinal} parameter of its callback to be an object destructuring pattern, received ${displayed(quote(received))}: ${why}`,
              );
              break;
            }
            if (contextParameter.value === null) {
              error = jsGlobalObjectCreateErrorInstance(
                `${displayed(this)}${call} expects the ${ordinal} parameter of its callback to be an object destructuring pattern: ${why}`,
              );
              break;
            }
            unreachable();
          case ContextParameterKind.TextLeftOut:
            error = jsGlobalObjectCreateErrorInstance(`${displayed(this)}${call}: ${TEXT_LEFT_OUT}`);
            break;
        }
        if (error !== null) callback2 = rejecting(error);
        else parameterOfCallback = Rc.another(parameter.it);
        if (TestFixtures.hasScopeBeyondTest(this.fixtures)) bunTest.expectFileScopedFixtures();
      }
      const fixtures = !this.fixtures.isEmpty() ? this.fixtures : null;
      const timeout = options.timeout;
      const retryCount = options.retry ?? 0;
      const repeatCount = options.repeats;
      bunTest.appendTest(
        description,
        callback2,
        new ExecutionEntryCfg(timeout, calling, /* around */ null, fixtures, retryCount, repeatCount),
        parameterOfCallback,
        base,
      );
    }
  }

  genericIf(condition: boolean, conditionalCfg: Pinned<BaseScopeCfg>, name: Bytes, invert: boolean, fnName: string): JSValue {
    if (condition !== invert) return this.genericExtend(conditionalCfg, name, fnName);
    return createBound(new ScopeFunctions(this.mode, this.cfg.copy(), this.each, this.rows, this.fixtures), fnName);
  }

  genericExtend(cfg: Pinned<BaseScopeCfg>, name: Bytes, fnName: string): JSValue {
    const selfMode = cfg.selfMode;
    if ((selfMode === ScopeMode.Failing || selfMode === ScopeMode.Fails) && this.mode === Mode.Describe) {
      throw new ThrownJsError(jsGlobalObjectThrow(`Cannot ${asUtf8(name)} on ${displayed(this)}`));
    }
    if (cfg.selfOnly) errorInCi(letters(".only"));
    // As in Jest and Vitest, modifiers form a set. Repeating one is a no-op, and skip beats todo beats failing.
    const base = pinned(this.cfg.copy());
    const added = pinned(cfg.copy());
    base.selfOnly &&= !added.selfOnly;
    if (base.selfConcurrent === added.selfConcurrent) base.selfConcurrent = ConcurrentMode.Inherit as ConcurrentMode;
    if (modePrecedence(base.selfMode) > modePrecedence(added.selfMode)) added.selfMode = ScopeMode.Normal;
    else base.selfMode = ScopeMode.Normal;
    const extended = base.extend(added);
    if (extended === null) {
      throw new ThrownJsError(jsGlobalObjectThrow(`Cannot ${asUtf8(name)} on ${displayed(this)}`));
    }
    return createBound(new ScopeFunctions(this.mode, /* cfg */ extended.copy(), this.each, this.rows, this.fixtures), fnName);
  }

  fmt(f: Formatter): true | null {
    f.add(FromFrom(this.mode));
    switch (this.cfg.selfConcurrent) {
      case ConcurrentMode.Yes:
        f.add(".concurrent");
        break;
      case ConcurrentMode.No:
        f.add(".serial");
        break;
      default:
        break;
    }
    if (this.cfg.selfMode !== ScopeMode.Normal) {
      f.add(`.${scopeModeTagName(this.cfg.selfMode)}`);
    }
    if (this.cfg.selfOnly) f.add(".only");
    if (this.cfg.selfShuffle) f.add(".shuffle");
    if (!this.each.isEmpty()) f.add(this.rows === Rows.For ? ".for()" : ".each()");
    return true;
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ScopeFunctions__create(global, structure);
  }

  toJs(): JSValue {
    return jsWrapperToJs(intoJsWrapper(this, ScopeFunctions));
  }

  static fromJs(value: JSValue): WrapperGuard<ScopeFunctions> | null {
    "use inline";
    return jsScopeFunctionsFromJs(value);
  }
}

const enum Rows {
  Each,
  /** `.for()` passes the row as the first argument, before the test context. */
  For,
}

/** Turns a tagged-template `.each` table into one object per row, keyed by the headings on the first line. */
function templateRows(strings: JSValue, values: Lasting<JSValue[]>, flavor: Flavor): JSValue | null {
  if (flavor === Flavor.Vitest) return vitestTemplateRows(strings, values);
  const jsValue = jsValueGetOwn(strings, CoreString.staticString("raw"));
  if (!(jsValue !== null && jsValueIsArray(jsValue))) return null;
  const beforeFirstValue = jsValueToUtf8(jsValueGetIndex(strings, 0));
  const firstLine = splitAny(trimAscii(utf8BytesSlice(beforeFirstValue)), letters("\r\n")).next() ?? NOTHING;
  const iterator = split(firstLine, letters("|"));
  const headings = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) headings.push(trimAscii(next));
  if (values.length === 0 || !(values.length % headings.length === 0)) {
    throw new ThrownJsError(
      jsGlobalObjectThrow(
        `Expected a value for each of the ${headings.length} headings "${asUtf8(firstLine)}" in every row of the table, received ${values.length} values`,
      ),
    );
  }
  return tableRows(headings.all(), values);
}

function tableRows(headings: Lasting<Bytes[]>, values: Lasting<JSValue[]>): JSValue {
  const rows = jsValueCreateEmptyArray(0);
  const size = headings.length;
  const count = Math.trunc(values.length / size);
  for (let i = 0; i < count; i++) {
    const from = i * size;
    const to = from + size;
    const rowValues = subarray(values, from, to);
    const row = jsValueCreateEmptyObject(headings.length);
    const count2 = Math.min(headings.length, rowValues.length);
    for (let i2 = 0; i2 < count2; i2++) {
      const heading = headings[i2];
      const value = rowValues[i2];
      jsValuePutMayBeIndex(row, cloneUtf8(heading), value);
    }
    jsValuePush(rows, row);
  }
  return rows;
}

/** Vitest's `formatTemplateString(cases, args)`. It takes any array followed by arguments and drops an incomplete last row. */
function vitestTemplateRows(strings: JSValue, values: Lasting<JSValue[]>): JSValue | null {
  if (values.length === 0) return null;
  // `cases.join("").trim().replace(/ /g, "").split("\n")[0].split("|")`
  const joined = pinned(new Buf());
  const iter = jsValueArrayIterator(strings);
  for (let string_ = iter.next(); string_ !== null; string_ = iter.next()) {
    if (!string_.isUndefinedOrNull()) joined.add(utf8BytesSlice(jsValueToUtf8(string_)));
  }
  const trimmed = trimJsWhitespace(joined.bytes());
  const firstLine = trimmed.subarray(0, indexOfCharUsize(trimmed, 10) ?? trimmed.length);
  const firstLine2 = pinned(new Buf());
  for (const item of firstLine) {
    if (item === ch(" ")) continue;
    firstLine2.push(item);
  }
  const iterator = split(firstLine2.bytes(), letters("|"));
  const headings = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) headings.push(next);
  return tableRows(headings.all(), values);
}

export function callAsFunction(
  thisValue: JSValue,
  first: [DescriptionOrCallback, JSValue],
  second: CallbackOrOptions,
  third: CallbackOrOptions,
): void {
  const this_ = jsLocalAsClassRef<ScopeFunctions, typeof ScopeFunctions>(thisValue, ScopeFunctions);
  if (this_ === null) throw new ThrownJsError(jsGlobalObjectThrow("Expected callee to be ScopeFunctions"));
  const lineNo = captureTestLineNumber();
  const buntest = jsFnsCloneActiveStrong({ kind: SignatureKind.ScopeFunctions, value: this_.native });
  let buntestLives = true;
  try {
    const isVitest = this_.native.cfg.flavor === Flavor.Vitest;
    // In Vitest, a test or describe block without a callback is a todo.
    const selfMode = this_.native.cfg.selfMode;
    const callbackMode =
      selfMode === ScopeMode.Skip || selfMode === ScopeMode.Todo
        ? CallbackMode.Allow
        : isVitest
          ? CallbackMode.Allow
          : CallbackMode.Require;
    const args = parseArguments(
      first,
      second,
      third,
      { kind: SignatureKind.ScopeFunctions, value: this_.native },
      new ParseArgumentsCfg(callbackMode, FunctionKind.TestOrDescribe, buntest.it.value.activeScope().inherited),
    );
    // In Jest, a parameter past the row's values is a `done` callback.
    const callback = args.callback;
    const callbackLength = callback !== null && !isVitest ? usizeOf(jsValueGetLength(jsValueWithoutAsyncContext(callback))) : 0;
    const argsCallback = args.callback;
    const parameter =
      argsCallback !== null && !this_.native.fixtures.isEmpty() && this_.native.mode === Mode.Test
        ? Rc.of<ContextParameter | null, Gc<Ref<ContextParameter | null>>>(
            boxed(
              this_.native.each.isEmpty()
                ? contextParameterOf(argsCallback, 0)
                : this_.native.rows === Rows.For
                  ? contextParameterOf(argsCallback, 1)
                  : { kind: ContextParameterKind.Absent },
            ),
          )
        : null;
    if (!this_.native.each.isEmpty()) {
      if (this_.native.each.isUndefinedOrNull() || !jsValueIsArray(this_.native.each)) {
        throw new ThrownJsError(jsGlobalObjectThrow(`Expected array, got ${formatted(f => showUnquoted(this_.native.each)(f))}`));
      }
      // Vitest only spreads the rows if every row is an array.
      let spreadRows = this_.native.rows === Rows.Each;
      if (spreadRows && isVitest) {
        const rows = jsValueArrayIterator(this_.native.each);
        for (let row = rows.next(); row !== null; row = rows.next()) {
          const more = jsValueIsArray(row);
          spreadRows &&= more;
        }
      }
      const iter = jsValueArrayIterator(this_.native.each);
      let testIdx: usize = 0;
      for (;;) {
        const item = iter.next();
        if (item === null) break;
        if (item.isEmpty()) break;
        // Root the gathered args for the GC across the `formatLabel`/`bind`
        // allocations below. `MarkedArgumentBuffer` stack-roots every appended
        // value for the duration of the closure; the plain `Vec<JSValue>`
        // mirrors it because `formatLabel`/`bind` need a slice view (the
        // buffer exposes no `asSlice`/`len`).
        newMarkedArgumentBuffer2(rooted => {
          markedArgumentBufferAppend(rooted, item);
          const argsList = pinned(new Vec<JSValue>());
          if (jsValueIsArray(item)) {
            // Spread array as args_list (matching Jest & Vitest)
            const itemIter = jsValueArrayIterator(item);
            for (let arrayItem = itemIter.next(); arrayItem !== null; arrayItem = itemIter.next()) {
              markedArgumentBufferAppend(rooted, arrayItem);
              argsList.push(arrayItem);
            }
          } else {
            argsList.push(item);
          }
          const description = args.description;
          let formattedLabel: Pinned<Buf> | null;
          done2: {
            if (description !== null) {
              const desc = description.bytes();
              if (isVitest && this_.native.rows === Rows.For && item.isUndefinedOrNull()) {
                // Vitest's `toArray(item)` turns null and undefined into an empty array.
                formattedLabel = formatVitestTitle(desc, [], testIdx);
                break done2;
              }
            }
            done3: {
              if (description !== null) {
                const desc = description.bytes();
                if (isVitest) {
                  formattedLabel = formatVitestTitle(desc, argsList.all(), testIdx);
                  break done3;
                }
              }
              if (description !== null) {
                const desc = description.bytes();
                formattedLabel = Buf.of(formatLabel(desc, argsList.all(), testIdx));
              } else {
                formattedLabel = null;
              }
            }
          }
          const callbackArgs: Lasting<JSValue[]> = spreadRows ? argsList.all() : [item];
          const cb = args.callback;
          let bound: JSValue | null;
          if (cb !== null) {
            const bound2 = jsValueWithoutAsyncContext(cb).withBind(item, CoreString.staticString("cb"), 0, callbackArgs);
            bound = jsValueWithAsyncContextIfNeeded(bound2);
          } else {
            bound = null;
          }
          this_.native.enqueueDescribeOrTestCallback(
            buntest.it.value,
            bound,
            formattedLabel !== null ? formattedLabel.bytes() : null,
            args.options,
            isVitest
              ? { kind: CallingKind.Vitest, context: this_.native.rows === Rows.For }
              : { kind: CallingKind.Jest, done: callbackLength > argsList.length },
            parameter,
            lineNo,
          );
        });
        testIdx++;
      }
    } else {
      const description = args.description;
      this_.native.enqueueDescribeOrTestCallback(
        buntest.it.value,
        args.callback,
        description !== null ? description.bytes() : null,
        args.options,
        isVitest ? { kind: CallingKind.Vitest, context: true } : { kind: CallingKind.Jest, done: callbackLength >= 1 },
        parameter,
        lineNo,
      );
    }
    return;
  } finally {
    if (buntestLives) buntest.drop();
  }
}

class Measure implements Value {
  constructor(public len: usize) {}

  writeEnd(this: Pinned<Measure>, write: Bytes): void {
    this.len += write.length;
  }
}

class Write implements Value {
  constructor(public buf: Bytes) {}

  writeEnd(this: Pinned<Write>, write: Bytes): void {
    if (this.buf.length < write.length) return;
    const dstStart = this.buf.length - write.length;
    this.buf.set(write, dstStart);
    const buf = this.buf;
    this.buf = NOTHING;
    this.buf = buf.subarray(0, dstStart);
  }
}

function filterNames<R extends { writeEnd(write: Bytes): void }>(rem: R, description: Bytes | null, bunTest: BunTest): void {
  rem.writeEnd(description ?? NOTHING);
  const iterator = bunTest.scopesFrom(bunTest.collection.activeScope);
  for (let scope = iterator.iteratorNext(); scope !== null; scope = iterator.iteratorNext()) {
    const name = scope.base.name;
    if (name !== null) {
      rem.writeEnd(SEP);
      rem.writeEnd(name);
    }
  }
}

const SEP: Bytes = bytesOf(" ");

function modePrecedence(mode: ScopeMode): u8 {
  return MODE_PRECEDENCE_TABLE[mode];
}

function errorInCi(signature: Bytes): void {
  "use inline";
  if (isCi()) {
    throw new ThrownJsError(
      jsGlobalObjectThrow(
        `${asUtf8(signature)} is disabled in CI environments to prevent accidentally skipping tests. To override, set the environment variable CI=false.`,
      ),
    );
  }
}

class ParseArgumentsResult implements Value {
  constructor(
    public description: Pinned<Buf> | null,
    public callback: JSValue | null,
    readonly options: Inline<Pinned<ParseArgumentsOptions>>,
  ) {}
}

class ParseArgumentsOptions implements Value {
  constructor(
    public timeout: u32,
    public retry: u32 | null,
    public repeats: u32,
    public inherited: Pinned<InheritedOptions>,
    public modifiers: ModifierOptions,
  ) {}

  moved(): ParseArgumentsOptions {
    return new ParseArgumentsOptions(this.timeout, this.retry, this.repeats, this.inherited, this.modifiers);
  }

  static default(): Pinned<ParseArgumentsOptions> {
    "use inline";
    return new ParseArgumentsOptions(
      /* timeout */ 0,
      /* retry */ null,
      /* repeats */ 0,
      InheritedOptions.default(),
      /* modifiers */ ModifierOptions.default(),
    );
  }
}

export class InheritedOptions implements Value {
  constructor(
    public timeout: u32 | null,
    readonly retry: u32 | null,
    readonly repeats: u32 | null,
    readonly fails: boolean | null,
    readonly shuffle: boolean | null,
  ) {}

  static default(): Pinned<InheritedOptions> {
    return new InheritedOptions(/* timeout */ null, /* retry */ null, /* repeats */ null, /* fails */ null, /* shuffle */ null);
  }
}

/** In Vitest, `test(name, { skip: true }, fn)` means `test.skip(name, fn)`, and `{ skip: false }` undoes `test.skip`. */
class ModifierOptions implements Value {
  constructor(
    readonly only: boolean | null,
    readonly skip: boolean | null,
    readonly todo: boolean | null,
    readonly concurrent: boolean | null,
  ) {}

  static default(): ModifierOptions {
    return new ModifierOptions(/* only */ null, /* skip */ null, /* todo */ null, /* concurrent */ null);
  }

  withApply(cfg: Pinned<BaseScopeCfg>, fails: boolean | null): void {
    const concurrent = this.concurrent;
    if (concurrent !== null) cfg.selfConcurrent = concurrent ? ConcurrentMode.Yes : ConcurrentMode.No;
    if ((this.only ?? this.skip ?? this.todo ?? fails) === null) return;
    if (this.only === true) errorInCi(letters(".only"));
    cfg.selfOnly = this.only ?? cfg.selfOnly;
    const has = (option: boolean | null, mode: ScopeMode): boolean => option ?? cfg.selfMode === mode;
    cfg.selfMode =
      !cfg.selfOnly && has(this.skip, ScopeMode.Skip)
        ? ScopeMode.Skip
        : !cfg.selfOnly && has(this.todo, ScopeMode.Todo)
          ? ScopeMode.Todo
          : has(fails, ScopeMode.Fails)
            ? ScopeMode.Fails
            : cfg.selfMode === ScopeMode.Failing
              ? ScopeMode.Failing
              : ScopeMode.Normal;
  }
}

export const enum CallbackMode {
  Require,
  Allow,
}

export const enum FunctionKind {
  TestOrDescribe,
  Hook,
  VitestHook,
}

export class ParseArgumentsCfg implements Value {
  constructor(
    readonly callback: CallbackMode,
    readonly kind: FunctionKind,
    readonly inherited: Pinned<InheritedOptions>,
  ) {}
}

/** What a test is called that is named after a class or a function. */
function nameOfCallable(callable: JSValue, signature: Signature): Buf {
  if (jsValueIsClass(callable)) {
    const className = jsValueGetClassName(callable);
    if (!className.isEmpty()) return className.toOwnedSlice();
    return jsValueGetName(callable).toOwnedSlice();
  }
  const name = jsValueGetName(callable);
  if (name.getLength() > 0) return name.toOwnedSlice();
  throw new ThrownJsError(
    jsGlobalObjectThrow(
      `${formatted(f => signatureFmt(signature, f))}() expects first argument to be a named class, named function, number, or string`,
    ),
  );
}

/** `firstValue` is the first argument itself. Only Vitest's `test` and `describe` read it. */
export function parseArguments(
  given: [DescriptionOrCallback, JSValue],
  second: CallbackOrOptions,
  third: CallbackOrOptions,
  signature: Signature,
  cfg: ParseArgumentsCfg,
): Pinned<ParseArgumentsResult> {
  const [description2, firstValue] = given;
  const isVitest = signature.kind === SignatureKind.ScopeFunctions && signature.value.cfg.flavor === Flavor.Vitest;
  // Vitest names a test after any value.
  if (description2.kind === DescriptionOrCallbackKind.Other && !isVitest) {
    let error: JsError;
    if (cfg.kind === FunctionKind.TestOrDescribe) {
      error = jsGlobalObjectThrowInvalidArguments("The first argument must be a named class, named function, number, or string");
    } else {
      error = jsGlobalObjectThrowInvalidArguments(`${formatted(f => signatureFmt(signature, f))} expects a function as the first argument`);
    }
    throw new ThrownJsError(error);
  }
  const all: Lasting<[CallbackOrOptions, string][]> = [
    [second, "second"],
    [third, "third"],
  ];
  for (const [argument, ordinal] of all) {
    if (argument.kind === CallbackOrOptionsKind.Other) {
      let error: JsError;
      if (cfg.kind === FunctionKind.TestOrDescribe) {
        error = jsGlobalObjectThrowInvalidArguments(`The ${ordinal} argument must be a function, number, or object`);
      } else {
        error = jsGlobalObjectThrowInvalidArguments(
          `${formatted(f => signatureFmt(signature, f))} expects a number or object as the ${ordinal} argument`,
        );
      }
      throw new ThrownJsError(error);
    }
  }
  let isFirstTheName = !(second.kind === CallbackOrOptionsKind.None && third.kind === CallbackOrOptionsKind.None);
  let description: DescriptionOrCallback;
  let callback: CallbackOrOptions;
  let options: CallbackOrOptions;
  if (
    description2.kind === DescriptionOrCallbackKind.Function &&
    (second.kind === CallbackOrOptionsKind.None ||
      second.kind === CallbackOrOptionsKind.Timeout ||
      second.kind === CallbackOrOptionsKind.Options) &&
    third.kind === CallbackOrOptionsKind.None
  ) {
    const callback2 = description2.value;
    // callback
    // callback, options
    isFirstTheName = false;
    description = { kind: DescriptionOrCallbackKind.None };
    callback = { kind: CallbackOrOptionsKind.Callback, value: callback2 };
    options = second;
  } else if (
    (second.kind === CallbackOrOptionsKind.Timeout || second.kind === CallbackOrOptionsKind.Options) &&
    third.kind === CallbackOrOptionsKind.None &&
    isVitest
  ) {
    // description, options
    // description
    // description, callback
    // description, callback, options
    // description, options, callback
    description = description2;
    callback = { kind: CallbackOrOptionsKind.None };
    options = second;
  } else if (second.kind === CallbackOrOptionsKind.Callback || third.kind === CallbackOrOptionsKind.None) {
    description = description2;
    callback = second;
    options = third;
  } else {
    description = description2;
    callback = third;
    options = second;
  }
  let resultCallback: JSValue | null;
  if (callback.kind === CallbackOrOptionsKind.Callback) {
    const callback2 = callback.value;
    resultCallback = jsValueWithAsyncContextIfNeeded(callback2);
  } else if (callback.kind === CallbackOrOptionsKind.None && cfg.callback !== CallbackMode.Require) {
    resultCallback = null;
  } else {
    const ordinal = cfg.kind === FunctionKind.TestOrDescribe ? "second" : "first";
    throw new ThrownJsError(
      jsGlobalObjectThrow(`${formatted(f => signatureFmt(signature, f))} expects a function as the ${ordinal} argument`),
    );
  }
  const result = pinned(new ParseArgumentsResult(null, resultCallback, ParseArgumentsOptions.default().moved()));
  let timeoutOption: number | null = null;
  let repeatsOption: u32 | null = null;
  let failsOption: boolean | null =
    signature.kind === SignatureKind.ScopeFunctions && signature.value.cfg.selfMode === ScopeMode.Fails ? true : null;
  let shuffleOption: boolean | null = null;
  switch (options.kind) {
    case CallbackOrOptionsKind.None:
    case CallbackOrOptionsKind.Other:
      break;
    case CallbackOrOptionsKind.Timeout: {
      const timeout = options.value;
      timeoutOption = timeout;
      break;
    }
    case CallbackOrOptionsKind.Callback:
      throw new ThrownJsError(
        jsGlobalObjectThrow(`${formatted(f => signatureFmt(signature, f))}() expects options to be a number or object, not a function`),
      );
    case CallbackOrOptionsKind.Options: {
      const options2 = options.value;
      timeoutOption = options2.timeout;
      // Lossy cast: Rust `as` saturates on overflow/NaN.
      const retry = options2.retry;
      let x: u32 | null;
      if (retry === null) {
        x = null;
      } else if (retry !== null && retry.kind === RetryKind.Count) {
        const count = retry.value;
        x = u32OfFloat(count);
      } else {
        if (retry !== null && retry.kind === RetryKind.Options && isVitest) {
          const retry2 = retry.value;
          x = u32OfFloat(retry2.count ?? 0);
        } else {
          throw new ThrownJsError(jsGlobalObjectThrow(`${formatted(f => signatureFmt(signature, f))}() expects retry to be a number`));
        }
      }
      result.options.retry = x;
      const repeats = options2.repeats;
      if (repeats !== null) {
        if (!isVitest && result.options.retry !== null && result.options.retry !== 0) {
          throw new ThrownJsError(
            jsGlobalObjectThrow(`${formatted(f => signatureFmt(signature, f))}(): Cannot set both retry and repeats`),
          );
        }
        repeatsOption = u32OfFloat(repeats);
      }
      if (isVitest) {
        result.options.modifiers = new ModifierOptions(
          options2.only,
          options2.skip,
          options2.todo,
          options2.sequential !== true && options2.concurrent,
        );
        failsOption = options2.fails ?? failsOption;
        shuffleOption = options2.shuffle;
      }
      break;
    }
  }
  let buf: Pinned<Buf> | null;
  if (isVitest && cfg.kind === FunctionKind.TestOrDescribe && (isFirstTheName || description.kind !== DescriptionOrCallbackKind.None)) {
    buf = formatVitestName(firstValue);
  } else {
    switch (description.kind) {
      case DescriptionOrCallbackKind.None:
      case DescriptionOrCallbackKind.Other:
        buf = null;
        break;
      case DescriptionOrCallbackKind.Function: {
        const callable = description.value;
        buf = nameOfCallable(callable, signature);
        break;
      }
      case DescriptionOrCallbackKind.Text: {
        const text = description.value;
        buf = utf8BytesIntoVec(text);
        break;
      }
      case DescriptionOrCallbackKind.Number: {
        const number = description.value;
        buf = Buf.of(FormatDouble.dtoa(zeros(124), number));
        break;
      }
    }
  }
  result.description = buf;
  const timeoutOptionMs = timeoutOption !== null ? u32OfFloat(timeoutOption) : null;
  const timeout = timeoutOptionMs ?? cfg.inherited.timeout;
  const retry = result.options.retry ?? cfg.inherited.retry;
  const repeats = repeatsOption ?? cfg.inherited.repeats;
  const fails = failsOption ?? cfg.inherited.fails;
  const x2 = signature.kind === SignatureKind.ScopeFunctions && signature.value.cfg.selfShuffle;
  result.options.inherited = new InheritedOptions(timeout, retry, repeats, fails, (x2 || shuffleOption) ?? cfg.inherited.shuffle);
  result.options.retry = result.options.inherited.retry;
  result.options.repeats = result.options.inherited.repeats ?? 0;
  if (result.options.retry === null) {
    const runner = JestRunner();
    if (runner !== null) result.options.retry = runner.retry;
  }
  if (!isVitest && (result.options.retry ?? 0) !== 0 && result.options.repeats !== 0) {
    throw new ThrownJsError(jsGlobalObjectThrow(`${formatted(f => signatureFmt(signature, f))}(): Cannot set both retry and repeats`));
  }
  const testRunner = JestRunner();
  let defaultTimeoutMs: u32 | null;
  if (testRunner !== null) {
    const kind = cfg.kind;
    if (testRunner.defaultTimeoutMs === 0) {
      defaultTimeoutMs = null;
    } else if (kind === FunctionKind.VitestHook) {
      const ms = testRunner.defaultTimeoutMs;
      // Vitest's default `hookTimeout`
      defaultTimeoutMs = Math.max(ms, 10000);
    } else {
      const ms = testRunner.defaultTimeoutMs;
      defaultTimeoutMs = ms;
    }
  } else {
    defaultTimeoutMs = null;
  }
  const runner2 = JestRunner();
  const overrideTimeoutMs =
    runner2 !== null ? (runner2.defaultTimeoutOverride !== 0xffffffff ? runner2.defaultTimeoutOverride : null) : null;
  const runner3 = JestRunner();
  const viTimeoutMs =
    runner3 !== null
      ? cfg.kind === FunctionKind.TestOrDescribe
        ? pinned(runner3.viConfig.copy()).testTimeout
        : pinned(runner3.viConfig.copy()).hookTimeout
      : null;
  result.options.timeout = result.options.inherited.timeout ?? viTimeoutMs ?? overrideTimeoutMs ?? defaultTimeoutMs ?? 0;
  return result;
}

function createUnbound(scopeFunctions: ScopeFunctions): JSValue {
  const { each, fixtures } = scopeFunctions;
  const thisValue = scopeFunctions.toJs();
  // Write into the C++ m_each WriteBarrier so GC visits it. The Rust `each` field
  // lives in the payload, which JSC never scans; without this the array can be
  // collected between `.each(arr)` and the trailing `("name", cb)` call.
  if (!each.isEmpty()) eachSetCached(thisValue, each);
  if (!fixtures.isEmpty()) jsScopeFunctionsFixturesSetCached(thisValue, fixtures);
  return thisValue;
}

function bind(value: JSValue, name: string): JSValue {
  const callFn = jsFunctionCreate(name, Bun__ScopeFunctions__callAsFunction, 1, CreateJSFunctionOptions.default());
  const bound = callFn.withBind(value, CoreString.staticString(name), 1, []);
  setPrototypeDirect(bound, jsValueGetPrototype(value));
  boundSetCached(value, bound);
  return bound;
}

/**
 * Local shim for `JSValue.setPrototypeDirect` (not yet on `JSValue`).
 * The C++ `Bun__JSValue__setPrototypeDirect` is `[[ZIG_EXPORT(check_slow)]]`,
 * so we manually surface any pending exception as `JsError.Thrown`.
 */
function setPrototypeDirect(value: JSValue, prototype: JSValue): void {
  // `[[ZIG_EXPORT(check_slow)]]`. C++ side reads `value.getObject()` so
  // `value` must be an object (always a JSBoundFunction here).
  Bun__JSValue__setPrototypeDirect(value, prototype);
}

export function createBound(scopeFunctions: ScopeFunctions, name: string): JSValue {
  return bind(createUnbound(scopeFunctions), name);
}
