"use on demand";
import type { ArrayHashMapRefPtrProcessUnitByAddress } from "../collections/array-hash-map.ts";
import { killProcesses } from "../model/jsc/process-auto-killer.ts";
import { jsCellDefault_ArrayHashMapRefPtrProcessUnitByAddress } from "../ptr/index.ts";

export class ProcessAutoKiller implements Value {
  constructor(
    readonly processes: Inline<Pinned<ArrayHashMapRefPtrProcessUnitByAddress>>,
    public enabled: boolean,
    public everEnabled: boolean,
  ) {}

  moved(): ProcessAutoKiller {
    return new ProcessAutoKiller(this.processes.moved(), this.enabled, this.everEnabled);
  }

  become(this: Pinned<ProcessAutoKiller>, other: ProcessAutoKiller): void {
    this.processes.become(other.processes);
    this.enabled = other.enabled;
    this.everEnabled = other.everEnabled;
  }

  static default(): Pinned<ProcessAutoKiller> {
    "use inline";
    return new ProcessAutoKiller(jsCellDefault_ArrayHashMapRefPtrProcessUnitByAddress().moved(), false, false);
  }

  disable(this: Pinned<ProcessAutoKiller>): void {
    this.enabled = false;
  }

  kill(this: Pinned<ProcessAutoKiller>): Result {
    return killProcesses(this);
  }
}

type Result = u32;
