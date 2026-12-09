"use on demand";
"use among threads";
import { orderOf } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { int } from "dough";
import { type ModuleId, moduleIdCmp } from "../ir/ids.ts";

export function optionRecordsPositionCmp(self: Position | null, other: Position | null): int {
  "use inline";
  return orderOfOptions(self, other, (x, y) => x.cmp(y));
}

export class Position implements Value {
  constructor(
    readonly module: ModuleId,
    readonly offset: u32,
  ) {}

  cmp(other: Position): int {
    "use inline";
    const cmp = moduleIdCmp(this.module, other.module);
    if (cmp === 0) return orderOf(this.offset, other.offset);
    return cmp;
  }
}
