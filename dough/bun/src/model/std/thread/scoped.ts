"use on demand";
import { boxed } from "../../../../rust/pointers.ts";
import { Pooled, giveToScope, withScope } from "../../../../rust/threads.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";

/** For what does nothing else if it starts threads, and is to do without if it starts none */
export function scopeLater(f: (a: Pinned<Vec<(a: Pooled) => void>> | null) => void): void {
  const it = boxed<Pinned<Vec<(a: Pooled) => void>> | null>(new Vec<(a: Pooled) => void>()).value;
  f(it);
  const all = pinned(it!.taken());
  const last: ((a: Pooled) => void) | null = all.length > 0 ? all.pop() : null;
  if (last !== null) {
    withScope((given, here) => {
      for (const item of all.all()) giveToScope(item);
      last(here);
    });
  }
}
