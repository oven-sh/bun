import { saturatedU32 } from "../rust/numbers.ts";
import { SOURCE_RANGE_NONE, SourceRange } from "./ast.ts";

/**
 * The "await" and "yield" expressions are never allowed in argument lists but
 * may or may not be allowed otherwise depending on the details of the enclosing
 * function or module. This needs to be handled when parsing an arrow function
 * argument list because we don't know if these expressions are not allowed until
 * we reach the "=>" token (or discover the absence of one).
 *
 * Specifically, for await:
 *
 *   // This is ok
 *   async function foo() { (x = await y) }
 *
 *   // This is an error
 *   async function foo() { (x = await y) => {} }
 *
 * And for yield:
 *
 *   // This is ok
 *   function* foo() { (x = yield y) }
 *
 *   // This is an error
 *   function* foo() { (x = yield y) => {} }
 */
export class DeferredArrowArgErrors implements Value {
  constructor(
    readonly invalidExprAwait: SourceRange,
    readonly invalidExprYield: SourceRange,
  ) {}

  static initial(): DeferredArrowArgErrors {
    return new DeferredArrowArgErrors(SOURCE_RANGE_NONE, SOURCE_RANGE_NONE);
  }

  withInvalidExprAwait(invalidExprAwait: SourceRange): DeferredArrowArgErrors {
    return new DeferredArrowArgErrors(invalidExprAwait, this.invalidExprYield);
  }

  withInvalidExprYield(invalidExprYield: SourceRange): DeferredArrowArgErrors {
    return new DeferredArrowArgErrors(this.invalidExprAwait, invalidExprYield);
  }

  copy(): DeferredArrowArgErrors {
    return new DeferredArrowArgErrors(this.invalidExprAwait, this.invalidExprYield);
  }
}

export const enum WrapMode {
  None,
  BunCommonjs,
}

/** Equivalent of esbuild's js_ast_helpers.ToInt32 */
export function floatToInt32(f: number): i32 {
  // Special-case non-finite numbers
  if (!Number.isFinite(f)) return 0;
  // The `%` keeps the value in [0, u32::MAX], so the `as u32` cast is exact
  // (and would saturate rather than be UB if it weren't).
  const uint = saturatedU32(Math.abs(f) % (0xffffffff + 1));
  const int_ = uint | 0;
  if (f < 0) return (0 - int_) | 0;
  return int_;
}

export class ParseBindingOptions implements Value {
  constructor(
    /**
     * This will prevent parsing of destructuring patterns, as using statement
     * is only allowed to be `using name, name2, name3`, nothing special.
     */
    readonly isUsingStatement: boolean,
  ) {}

  static initial(): ParseBindingOptions {
    return new ParseBindingOptions(false);
  }
}
