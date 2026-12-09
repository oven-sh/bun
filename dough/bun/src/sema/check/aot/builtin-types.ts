"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { Formatter } from "../../../../rust/formatting.ts";
import { Vec, pinned, sortPart } from "../../../../rust/vec.ts";
import { int } from "dough";
import "../../../model/rustc-hash.ts";
import type { HashMap } from "../../../model/std/collections/hash/map.ts";
import { canListDeclarationsOf, collectProgramSubtypes, collectStaticMembers, resolveTypeClasses } from "./builtin-types/resolve.ts";
import type { FileInInArena } from "../../node.ts";
import { type Files, type OfSym, type Sym, symCmp } from "../../program.ts";

function builtinClassIndexCmp(self: BuiltinClassIndex, other: BuiltinClassIndex): int {
  return orderOf(self, other);
}

type BuiltinClassIndex = u32;

export function denotationFmt(self: Denotation, f: Formatter): true | null {
  "use inline";
  f.add(self === Denotation.View ? "View" : "Exact");
  return true;
}

export const enum Denotation {
  View,
  Exact,
}

export class BuiltinTypePath implements Value {
  constructor(
    readonly class_: BuiltinClassIndex,
    readonly typeName: u32,
    readonly module: string | null,
    readonly names: Lasting<string[]>,
    readonly denotation: Denotation,
  ) {}
}

export class BuiltinValuePath implements Value {}

export class BuiltinTypeClass implements Value {
  constructor(
    readonly class_: BuiltinClassIndex,
    readonly typeName: u32,
    readonly denotation: Denotation,
  ) {}

  withDenotation(value: Denotation): BuiltinTypeClass {
    "use inline";
    return new BuiltinTypeClass(this.class_, this.typeName, value);
  }
}

export class BuiltinTypeSymbols implements Value {
  constructor(readonly classes: Inline<Pinned<HashMap<Sym, BuiltinTypeClass, typeof OfSym>>>) {}

  moved(): BuiltinTypeSymbols {
    return new BuiltinTypeSymbols(this.classes.moved());
  }

  static compute(files: Files, types: Lasting<BuiltinTypePath[]>, values: () => Lasting<BuiltinValuePath[]>): BuiltinTypeSymbols {
    const classes = pinned(resolveTypeClasses(files, types));
    const classesWithExactType = pinned(new Vec<u32>());
    for (const type2 of types) {
      if (type2.denotation !== Denotation.Exact) continue;
      classesWithExactType.push(type2.class_);
    }
    sortPart(classesWithExactType.room, 0, classesWithExactType.length, (x, y) => builtinClassIndexCmp(x, y));
    classesWithExactType.dedup((x, y) => x === y);
    const iterator = pinned(classes.iter<BuiltinTypeClass, BuiltinTypeClass>());
    const typesByClass = pinned(new Vec<[u32, Sym]>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) typesByClass.push([next[1].class_, next[0]]);
    sortPart(typesByClass.room, 0, typesByClass.length, (x, y) => builtinClassIndexCmp(x[0], y[0]) || symCmp(x[1], y[1]));
    pinned(collectStaticMembers(files));
    pinned(collectProgramSubtypes(files, classes));
    return new BuiltinTypeSymbols(classes.moved());
  }

  static canListDeclarationsOf(file: Pinned<FileInInArena>): boolean {
    return canListDeclarationsOf(file);
  }

  classOf(this: Pinned<BuiltinTypeSymbols>, symbol: Sym): BuiltinTypeClass | null {
    return this.classes.get(symbol);
  }
}
