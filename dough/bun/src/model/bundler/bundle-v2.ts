"use on demand";
import { USIZE_MAX } from "../../../rust/core.ts";
import { laterForAll } from "../../../rust/script.ts";
import { areParsersOut, putOffCollector, recallCollector } from "../../../rust/threads.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bundleV2FinishFromBakeDevServer, bundleV2StartFromBakeDevServer, countHeld, releaseHeld } from "../../ahead.ts";
import type { BundleV2, DevServerInput, EntryPointList } from "../../bundler/bundle-v2.ts";
import type { DevServerHandle } from "../../bundler/index.ts";
import { release } from "./bundle-v2/bv2-impl/api.ts";
import { LocalKey2 } from "../std/thread/local.ts";
import { threadPoolAfterParsers } from "../threading/thread-pool.ts";

let BEGAN_HERE: PerThread<Pinned<LocalKey2<Pinned<Vec<number>>>> | null> = null;
function BEGAN(): Pinned<LocalKey2<Pinned<Vec<number>>>> {
  return (BEGAN_HERE ??= pinned(new LocalKey2<Pinned<Vec<number>>>(__RUST_STD_INTERNAL_INIT().moved())));
}

function __RUST_STD_INTERNAL_INIT(): Pinned<Vec<number>> {
  return new Vec<number>();
}

export function onAfterDecrementScanCounter(it: BundleV2): void {
  if (it.asynchronous && it.graph.pendingItems > 0 && it.graph.pendingItems === countHeld(it.graph.pool))
    releaseHeld(it.graph.pool.generation, USIZE_MAX);
  if (!areParsersOut()) {
    it.onAfterDecrementScanCounter();
    return;
  }
  if (it.asynchronous && it.graph.pendingItems === 0) {
    const finish = (): void => {
      it.onAfterDecrementScanCounter();
    };
    threadPoolAfterParsers(() => {
      laterForAll(finish);
    });
  }
}

export function startFromBakeDevServer(it: BundleV2, from: Pinned<EntryPointList>): DevServerInput {
  "use alone";
  const input = pinned(bundleV2StartFromBakeDevServer(it, from));
  const localkey = BEGAN();
  localkey.value.push(putOffCollector());
  return input.moved();
}

export function finishFromBakeDevServer(it: BundleV2, server: DevServerHandle): void {
  "use alone";
  const localkey = BEGAN();
  const all = localkey.value;
  const began = all.length > 0 ? all.pop() : null;
  const pluginsRef = it.pluginsRef();
  let x: true | null;
  if (pluginsRef !== null) {
    release(pluginsRef);
    x = true;
  } else {
    x = null;
  }
  bundleV2FinishFromBakeDevServer(it, server);
  let x2: true | null;
  if (began !== null) {
    recallCollector(began);
    x2 = true;
  } else {
    x2 = null;
  }
}
