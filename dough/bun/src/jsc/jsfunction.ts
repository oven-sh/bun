"use on demand";
import { Ref } from "../../rust/core.ts";
import { callInternal, item } from "../../rust/script.ts";
import { CoreString } from "../bun-core/string/index.ts";
import type { CallFrame } from "../model/jsc/call-frame.ts";
import type { JSValue } from "../model/jsc/js-value.ts";
import { boolTaken, stringTaken } from "../model/outside.ts";
import { JSFunction__createFromZig } from "../model/runtime/test-runner.ts";

export const enum ImplementationVisibility {
  Public,
  Private,
  PrivateRecursive,
}

/** In WebKit: Intrinsic.h */
export type Intrinsic = u8;

const INTRINSIC_NONE: Intrinsic = 0;

export function intrinsicDefault(): Intrinsic {
  return INTRINSIC_NONE;
}

export class CreateJSFunctionOptions implements Value {
  constructor(
    readonly implementationVisibility: ImplementationVisibility,
    readonly intrinsic: Intrinsic,
    readonly constructor_: ((a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue) | null,
  ) {}

  static default(): CreateJSFunctionOptions {
    return new CreateJSFunctionOptions(ImplementationVisibility.Public, intrinsicDefault(), null);
  }
}

export function jsFunctionCreate(
  fnName: string,
  implementation: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue,
  functionLength: u32,
  options: CreateJSFunctionOptions,
): JSValue {
  return JSFunction__createFromZig(
    CoreString.staticString(fnName),
    implementation,
    functionLength,
    options.implementationVisibility,
    options.intrinsic,
    options.constructor_,
  );
}

/** A copy of the function's source text; `null` for native functions. */
export function jsFunctionGetSourceCode(value: JSValue): CoreString | null {
  let str = CoreString.EMPTY();
  const all = callInternal("JSC__JSFunction__getSourceCode", [value.given()]);
  str = stringTaken(item(all, 1));
  return boolTaken(item(all, 0)) ? str : null;
}
