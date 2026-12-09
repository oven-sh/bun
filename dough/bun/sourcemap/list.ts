// The List of Mapping.rs
import { makeRoom } from "dough";
import type { Mapping } from "./mapping.ts";

export class Mappings {
  private readonly all: Mapping[] = [];

  reserve(count: usize): void {
    makeRoom(this.all, count);
  }

  append(mapping: Mapping): void {
    this.all.push(mapping);
  }

  sort(): void {
    this.all.sort((a, b) => a.generated.lines - b.generated.lines || a.generated.columns - b.generated.columns);
  }

  private countUpTo(line: i32, column: i32): int {
    const all = this.all;
    let low = 0;
    for (let high = all.length; low < high;) {
      const middle = (low + high) >>> 1;
      const at = all[middle].generated;
      if (at.lines < line || (at.lines === line && at.columns <= column)) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  find(line: i32, column: i32): Mapping | null {
    const all = this.all, count = this.countUpTo(line, column);
    return count > 0 && all[count - 1].generated.lines === line ? all[count - 1] : null;
  }

  /** The first that is not before the place */
  findFrom(line: i32, column: i32): Mapping | null {
    const count = this.countUpTo(line, (column - 1) | 0);
    return count < this.all.length ? this.all[count] : null;
  }
}
