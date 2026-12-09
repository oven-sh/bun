"use on demand";
import { only } from "../../rust/vec.ts";
import { Ordered } from "dough";

export function setBreakPointOnFirstLine(): boolean {
  return Ordered.exchange(SET_BREAK_POINT, 0, false);
}

const SET_BREAK_POINT: Lasting<boolean[]> = only<boolean>(true);

export class RuntimeTranspilerStore implements Value {
  constructor(public enabled: boolean) {}

  moved(): RuntimeTranspilerStore {
    return new RuntimeTranspilerStore(this.enabled);
  }

  become(this: Pinned<RuntimeTranspilerStore>, other: RuntimeTranspilerStore): void {
    this.enabled = other.enabled;
  }

  static default(): Pinned<RuntimeTranspilerStore> {
    return new RuntimeTranspilerStore(true);
  }

  static init(): Pinned<RuntimeTranspilerStore> {
    "use inline";
    // The HiveArrayFallback uses the global mimalloc
    // (PORTING.md §Allocators).
    return RuntimeTranspilerStore.default();
  }
}
