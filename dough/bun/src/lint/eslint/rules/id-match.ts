"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, cut, isSame, startsWithText } from "../../../../rust/bytes.ts";
import { isSomeAnd, orNull, unreachable } from "../../../../rust/core.ts";
import { Vec, mappedList, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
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
  Modifier,
  type Module,
  ModuleNameKind,
  Prop,
  type TypeParam,
} from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { ident, slice } from "../../ast/index.ts";
import type { Ident, Name as AstNameName } from "../../ast/name.ts";
import { nodeFromExprExpr, nodeFromPatPat, nodeFromTyTypeNode } from "../../ast/node.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type EntityName, type ImportAttributes, TupleElem, TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { keyIdentifier } from "./id-length.ts";
import { type GlobalVariable, global as globalsGlobal } from "../../linter/globals/index.ts";
import { objectBoolOr, optionsObject, optionsStr } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { ByName } from "../../source.ts";
import { OfSpanSpan, type Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isImportAttributeKey } from "../../utils/ast-utils.ts";
import { estreeSpan, estreeTypeName, isAssignmentTarget, isChainRoot } from "../../utils/estree-compat.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  type BinOp,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FnKind,
  MemberKind,
  type Name as SemaHirName,
  PropKind,
} from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Require identifiers to match a specified regular expression. */
export class IdMatch implements Value {
  constructor(
    readonly pattern: string,
    /** `null` if the pattern is invalid. */
    readonly regex: Pinned<Regex> | null,
    readonly checksClassFields: boolean,
    readonly ignoresDestructuring: boolean,
    readonly onlyDeclarations: boolean,
    readonly checksProperties: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("id-match", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withExprs([ExprTag.Ident, ExprTag.Dot, ExprTag.PrivateIdentifier])
      .withPats([PatTag.Ident, PatTag.Object])
      .props()
      .getMembers()
      .funcs()
      .withStmts([
        StmtTag.Import,
        StmtTag.Labeled,
        StmtTag.Break,
        StmtTag.Continue,
        StmtTag.ExportStar,
        StmtTag.Interface,
        StmtTag.TypeAlias,
        StmtTag.Enum,
        StmtTag.Module,
        StmtTag.ImportEquals,
        StmtTag.ExportAsNamespace,
      ])
      .importSpecs()
      .withTypes([TypeTag.Ref, TypeTag.Import, TypeTag.Predicate, TypeTag.Tuple])
      .classes()
      .exportSpecs()
      .typeParams()
      .enumMembers();
  }

  fails(name: Bytes): boolean {
    const regex = this.regex;
    return regex !== null && !regex.test(name);
  }

  /** ESLint's `isInvalid`. A private name is tested without its `#`. */
  isInvalid(name: AstNameName, cx: Pinned<Cx<IdMatch, Pinned<State>>>): boolean {
    return cx.state.isInvalid.getOrInsertWith(name, () => {
      const text = name.bytes();
      return this.fails(stripPrefix(text, "#") ?? text);
    });
  }

  report(at: Span, name: Bytes, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    if (!cx.state.reported.insert(at)) return;
    let message: Message;
    let name2: Bytes;
    if (name.length >= 1 && name[0] === ch("#")) {
      const rest = cut(name, 1);
      message = NOT_MATCH_PRIVATE;
      name2 = rest;
    } else {
      message = NOT_MATCH;
      name2 = name;
    }
    cx.report(at, message).data("name", name2).data("pattern", this.pattern).drop();
  }

  /** Checks an `Identifier` that's reported whatever surrounds it. */
  checkName(name: Ident, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    if (!name.isString() && this.isInvalid(name.name, cx)) this.report(name.span(), name.bytes(), cx);
  }

  /** Same for a name that's a reference but not an expression: in a type or an export. */
  checkReferencingName(name: Ident, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    if (name.isString() || !this.isInvalid(name.name, cx)) return;
    const file = cx.base.file;
    const global = globalsGlobal(file, name.bytes());
    if (global !== null) {
      if (cx.state.unresolved === null) {
        const all = referenceList(file).unresolved();
        const list = referenceList(file).all.all();
        const unresolved = mappedList<u32, Reference>(all, item => new Reference(file, list[item]));
        cx.state.unresolved = unresolved;
      }
      const unresolved = cx.state.unresolved;
      const first = partitionPoint(unresolved.room, 0, unresolved.length, it => it.ident().start < name.start);
      const all: Lasting<Reference[]> = first <= unresolved.length ? subarray(unresolved.room, first, unresolved.length) : [];
      let found: boolean = false;
      for (const item of all) {
        if (item.ident().start !== name.start) break;
        if (resolvesTo(item, global)) {
          found = true;
          break;
        }
      }
      if (found) return;
    }
    this.report(name.span(), name.bytes(), cx);
  }

  /** Checks a key that's an `Identifier` or a `PrivateIdentifier`. */
  checkKey(key: Key, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    const kind = key.kind;
    if (kind.kind === KeyKindTag.Ident || kind.kind === KeyKindTag.Private) {
      const name = kind.value;
      if (this.isInvalid(name, cx)) this.report(key.span(cx.base.file), name.bytes(), cx);
    }
  }

  /** True if the `left` of an `AssignmentPattern` is checked. */
  checksTargetWithDefault(target: Node, state: Pinned<State>): boolean {
    "use inline";
    return this.checksProperties && !this.onlyDeclarations && !(this.ignoresDestructuring && isInsideObjectPattern(target, state));
  }

  /** True if `e`, named `name`, is checked as the computed key or the value of `prop`. */
  checksInProperty(prop: Prop, e: Expr, name: AstNameName, state: Pinned<State>): boolean {
    const parent = prop.parent();
    const key = prop.key();
    if (!(parent.kind === NodeKind.Expr && key !== null)) return !this.onlyDeclarations;
    const object = parent.value;
    if (prop.isJsxAttribute()) return !this.onlyDeclarations;
    if (isAssignmentTarget(object)) {
      // oxlint checks a computed key there like anywhere else.
      if (e.file.language.isOxlint && key.kind.kind === KeyKindTag.Computed && key.kind.value.eq2(e)) return !this.onlyDeclarations;
      let keyEqualsValue = keyIdentifier(key)?.eq2(name) === true;
      if (keyEqualsValue) {
        const expr = prop.value();
        const name2 = expr !== null ? expr.asIdent() : null;
        keyEqualsValue = name2 !== null && name2.eq2(name);
      }
      if (prop.value()?.eq2(e) === true) return !(keyEqualsValue && this.ignoresDestructuring);
      return keyEqualsValue && !this.ignoresDestructuring;
    }
    // The key of `{ a }` has the same location, and `checkProperty` reports it.
    return (
      prop.kind() !== PropKind.Shorthand &&
      (this.checksProperties || key.isComputed()) &&
      !this.onlyDeclarations &&
      !(this.ignoresDestructuring && isInsideObjectPattern(nodeFromExprExpr(e), state))
    );
  }

  /** True if the identifier `e`, named `name`, is checked in its position. */
  checksReference(e: Expr, name: AstNameName, state: Pinned<State>): boolean {
    // oxlint looks through type-only wrappers: `a as T`, `a!`.
    const isOxlint = e.file.language.isOxlint;
    let e2 = e;
    while (isOxlint) {
      const parent2 = e2.parent();
      if (parent2.kind !== NodeKind.Expr) break;
      const parent = parent2.value;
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
      e2 = parent;
    }
    const parent = e2.parent();
    switch (parent.kind) {
      case NodeKind.Expr: {
        const parent2 = parent.value;
        const kind = parent2.kind();
        switch (kind.kind) {
          case ExprKindTag.Dot:
            if (e2.isInTypeQuery()) return !this.onlyDeclarations;
            return this.checksProperties;
          case ExprKindTag.Index: {
            const obj = kind.obj;
            return (
              this.checksProperties &&
              (obj.asIdent()?.eq2(name) === true || (isOxlint && obj.eq2(e2)) || isInAssignmentToProperty(parent2, name.bytes()))
            );
          }
          case ExprKindTag.Call:
          case ExprKindTag.New:
            return false;
          case ExprKindTag.Assign:
            if (kind.op === 255) {
              const target = kind.target;
              if (isAssignmentTarget(parent2)) return target.eq2(e2) && this.checksTargetWithDefault(nodeFromExprExpr(e2), state);
            }
            break;
        }
        return !this.onlyDeclarations;
      }
      case NodeKind.Prop: {
        const prop = parent.value;
        return this.checksInProperty(prop, e2, name, state);
      }
      case NodeKind.PatProp: {
        const prop = parent.value;
        if (isOxlint) {
          const key = prop.key();
          const keyKind = key !== null ? key.kind : null;
          if (keyKind !== null && keyKind.kind === KeyKindTag.Computed && keyKind.value.eq2(e2)) return !this.onlyDeclarations;
        }
        const parentProp = parent.value;
        // A default value, or a computed key.
        return (
          parentProp.default() === null && isSomeAnd(parentProp.value().asIdent(), ident => ident.eq2(name)) && !this.ignoresDestructuring
        );
      }
      case NodeKind.PatElem:
        return false;
      case NodeKind.Param: {
        const param = parent.value;
        return param.default()?.eq2(e2) !== true && !this.onlyDeclarations;
      }
      case NodeKind.VarDecl:
        return true;
      case NodeKind.Member: {
        const member = parent.value;
        if (isPropertyDefinition(member)) {
          let found: boolean = false;
          for (const modifier of member.modifiers().each(Modifier)) {
            const decorator = modifier.decorator();
            if (decorator === null) continue;
            if (decorator.eq2(e2)) {
              found = true;
              break;
            }
          }
          if (!found) return this.checksClassFields;
        }
        break;
      }
    }
    // oxlint checks a computed key there like anywhere else.
    return !this.onlyDeclarations;
  }

  checkReference(e: Expr, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    // For oxc the `A` of `<A />` and `<A.b />` is a reference, and `A.b` isn't a member expression.
    const name = e.asIdent();
    if (name !== null && this.isInvalid(name, cx)) {
      const isJsxTagName = e.isJsxTagName();
      const isOxlint = cx.base.file.language.isOxlint;
      if (
        (isJsxTagName && isOxlint ? !this.onlyDeclarations : !(isJsxTagName && !isOxlint) && this.checksReference(e, name, cx.state)) &&
        !isReferenceToGlobalVariable(e)
      ) {
        this.report(e.span(), name.bytes(), cx);
      }
    }
  }

  /** Checks the `b` of `a.b`. */
  checkPropertyName(e: Expr, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Dot) return;
    const { obj, name } = kind;
    const isPrivate = startsWithText(name.bytes(), "#");
    if (!isPrivate && !this.checksProperties && (this.onlyDeclarations || (e.file.isJs && !e.isInTypeQuery()))) return;
    if (!this.isInvalid(name.name, cx)) return;
    const isChecked2 =
      isPrivate ||
      (!e.isJsxTagName() &&
        (e.isInTypeQuery()
          ? !this.onlyDeclarations
          : this.checksProperties && (obj.asIdent()?.eq2(name.name) === true || isInAssignmentToProperty(e, name.bytes()))));
    if (isChecked2) this.report(name.span(), name.bytes(), cx);
  }

