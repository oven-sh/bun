"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { intersection } from "../../../../ahead.ts";
import { ThrownGaveUp } from "../answers.ts";
import { Denotation } from "../builtin-types.ts";
import type { Queries } from "../inferred-from-use.ts";
import { typeShape } from "../queries.ts";
import { AnythingReason, ShapeKindTag, TypeShape } from "../type-shape.ts";
import { shapeOfObjectType } from "./objects.ts";
import { type WalkStep, WalkStepKind } from "./walk.ts";
import { data } from "../../index.ts";
import { reduced } from "../../shape.ts";
import { OriginKind, TypeDataKind, type TypeId, typeIdIsNever } from "../../../types.ts";

class IntersectionSummary implements Value {
  constructor(
    public hasGenericPart: boolean,
    public hasAnyPart: boolean,
    public hasNeverPart: boolean,
    public hasCompositePart: boolean,
    public narrowPrimitive: TypeShape | null,
    public widePrimitive: TypeShape | null,
    public firstObject: TypeShape | null,
    public exactBuiltin: TypeShape | null,
    public objectCount: usize,
  ) {}

  static default(): IntersectionSummary {
    "use inline";
    return new IntersectionSummary(
      /* hasGenericPart */ false,
      /* hasAnyPart */ false,
      /* hasNeverPart */ false,
      /* hasCompositePart */ false,
      /* narrowPrimitive */ null,
      /* widePrimitive */ null,
      /* firstObject */ null,
      /* exactBuiltin */ null,
      /* objectCount */ 0,
    );
  }

  addObject(this: Pinned<IntersectionSummary>, shape: TypeShape): void {
    "use inline";
    if (this.firstObject === null) this.firstObject = shape;
    this.objectCount++;
  }

  add(this: Pinned<IntersectionSummary>, shape: TypeShape): void {
    const kind = shape.kind;
    switch (kind.kind) {
      case ShapeKindTag.Anything: {
        const reason = kind.value;
        switch (reason) {
          case AnythingReason.Any:
            this.hasAnyPart = true;
            return;
          case AnythingReason.Void: {
            const undefined_ = TypeShape.undeclared({ kind: ShapeKindTag.Undefined });
            if (this.widePrimitive === null) this.widePrimitive = undefined_;
            return;
          }
          default:
            return;
        }
        break;
      }
      case ShapeKindTag.TypeVariable:
        this.hasGenericPart = true;
        return;
      case ShapeKindTag.Never:
        this.hasNeverPart = true;
        return;
      case ShapeKindTag.BooleanLiteral:
      case ShapeKindTag.NumberLiteral:
      case ShapeKindTag.NumericEnumMember:
      case ShapeKindTag.BigIntLiteral:
      case ShapeKindTag.StringLiteral:
      case ShapeKindTag.TemplateLiteral:
        if (this.narrowPrimitive === null) this.narrowPrimitive = shape;
        return;
      case ShapeKindTag.Union:
      case ShapeKindTag.Int32:
        this.hasCompositePart = true;
        this.addObject(shape);
        return;
      case ShapeKindTag.Array:
      case ShapeKindTag.Tuple:
      case ShapeKindTag.Builtin:
        if (shape.builtinDenotation() === Denotation.Exact && this.exactBuiltin === null) this.exactBuiltin = shape;
        this.addObject(shape);
        return;
      case ShapeKindTag.AnyObject:
      case ShapeKindTag.Function:
      case ShapeKindTag.ClassConstructor:
      case ShapeKindTag.Class:
      case ShapeKindTag.ConstructorFunctionInstance:
      case ShapeKindTag.Object:
        this.addObject(shape);
        return;
      default:
        if (this.widePrimitive === null) this.widePrimitive = shape;
        return;
    }
  }
}

export function walkIntersection(self: Pinned<Queries>, ty: TypeId, parts: Lasting<TypeId[]>): WalkStep | ThrownGaveUp {
  if (typeIdIsNever(reduced(self.c, ty))) return { kind: WalkStepKind.Finished, value: TypeShape.undeclared({ kind: ShapeKindTag.Never }) };
  const rest = pinned(new Vec<u32>(64));
  for (const part of parts) {
    if (isInt32Tag(self, part)) continue;
    rest.push(part);
  }
  if (rest.length === 0 || rest.length === parts.length) {
    const result = shapeOfIntersection(self, ty, parts);
    if (result instanceof ThrownGaveUp) return result;
    return { kind: WalkStepKind.Finished, value: result };
  }
  const base = rest.length === 1 ? rest.room[0] : intersection(self.c, rest.all());
  return { kind: WalkStepKind.Finished, value: TypeShape.undeclared({ kind: ShapeKindTag.Int32, base }) };
}

function isInt32Tag(self: Pinned<Queries>, part: TypeId): boolean {
  const data2 = data(self.c, part);
  if (data2.it.kind === TypeDataKind.Anon && data2.it.origin.kind === OriginKind.TypeLiteral) {
    const { first: file, second: node } = data2.it.origin;
    return self.c.p.aotSymbols.isInt32Tag(file, node);
  }
  return false;
}

function shapeOfIntersection(self: Pinned<Queries>, ty: TypeId, parts: Lasting<TypeId[]>): TypeShape | ThrownGaveUp {
  const summary = pinned(IntersectionSummary.default());
  const rest = pinned(new Vec<u32>(64));
  for (const part of parts) {
    const shape = typeShape(self, part);
    if (shape instanceof ThrownGaveUp) return shape;
    summary.add(shape);
    if (shape.kind.kind !== ShapeKindTag.TypeVariable) rest.push(part);
  }
  if (summary.hasGenericPart) {
    const constraint = rest.length === 0 ? null : rest.length === 1 ? rest.room[0] : intersection(self.c, rest.all());
    return TypeShape.undeclared({ kind: ShapeKindTag.TypeVariable, constraint });
  }
  if (summary.hasAnyPart) return TypeShape.undeclared({ kind: ShapeKindTag.Anything, value: AnythingReason.Any });
  if (summary.hasNeverPart) return TypeShape.undeclared({ kind: ShapeKindTag.Never });
  const primitive = summary.narrowPrimitive ?? summary.widePrimitive;
  if (primitive !== null) return primitive;
  const firstObject = summary.firstObject;
  if (firstObject === null) return TypeShape.undeclared({ kind: ShapeKindTag.Anything, value: AnythingReason.EmptyObjectType });
  if (summary.objectCount === 1) return firstObject;
  const builtin = summary.exactBuiltin;
  if (builtin !== null) return builtin;
  if (summary.hasCompositePart) return TypeShape.undeclared({ kind: ShapeKindTag.TypeVariable, constraint: null });
  return shapeOfObjectType(self, ty);
}
