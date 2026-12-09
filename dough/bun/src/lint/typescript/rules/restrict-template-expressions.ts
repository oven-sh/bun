"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectArray, objectBoolOr, objectHas, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { IdMap, IdSet } from "../../types/id-set.ts";
import type { Type } from "../../types/ty.ts";
import { matchesTypeOrBaseType } from "../../types/utils/base-type-utils.ts";
import { isGlobalRegExpType } from "../../types/utils/builtin-symbol-likes.ts";
import { getTypeName } from "../../types/utils/get-type-name.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import {
  type TypeOrValueSpecifier,
  TypeOrValueSpecifierKind,
  isDeclaredInAmbientModule,
  isGlobalType,
  parseTypeOrValueSpecifiers,
  typeMatchesSomeSpecifier,
} from "../../types/utils/type-or-value-specifier.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import {
  TYPE_FLAGS_ANY,
  TYPE_FLAGS_BIG_INT_LIKE,
  TYPE_FLAGS_BOOLEAN_LIKE,
  TYPE_FLAGS_NEVER,
  TYPE_FLAGS_NULL,
  TYPE_FLAGS_NUMBER_LIKE,
  TYPE_FLAGS_STRING_LIKE,
  TYPE_FLAGS_UNDEFINED,
  type TypeFlags,
} from "../../../sema/check/services/vocabulary.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Enforce template literal expressions to be of `string` type. */
export class RestrictTemplateExpressions implements Value {
  constructor(
    readonly allow: Pinned<Vec<TypeOrValueSpecifier>>,
    /** True if `allow` isn't configured. */
    readonly usesDefaultAllow: boolean,
    /** `string`, plus the flags that `allowAny`, `allowBoolean`, `allowNullish`, `allowNumber` and `allowNever` add. */
    readonly allowedFlags: TypeFlags,
    readonly allowArray: boolean,
    readonly allowRegExp: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("restrict-template-expressions", Kind.Problem)
      .withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED | PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Template]);
  }

  /** `enclosingArrays` holds the array types around `innerType`, because `type A = A[]` would recurse forever. */
  recursivelyCheckType(innerType: Type, enclosingArrays: Pinned<IdSet<Type>>): boolean {
    if (innerType.isUnresolved() || !isSafeToRecurse(init())) return true;
    if (innerType.isUnion()) {
      const iterator = pinned(innerType.types().iter());
      let found: boolean = true;
      for (let it = iterator.next(); it !== null; it = iterator.next()) {
        if (!this.recursivelyCheckType(it, enclosingArrays)) {
          found = false;
          break;
        }
      }
      return found;
    }
    if (innerType.isIntersection()) {
      const iterator = pinned(innerType.types().iter());
      let found: boolean = false;
      for (let it = iterator.next(); it !== null; it = iterator.next()) {
        if (this.recursivelyCheckType(it, enclosingArrays)) {
          found = true;
          break;
        }
      }
      return found;
    }
    if (
      innerType.hasFlags(this.allowedFlags) ||
      (this.allow.length !== 0 && matchesTypeOrBaseType(it => typeMatchesSomeSpecifier(it, this.allow.all()), innerType)) ||
      (this.usesDefaultAllow && innerType.file.language.hasNoForeignConfig && matchesTypeOrBaseType(isAllowedGlobal, innerType))
    )
      return true;
    let holds: boolean = this.allowArray && innerType.isArrayOrTupleType();
    if (holds) {
      const it = innerType.getNumberIndexType();
      if (it !== null) {
        if (!enclosingArrays.insert(innerType)) {
          holds = true;
        } else {
          const isAllowed = this.recursivelyCheckType(it, enclosingArrays);
          enclosingArrays.remove(innerType);
          holds = isAllowed;
        }
      } else {
        holds = false;
      }
    }
    if (holds) return true;
    const holds2 =
      this.allowRegExp &&
      (innerType.file.language.isOxlint
        ? isGlobalRegExpType(innerType)
        : holdsFor(pinned(getTypeName(innerType)), buffer => isText(buffer.bytes(), "RegExp")));
    return holds2;
  }

  static new(options: Lasting<Json[]>): RestrictTemplateExpressions {
    const options2 = optionsObject(options, 0);
    let allowedFlags: TypeFlags = TYPE_FLAGS_STRING_LIKE;
    const all: Lasting<[string, boolean, u32][]> = [
      ["allowAny", true, TYPE_FLAGS_ANY],
      ["allowBoolean", true, TYPE_FLAGS_BOOLEAN_LIKE],
      ["allowNullish", true, TYPE_FLAGS_NULL | TYPE_FLAGS_UNDEFINED],
      ["allowNumber", true, TYPE_FLAGS_NUMBER_LIKE | TYPE_FLAGS_BIG_INT_LIKE],
      ["allowNever", false, TYPE_FLAGS_NEVER],
    ];
    for (const [option, default_, flags] of all) if (objectBoolOr(options2, option, default_)) allowedFlags = (allowedFlags | flags) >>> 0;
    const has2 = objectHas(options2, "allow");
    let allow: Pinned<Vec<TypeOrValueSpecifier>>;
    if (has2) {
      allow = parseTypeOrValueSpecifiers(objectArray(options2, "allow"));
    } else {
      const name = pinned(new Vec<Pinned<Buf>>());
      name.reserve(3);
      for (const item of [ALLOWED_BY_DEFAULT[0], ALLOWED_BY_DEFAULT[1], ALLOWED_BY_DEFAULT[2]] as const) name.push(Buf.ofText(item));
      allow = vecOf([{ kind: TypeOrValueSpecifierKind.Lib, name }]);
    }
    return new RestrictTemplateExpressions(
      allow,
      /* usesDefaultAllow */ !objectHas(options2, "allow"),
      allowedFlags,
      /* allowArray */ objectBoolOr(options2, "allowArray", false),
      /* allowRegExp */ objectBoolOr(options2, "allowRegExp", true),
    );
  }

  start(given: File): Pinned<IdMap<Type, boolean>> | null {
    return IdMap.default<Type, boolean>(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32));
  }

  onExpr(node: Expr, cx: Pinned<Cx<RestrictTemplateExpressions, Pinned<IdMap<Type, boolean>>>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Template) return;
    const template = kind.value;
    if (template.getExprs().isEmpty(Expr)) return;
    const parent = node.parent();
    if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.TaggedTemplate) return;
    for (const expression of template.getExprs().each(Expr)) {
      const expressionType = getConstrainedTypeAtLocation(expression);
      const to = cx.state.ids.getOrInsertWithVec(expressionType.id, () => {
        return this.recursivelyCheckType(expressionType, pinned(IdSet.new<Type>()));
      });
      const isAllowed = aimed<boolean>(to);
      if (!isAllowed) {
        // tsgolint reports the ParenthesizedExpression.
        const report = cx.base.file.language.isOxlint
          ? pinned(cx.report(expression.outerSpan(), INVALID_TYPE))
          : pinned(cx.report(expression, INVALID_TYPE));
        const gone = pinned(
          report.data<Pinned<Buf>>("type", expressionType.toText()).labelsWith(labels => {
            labels.first_2(`Type: ${asUtf8(expressionType.toText().bytes())}`);
            labels.push(expression.outerSpan(), "");
          }),
        );
        gone.drop();
      }
    }
  }
}

const INVALID_TYPE: Message = Message.new("invalidType", 'Invalid type "{{type}}" of template literal expression.');

const ALLOWED_BY_DEFAULT: [string, string, string] = ["Error", "URL", "URLSearchParams"];

/**
 * Upstream's default only allows these names `from: "lib"`. Without the `DOM` lib, which `bun init` doesn't enable,
 * `URL` comes from `@types/node` as `interface URL extends url.URL {}`, and its `searchParams` is `node:url`'s
 * `URLSearchParams`.
 */
function isAllowedGlobal(ty: Type): boolean {
  if (isGlobalType(ty, ALLOWED_BY_DEFAULT)) return true;
  const tySymbol = ty.getSymbol();
  if (tySymbol !== null) {
    const name = tySymbol.getName();
    return (
      (isText(name, "URL") || isText(name, "URLSearchParams")) &&
      (isDeclaredInAmbientModule(tySymbol, letters("node:url")) || isDeclaredInAmbientModule(tySymbol, letters("url")))
    );
  }
  return false;
}
