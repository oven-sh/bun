"use on demand";
"use among threads";
import type { StackCheck } from "../bun-core/util.ts";
import { init, isSafeToRecurse, withAtMost } from "../model/core/util.ts";
import { DEFAULT_THREAD_STACK_SIZE } from "../threading/thread-pool.ts";

/**
 * The check for code that builds a tree, and for the first recursive walk of a tree that a loop built. See
 * `StackCheck.withAtMost`. The cap leaves stack for the walks that come later, and code whose time or
 * memory is quadratic in the depth never sees a deeper tree on a large stack than on the smallest one.
 */
export function checkForTree(): StackCheck {
  return withAtMost(init(), DEFAULT_THREAD_STACK_SIZE);
}

/**
 * Nested input is parsed, walked and printed by recursive functions. Each calls `Stack.hasRoom` before it
 * recurses. If that returns false, it can continue with any placeholder, because the result is discarded. The
 * top-level caller checks `Stack.ranOut` at the end and returns
 * `FormatError.NestedTooDeeply`.
 */
export class Stack implements Value {
  constructor(
    public check_: StackCheck,
    public ranOut: boolean,
  ) {}

  moved(): Stack {
    return new Stack(this.check_, this.ranOut);
  }

  /** For code that walks a tree that has already been walked once. */
  static new(): Stack {
    return new Stack(init(), false);
  }

  /** See `checkForTree`. */
  static forTree(): Stack {
    return new Stack(checkForTree(), false);
  }

  /** Stays false once the stack has run out, because the remaining work is discarded anyway. */
  hasRoom(this: Pinned<Stack>): boolean {
    "use inline";
    const hasRoom = !this.ranOut && isSafeToRecurse(this.check_);
    if (!hasRoom) this.ranOut = true;
    return hasRoom;
  }

  getRanOut(this: Pinned<Stack>): boolean {
    return this.ranOut;
  }
}