  checkBinding(pat: Pat, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    const name = pat.asIdent();
    if (name === null) return;
    if (!this.isInvalid(name, cx)) return;
    const parent = pat.parent();
    let isChecked: boolean;
    matched: {
      switch (parent.kind) {
        case NodeKind.Param: {
          const param = parent.value;
          if (cx.base.file.language.isOxlint) {
            const func = param.func();
            if (func !== null && func.kind() === FnKind.IndexSignature) {
              // For oxlint an index signature's parameter has no name.
              isChecked = false;
              break matched;
            }
          }
          const parentParam = parent.value;
          if (parentParam.default() !== null) {
            isChecked = this.checksTargetWithDefault(nodeFromPatPat(pat), cx.state);
            break matched;
          }
          const param2 = parent.value;
          isChecked =
            !this.onlyDeclarations ||
            (!param2.isRest() &&
              !param2.isParameterProperty() &&
              isSomeAnd(param2.func(), it => it.kind() === FnKind.Decl && it.hasBody()));
          break matched;
        }
        case NodeKind.VarDecl: {
          const declaration = parent.value;
          isChecked = !this.onlyDeclarations;
          if (!isChecked) {
            const parent = declaration.parent();
            isChecked = !(parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Try);
          }
          break matched;
        }
        case NodeKind.PatElem: {
          const element = parent.value;
          if (element.default() !== null) {
            isChecked = this.checksTargetWithDefault(nodeFromPatPat(pat), cx.state);
            break matched;
          }
          break;
        }
        case NodeKind.PatProp: {
          const prop = parent.value;
          if (prop.isRest()) {
            isChecked = !this.onlyDeclarations;
            break matched;
          }
          const parentProp = parent.value;
          if (parentProp.default() !== null) {
            isChecked = this.checksTargetWithDefault(nodeFromPatPat(pat), cx.state);
            break matched;
          }
          const prop2 = parent.value;
          let ignoresDestructuring = this.ignoresDestructuring;
          if (ignoresDestructuring) {
            const key = prop2.key();
            const name2 = key !== null ? keyIdentifier(key) : null;
            ignoresDestructuring = name2 !== null && name2.eq2(name);
          }
          isChecked = !ignoresDestructuring;
          break matched;
        }
      }
      isChecked = !this.onlyDeclarations;
    }
    if (isChecked) {
      // For oxlint the type annotation isn't part of the span.
      const reportSpan = cx.base.file.language.isOxlint ? pat.span() : estreeSpan(nodeFromPatPat(pat));
      this.report(reportSpan, name.bytes(), cx);
    }
  }

