"use on demand";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { MAX_BACKGROUND_READERS } from "../../../ahead.ts";
import type { PluginWaiter } from "../../../bundler/aot/plugins.ts";
import type { CompletionHandle } from "../../../bundler/bundle-v2.ts";
import { LocalKey, LocalKey2 } from "../../std/thread/local.ts";

let ASIDE_HERE: PerThread<Pinned<LocalKey2<Pinned<Vec<(a: Aside) => void>>>> | null> = null;
export function ASIDE(): Pinned<LocalKey2<Pinned<Vec<(a: Aside) => void>>>> {
  return (ASIDE_HERE ??= pinned(new LocalKey2<Pinned<Vec<(a: Aside) => void>>>(ASIDE_AT_FIRST().moved())));
}

const WAITS_AT_FIRST: usize = 0;

let WAITS_HERE: PerThread<Pinned<LocalKey<usize>> | null> = null;
function WAITS(): Pinned<LocalKey<usize>> {
  return (WAITS_HERE ??= pinned(new LocalKey<usize>(WAITS_AT_FIRST)));
}

function ASIDE_AT_FIRST(): Pinned<Vec<(a: Aside) => void>> {
  return new Vec<(a: Aside) => void>();
}

/** Threads call them. With a type of their own the compiler knows which functions these are. */
export const enum Aside {
  Now,
  Later,
}

/** An answer may wait for another question. */
export function lendTurn<R>(it: PluginWaiter, completion: CompletionHandle, wait: (a: PluginWaiter) => R): R {
  const isDue = (): boolean => {
    using state = it.state.lock();
    return state.unsynchronizedValue.answer !== null || state.unsynchronizedValue.hasDeferred;
  };
  const waits = WAITS();
  const localkey = WAITS();
  waits.value = localkey.value + 1;
  while (!isDue()) {
    const localkey = WAITS();
    if (localkey.value >= MAX_BACKGROUND_READERS) break;
    const localkey2 = ASIDE();
    const all = localkey2.value;
    const ask: ((a: Aside) => void) | null = all.length > 0 ? all.pop() : null;
    if (ask === null) break;
    ask(Aside.Now);
  }
  const waits2 = WAITS();
  const localkey2 = WAITS();
  waits2.value = localkey2.value - 1;
  if (isDue()) return wait(it);
  {
    using made = it.state.lock();
    made.unsynchronizedValue.sleeper = completion;
  }
  const result = completion.waitForPlugins(() => wait(it));
  completion.turn.answerTaken();
  return result;
}
