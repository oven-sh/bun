"use on demand";
"use among threads";
import { type Bytes, cut, isSame, startsWithText } from "../../../../rust/bytes.ts";
import { mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, subarray } from "dough";
import type { Class } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { DotNotation as RulesDotNotationDotNotation } from "../../eslint/rules/dot-notation.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind as LintRuleKind, Meta, On, PRESETS_STYLISTIC_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { typesCompilerOptions } from "../../types/index.ts";
import { TsNode } from "../../types/node.ts";
import { IndexInfo } from "../../types/signature.ts";
import { TsSymbol } from "../../types/symbol.ts";
import { CompilerOption, isCompilerOptionEnabled } from "../../types/tsutils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { query } from "../../../model/lint/ast.ts";
import {
  type IndexInfoData,
  MODIFIER_FLAGS_PRIVATE,
  MODIFIER_FLAGS_PROTECTED,
  TYPE_FLAGS_STRING_LIKE,
} from "../../../sema/check/services/vocabulary.ts";
import { ExprTag, PropKind, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind as SemaNodeKind } from "../../../sema/node.ts";

/** Enforce dot notation whenever possible. */
export class DotNotation implements Value {
  constructor(
    readonly base: RulesDotNotationDotNotation,
    readonly allowIndexSignaturePropertyAccess: boolean,
    readonly allowPrivateClassPropertyAccess: boolean,
    readonly allowProtectedClassPropertyAccess: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("dot-notation", LintRuleKind.Suggestion)
      .withFixable(Fixable.Code)
      .withPresets(PRESETS_STYLISTIC_TYPE_CHECKED)
      .getRequiresTypes()
      .withExtendsBaseRule("dot-notation");
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Index, ExprTag.Dot]).withStmts([StmtTag.Interface]).classes();
  }

  /** True if the types allow the brackets in `obj[index]`, which is `node`. */
  isAllowedByTypes(given: [Expr, Expr, Expr], allowIndexSignaturePropertyAccess: boolean): boolean {
    const [node, obj, index] = given;
    const isOxlint = obj.file.language.isOxlint;
    const tsSymbol = index.tsSymbol();
    let propertySymbol: TsSymbol | null;
    if (tsSymbol !== null) {
      propertySymbol = tsSymbol;
    } else {
      const f = (): TsSymbol | null => {
        // tsgolint compares with the name as written, and also handles a template.
        let value: Name;
        if (isOxlint) {
          const staticPropertyName = getStaticPropertyName(index);
          if (staticPropertyName === null) return null;
          value = staticPropertyName;
        } else {
          const indexString = index.asString();
          if (indexString === null) return null;
          value = indexString;
        }
        const properties = obj.ty().getNonNullableType().getProperties();
        const file = properties.file;
        const all = properties.ids;
        let found: TsSymbol | null = null;
        for (const item of all) {
          const property = TsSymbol.new(file, item);
          if (isOxlint ? isSame(property.getName(), value.bytes()) : escapedNameIs(property.escapedName(), value.bytes())) {
            found = property;
            break;
          }
        }
        return found;
      };
      propertySymbol = f();
    }
    // tsgolint doesn't find a symbol that has no declaration, like the `a` of a `Record<"a" | "b", T>`.
    let tsSymbol2: TsSymbol | null;
    if (propertySymbol !== null) {
      const it = propertySymbol;
      let holds = !isOxlint;
      if (!holds) {
        const file = it.file;
        const declarations = query(file, q => q.declarations(it.id));
        const file2 = it.file;
        const declarations2 = query(file2, q => q.declarations(it.id));
        holds = 0 < declarations2.length;
      }
      tsSymbol2 = holds ? propertySymbol : null;
    } else {
      tsSymbol2 = null;
    }
    const propertySymbol2 = tsSymbol2;
    const parent = node.parent();
    let isUpdated: boolean = false;
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (
        kind.kind === ExprKindTag.Unary &&
        (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec)
      ) {
        isUpdated = true;
      }
    }
    // Between a getter and a setter, tsgolint picks the one the access uses.
    // For TypeScript's `isWriteAccess` the operand of a spread is read.
    const nodeParent = node.parent();
    const isSpreadOperand =
      nodeParent.kind === NodeKind.Expr
        ? nodeParent.value.tag() === ExprTag.Spread
        : nodeParent.kind === NodeKind.Prop
          ? nodeParent.value.kind() === PropKind.Spread
          : false;
    const isWriteAccess = isUpdated || (isAssignmentTarget(node) && !isSpreadOperand);
    // tsgolint's `getRelevantDeclaration`
    let declaration: TsNode | null;
    if (propertySymbol2 !== null) {
      const file = propertySymbol2.file;
      const declarations = query(file, q => q.declarations(propertySymbol2.id));
      let getter: TsNode | null = null;
      for (const declaration of declarations) {
        const item = TsNode.of(file, declaration);
        if (isOxlint && item.kind() === SemaNodeKind.GetAccessor) {
          getter = item;
          break;
        }
      }
      const file2 = propertySymbol2.file;
      const declarations2 = query(file2, q => q.declarations(propertySymbol2.id));
      let tsNode: TsNode | null = null;
      for (const item of declarations2) {
        const item2 = TsNode.of(file2, item);
        if (isOxlint && item2.kind() === SemaNodeKind.SetAccessor) {
          tsNode = item2;
          break;
        }
      }
      const used = isWriteAccess ? (tsNode ?? getter) : (getter ?? tsNode);
      if (used !== null) {
        declaration = used;
      } else {
        const file = propertySymbol2.file;
        const declarations = query(file, q => q.declarations(propertySymbol2.id));
        const file2 = propertySymbol2.file;
        const declarations2 = query(file2, q => q.declarations(propertySymbol2.id));
        declaration = 0 < declarations2.length ? TsNode.of(file2, declarations2[0]) : null;
      }
    } else {
      declaration = null;
    }
    let isPrivate: boolean;
    let isProtected: boolean;
    if (declaration !== null && isOxlint) {
      // tsgolint's `ast.HasModifier`, which finds the modifier at any position.
      isPrivate = declaration.hasModifier(MODIFIER_FLAGS_PRIVATE);
      isProtected = declaration.hasModifier(MODIFIER_FLAGS_PROTECTED);
    } else {
      if (declaration !== null) {
        const declaration2 = declaration;
        // The modifiers are the first children of a declaration.
        const children = query(declaration2.file, q => q.nodeChildren(declaration2.raw));
        let getter: TsNode | null = null;
        for (const item of children) {
          const item2 = TsNode.new(declaration2.file, declaration2.raw.file, item);
          if (item2.kind() !== SemaNodeKind.Decorator) {
            getter = item2;
            break;
          }
        }
        const modifierKind = getter !== null ? getter.kind() : null;
        isPrivate = modifierKind === SemaNodeKind.PrivateKeyword;
        isProtected = modifierKind === SemaNodeKind.ProtectedKeyword;
      } else {
        isPrivate = false;
        isProtected = false;
      }
    }
    if ((this.allowPrivateClassPropertyAccess && isPrivate) || (this.allowProtectedClassPropertyAccess && isProtected)) return true;
    // With `noPropertyAccessFromIndexSignature` tsgolint 7.0 doesn't require an index signature: `(a as any)["b"]`.
    const file = obj.file;
    if (propertySymbol2 !== null || !allowIndexSignaturePropertyAccess) return false;
    const options = typesCompilerOptions(file);
    if (file.language.isOxlint && isCompilerOptionEnabled(options, CompilerOption.NoPropertyAccessFromIndexSignature)) return true;
    const objSelf = obj.ty().getNonNullableType();
    const objSelfFile = objSelf.file;
    const infos = query(objSelfFile, q => q.indexInfosOfType(objSelf.id));
    let indexInfos = mappedList<IndexInfoData, IndexInfo>(infos, item => IndexInfo.new(objSelfFile, item)).all();
    if (!isOxlint) {
      let found: boolean = false;
      for (;;) {
        const left = indexInfos;
        if (left.length === 0) break;
        indexInfos = subarray(left, 1);
        const info = left[0];
        if (info.keyType().hasFlags(TYPE_FLAGS_STRING_LIKE)) {
          found = true;
          break;
        }
      }
      return found;
    }
    // tsgolint's `getIndexTypeOfType` with the argument's type, then with its base type. It only finds the index
    // signature with exactly that key type.
    const keyType = index.ty();
    const baseKeyType = keyType.getBaseTypeOfLiteralType();
    let found: boolean = false;
    for (;;) {
      const left = indexInfos;
      if (left.length === 0) break;
      indexInfos = subarray(left, 1);
      const info = left[0];
      if (info.keyType().eq2(keyType) || info.keyType().eq2(baseKeyType)) {
        found = true;
        break;
      }
    }
    return found;
  }

  checkComputed(node: Expr, cx: Pinned<Cx<DotNotation, boolean>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Index) return;
    const { obj, index } = kind;
    // The base rule doesn't report anything else.
    switch (index.withJsdocCast().tag()) {
      case ExprTag.String:
      case ExprTag.Template:
      case ExprTag.True:
      case ExprTag.False:
      case ExprTag.Null:
        break;
      default:
        return;
    }
    const allowIndexSignaturePropertyAccess = cx.state;
    if (
      (this.allowPrivateClassPropertyAccess || this.allowProtectedClassPropertyAccess || allowIndexSignaturePropertyAccess) &&
      this.isAllowedByTypes([node, obj, index], allowIndexSignaturePropertyAccess)
    )
      return;
    this.base.checkMemberExpression(node, cx);
  }

  static new(options: Lasting<Json[]>): DotNotation {
    "use inline";
    const object = optionsObject(options, 0);
    return new DotNotation(
      /* base */ RulesDotNotationDotNotation.new(options),
      /* allowIndexSignaturePropertyAccess */ objectBoolOr(object, "allowIndexSignaturePropertyAccess", false),
      /* allowPrivateClassPropertyAccess */ objectBoolOr(object, "allowPrivateClassPropertyAccess", false),
      /* allowProtectedClassPropertyAccess */ objectBoolOr(object, "allowProtectedClassPropertyAccess", false),
    );
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Index]));
    if (!this.base.checksKeywords()) return on.copy();
    const on2 = pinned(on.withExprs([ExprTag.Dot]));
    if (file.isJs) return on2.copy();
    return on2.classes().withStmts([StmtTag.Interface]);
  }

  start(file: File): boolean | null {
    return (
      this.allowIndexSignaturePropertyAccess ||
      isCompilerOptionEnabled(typesCompilerOptions(file), CompilerOption.NoPropertyAccessFromIndexSignature)
    );
  }

  onExpr(node: Expr, cx: Pinned<Cx<DotNotation, boolean>>): void {
    "use inline";
    const tag = node.tag();
    if (tag === ExprTag.Index) {
      this.checkComputed(node, cx);
      return;
    }
    if (tag === ExprTag.Dot) this.base.checkMemberExpression(node, cx);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<DotNotation, boolean>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Interface) {
      const interface_ = kind.value;
      for (const ty of interface_.extends().each(TypeNode)) this.base.checkHeritage(ty, cx);
    }
  }

  onClass(class_: Class, cx: Pinned<Cx<DotNotation, boolean>>): void {
    for (const ty of class_.implements().each(TypeNode)) this.base.checkHeritage(ty, cx);
  }
}

/**
 * `symbol.escapedName === value`, for a symbol named `name`. TypeScript adds one more `_` in front of a name that
 * starts with two.
 */
function escapedNameIs(name: Bytes, value: Bytes): boolean {
  "use inline";
  if (startsWithText(name, "__")) return value.length > 0 && value[0] === ch("_") && isSame(cut(value, 1), name);
  return isSame(name, value);
}

/** tsgolint's `getStaticPropertyName`, for a string literal or a template without substitutions. */
function getStaticPropertyName(index: Expr): Name | null {
  const kind = index.kind();
  if (kind.kind === ExprKindTag.Template) return kind.value.asStatic();
  return index.asString();
}