  /** Checks the keys of an object pattern in a declaration. The key of `{ a }` has the same location as the value. */
  checkKeysOfPattern(pat: Pat, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    const kind = pat.kind();
    if (kind.kind !== PatKindTag.Object) return;
    const props = kind.value;
    for (const prop of props.each(PatProp)) {
      const key = prop.key();
      if (key !== null) {
        const kind = key.kind;
        if (kind.kind === KeyKindTag.Ident) {
          const name = kind.value;
          if (
            prop.default() !== null
              ? prop.isShorthand()
              : !prop.isShorthand() && isSomeAnd(prop.value().asIdent(), ident => ident.eq2(name))
          )
            this.checkKey(key, cx);
        }
      }
    }
  }

  /** Checks the key of an object literal's property. The literal can also be a pattern in an assignment. */
  checkProperty(prop: Prop, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    const key = prop.key();
    if (key === null) return;
    const kind = key.kind;
    if (kind.kind !== KeyKindTag.Ident) return;
    const name = kind.value;
    if (prop.isJsxAttribute() || !this.isInvalid(name, cx)) return;
    const parent = prop.parent();
    if (parent.kind !== NodeKind.Expr) return;
    const object = parent.value;
    const assignmentTarget = isAssignmentTarget(object);
    let isChecked: boolean;
    if (assignmentTarget) {
      isChecked = !this.ignoresDestructuring;
      if (isChecked) {
        const expr = prop.value();
        const exprKind = expr !== null ? expr.kind() : null;
        const holds =
          exprKind !== null && exprKind.kind === ExprKindTag.Ident
            ? exprKind.value.eq2(name)
            : exprKind !== null && exprKind.kind === ExprKindTag.Assign && exprKind.op === 255
              ? prop.kind() === PropKind.Shorthand
              : false;
        isChecked = holds;
      }
    } else {
      isChecked = this.checksProperties && !isKeyOfImportAttribute(prop, name, object);
    }
    if (isChecked) this.checkKey(key, cx);
  }

