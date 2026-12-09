"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import type { Name } from "../../ast/name.ts";
import { nodeAsType } from "../../ast/node.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace, fixerReplace2 } from "../../fix.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STYLISTIC } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { estreeTypeName } from "../../utils/estree-compat.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { Keyword } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const ARRAY_OR_READONLY_ARRAY_ETC_BITS: Lasting<u32[]> = bitsOfNames(["Array", "ReadonlyArray", "Readonly"]);

/** Require consistently using either `T[]` or `Array<T>` for arrays. */
export class ArrayType implements Value {
  constructor(
    readonly default_: Style,
    readonly readonly: Style,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("array-type", Kind.Suggestion).withFixable(Fixable.Code).withPresets(PRESETS_STYLISTIC);
  }

  static get ON(): Pinned<On> {
    return On.new().withTypes([TypeTag.Array, TypeTag.Ref]);
  }

  /** `T[]` */
  checkArray(ty: TypeNode, cx: Pinned<Cx<ArrayType>>): void {
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Array) return;
    const element = kind.value;
    const typeNode = nodeAsType(ty.parent());
    const readonly = typeNode !== null && typeNode.tag() === TypeTag.Readonly ? typeNode : null;
    const style = readonly !== null ? this.readonly : this.default_;
    if (style === Style.Array || (style === Style.ArraySimple && isSimpleType(element))) return;
    const message = style === Style.Generic ? ERROR_STRING_GENERIC : ERROR_STRING_GENERIC_SIMPLE;
    const whole = (readonly ?? ty).span();
    const className = readonly !== null ? "ReadonlyArray" : "Array";
    const gone = pinned(
      cx
        .report(whole, message)
        .data("type", messageType(element))
        .data("className", className)
        .data("readonlyPrefix", readonly !== null ? "readonly " : "")
        .fix((fixer): [Pinned<Fix>, Pinned<Fix>] => {
          const inner = element.span();
          return [
            fixerReplace(fixer, Span.new(whole.start, inner.start), `${className}<`),
            pinned(fixerReplace(fixer, Span.new(inner.end, whole.end), ">")),
          ];
        }),
    );
    gone.drop();
  }

  /** `Array<T>`, `ReadonlyArray<T>`, `Readonly<T[]>` */
  checkReference(ty: TypeNode, cx: Pinned<Cx<ArrayType>>): void {
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Ref) return;
    const { name, args } = kind;
    const ident = name.asIdent();
    if (ident === null) return;
    const identName = ident.name;
    const bytes = identName.bytes();
    let isReadonly: boolean;
    let isReadonlyWithArray: boolean;
    if (isText(bytes, "Array")) {
      isReadonly = false;
      isReadonlyWithArray = false;
    } else if (isText(bytes, "ReadonlyArray")) {
      isReadonly = true;
      isReadonlyWithArray = false;
    } else {
      if (isText(bytes, "Readonly") && cx.base.file.language.isOxlint) return;
      done3: {
        if (isText(bytes, "Readonly")) {
          const typeNode = args.first(TypeNode);
          if (typeNode !== null && typeNode.tag() === TypeTag.Array) {
            isReadonly = true;
            isReadonlyWithArray = true;
            break done3;
          }
        }
        // oxlint doesn't handle `Readonly`.
        return;
      }
    }
    const isReadonly22 = isReadonly;
    const isReadonlyWithArray2 = isReadonlyWithArray;
    const style = isReadonly22 ? this.readonly : this.default_;
    // oxlint treats `Array` as `Array<any>`.
    if (
      args.isEmpty(TypeNode) &&
      cx.base.file.language.isOxlint &&
      style !== Style.Generic &&
      !cx.base.file.isJs &&
      estreeTypeName({ kind: NodeKind.Type, value: ty }) === "TSTypeReference"
    ) {
      const message = style === Style.Array ? ERROR_STRING_ARRAY : ERROR_STRING_ARRAY_SIMPLE;
      const readonlyPrefix = isReadonly22 ? "readonly " : "";
      const gone = pinned(
        cx
          .report(ty, message)
          .data("type", "any")
          .data("className", identName)
          .data("readonlyPrefix", readonlyPrefix)
          .fix((fixer: File): Pinned<Fix> => pinned(fixerReplace2(fixer, ty, [readonlyPrefix, "any[]"].join("")))),
      );
      gone.drop();
      return;
    }
    const argument = args.first(TypeNode);
    const len = args.getLen(TypeNode);
    if (!(argument !== null && len === 1)) return;
    if (
      style === Style.Generic ||
      (style === Style.ArraySimple && !isSimpleType(argument)) ||
      estreeTypeName({ kind: NodeKind.Type, value: ty }) !== "TSTypeReference" ||
      isShadowed(ty, identName)
    )
      return;
    const message =
      style === Style.Array && isReadonlyWithArray2
        ? ERROR_STRING_ARRAY_READONLY
        : style === Style.Array && !isReadonlyWithArray2
          ? ERROR_STRING_ARRAY
          : isReadonlyWithArray2
            ? ERROR_STRING_ARRAY_SIMPLE_READONLY
            : ERROR_STRING_ARRAY_SIMPLE;
    const readonlyPrefix = isReadonly22 ? "readonly " : "";
    const gone = pinned(
      cx
        .report(ty, message)
        .data("type", messageType(argument))
        .data("className", identName)
        .data("readonlyPrefix", readonlyPrefix)
        .fix((fixer: File): [Pinned<Fix>, Pinned<Fix>] => {
          const typeParens = typeNeedsParentheses(argument);
          const parentParens =
            isReadonly22 && isSomeAnd(nodeAsType(ty.parent()), type2 => type2.tag() === TypeTag.Array) && !ty.isParenthesized();
          const start = `${parentParens ? "(" : ""}${readonlyPrefix}${typeParens ? "(" : ""}`;
          const end = `${typeParens ? ")" : ""}${isReadonlyWithArray2 ? "" : "[]"}${parentParens ? ")" : ""}`;
          const whole = ty.span();
          const inner = argument.span();
          return [
            pinned(fixerReplace(fixer, Span.new(whole.start, inner.start), start)),
            pinned(fixerReplace(fixer, Span.new(inner.end, whole.end), end)),
          ];
        }),
    );
    gone.drop();
  }

  static new(options: Lasting<Json[]>): ArrayType {
    "use inline";
    const options2 = optionsObject(options, 0);
    const default_ = styleParse(objectStr(options2, "default")) ?? Style.Array;
    return new ArrayType(default_, styleParse(objectStr(options2, "readonly")) ?? default_);
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (this.default_ !== Style.Array || this.readonly !== Style.Array) on = on.withTypes([TypeTag.Array]);
    if (
      (this.default_ !== Style.Generic || this.readonly !== Style.Generic) &&
      ARRAY_OR_READONLY_ARRAY_ETC_BITS.some(x => mentionsBit(file, x))
    )
      on = on.withTypes([TypeTag.Ref]);
    return on.copy();
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<ArrayType>>): void {
    const tag = ty.tag();
    if (tag === TypeTag.Array) {
      this.checkArray(ty, cx);
      return;
    }
    if (tag === TypeTag.Ref) this.checkReference(ty, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const enum Style {
  Array,
  ArraySimple,
  Generic,
}

function styleParse(option: string | null): Style | null {
  if (option === null) return null;
  if (option === "array") return Style.Array;
  if (option === "array-simple") return Style.ArraySimple;
  if (option === "generic") return Style.Generic;
  return null;
}

const ERROR_STRING_ARRAY: Message = Message.new(
  "errorStringArray",
  "Array type using '{{className}}<{{type}}>' is forbidden. Use '{{readonlyPrefix}}{{type}}[]' instead.",
);

const ERROR_STRING_ARRAY_READONLY: Message = Message.new(
  "errorStringArrayReadonly",
  "Array type using '{{className}}<{{type}}>' is forbidden. Use '{{readonlyPrefix}}{{type}}' instead.",
);

const ERROR_STRING_ARRAY_SIMPLE: Message = Message.new(
  "errorStringArraySimple",
  "Array type using '{{className}}<{{type}}>' is forbidden for simple types. Use '{{readonlyPrefix}}{{type}}[]' instead.",
);

const ERROR_STRING_ARRAY_SIMPLE_READONLY: Message = Message.new(
  "errorStringArraySimpleReadonly",
  "Array type using '{{className}}<{{type}}>' is forbidden for simple types. Use '{{readonlyPrefix}}{{type}}' instead.",
);

const ERROR_STRING_GENERIC: Message = Message.new(
  "errorStringGeneric",
  "Array type using '{{readonlyPrefix}}{{type}}[]' is forbidden. Use '{{className}}<{{type}}>' instead.",
);

const ERROR_STRING_GENERIC_SIMPLE: Message = Message.new(
  "errorStringGenericSimple",
  "Array type using '{{readonlyPrefix}}{{type}}[]' is forbidden for non-simple types. Use '{{className}}<{{type}}>' instead.",
);

/** typescript-eslint's `isSimpleType`. */
function isSimpleType(ty: TypeNode): boolean {
  for (;;) {
    const kind = ty.kind();
    switch (kind.kind) {
      case TypeKindTag.Keyword: {
        const keyword = kind.value;
        return keyword !== Keyword.Intrinsic;
      }
      case TypeKindTag.Array:
        return true;
      case TypeKindTag.Ref: {
        const { name, args } = kind;
        if (name.is("Array")) {
          const only = args.first(TypeNode);
          const len = args.getLen(TypeNode);
          if (only === null) return true;
          if (only !== null && len === 1) {
            ty = only;
            continue;
          }
          return false;
        }
        return kind.args.isEmpty(TypeNode);
      }
      default:
        return false;
    }
  }
}

/** typescript-eslint's `typeNeedsParentheses`. */
function typeNeedsParentheses(ty: TypeNode): boolean {
  const kind = ty.kind();
  switch (kind.kind) {
    case TypeKindTag.Ref:
      return kind.name.is("ReadonlyArray");
    case TypeKindTag.Union:
    case TypeKindTag.Intersection:
    case TypeKindTag.Fn:
    case TypeKindTag.Keyof:
    case TypeKindTag.Readonly:
    case TypeKindTag.UniqueSymbol:
    case TypeKindTag.Unique:
    case TypeKindTag.Infer:
    case TypeKindTag.Cond:
      return true;
    default:
      return false;
  }
}

/** typescript-eslint's `getMessageType`. */
function messageType(ty: TypeNode): Bytes {
  "use inline";
  if (isSimpleType(ty)) return ty.text();
  return letters("T");
}

/** True if a scope around `ty`, other than the global scope, declares `name`. */
function isShadowed(ty: TypeNode, name: Name): boolean {
  const iterator = pinned(nodeScope({ kind: NodeKind.Type, value: ty }).chain());
  let found: boolean = false;
  for (let iteratorScope = iterator.iteratorNext(); iteratorScope !== null; iteratorScope = iterator.iteratorNext()) {
    if (iteratorScope.parent() !== null && iteratorScope.variable(name) !== null) {
      found = true;
      break;
    }
  }
  return found;
}
