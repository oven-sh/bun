"use dough";

export const enum Under {
  Unknown,
  NoField,
  Accessor,
  /** And up: which of the fields that are set, plus 1024 times its number if it can be written. */
  Field,
}

/** What the objects at the stages from `first` on have under a key. That never changes. */
export class Column {
  private first: u32 = 0;
  private cells = new Uint32Array(0);

  at(stage: u32): u32 {
    "use inline";
    const i = (stage - this.first) >>> 0;
    return i < this.cells.length ? this.cells[i] : Under.Unknown;
  }

  note(stage: u32, what: u32): void {
    const end = this.first + this.cells.length;
    if (stage < this.first || stage >= end) {
      const slack = 16 + this.cells.length;
      const first = end === 0 || stage < this.first ? Math.max(stage - slack, 1) : this.first;
      const cells = new Uint32Array(Math.max(end, stage + slack) - first);
      if (end !== 0) cells.set(this.cells, this.first - first);
      this.cells = cells;
      this.first = first >>> 0;
    }
    this.cells[stage - this.first] = what;
  }
}

export const NO_COLUMN = new Column();