  checkMember(member: Member, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    const key = member.key();
    if (key === null) {
      if (!this.onlyDeclarations) {
        const keyword = member.constructorKeyword();
        if (keyword !== null) this.checkName(keyword, cx);
      }
      return;
    }
    const isChecked = isPropertyDefinition(member) ? this.checksClassFields : key.isPrivate() || !this.onlyDeclarations;
    if (isChecked) this.checkKey(key, cx);
  }

  /** Checks the names in statements that are reported unless `onlyDeclarations` is on. */
  checkStatement(statement: Stmt, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    const kind = statement.kind();
    switch (kind.kind) {
      case StmtKindTag.Labeled:
      case StmtKindTag.Break:
      case StmtKindTag.Continue: {
        const label = statement.label();
        if (label !== null) {
          this.checkName(label, cx);
          return;
        }
        return;
      }
      case StmtKindTag.ExportStar:
        if (kind.alias !== null) {
          this.checkName(kind.alias, cx);
          return;
        }
        break;
      case StmtKindTag.Interface:
        this.checkName(kind.value.getName(), cx);
        return;
      case StmtKindTag.TypeAlias:
        this.checkName(kind.value.getName(), cx);
        return;
      case StmtKindTag.Enum:
        this.checkName(kind.value.getName(), cx);
        return;
      case StmtKindTag.Module: {
        const it = kind.value;
        switch (it.getName().kind) {
          case ModuleNameKind.Ident: {
            const names = pinned(new Successors<Module>(it, it => it.nested()));
            for (let next = names.iteratorNext(); next !== null; next = names.iteratorNext()) {
              const name = next.getName();
              if (name.kind === ModuleNameKind.Ident) {
                const name2 = name.value;
                this.checkName(name2, cx);
              }
            }
            return;
          }
          case ModuleNameKind.String:
            return;
          case ModuleNameKind.Global:
            if (this.fails(letters("global"))) {
              this.report(it.nameSpan(), letters("global"), cx);
              return;
            }
            return;
        }
        unreachable();
      }
      case StmtKindTag.ImportEquals: {
        const it = kind.value;
        this.checkName(it.getName(), cx);
        const target = it.target();
        if (target.kind === ImportEqualsTargetKind.Entity) {
          const name = target.value;
          this.checkEntityName(name, cx);
          return;
        }
        return;
      }
      case StmtKindTag.ExportAsNamespace: {
        const name = statement.namespaceExportName();
        if (name !== null) {
          this.checkName(name, cx);
          return;
        }
        return;
      }
    }
  }

