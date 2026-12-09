"use on demand";
import { CoreString } from "../../bun-core/string/index.ts";
import { jsDoneCallbackFromJs } from "../../codegen/generated-bindgen-bun-runtime.ts";
import { intoJsWrapper_DoneCallback, jsWrapperToJs } from "../../jsc/bindgen.ts";
import type { WrapperGuard } from "../../jsc/index.ts";
import { CreateJSFunctionOptions, jsFunctionCreate } from "../../jsc/jsfunction.ts";
import { Bun__Bindgen__DoneCallback__create, Bun__BunTest__bunTestDoneCallback } from "../../model/jsc/bindgen/made.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import type { RefPtr } from "../../ptr/index.ts";
import type { BunTest, RefData, RefDataValue } from "./bun-test.ts";
import type { ExecutionSequence } from "./execution.ts";

export class DoneCallback {
  constructor(
    /** Some = not called yet. None = done already called, no-op. */
    public ref: Pinned<RefPtr<RefData>> | null,
    public called: boolean,
    readonly entry: RefDataValue,
    /** `BunTest.generation` of the file that `entry` is in. */
    readonly generation: u32,
  ) {}

  static createUnbound(entry: RefDataValue, generation: u32): JSValue {
    const doneCallback = new DoneCallback(/* ref */ null, /* called */ false, entry, generation);
    return doneCallback.toJs();
  }

  /** The sequence that still waits for this callback. */
  runningSequence(buntest: BunTest): Pinned<ExecutionSequence> | null {
    "use inline";
    if (this.generation !== buntest.generation) return null;
    const currentAndValidExecutionSequence = buntest.execution.getCurrentAndValidExecutionSequence(this.entry);
    if (currentAndValidExecutionSequence === null) return null;
    return currentAndValidExecutionSequence[0];
  }

  static getBind(value: JSValue): JSValue {
    const callFn = jsFunctionCreate("done", Bun__BunTest__bunTestDoneCallback, 1, CreateJSFunctionOptions.default());
    return callFn.withBind(value, CoreString.staticString("done"), 1, []);
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__DoneCallback__create(global, structure);
  }

  toJs(): JSValue {
    "use inline";
    return jsWrapperToJs(intoJsWrapper_DoneCallback(this));
  }

  static fromJs(value: JSValue): WrapperGuard<DoneCallback> | null {
    "use inline";
    return jsDoneCallbackFromJs(value);
  }
}
