"use on demand";
"use among threads";
import { Vec } from "../../../rust/vec.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { OfSym, type Sym } from "../program.ts";

export class AliasesInProgress implements Value {
  constructor(
    readonly aliases: Inline<Pinned<Vec<Sym>>>,
    readonly places: Inline<Pinned<HashMap<Sym, usize, typeof OfSym>>>,
    readonly cycles: Inline<Pinned<Vec<[usize, usize]>>>,
  ) {}

  static default(): AliasesInProgress {
    "use inline";
    return new AliasesInProgress(new Vec<Sym>(), HashMap.default2(OfSym), new Vec<[usize, usize]>());
  }

  len(this: Pinned<AliasesInProgress>): usize {
    return this.aliases.length;
  }

  getAliases(this: Pinned<AliasesInProgress>): Lasting<Sym[]> {
    return this.aliases.all();
  }

  placeOf(this: Pinned<AliasesInProgress>, alias: Sym): usize | null {
    return this.places.get(alias);
  }

  push(this: Pinned<AliasesInProgress>, alias: Sym): void {
    "use inline";
    this.places.insert(alias, this.aliases.length);
    this.aliases.push(alias);
  }

  noteCycleFrom(this: Pinned<AliasesInProgress>, start: usize): void {
    for (;;) {
      const found = this.cycles.length > 0 && this.cycles.room[this.cycles.length - 1][1] >= start ? (() => this.cycles.pop())() : null;
      if (found === null) break;
      start = Math.min(start, found[0]);
    }
    this.cycles.push([start, this.aliases.length]);
  }

  pop(this: Pinned<AliasesInProgress>): boolean {
    const alias = this.aliases.length > 0 ? this.aliases.pop() : null;
    if (alias !== null) {
      this.places.delete(alias);
    }
    const left = this.aliases.length;
    const last = this.cycles.length - 1;
    if (!(this.cycles.length > 0 && this.cycles.room[last][1] > left)) return false;
    this.cycles.room[last] = [this.cycles.room[last][0], left];
    if (this.cycles.room[last][0] === left) this.cycles.length > 0 ? this.cycles.pop() : null;
    return true;
  }
}
