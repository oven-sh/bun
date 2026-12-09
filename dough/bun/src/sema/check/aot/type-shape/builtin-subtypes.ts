"use on demand";
"use among threads";
import { pinned } from "../../../../../rust/vec.ts";
import { subarray } from "dough";
import { ThrownGaveUp } from "../answers.ts";
import { Denotation } from "../builtin-types.ts";
import type { Queries } from "../inferred-from-use.ts";
import { builtinBase, typeShape } from "../queries.ts";
import { symbolTrust, trustWeakest } from "../trust.ts";
import { TypeShape } from "../type-shape.ts";
import { allTypeParamsOfSymbol } from "../../decl.ts";
import { data } from "../../index.ts";
import { instantiate, mapperFrom } from "../../instantiate.ts";
import { baseTypes, typeArguments } from "../../shape.ts";
import type { Sym } from "../../../program.ts";
import { MAPPER_ID_IDENTITY, type MapperId, TypeDataKind, type TypeId } from "../../../types.ts";
import { listDeref } from "../../../util.ts";

class FoundBases implements Value {
  constructor(
    public exact: TypeShape | null,
    public view: TypeShape | null,
  ) {}

  static default(): FoundBases {
    return new FoundBases(null, null);
  }

  add(this: Pinned<FoundBases>, base: TypeShape | null): void {
    if (base === null) return;
    const builtinDenotation = base.builtinDenotation();
    if (builtinDenotation !== null && builtinDenotation === Denotation.Exact) {
      if (this.exact === null) this.exact = base as TypeShape | null;
    } else if (this.view === null) {
      this.view = base as TypeShape | null;
    }
  }

  best(this: Pinned<FoundBases>): TypeShape | null {
    return this.exact ?? this.view;
  }
}

export function computeBuiltinBase(self: Pinned<Queries>, ty: TypeId): TypeShape | null | ThrownGaveUp {
  const data2 = data(self.c, ty);
  if (data2.it.kind === TypeDataKind.Ref) {
    const result = builtinBaseOfReference(self, ty, data2.it.target);
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }
  if (data2.it.kind === TypeDataKind.Intersection) {
    const parts = data2.it.value;
    const found = pinned(FoundBases.default());
    for (const part of parts) {
      const result = builtinTypeOrBase(self, part);
      if (result instanceof ThrownGaveUp) return result;
      found.add(result);
    }
    return found.best();
  }
  return null;
}

function builtinTypeOrBase(self: Pinned<Queries>, ty: TypeId): TypeShape | null | ThrownGaveUp {
  const shape = typeShape(self, ty);
  if (shape instanceof ThrownGaveUp) return shape;
  if (shape.builtinShape() !== null) return shape;
  const base = builtinBase(self, ty);
  if (base instanceof ThrownGaveUp) return base;
  return base;
}

function builtinBaseOfReference(self: Pinned<Queries>, ty: TypeId, target: Sym): TypeShape | null | ThrownGaveUp {
  const bases = baseTypes(self.c, target);
  if (listDeref<TypeId>(bases).length === 0) return null;
  const parameters = allTypeParamsOfSymbol(self.c, target);
  const all = typeArguments(self.c, ty);
  const to = listDeref<TypeId>(parameters).length;
  let mapper: MapperId = MAPPER_ID_IDENTITY;
  if (to <= all.length) {
    const arguments_ = subarray(all, 0, to);
    if (arguments_.length !== 0) mapper = mapperFrom(self.c, listDeref<TypeId>(parameters), arguments_);
  }
  const trust = symbolTrust(self, target);
  const found = pinned(FoundBases.default());
  for (const base of listDeref<TypeId>(bases)) {
    const base2 = instantiate(self.c, base, mapper);
    const base3 = builtinTypeOrBase(self, base2);
    if (base3 instanceof ThrownGaveUp) return base3;
    found.add(base3 !== null ? TypeShape.declared(base3.kind, trustWeakest(trust, base3.trust)) : null);
  }
  return found.best();
}