  /** Checks `a.b.c` where ESLint has `TSQualifiedName`s. */
  checkEntityName(name: EntityName, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    const file = name.file;
    const [from, to]: [usize, usize] = name.names.range();
    const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const part = ident(file, name.text, name.pos());
      if (i === 0) this.checkReferencingName(part, cx);
      else this.checkName(part, cx);
    }
  }

  /**
   * Checks the keys of `{ with: { key: "" } }` in `import("m", { with: { key: "" } })`, which is an object literal
   * in ESLint.
   */
  checkOptionsOfImportType(attributes: ImportAttributes, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    const keyword = attributes.keywordSpan();
    const name = slice(cx.base.file, keyword);
    if (this.fails(name)) this.report(keyword, name, cx);
    for (const entry of attributes.entries().each(Prop)) {
      const key = entry.key();
      if (key === null) continue;
      this.checkKey(key, cx);
    }
  }

  checkType(ty: TypeNode, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    const kind = ty.kind();
    switch (kind.kind) {
      case TypeKindTag.Ref: {
        const name = kind.name;
        if (name.len() > 1 && !cx.base.file.language.isOxlint && estreeTypeName(nodeFromTyTypeNode(ty)) !== "TSTypeReference") {
          // The `a.b` of `extends a.b` and `implements a.b` is a `MemberExpression`. oxlint treats it like any other
          // type.
          if (!this.checksProperties) return;
          const object = name.get(0);
          const property = name.get(1);
          if (object !== null && property !== null) {
            this.checkReferencingName(object, cx);
            if (object.name.eq2(property.name)) {
              this.checkName(property, cx);
              return;
            }
            return;
          }
          return;
        }
        break;
      }
      case TypeKindTag.Import: {
        const name = kind.name;
        if (this.checksProperties) {
          const attributes = ty.importAttributes();
          if (attributes !== null) this.checkOptionsOfImportType(attributes, cx);
        }
        if (!this.onlyDeclarations) {
          const file = name.file;
          const [from, to]: [usize, usize] = name.names.range();
          const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
          for (const name of names) {
            const part = ident(file, name.text, name.pos());
            this.checkName(part, cx);
          }
          return;
        }
        return;
      }
    }
    if (this.onlyDeclarations) return;
    switch (kind.kind) {
      case TypeKindTag.Ref:
        this.checkEntityName(kind.name, cx);
        return;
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
    }
  }

  static new(options: Lasting<Json[]>): IdMatch {
    const pattern = optionsStr(options, 0) ?? "^.+$";
    const object = optionsObject(options, 1);
    const regex: Pinned<Regex> | null = orNull(() => Regex.new(pattern, "u"), ThrownValidatorSyntaxError);
    return new IdMatch(
      pattern,
      regex,
      /* checksClassFields */ objectBoolOr(object, "classFields", false),
      /* ignoresDestructuring */ objectBoolOr(object, "ignoreDestructuring", false),
      /* onlyDeclarations */ objectBoolOr(object, "onlyDeclarations", false),
      /* checksProperties */ objectBoolOr(object, "properties", false),
    );
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new()
      .withExprs([ExprTag.Ident, ExprTag.Dot, ExprTag.PrivateIdentifier])
      .withPats([PatTag.Ident])
      .getMembers()
      .funcs()
      .withStmts([StmtTag.Import])
      .importSpecs();
    if (!this.ignoresDestructuring) on = on.withPats([PatTag.Object]);
    if (this.checksProperties || !this.ignoresDestructuring) on = on.props();
    if (this.checksProperties || !this.onlyDeclarations) on = on.withTypes([TypeTag.Ref, TypeTag.Import, TypeTag.Predicate, TypeTag.Tuple]);
    if (this.onlyDeclarations) return on.copy();
    return on
      .classes()
      .withStmts([
        StmtTag.Labeled,
        StmtTag.Break,
        StmtTag.Continue,
        StmtTag.ExportStar,
        StmtTag.Interface,
        StmtTag.TypeAlias,
        StmtTag.Enum,
        StmtTag.Module,
        StmtTag.ImportEquals,
        StmtTag.ExportAsNamespace,
      ])
      .exportSpecs()
      .typeParams()
      .enumMembers();
  }

  start(given: File): Pinned<State> | null {
    // The default pattern matches every name, since no name is empty or contains a line break.
    return this.regex !== null && this.pattern !== "^.+$" ? State.default() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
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
          if (this.isInvalid(name, cx)) {
            this.report(e.span(), name.bytes(), cx);
            return;
          }
        }
        return;
      }
      default:
        return;
    }
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    if (statement.tag() === StmtTag.Import) {
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Import) {
        const import_ = kind.value;
        const all: Lasting<(Ident | null)[]> = [import_.default(), import_.namespace()];
        for (const name of all) {
          if (name === null) continue;
          this.checkName(name, cx);
        }
        return;
      }
      return;
    }
    this.checkStatement(statement, cx);
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    this.checkType(ty, cx);
  }

  onPat(pat: Pat, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    const tag = pat.tag();
    if (tag === PatTag.Ident) {
      this.checkBinding(pat, cx);
      return;
    }
    if (tag === PatTag.Object) this.checkKeysOfPattern(pat, cx);
  }

  onFunc(func: Func, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    const name = func.getName();
    if (name !== null && (!this.onlyDeclarations || (func.kind() === FnKind.Decl && func.hasBody()))) this.checkName(name, cx);
  }

  onClass(class_: Class, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    const name = class_.getName();
    if (name !== null) this.checkName(name, cx);
  }

  onMember(member: Member, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    this.checkMember(member, cx);
  }

  onProp(prop: Prop, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    this.checkProperty(prop, cx);
  }

  onTypeParam(param: TypeParam, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    this.checkName(param.getName(), cx);
  }

  onEnumMember(member: EnumMember, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    "use inline";
    const key = member.key();
    if (key !== null) this.checkKey(key, cx);
  }

  onImportSpec(specifier: ImportSpec, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    const imported = specifier.imported();
    const local = specifier.local();
    this.checkName(local, cx);
    if (specifier.isRenamed() && imported.name.eq2(local.name)) this.checkName(imported, cx);
  }

  onExportSpec(specifier: ExportSpec, cx: Pinned<Cx<IdMatch, Pinned<State>>>): void {
    if (specifier.export().hasFrom()) this.checkName(specifier.local(), cx);
    else this.checkReferencingName(specifier.local(), cx);
    if (specifier.isRenamed()) this.checkName(specifier.exported(), cx);
  }
}

