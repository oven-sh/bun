"use on demand";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { u32OfFloat } from "../../../rust/formatting.ts";
import { at5 } from "../../../rust/lists.ts";
import { callInternal } from "../../../rust/script.ts";
import { pinned } from "../../../rust/vec.ts";
import { copyOver } from "dough";
import { JestRunner } from "../../ahead.ts";
import { ThrownJsError } from "../../bun-core/global.ts";
import { fromJsHostCallGeneric_UnitFn } from "../../jsc/host-fn.ts";
import { CreateJSFunctionOptions, jsFunctionCreate } from "../../jsc/jsfunction.ts";
import { jsGlobalObjectThrowInvalidArgumentTypeValue } from "../../jsc/jsglobal-object.ts";
import { jsValueAsNumber, jsValueGet2, jsValueIsObject, jsValuePut, jsValueToBoolean } from "../../jsc/jsvalue.ts";
import { Bun__ViUtils__resetConfig, Bun__ViUtils__setConfig } from "../../model/jsc/bindgen/made.ts";
import type { CallFrame } from "../../model/jsc/call-frame.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { unitTaken } from "../../model/outside.ts";
import {
  JSMockWillRunTest,
  JSMock__clearAllMocks,
  JSMock__didFinishTestFile,
  JSMock__resetAllMocks,
  JSMock__restoreAllMocks,
  ViUtils__forgetDynamicImports,
  ViUtils__stubWhatPreloadStubbed,
  ViUtils__unstubAllEnvs,
  ViUtils__unstubAllGlobals,
} from "../../model/runtime/test-runner.ts";
import { RESETS_BEFORE_EACH_TEST } from "../../options-types/context.ts";
import { fold } from "../dispatch.ts";

/** Same order as `RESETS_BEFORE_EACH_TEST`. */
const RESETS: [() => void, () => void, () => void, () => void, () => void] = [
  JSMock__restoreAllMocks,
  JSMock__resetAllMocks,
  JSMock__clearAllMocks,
  ViUtils__unstubAllEnvs,
  ViUtils__unstubAllGlobals,
];

const BEFORE_EACH_ATTEMPT_TABLE: Lasting<(() => void)[]> = [RESETS[0], RESETS[1], RESETS[2], RESETS[3], RESETS[4]];
const CLEAR_MOCKS: usize = 2;

export class Config implements Value {
  constructor(
    /** In ms, 0 for no timeout. Only applies to tests and hooks registered afterwards. */
    public testTimeout: u32 | null,
    public hookTimeout: u32 | null,
    /** 0 for no limit. */
    public maxConcurrency: u32 | null,
    readonly resets: Inline<Lasting<(boolean | null)[]>, 5>,
  ) {}

  moved(): Config {
    return new Config(this.testTimeout, this.hookTimeout, this.maxConcurrency, this.resets.slice());
  }

  copy(): Config {
    return new Config(this.testTimeout, this.hookTimeout, this.maxConcurrency, this.resets.slice());
  }

  become(this: Pinned<Config>, other: Config): void {
    this.testTimeout = other.testTimeout;
    this.hookTimeout = other.hookTimeout;
    this.maxConcurrency = other.maxConcurrency;
    copyOver(this.resets, 0, other.resets);
  }

  static default(): Pinned<Config> {
    "use inline";
    const pair: [boolean | null, boolean | null, boolean | null, boolean | null, boolean | null] = [null, null, null, null, null];
    return new Config(
      /* testTimeout */ null,
      /* hookTimeout */ null,
      /* maxConcurrency */ null,
      /* resets */ [pair[0], pair[1], pair[2], pair[3], pair[4]],
    );
  }
}

