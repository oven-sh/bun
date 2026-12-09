"use on demand";
import { bitOf } from "dough";
import { equalsTypeData, heldHash } from "../ahead.ts";
import type { FxHasher } from "./rustc-hash.ts";
import type { Provenance, TypeData } from "../sema/types.ts";

export class Held implements Value {
  constructor(public it: TypeData) {}

  moved(): Held {
    return new Held(this.it);
  }

  become(this: Pinned<Held>, other: Held): void {
    this.it = other.it;
  }

  equals(this: Pinned<Held>, held: Pinned<Held>): boolean {
    return equalsTypeData(this.it, held.it);
  }
}

export class CreatedType implements Value {
  constructor(
    readonly first: Inline<Pinned<Held>>,
    public second: Pinned<Provenance> | null,
  ) {}

  moved(): CreatedType {
    return new CreatedType(this.first.moved(), this.second);
  }

  become(this: Pinned<CreatedType>, other: CreatedType): void {
    this.first.become(other.first);
    this.second = other.second;
  }

  equals(this: Pinned<CreatedType>, pair: Pinned<CreatedType>): boolean {
    return (
      this.first.equals(pair.first) &&
      (this.second === null || pair.second === null ? this.second === null && pair.second === null : this.second.eq(pair.second))
    );
  }

  hash(this: Pinned<CreatedType>, other: Pinned<FxHasher>): void {
    "use inline";
    heldHash(this.first, other);
    const second = this.second;
    other.writeIsize(bitOf(second !== null));
    if (second !== null) second.hash(other);
  }
}