const NOT_MATCH: Message = Message.new("notMatch", "Identifier '{{name}}' does not match the pattern '{{pattern}}'.");

const NOT_MATCH_PRIVATE: Message = Message.new("notMatchPrivate", "Identifier '#{{name}}' does not match the pattern '{{pattern}}'.");

export class State implements Value {
  constructor(
    /** For each name seen so far, whether it fails to match. */
    readonly isInvalid: Inline<Pinned<ByName<boolean, Vec<boolean>>>>,
    /** The key and value of `{ a }` are two identifiers at the same location. */
    readonly reported: Inline<Pinned<HashSet<Span, typeof OfSpanSpan>>>,
    /** `File.unresolved_references`, built the first time a name in a type might be one of them. */
    public unresolved: Pinned<Vec<Reference>> | null,
    /** Caches the nodes that are inside an object pattern. */
    readonly objectPatterns: Inline<Pinned<AncestorMemo<true>>>,
  ) {}

  moved(): State {
    return new State(this.isInvalid.moved(), this.reported.moved(), this.unresolved, this.objectPatterns.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      /* isInvalid */ ByName.default<boolean, typeof HashMap, Vec<boolean>>(HashMap, () =>
        HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32),
      ),
      /* reported */ HashSet.default2(OfSpanSpan),
      /* unresolved */ null,
      /* objectPatterns */ AncestorMemo.default(),
    );
  }
}