/** Reports a thrown error as uncaught, so only call this with no JS on the stack. */
function run(reset: () => void): void {
  let result: true | ThrownJsError;
  try {
    fromJsHostCallGeneric_UnitFn(() => {
      reset();
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    result = e;
  }
  fold(result);
}

export function beforeEachAttempt(isVitest: boolean): void {
  JSMockWillRunTest();
  const runner = JestRunner();
  if (runner === null) return;
  const set: [boolean | null, boolean | null, boolean | null, boolean | null, boolean | null] = [
    pinned(runner.viConfig.copy()).resets[0],
    pinned(runner.viConfig.copy()).resets[1],
    pinned(runner.viConfig.copy()).resets[2],
    pinned(runner.viConfig.copy()).resets[3],
    pinned(runner.viConfig.copy()).resets[4],
  ];
  const configured = runner.resetsBeforeEachTest;
  for (let index = 0; index < 5; index++) {
    const reset = BEFORE_EACH_ATTEMPT_TABLE[index];
    // Vitest 5 clears mocks by default.
    if (at5(set, index) ?? at5(configured, index) ?? (isVitest && index === CLEAR_MOCKS)) run(reset);
  }
}

/** If `nextLoadSharesGlobal` is false, `global` is thrown away and the preloads run again, so there's nothing to undo. */
export function onTestFileEnd(nextLoadSharesGlobal: boolean): void {
  const runner = JestRunner();
  if (runner !== null) {
    if (!nextLoadSharesGlobal) runner.viConfigOfPreload.become(Config.default());
    runner.viConfig.become(runner.viConfigOfPreload.copy());
  }
  if (!nextLoadSharesGlobal) return;
  run(JSMock__didFinishTestFile);
  run(ViUtils__unstubAllEnvs);
  run(ViUtils__unstubAllGlobals);
  run(ViUtils__stubWhatPreloadStubbed);
  ViUtils__forgetDynamicImports();
}

/** Like Vitest's timeouts, anything that isn't a positive finite number becomes 0, which means none. */
function numberOption(config: JSValue, name: string): u32 | null {
  const value = jsValueGet2(config, name);
  if (value === null) return null;
  if (!value.isNumber()) {
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentTypeValue(`config.${name}`, "number", value));
  }
  const number = jsValueAsNumber(value);
  return number > 0 && number < (0xffffffff as number) ? Math.max(u32OfFloat(number), 1) : 0;
}

/** Config set by a preload applies to every test file, like config set by a Vitest setup file. */
function commit(config: Pinned<Config>): void {
  const runner = JestRunner();
  if (runner !== null) {
    runner.viConfig.become(config.copy());
    const virtualmachine = bunVm();
    if (virtualmachine.isInPreload) runner.viConfigOfPreload.become(config.copy());
  }
}

export function setConfig(config: JSValue): void {
  if (!jsValueIsObject(config)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentTypeValue("config", "object", config));
  const testTimeout = numberOption(config, "testTimeout");
  const hookTimeout = numberOption(config, "hookTimeout");
  const maxConcurrency = numberOption(config, "maxConcurrency");
  const resets: Lasting<(boolean | null)[]> = [null, null, null, null, null];
  const all: Lasting<string[]> = [
    RESETS_BEFORE_EACH_TEST[0],
    RESETS_BEFORE_EACH_TEST[1],
    RESETS_BEFORE_EACH_TEST[2],
    RESETS_BEFORE_EACH_TEST[3],
    RESETS_BEFORE_EACH_TEST[4],
  ];
  for (let i = 0; i < 5; i++) {
    const name = all[i];
    const jsValue = jsValueGet2(config, name);
    const next = jsValue !== null ? jsValueToBoolean(jsValue) : null;
    resets[i] = next;
  }
  const testRunner = JestRunner();
  const merged = testRunner !== null ? pinned(testRunner.viConfig.copy()) : Config.default();
  merged.testTimeout = testTimeout ?? merged.testTimeout;
  merged.hookTimeout = hookTimeout ?? merged.hookTimeout;
  merged.maxConcurrency = maxConcurrency ?? merged.maxConcurrency;
  const mergedResets = merged.resets;
  for (let i = 0; i < 5; i++) {
    const reset = resets[i];
    mergedResets[i] = reset ?? mergedResets[i];
  }
  commit(merged);
}

export function resetConfig(): void {
  commit(Config.default());
}

const FNS: Lasting<[string, u32, (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue][]> = [
  ["setConfig", 1, Bun__ViUtils__setConfig],
  ["resetConfig", 0, Bun__ViUtils__resetConfig],
];

export function putFns(jest: JSValue, vi: JSValue): void {
  unitTaken(callInternal("ViUtils__putFunctions", [vi.given()]));
  for (const [name, arity, func] of FNS) {
    jsValuePut<Bytes>(vi, bytesOf(name), jsFunctionCreate(name, func, arity, CreateJSFunctionOptions.default()));
  }
}
