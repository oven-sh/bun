"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText, lower, startsWithText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { at4, with4 } from "../../../../rust/lists.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { jsonStringifyAlloc } from "../../../bun-core/string/index.ts";
import { type List, ident } from "../../ast/index.ts";
import { hasWithStatements as stmtHasWithStatements } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { typesGetBooleanType } from "../../types/index.ts";
import type { TsSymbol } from "../../types/symbol.ts";
import { isFalseLiteralType, isTrueLiteralType, unionConstituents } from "../../types/tsutils.ts";
import type { Type, TypeIter } from "../../types/ty.ts";
import { numberToString } from "../../utils/text.ts";
import { isFunctionOrFunctionType } from "../../utils/ts-utils/predicates.ts";
import {
  LiteralValueKind,
  TYPE_FLAGS_ANY,
  TYPE_FLAGS_BIG_INT,
  TYPE_FLAGS_BIG_INT_LITERAL,
  TYPE_FLAGS_BOOLEAN,
  TYPE_FLAGS_BOOLEAN_LITERAL,
  TYPE_FLAGS_NEVER,
  TYPE_FLAGS_NUMBER,
  TYPE_FLAGS_NUMBER_LITERAL,
  TYPE_FLAGS_STRING,
  TYPE_FLAGS_STRING_LITERAL,
  TYPE_FLAGS_TEMPLATE_LITERAL,
  TYPE_FLAGS_UNKNOWN,
  type TypeFlags,
} from "../../../sema/check/services/vocabulary.ts";
import { Keyword, type Name as SemaHirName } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow members of unions and intersections that do nothing or override type information. */
export class NoRedundantTypeConstituents implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-redundant-type-constituents", Kind.Suggestion)
      .withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED)
      .getRequiresTypes()
      .reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().withTypes([TypeTag.Intersection, TypeTag.Union]);
  }

  checkIntersection(node: TypeNode, cx: Pinned<Cx<NoRedundantTypeConstituents>>): void {
    const kind = node.kind();
    if (kind.kind !== TypeKindTag.Intersection) return;
    const types = kind.value;
    const constituents = Constituents.of(types);
    const seenLiteralTypes: Primitives = [false, false, false, false];
    const seenPrimitiveTypes: Primitives = [false, false, false, false];
    let seenLiteralTypes2 = seenLiteralTypes;
    let seenPrimitiveTypes2 = seenPrimitiveTypes;
    let hasSeenUnionTypes: boolean = false;
    const all = constituents.typeNodes.all();
    for (const [typeNode, range] of all) {
      const [from, to] = range;
      const typePartFlags: Lasting<TypeFlagsWithName[]> =
        from <= to && to <= constituents.parts.length ? subarray(constituents.parts.room, from, to) : [];
      for (const typePart of typePartFlags) {
        const typeFlags = typePart.typeFlags;
        // `checkIntersectionBottomAndTopTypes`
        if (typeFlags === TYPE_FLAGS_ANY) {
          reportAny(typePart, typeNode, "intersection", cx);
        } else if (typeFlags === TYPE_FLAGS_NEVER || typeFlags === TYPE_FLAGS_UNKNOWN) {
          const isNever = typeFlags === TYPE_FLAGS_NEVER;
          cx.report(reportSpan(typeNode), isNever ? OVERRIDES : OVERRIDDEN)
            .data("container", "intersection")
            .data<Pinned<Buf>>("typeName", typePart.typeName())
            .drop();
        } else {
          const primitive = primitiveFromLiteralFlags(typeFlags);
          if (primitive !== null) {
            const ref = new Ref<[boolean, boolean, boolean, boolean]>(seenLiteralTypes2);
            ref.value = primitivesAdd(ref.value, primitive);
            seenLiteralTypes2 = ref.value;
          } else {
            let primitive: Primitive | null = null;
            for (const item of [PRIMITIVE_ALL[0], PRIMITIVE_ALL[1], PRIMITIVE_ALL[2], PRIMITIVE_ALL[3]] as const) {
              if (typeFlags === primitiveFlag(item)) {
                primitive = item;
                break;
              }
            }
            if (primitive !== null) {
              const ref = new Ref<[boolean, boolean, boolean, boolean]>(seenPrimitiveTypes2);
              ref.value = primitivesAdd(ref.value, primitive);
              seenPrimitiveTypes2 = ref.value;
            }
          }
        }
      }
      // The type is a union.
      hasSeenUnionTypes ||= typePartFlags.length >= 2;
    }
    // `type F = "a" | 2 | "b"; type I = F & string;`: check whether all the members of `F` are assignable to
    // another constituent of `I`.
    if (hasSeenUnionTypes) {
      let typeValuesLiteral: Pinned<Buf> | null = null;
      const typeNodes = constituents.typeNodes.all();
      for (const [typeNode, range] of typeNodes) {
        const [from, to] = range;
        const typeValues: Lasting<TypeFlagsWithName[]> =
          from <= to && to <= constituents.parts.length ? subarray(constituents.parts.room, from, to) : [];
        if (typeValues.length < 2) continue;
        if (typeValues.length > 0) {
          const typeValue = typeValues[typeValues.length - 1];
          const primitive = primitiveFromLiteralFlags(typeValue.typeFlags);
          const primitive2 = primitive !== null && primitivesHas(seenPrimitiveTypes2, primitive) ? primitive : null;
          if (primitive2 !== null) {
            const primitive = primitive2;
            if (
              typeValues.every(x => {
                const primitive = primitiveFromLiteralFlags(x.typeFlags);
                return primitive !== null && primitivesHas(seenPrimitiveTypes2, primitive);
              })
            ) {
              const isOxlint = cx.base.file.language.isOxlint;
              // For every union, tsgolint prints the parts of the first one it reported.
              let literal: Pinned<Buf>;
              if (isOxlint) {
                if (typeValuesLiteral === null) {
                  const joined = pinned(new Buf());
                  for (let i = 0; i < typeValues.length; i++) {
                    const part = typeValues[i];
                    if (i > 0) joined.addShort(0x207c20n, 3);
                    joined.add(part.typeName().bytes());
                  }
                  typeValuesLiteral = joined;
                }
                literal = typeValuesLiteral.clone();
              } else {
                const joined = pinned(new Buf());
                for (let i = 0; i < typeValues.length; i++) {
                  const part = typeValues[i];
                  if (i > 0) joined.addShort(0x207c20n, 3);
                  joined.add(part.typeName().bytes());
                }
                literal = joined;
              }
              const report = pinned(cx.report(reportSpan(typeNode), PRIMITIVE_OVERRIDDEN));
              let reportLives = true;
              try {
                // tsgolint swaps the two here.
                if (isOxlint) {
                  reportLives = false;
                  report.data("literal", primitiveName(primitive)).data<Pinned<Buf>>("primitive", literal).drop();
                } else {
                  reportLives = false;
                  report.data<Pinned<Buf>>("literal", literal).data("primitive", primitiveName(primitive)).drop();
                }
              } finally {
                if (reportLives) report.drop();
              }
            }
          }
        }
      }
      return;
    }
    // Each primitive type that a literal type overrides.
    const primitives: Lasting<Primitive[]> = [PRIMITIVE_ALL[0], PRIMITIVE_ALL[1], PRIMITIVE_ALL[2], PRIMITIVE_ALL[3]];
    for (const primitive of primitives) {
      if (!primitivesHas(seenPrimitiveTypes2, primitive) || !primitivesHas(seenLiteralTypes2, primitive)) continue;
      const typeFlagsWithNames = constituents.parts.all();
      const joined = pinned(new Buf());
      let count = 0;
      for (const typeFlagsWithName of typeFlagsWithNames) {
        if (primitiveFromLiteralFlags(typeFlagsWithName.typeFlags) !== primitive) continue;
        const i = count++;
        if (i > 0) joined.addShort(0x207c20n, 3);
        joined.add(typeFlagsWithName.typeName().bytes());
      }
      const typeNodes = constituents.typeNodes.all();
      for (const [typeNode, range] of typeNodes) {
        const [from, to] = range;
        const typePartFlags: Lasting<TypeFlagsWithName[]> =
          from <= to && to <= constituents.parts.length ? subarray(constituents.parts.room, from, to) : [];
        if (!typePartFlags.some(x => x.typeFlags === primitiveFlag(primitive))) continue;
        const gone = pinned(
          cx
            .report(reportSpan(typeNode), PRIMITIVE_OVERRIDDEN)
            .data<Pinned<Buf>>("literal", joined.clone())
            .data("primitive", primitiveName(primitive)),
        );
        gone.drop();
      }
    }
  }

  checkUnion(node: TypeNode, cx: Pinned<Cx<NoRedundantTypeConstituents>>): void {
    const kind = node.kind();
    if (kind.kind !== TypeKindTag.Union) return;
    const types = kind.value;
    const constituents = Constituents.of(types);
    // In the order they're seen, because two of them can be reported at the same constituent.
    const seenLiteralTypes = pinned(new Vec<Primitive>(64));
    let seenPrimitiveTypes: Primitives = [false, false, false, false];
    const all = constituents.typeNodes.all();
    for (const [typeNode, range] of all) {
      const [from, to] = range;
      const typePartFlags: Lasting<TypeFlagsWithName[]> =
        from <= to && to <= constituents.parts.length ? subarray(constituents.parts.room, from, to) : [];
      for (const typePart of typePartFlags) {
        const typeFlags = typePart.typeFlags;
        // `checkUnionBottomAndTopTypes`
        if (typeFlags === TYPE_FLAGS_ANY) {
          reportAny(typePart, typeNode, "union", cx);
        } else if (typeFlags === TYPE_FLAGS_UNKNOWN) {
          cx.report(reportSpan(typeNode), OVERRIDES).data("container", "union").data<Pinned<Buf>>("typeName", typePart.typeName()).drop();
        } else if (typeFlags === TYPE_FLAGS_NEVER) {
          if (!isNodeInsideReturnType(node)) {
            cx.report(reportSpan(typeNode), OVERRIDDEN).data("container", "union").data("typeName", "never").drop();
          }
        } else {
          const primitive = primitiveFromLiteralFlags(typeFlags);
          if (primitive !== null) {
            if (!seenLiteralTypes.all().includes(primitive)) seenLiteralTypes.push(primitive);
          } else {
            for (const primitive of [PRIMITIVE_ALL[0], PRIMITIVE_ALL[1], PRIMITIVE_ALL[2], PRIMITIVE_ALL[3]] as const) {
              if ((typeFlags & primitiveFlag(primitive)) !== 0) seenPrimitiveTypes = primitivesAdd(seenPrimitiveTypes, primitive);
            }
          }
        }
      }
    }
    // For each constituent, the literal types in it that a primitive type overrides.
    for (const primitive of seenLiteralTypes.all()) {
      if (!primitivesHas(seenPrimitiveTypes, primitive)) continue;
      const typeNodes = constituents.typeNodes.all();
      for (const [typeNode, range] of typeNodes) {
        const [from, to] = range;
        const typePartFlags: Lasting<TypeFlagsWithName[]> =
          from <= to && to <= constituents.parts.length ? subarray(constituents.parts.room, from, to) : [];
        if (typePartFlags.some(x => primitiveFromLiteralFlags(x.typeFlags) === primitive)) {
          const report = pinned(cx.report(reportSpan(typeNode), LITERAL_OVERRIDDEN));
          const joined = pinned(new Buf());
          let count = 0;
          for (const typePartFlag of typePartFlags) {
            if (primitiveFromLiteralFlags(typePartFlag.typeFlags) !== primitive) continue;
            const i = count++;
            if (i > 0) joined.addShort(0x207c20n, 3);
            joined.add(typePartFlag.typeName().bytes());
          }
          report.data("literal", joined).data("primitive", primitiveName(primitive)).drop();
        }
      }
    }
  }

  static new(given: Lasting<Json[]>): NoRedundantTypeConstituents {
    return new NoRedundantTypeConstituents();
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<NoRedundantTypeConstituents>>): void {
    const tag = ty.tag();
    if (tag === TypeTag.Intersection) {
      this.checkIntersection(ty, cx);
      return;
    }
    if (tag === TypeTag.Union) this.checkUnion(ty, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const ERROR_TYPE_OVERRIDES: Message = Message.new(
  "errorTypeOverrides",
  "'{{typeName}}' is an 'error' type that acts as 'any' and overrides all other types in this {{container}} type.",
);

const LITERAL_OVERRIDDEN: Message = Message.new("literalOverridden", "{{literal}} is overridden by {{primitive}} in this union type.");

const OVERRIDDEN: Message = Message.new("overridden", "'{{typeName}}' is overridden by other types in this {{container}} type.");

const OVERRIDES: Message = Message.new("overrides", "'{{typeName}}' overrides all other types in this {{container}} type.");

const PRIMITIVE_OVERRIDDEN: Message = Message.new(
  "primitiveOverridden",
  "{{primitive}} is overridden by the {{literal}} in this intersection type.",
);

/** `primitiveTypeFlags` */
const enum Primitive {
  BigInt,
  Boolean,
  Number,
  String,
}

const PRIMITIVE_ALL: [Primitive, Primitive, Primitive, Primitive] = [
  Primitive.BigInt,
  Primitive.Boolean,
  Primitive.Number,
  Primitive.String,
];

function primitiveFlag(self: Primitive): TypeFlags {
  "use inline";
  switch (self) {
    case Primitive.BigInt:
      return TYPE_FLAGS_BIG_INT;
    case Primitive.Boolean:
      return TYPE_FLAGS_BOOLEAN;
    case Primitive.Number:
      return TYPE_FLAGS_NUMBER;
    default:
      return TYPE_FLAGS_STRING;
  }
}

/** `primitiveTypeFlagNames` */
function primitiveName(self: Primitive): string {
  "use inline";
  switch (self) {
    case Primitive.BigInt:
      return "bigint";
    case Primitive.Boolean:
      return "boolean";
    case Primitive.Number:
      return "number";
    default:
      return "string";
  }
}

/** `literalToPrimitiveTypeFlags[typeFlags]` */
function primitiveFromLiteralFlags(typeFlags: TypeFlags): Primitive | null {
  "use inline";
  if (typeFlags === TYPE_FLAGS_BIG_INT_LITERAL) return Primitive.BigInt;
  if (typeFlags === TYPE_FLAGS_BOOLEAN_LITERAL) return Primitive.Boolean;
  if (typeFlags === TYPE_FLAGS_NUMBER_LITERAL) return Primitive.Number;
  if (typeFlags === TYPE_FLAGS_STRING_LITERAL || typeFlags === TYPE_FLAGS_TEMPLATE_LITERAL) return Primitive.String;
  return null;
}

/** A set of `Primitive`s. */
type Primitives = [boolean, boolean, boolean, boolean];

function primitivesAdd(self: Primitives, primitive: Primitive): Primitives {
  "use inline";
  self = with4(self, primitive, true);
  return self;
}

function primitivesHas(self: Primitives, primitive: Primitive): boolean {
  return at4(self, primitive);
}

/** The source of a `TypeFlagsWithName`'s `typeName`, which is only built when it's reported. */
const enum DescribedKind {
  TypeNode,
  Type,
}
type Described =
  { readonly kind: DescribedKind.TypeNode; readonly value: TypeNode } | { readonly kind: DescribedKind.Type; readonly value: Type };

class TypeFlagsWithName implements Value {
  constructor(
    readonly typeFlags: TypeFlags,
    readonly described: Described,
  ) {}

  typeName(): Buf {
    "use inline";
    const described = this.described;
    if (described.kind === DescribedKind.TypeNode) {
      const typeNode = described.value;
      return describeLiteralTypeNode(typeNode);
    }
    return describeLiteralType(described.value);
  }
}

/** A union or intersection type's constituents as written, and for each one the range of `parts` its type consists of. */
class Constituents implements Value {
  constructor(
    readonly parts: Pinned<Vec<TypeFlagsWithName>>,
    readonly typeNodes: Pinned<Vec<[TypeNode, [usize, usize]]>>,
  ) {}

  static default(): Constituents {
    "use inline";
    return new Constituents(new Vec<TypeFlagsWithName>(160), new Vec<[TypeNode, [usize, usize]]>(224));
  }

  static of(types: List<TypeNode>): Constituents {
    const all = Constituents.default();
    for (const typeNode of types.each(TypeNode)) {
      const start = all.parts.length;
      getTypeNodeTypePartFlags(typeNode, all.parts);
      all.typeNodes.push([typeNode, [start, all.parts.length]]);
    }
    return all;
  }
}

function describeLiteralType(ty: Type): Buf {
  // tsgolint prints the type. A string's printed form already has quotes, and tsgolint quotes that again.
  if (ty.file.language.isOxlint) {
    const text = pinned(ty.toText());
    if ((ty.flags() & TYPE_FLAGS_STRING_LITERAL) !== 0) return jsonStringifyAlloc(text.bytes());
    return text.moved();
  }
  const literalValue = ty.value();
  if (literalValue !== null && literalValue.kind === LiteralValueKind.String) return jsonStringifyAlloc(literalValue.value);
  if (literalValue !== null && literalValue.kind === LiteralValueKind.BigInt) {
    const negative = literalValue.negative;
    const base10 = literalValue.base10;
    const sign = negative ? letters("-") : NOTHING;
    return concat(sign, base10, letters("n"));
  }
  if (literalValue !== null && literalValue.kind === LiteralValueKind.Number) return numberToString(literalValue.value);
  // When a name doesn't resolve, its type's alias is that name.
  if (ty.isError()) {
    const aliasSymbol = ty.aliasSymbol();
    if (aliasSymbol !== null) return Buf.of(aliasSymbol.escapedName());
  }
  const flags = ty.flags();
  const description =
    (flags & TYPE_FLAGS_ANY) !== 0
      ? letters("any")
      : (flags & TYPE_FLAGS_NEVER) !== 0
        ? letters("never")
        : (flags & TYPE_FLAGS_UNKNOWN) !== 0
          ? letters("unknown")
          : (flags & TYPE_FLAGS_TEMPLATE_LITERAL) !== 0
            ? letters("template literal type")
            : isTrueLiteralType(ty)
              ? letters("true")
              : isFalseLiteralType(ty)
                ? letters("false")
                : letters("literal type");
  return Buf.of(description);
}

function describeLiteralTypeNode(typeNode: TypeNode): Buf {
  const isOxlint = typeNode.file.language.isOxlint;
  // tsgolint prints a string without quotes and a template as written, and doesn't say which boolean it is.
  const kind = typeNode.kind();
  let description: Bytes;
  matched: {
    switch (kind.kind) {
      case TypeKindTag.StringLit: {
        const value = kind.value;
        if (isOxlint) return Buf.of(value.bytes());
        return jsonStringifyAlloc(kind.value.bytes());
      }
      case TypeKindTag.Template:
        if (isOxlint) return Buf.of(typeNode.text());
        break;
      case TypeKindTag.BoolLit:
        if (isOxlint) {
          description = letters("literal type");
          break matched;
        }
        if (kind.value) {
          description = letters("true");
          break matched;
        }
        if (!(kind.value as boolean)) {
          description = letters("false");
          break matched;
        }
        break;
      case TypeKindTag.Ref: {
        const { name, args } = kind;
        if (isOxlint) {
          // A reference that doesn't resolve: `A.B<C, D>`.
          const file = name.file;
          const [from, to]: [usize, usize] = name.names.range();
          const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
          const names2 = mappedList<SemaHirName, Bytes>(names, item => ident(file, item.text, item.pos()).bytes());
          const args2 = pinned(new Vec<Pinned<Buf>>());
          for (const arg of args.each(TypeNode)) args2.push(arg.ty().toText());
          const text = pinned(new Buf());
          let isFirst = true;
          for (const item of names2.all()) {
            if (!isFirst) text.push(ch("."));
            isFirst = false;
            text.add(item);
          }
          if (args2.length !== 0) {
            text.push(ch("<"));
            const buf = pinned(new Buf());
            let isFirst = true;
            for (const item of args2.all()) {
              if (!isFirst) buf.addShort(0x202cn, 2);
              isFirst = false;
              buf.add(item.bytes());
            }
            text.add(buf.bytes());
            text.push(ch(">"));
          }
          return text.moved();
        }
        break;
      }
      case TypeKindTag.Keyword:
        switch (kind.value as Keyword) {
          case Keyword.Any:
            description = letters("any");
            break matched;
          case Keyword.Boolean:
            description = letters("boolean");
            break matched;
          case Keyword.Never:
            description = letters("never");
            break matched;
          case Keyword.Number:
            description = letters("number");
            break matched;
          case Keyword.String:
            description = letters("string");
            break matched;
          case Keyword.Unknown:
            description = letters("unknown");
            break matched;
        }
        break;
      case TypeKindTag.NumberLit:
        return numberToString(kind.value as number);
      case TypeKindTag.BigIntLit:
        if (!kind.negative) {
          if (isOxlint) {
            // tsgolint uses the scanner's text: hexadecimal stays hexadecimal, in lower case and without separators.
            const all = typeNode.text();
            if (2 <= all.length && eqIgnoreAsciiCase(cut(all, 0, 2), letters("0x"))) {
              const text = typeNode.text();
              const buf = pinned(new Buf());
              for (const item of text) {
                if (item === ch("_")) continue;
                buf.push(lower(item));
              }
              return buf.moved();
            }
          }
        }
        // In base 10.
        return describeLiteralType(typeNode.ty());
    }
    description = letters("literal type");
  }
  return Buf.of(description);
}

/**
 * Returns the unresolved reference to `name` that gives `typeNode` its type `error`: the node itself, or the `A` in
 * `Partial<A>`.
 */
function unresolvedReference(typeNode: TypeNode, error: Type, name: Bytes): TypeNode | null {
  for (;;) {
    const kind = typeNode.kind();
    if (kind.kind !== TypeKindTag.Ref) return null;
    const { name: referenceName, args } = kind;
    const ident = referenceName.last();
    if (ident !== null && isSame(ident.bytes(), name)) return typeNode;
    const result = args.find(TypeNode, arg => arg.ty().eq2(error));
    if (result === null) return null;
    typeNode = result;
  }
}

/** Adds the parts of the type written as `typeNode`. */
function getTypeNodeTypePartFlags(typeNode: TypeNode, parts: Pinned<Vec<TypeFlagsWithName>>): void {
  const file = typeNode.file;
  const isOxlint = file.language.isOxlint;
  // tsgolint gets the type of everything except seven keywords and four literals. That's an error for `this` outside
  // a class and for everything in a `with` statement. For tsgolint `(A)` is a `ParenthesizedType`, which isn't one of
  // those.
  const isParenthesizedType = isOxlint && typeNode.isParenthesized();
  const hasWithStatements = isOxlint && stmtHasWithStatements(file);
  const kind = typeNode.kind();
  let typeFlags: TypeFlags | null;
  matched: {
    if (isParenthesizedType) {
      typeFlags = null;
      break matched;
    }
    switch (kind.kind) {
      case TypeKindTag.Keyword: {
        const keyword = kind.value;
        matched2: {
          switch (keyword) {
            case Keyword.Any:
              typeFlags = TYPE_FLAGS_ANY;
              break matched2;
            case Keyword.BigInt:
              typeFlags = TYPE_FLAGS_BIG_INT;
              break matched2;
            case Keyword.Boolean:
              typeFlags = TYPE_FLAGS_BOOLEAN;
              break matched2;
            case Keyword.Never:
              typeFlags = TYPE_FLAGS_NEVER;
              break matched2;
            case Keyword.Number:
              typeFlags = TYPE_FLAGS_NUMBER;
              break matched2;
            case Keyword.String:
              typeFlags = TYPE_FLAGS_STRING;
              break matched2;
            case Keyword.Unknown:
              typeFlags = TYPE_FLAGS_UNKNOWN;
              break matched2;
            case Keyword.This:
              if (isOxlint) {
                typeFlags = null;
                break matched2;
              }
              break;
          }
          if (hasWithStatements) {
            typeFlags = null;
            break matched2;
          }
          // One part, with none of the flags we look for.
          typeFlags = 0;
        }
        break matched;
      }
      case TypeKindTag.StringLit:
        if (isOxlint && startsWithText(typeNode.text(), "`")) {
          // For tsgolint a template without substitutions isn't a `StringLiteral`.
          typeFlags = null;
          break matched;
        }
        typeFlags = TYPE_FLAGS_STRING_LITERAL;
        break matched;
      case TypeKindTag.NumberLit:
        typeFlags = TYPE_FLAGS_NUMBER_LITERAL;
        break matched;
      case TypeKindTag.BigIntLit:
        typeFlags = TYPE_FLAGS_BIG_INT_LITERAL;
        break matched;
      case TypeKindTag.BoolLit:
        typeFlags = TYPE_FLAGS_BOOLEAN_LITERAL;
        break matched;
      case TypeKindTag.Object:
      case TypeKindTag.Fn:
      case TypeKindTag.Array:
      case TypeKindTag.Tuple:
      case TypeKindTag.Mapped:
        if (!hasWithStatements) {
          // Likewise for an object type.
          typeFlags = 0;
          break matched;
        }
        break;
      case TypeKindTag.Union: {
        const types = kind.value;
        for (const typeNode of types.each(TypeNode)) {
          getTypeNodeTypePartFlags(typeNode, parts);
        }
        return;
      }
    }
    typeFlags = null;
  }
  if (typeFlags === null) {
    const nodeType = typeNode.ty();
    // tsgolint 7.0 prints an unresolved type with its qualifiers and its type arguments.
    if (typeNode.file.language.isOxlint && nodeType.isError()) {
      const aliasSymbol: TsSymbol | null = nodeType.aliasSymbol();
      if (aliasSymbol !== null) {
        const reference: TypeNode | null = unresolvedReference(typeNode, nodeType, aliasSymbol.escapedName());
        if (reference !== null) {
          parts.push(new TypeFlagsWithName(nodeType.flags(), { kind: DescribedKind.TypeNode, value: reference }));
          return;
        }
      }
    }
    // `unionTypePartsUnlessBoolean`: `boolean` is the union `false | true`. For tsgolint that's only true of
    // the keyword's type, and an alias of `true | false` is a different union.
    const isBooleanType = isOxlint ? nodeType.eq2(typesGetBooleanType(file)) : nodeType.hasFlags(TYPE_FLAGS_BOOLEAN);
    if (isBooleanType) {
      parts.push(new TypeFlagsWithName(nodeType.isUnresolved() ? 0 : nodeType.flags(), { kind: DescribedKind.Type, value: nodeType }));
    } else {
      const iterator: Pinned<TypeIter> = unionConstituents(nodeType).iter();
      for (let typePart: Type | null = iterator.next(); typePart !== null; typePart = iterator.next()) {
        parts.push(new TypeFlagsWithName(typePart.isUnresolved() ? 0 : typePart.flags(), { kind: DescribedKind.Type, value: typePart }));
      }
    }
    return;
  }
  parts.push(new TypeFlagsWithName(typeFlags, { kind: DescribedKind.TypeNode, value: typeNode }));
}

function isNodeInsideReturnType(node: TypeNode): boolean {
  const parent = node.parent();
  if (parent.kind !== NodeKind.Func) return false;
  const func = parent.value;
  // tsgolint's `ast.IsFunctionLike(node.Parent)`. It includes an index signature, and it doesn't see through the
  // parentheses of `(A | B)`.
  if (node.file.language.isOxlint) return !node.isParenthesized();
  return isFunctionOrFunctionType(func);
}

/** Reports `any` or an error type among the constituents of a `container` type. */
function reportAny(typePart: TypeFlagsWithName, typeNode: TypeNode, container: string, cx: Pinned<Cx<NoRedundantTypeConstituents>>): void {
  const typeName = pinned(typePart.typeName());
  const message = isText(typeName.bytes(), "any") ? OVERRIDES : ERROR_TYPE_OVERRIDES;
  cx.report(reportSpan(typeNode), message).data("container", container).data<Pinned<Buf>>("typeName", typeName).drop();
}

/** oxlint's span includes the parentheses around a constituent. */
function reportSpan(typeNode: TypeNode): Span {
  if (typeNode.file.language.isOxlint) return typeNode.outerSpan();
  return typeNode.span();
}