/** ESLint's `isInsideObjectPattern`. */
function isInsideObjectPattern(node: Node, state: Pinned<State>): boolean {
  return (
    state.objectPatterns.find(node, (given, it) => {
      const holds =
        it.kind === NodeKind.Pat
          ? it.value.tag() === PatTag.Object
          : it.kind === NodeKind.Expr
            ? it.value.tag() === ExprTag.Object && isAssignmentTarget(it.value)
            : false;
      return holds ? true : null;
    }) !== null
  );
}

/**
 * True if `member`, an `a.b` or `a[b]`, is either side of an assignment expression that assigns to a property named
 * `name`.
 */
function isInAssignmentToProperty(member: Expr, name: Bytes): boolean {
  if (isChainRoot(member)) return false;
  const memberParent = member.parent();
  if (memberParent.kind !== NodeKind.Expr) return false;
  const parent = memberParent.value;
  const kind = parent.kind();
  if (kind.kind !== ExprKindTag.Assign) return false;
  const op = kind.op !== 255 ? (kind.op as BinOp) : null;
  const target = kind.target;
  if (op === null && isAssignmentTarget(parent)) return false;
  // oxlint only looks at the assignment target.
  if (member.file.language.isOxlint) return target.eq2(member);
  const targetKind = target.kind();
  if (targetKind.kind === ExprKindTag.Dot) {
    const property = targetKind.name;
    const property2 = property.bytes();
    return isSame(stripPrefix(property2, "#") ?? property2, name);
  }
  if (targetKind.kind === ExprKindTag.Index) {
    const ident = targetKind.index.asIdent();
    return ident !== null && isSame(ident.bytes(), name);
  }
  return false;
}

/** `node.type === "PropertyDefinition"` */
function isPropertyDefinition(member: Member): boolean {
  // oxlint treats an abstract field and an `accessor` like any other field.
  const others = member.file.language.isOxlint ? 0 : FLAGS_ABSTRACT | FLAGS_ACCESSOR;
  return member.kind() === MemberKind.Property && !member.isSignature() && (member.flags() & others) === 0;
}

/**
 * True if the key `name` of `prop`, a property of `object`, is skipped because it's an import attribute key. In the
 * options of an `import()`, oxlint only counts `with` and the keys of the object that's its value.
 */
function isKeyOfImportAttribute(prop: Prop, name: AstNameName, object: Expr): boolean {
  const isKey = isImportAttributeKey(prop);
  if (!isKey || !prop.file.language.isOxlint) return isKey;
  const parent = object.parent();
  if (parent.kind === NodeKind.Prop) {
    const outer = parent.value;
    const key = outer.key();
    const keyKind = key !== null ? key.kind : null;
    if (!(keyKind !== null && (keyKind.kind === KeyKindTag.Ident || keyKind.kind === KeyKindTag.String) && keyKind.value.is("with")))
      return false;
    const outerParent = outer.parent();
    if (outerParent.kind === NodeKind.Expr) {
      const options = outerParent.value;
      const parent = options.parent();
      if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.ImportCall) return true;
    }
    return false;
  }
  const objectParent = object.parent();
  return !(objectParent.kind === NodeKind.Expr && objectParent.value.tag() === ExprTag.ImportCall) || name.is("with");
}

/** True if `reference`, which nothing in the file declares, resolves to `global`. */
function resolvesTo(reference: Reference, global: GlobalVariable): boolean {
  return (
    reference.symbol() === null && (!global.isOnlyInLib || (reference.isValue() && global.isValue) || (reference.isType() && global.isType))
  );
}

/** ESLint's `isReferenceToGlobalVariable`: the user has no control over the name. */
function isReferenceToGlobalVariable(e: Expr): boolean {
  const ident = e.asIdent();
  const global = ident !== null ? globalsGlobal(e.file, ident.bytes()) : null;
  if (global === null) return false;
  const reference = e.reference();
  return reference !== null && resolvesTo(reference, global);
}
