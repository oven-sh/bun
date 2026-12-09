"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, cut } from "../../../../rust/bytes.ts";
import { mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { OfBuf } from "../../../common/manuals.ts";
import {
  type Class,
  type EnumMember,
  type ExportSpec,
  type Func,
  ImportEqualsTargetKind,
  type ImportSpec,
  type Key,
  KeyKindTag,
  type Member,
  type Module,
  ModuleNameKind,
  Prop,
  type TypeParam,
} from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { ident, slice } from "../../ast/index.ts";
import type { Ident, Name as AstNameName } from "../../ast/name.ts";
import { nodeFromPatPat, nodeFromTyTypeNode } from "../../ast/node.ts";
import { type Pat, PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type EntityName, type ImportAttributes, TupleElem, TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { usesTypescriptParser } from "../../linter/globals/index.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { referenceAt } from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { isImportAttributeKey } from "../../utils/ast-utils.ts";
import { estreeSpan, estreeTypeName, isAssignmentTarget, isInTypeQuery } from "../../utils/estree-compat.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag, FnKind, type Name as SemaHirName, PropKind } from "../../../sema/hir.ts";
import { type Json, jsonAsStr } from "../../../sema/json.ts";

/** Disallow specified identifiers. */
export class IdList<IS_BLACKLIST extends Exact<boolean>> implements Value {
  constructor(
    readonly names: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
    readonly isBlacklist: IS_BLACKLIST,
  ) {}

  static META<IS_BLACKLIST extends Exact<boolean>>(isBlacklist: IS_BLACKLIST): Pinned<Meta> {
    "use inline";
    return isBlacklist ? Meta.eslint("id-blacklist", Kind.Suggestion).deprecated() : Meta.eslint("id-denylist", Kind.Suggestion);
  }

  static ON<IS_BLACKLIST extends Exact<boolean>>(isBlacklist: IS_BLACKLIST): Pinned<On> {
    "use inline";
    return On.new()
      .withExprs(
        isBlacklist
          ? [ExprTag.Ident, ExprTag.Dot, ExprTag.ImportMeta, ExprTag.NewTarget, ExprTag.AsConst]
          : [ExprTag.Ident, ExprTag.Dot, ExprTag.PrivateIdentifier],
      )
      .withPats([PatTag.Ident])
      .props()
      .getMembers()
      .funcs()
      .classes()
      .withStmts([
        StmtTag.Labeled,
        StmtTag.Break,
        StmtTag.Continue,
        StmtTag.Import,
        StmtTag.ExportNamed,
        StmtTag.ExportStar,
        StmtTag.Interface,
        StmtTag.TypeAlias,
        StmtTag.Enum,
        StmtTag.Module,
        StmtTag.ImportEquals,
        StmtTag.ExportAsNamespace,
      ])
      .importSpecs()
      .exportSpecs()
      .withTypes([TypeTag.Ref, TypeTag.Import, TypeTag.Predicate, TypeTag.Tuple])
      .typeParams()
      .enumMembers();
  }

  /** A private name is looked up without its `#`. `id-blacklist` doesn't check a `PrivateIdentifier`. */
  isRestricted<IS_BLACKLIST_ extends Exact<boolean>>(name: AstNameName, isBlacklist: IS_BLACKLIST_): boolean {
    const name2 = name.bytes();
    if (name2.length >= 1 && name2[0] === ch("#")) {
      const rest = cut(name2, 1);
      if (isBlacklist) return false;
      return this.names.hasBytes(rest);
    }
    return this.names.hasBytes(name2);
  }

  /** Checks an `Identifier` that's checked wherever it appears and doesn't refer to anything. */
  checkName(name: Ident, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    if (this.isRestricted(name.name, this.isBlacklist) && !name.isString()) report(name.span(), name.bytes(), cx);
  }

  /** Same for a keyword that's an `Identifier` in ESLint. */
  checkKeyword(at: Span, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    const name = slice(cx.base.file, at);
    if (this.names.hasBytes(name)) report(at, name, cx);
  }

  /** Same for a name that's a reference but not an expression: in a type or an export. */
  checkReferencingName(name: Ident, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    if (this.isRestricted(name.name, this.isBlacklist) && !name.isString()) {
      const reference = referenceAt(cx.base.file, name.start);
      if (!(reference !== null && reference.global() !== null)) report(name.span(), name.bytes(), cx);
    }
  }

  /** Checks a key that's an `Identifier` or a `PrivateIdentifier`. */
  checkKey(key: Key, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    const kind = key.kind;
    if (kind.kind === KeyKindTag.Ident || kind.kind === KeyKindTag.Private) {
      const name = kind.value;
      if (this.isRestricted(name, this.isBlacklist)) report(key.span(cx.base.file), name.bytes(), cx);
    }
  }

  checkImportAttributes(attributes: ImportAttributes, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    for (const entry of attributes.entries().each(Prop)) {
      const key = entry.key();
      if (key === null) continue;
      this.checkKey(key, cx);
    }
  }

  checkReference(e: Expr, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    const name = e.asIdent();
    if (name === null) return;
    if (!this.isRestricted(name, this.isBlacklist)) return;
    // oxlint looks through type-only wrappers: `a as T`, `a!`.
    let expr = e;
    while (cx.base.file.language.isOxlint) {
      const exprParent = expr.parent();
      if (exprParent.kind !== NodeKind.Expr) break;
      const parent = exprParent.value;
      const tag = parent.tag();
      let holds: boolean;
      switch (tag) {
        case ExprTag.As:
        case ExprTag.AsConst:
        case ExprTag.Satisfies:
        case ExprTag.NonNull:
        case ExprTag.Instantiation:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (!holds) break;
      expr = parent;
    }
    const parent = expr.parent();
    let isChecked: boolean;
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const tag = parent2.tag();
      isChecked = !(tag === ExprTag.Call || tag === ExprTag.New);
    } else {
      if (parent.kind === NodeKind.Prop && parent.value.kind() === PropKind.Shorthand) {
        const prop = parent.value;
        // The key of `{ a }` has the same location, and `checkProperty` decides.
        const propParent = prop.parent();
        if (propParent.kind === NodeKind.Expr && isAssignmentTarget(propParent.value)) isChecked = true;
        else isChecked = false;
      } else {
        isChecked = true;
      }
    }
    if (isChecked && !e.isJsxTagName()) {
      const reference = e.reference();
      if (!(reference !== null && reference.global() !== null)) report(e.span(), name.bytes(), cx);
    }
  }

  /** Checks the `b` of `a.b`. Reading it is allowed, because the object may not be the user's. */
  checkPropertyName(e: Expr, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    const name = e.memberName();
    if (name === null) return;
    if (!this.isRestricted(name.name, this.isBlacklist)) return;
    // Upstream's `isAssignmentTarget` excludes the head of a `for`-`in` or `for`-`of`.
    const isWritten = isAssignmentTarget(e) && e.parent().kind !== NodeKind.Stmt;
    if ((isWritten && (this.isBlacklist || !e.isJsxTagName())) || isInTypeQuery(e)) report(name.span(), name.bytes(), cx);
  }

  /** Checks the key of an object literal's property. The literal can also be a pattern in an assignment. */
  checkProperty(prop: Prop, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    const key = prop.key();
    if (key !== null) {
      const kind = key.kind;
      if (kind.kind === KeyKindTag.Ident) {
        const name = kind.value;
        if (this.isRestricted(name, this.isBlacklist) && !prop.isJsxAttribute()) {
          const parent = prop.parent();
          if (parent.kind === NodeKind.Expr) {
            const object = parent.value;
            if (!isAssignmentTarget(object) && (this.isBlacklist || !isImportAttributeKey(prop))) {
              report(key.span(cx.base.file), name.bytes(), cx);
            }
          }
        }
      }
    }
  }

  checkStatement(statement: Stmt, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    const kind = statement.kind();
    switch (kind.kind) {
      case StmtKindTag.Labeled:
      case StmtKindTag.Break:
      case StmtKindTag.Continue: {
        const label = statement.label();
        if (label !== null) this.checkName(label, cx);
        break;
      }
      case StmtKindTag.Import: {
        const import_ = kind.value;
        const all: Lasting<(Ident | null)[]> = [import_.default(), import_.namespace()];
        for (const name of all) {
          if (name === null) continue;
          this.checkName(name, cx);
        }
        break;
      }
      case StmtKindTag.ExportStar:
        if (kind.alias !== null) {
          this.checkName(kind.alias, cx);
          break;
        }
        break;
      case StmtKindTag.Interface:
        this.checkName(kind.value.getName(), cx);
        break;
      case StmtKindTag.TypeAlias:
        this.checkName(kind.value.getName(), cx);
        break;
      case StmtKindTag.Enum:
        this.checkName(kind.value.getName(), cx);
        break;
      case StmtKindTag.Module: {
        // `namespace A.B.C`
        let at: Module | null = kind.value;
        for (;;) {
          if (at === null) break;
          const name = at.getName();
          switch (name.kind) {
            case ModuleNameKind.Ident: {
              const name2 = name.value;
              this.checkName(name2, cx);
              break;
            }
            case ModuleNameKind.String:
              break;
            case ModuleNameKind.Global:
              this.checkKeyword(at.nameSpan(), cx);
              break;
          }
          at = at.nested();
        }
        break;
      }
      case StmtKindTag.ImportEquals: {
        const it = kind.value;
        this.checkName(it.getName(), cx);
        const target = it.target();
        if (target.kind === ImportEqualsTargetKind.Entity) {
          const name = target.value;
          this.checkEntityName(name, true, cx);
        }
        break;
      }
      case StmtKindTag.ExportAsNamespace: {
        const name = statement.namespaceExportName();
        if (name !== null) this.checkName(name, cx);
        break;
      }
    }
    if (this.isBlacklist) {
      const attributes = statement.importAttributes();
      if (attributes !== null) this.checkImportAttributes(attributes, cx);
    }
  }

  /**
   * Checks `a.b.c`. With `isQualifiedName`, ESLint has `TSQualifiedName`s instead of `MemberExpression`s, and only
   * the first name is checked.
   */
  checkEntityName(name: EntityName, isQualifiedName: boolean, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    const file = name.file;
    const [from, to]: [usize, usize] = name.names.range();
    const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    let parts: Lasting<Ident[]> = mappedList<SemaHirName, Ident>(names, item => ident(file, item.text, item.pos())).all();
    const left = parts;
    if (left.length > 0) parts = subarray(left, 1);
    if (left.length > 0) {
      const first = left[0];
      this.checkReferencingName(first, cx);
    }
    if (isQualifiedName) {
      for (const part of parts) this.checkName(part, cx);
    }
  }

  checkType(ty: TypeNode, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    const kind = ty.kind();
    switch (kind.kind) {
      case TypeKindTag.Ref: {
        const name = kind.name;
        // The `a.b` of `extends a.b` and `implements a.b` is a `MemberExpression`.
        const isQualifiedName = name.len() > 1 && estreeTypeName(nodeFromTyTypeNode(ty)) === "TSTypeReference";
        this.checkEntityName(name, isQualifiedName, cx);
        return;
      }
      case TypeKindTag.Import: {
        const name = kind.name;
        const file = name.file;
        const [from, to]: [usize, usize] = name.names.range();
        const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
        for (const name of names) this.checkName(ident(file, name.text, name.pos()), cx);
        // In ESLint, `{ with: { key: "" } }` is an object literal.
        const attributes = ty.importAttributes();
        if (attributes !== null) {
          this.checkKeyword(attributes.keywordSpan(), cx);
          this.checkImportAttributes(attributes, cx);
          return;
        }
        return;
      }
      case TypeKindTag.Predicate: {
        const param = ty.predicateParam();
        if (param !== null && !param.name.is("this")) {
          this.checkName(param, cx);
          return;
        }
        return;
      }
      case TypeKindTag.Tuple: {
        const elements = kind.value;
        for (const element of elements.each(TupleElem)) {
          const name = element.getName();
          if (name === null) continue;
          this.checkName(name, cx);
        }
        return;
      }
      default:
        return;
    }
  }

  checkExportSpecifier(specifier: ExportSpec, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    const hasFrom = specifier.export().hasFrom();
    if (specifier.isRenamed()) {
      this.checkName(specifier.exported(), cx);
      if (!hasFrom) {
        this.checkReferencingName(specifier.local(), cx);
        return;
      }
      return;
    }
    if (hasFrom || usesTypescriptParser(cx.base.file)) {
      // typescript-estree has a node for `exported` at the same location, which refers to nothing.
      this.checkName(specifier.local(), cx);
      return;
    }
    this.checkReferencingName(specifier.local(), cx);
  }

  static new<IS_BLACKLIST extends Exact<boolean>>(options: Lasting<Json[]>, isBlacklist: IS_BLACKLIST): IdList<IS_BLACKLIST> {
    const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (const value of options) {
      const str = jsonAsStr(value);
      if (str === null) continue;
      const value2 = pinned(Buf.of(str));
      set.insert(value2);
    }
    return new IdList<IS_BLACKLIST>(set, isBlacklist);
  }

  start(given: File): true | null {
    "use inline";
    if (this.names.all.length === 0) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    switch (e.tag()) {
      case ExprTag.Ident:
        this.checkReference(e, cx);
        return;
      case ExprTag.Dot:
        this.checkPropertyName(e, cx);
        return;
      case ExprTag.PrivateIdentifier: {
        const kind = e.kind();
        if (kind.kind === ExprKindTag.PrivateIdentifier) {
          const name = kind.value;
          if (this.isRestricted(name, this.isBlacklist)) {
            report(e.span(), name.bytes(), cx);
            return;
          }
        }
        return;
      }
      case ExprTag.ImportMeta:
      case ExprTag.NewTarget: {
        const metaPropertySpans = e.metaPropertySpans();
        if (metaPropertySpans !== null) {
          const [meta, property] = metaPropertySpans;
          this.checkKeyword(meta, cx);
          this.checkKeyword(property, cx);
          return;
        }
        return;
      }
      case ExprTag.AsConst: {
        const keyword = e.constKeywordSpan();
        if (keyword !== null) {
          this.checkKeyword(keyword, cx);
          return;
        }
        return;
      }
      default:
        return;
    }
  }

  onPat(pat: Pat, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    const name = pat.asIdent();
    if (name !== null && this.isRestricted(name, this.isBlacklist)) {
      if (!cx.base.file.language.isOxlint) {
        report(estreeSpan(nodeFromPatPat(pat)), name.bytes(), cx);
        return;
      }
      const parent = pat.parent();
      let isIndexSignatureParam: boolean = false;
      if (parent.kind === NodeKind.Param) {
        const param = parent.value;
        const func = param.func();
        if (func !== null && func.kind() === FnKind.IndexSignature) isIndexSignatureParam = true;
      }
      // For oxlint the type annotation isn't part of the span, and an index signature's parameter has no name.
      if (!isIndexSignatureParam) report(pat.span(), name.bytes(), cx);
    }
  }

  onProp(prop: Prop, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    this.checkProperty(prop, cx);
  }

  onMember(member: Member, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    const key = member.key();
    if (key !== null) {
      this.checkKey(key, cx);
      return;
    }
    const keyword = member.constructorKeyword();
    if (keyword !== null) this.checkName(keyword, cx);
  }

  onFunc(func: Func, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    "use inline";
    const name = func.getName();
    if (name !== null) this.checkName(name, cx);
  }

  onClass(class_: Class, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    const name = class_.getName();
    if (name !== null) this.checkName(name, cx);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    this.checkStatement(statement, cx);
  }

  onImportSpec(specifier: ImportSpec, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    this.checkName(specifier.local(), cx);
  }

  onExportSpec(specifier: ExportSpec, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    this.checkExportSpecifier(specifier, cx);
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    this.checkType(ty, cx);
  }

  onTypeParam(param: TypeParam, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    this.checkName(param.getName(), cx);
  }

  onEnumMember(member: EnumMember, cx: Pinned<Cx<IdList<IS_BLACKLIST>>>): void {
    "use inline";
    const key = member.key();
    if (key !== null) this.checkKey(key, cx);
  }
}

const RESTRICTED: Message = Message.new("restricted", "Identifier '{{name}}' is restricted.");

const RESTRICTED_PRIVATE: Message = Message.new("restrictedPrivate", "Identifier '#{{name}}' is restricted.");

/** `name` includes the `#` of a private name. */
function report<R>(at: Span, name: Bytes, cx: Pinned<Cx<R>>): void {
  if (name.length >= 1 && name[0] === ch("#")) {
    const rest = cut(name, 1);
    cx.report(at, RESTRICTED_PRIVATE).data("name", rest).drop();
  } else {
    cx.report(at, RESTRICTED).data("name", name).drop();
  }
}
