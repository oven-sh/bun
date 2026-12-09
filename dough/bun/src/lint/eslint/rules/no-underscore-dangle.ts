"use on demand";
"use among threads";
import { type Bytes, bytesNear, endsWithText, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { withoutPrefix } from "../../../bun-core/string/immutable.ts";
import { type Key, KeyKindTag, type Member, type Param, type Prop } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { ident } from "../../ast/index.ts";
import { type Name as AstNameName, OfNameName } from "../../ast/name.ts";
import { PatKindTag, PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { isFunctionWithBody, isMemberExpression } from "../../utils/ast-utils.ts";
import { isChainRoot } from "../../utils/estree-compat.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag, FLAGS_ABSTRACT, FLAGS_ACCESSOR, MemberKind, type Name as SemaHirName, PropKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow dangling underscores in identifiers. */
export class NoUnderscoreDangle implements Value {
  constructor(
    readonly allow: Inline<Pinned<Vec<Bytes>>>,
    readonly allowAfterSuper: boolean,
    readonly allowAfterThis: boolean,
    readonly allowAfterThisConstructor: boolean,
    readonly allowFunctionParams: boolean,
    readonly allowInArrayDestructuring: boolean,
    readonly allowInObjectDestructuring: boolean,
    /** Only oxlint has this option. */
    readonly allowInUsingDeclarations: boolean,
    readonly enforceInClassFields: boolean,
    readonly enforceInMethodNames: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-underscore-dangle", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withStmts([StmtTag.Fn])
      .varDecls()
      .withExprs([ExprTag.Dot, ExprTag.Index])
      .withTypes([TypeTag.Ref])
      .params()
      .getMembers()
      .props();
  }

  isAllowed(this: Pinned<NoUnderscoreDangle>, identifier: Bytes): boolean {
    "use inline";
    return this.allow.all().some(x => isSame(x, identifier));
  }

  isUnexpected(this: Pinned<NoUnderscoreDangle>, identifier: Bytes): boolean {
    "use inline";
    return hasDanglingUnderscore(identifier) && !this.isAllowed(identifier);
  }

  checkFunctionDeclaration(this: Pinned<NoUnderscoreDangle>, statement: Stmt, cx: Pinned<Cx<Pinned<NoUnderscoreDangle>>>): void {
    const func = statement.asFn();
    if (func !== null) {
      const name = func.getName();
      if (name !== null && this.isUnexpected(name.bytes()) && (func.hasBody() || cx.base.file.language.isOxlint)) {
        // Here and below, oxlint points at the name.
        const location = cx.base.file.language.isOxlint ? name.span() : statement.spanWithoutExport();
        cx.report(location, UNEXPECTED_UNDERSCORE).calledWith(func).data("identifier", name).drop();
      }
    }
  }

  checkParam(this: Pinned<NoUnderscoreDangle>, param: Param, cx: Pinned<Cx<Pinned<NoUnderscoreDangle>>>): void {
    const name = param.pat().asIdent();
    if (name !== null && this.isUnexpected(name.bytes()) && !param.isParameterProperty()) {
      const func = param.func();
      if (func !== null && isFunctionWithBody(func)) {
        const location = cx.base.file.language.isOxlint ? param.pat().span() : param.spanWithoutModifiers();
        cx.report(location, UNEXPECTED_UNDERSCORE).calledWith(param.pat()).data("identifier", name).drop();
      }
    }
  }

  checkVariable(this: Pinned<NoUnderscoreDangle>, declaration: VarDecl, cx: Pinned<Cx<Pinned<NoUnderscoreDangle>>>): void {
    "use noinline";
    const pat = declaration.pat();
    const kind = pat.kind();
    if (kind.kind === PatKindTag.Ident) {
      const name = kind.value;
      const varKind = declaration.varKind();
      const isUsing = varKind === VarKind.Using || varKind === VarKind.AwaitUsing;
      if (this.isUnexpected(name.bytes())) {
        const parent = declaration.parent();
        if (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Var && !(isUsing && this.allowInUsingDeclarations)) {
          const location = cx.base.file.language.isOxlint ? pat.span() : declaration.span();
          cx.report(location, UNEXPECTED_UNDERSCORE).calledWith(pat).data("identifier", name).drop();
        }
      }
      return;
    }
    if (this.allowInArrayDestructuring && this.allowInObjectDestructuring) return;
    const parent = declaration.parent();
    if (!(parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Var)) return;
    // A name that's bound twice is one variable, and only its first binding counts.
    const seen = pinned(HashSet.default2<AstNameName, typeof OfNameName>(OfNameName));
    pat.forEachBinding(binding => {
      const name = binding.asIdent();
      if (name === null) return;
      if (!hasDanglingUnderscore(name.bytes()) || !seen.insert(name)) return;
      const parent = binding.parent();
      const isAllowedHere =
        parent.kind === NodeKind.PatElem
          ? this.allowInArrayDestructuring
          : parent.kind === NodeKind.PatProp && this.allowInObjectDestructuring;
      if (!isAllowedHere && !this.isAllowed(name.bytes())) {
        const location = cx.base.file.language.isOxlint ? binding.span() : declaration.span();
        cx.report(location, UNEXPECTED_UNDERSCORE).calledWith(binding).data("identifier", name).drop();
        return;
      }
    });
  }

  checkMemberExpression(this: Pinned<NoUnderscoreDangle>, e: Expr, cx: Pinned<Cx<Pinned<NoUnderscoreDangle>>>): void {
    "use noinline";
    const andPropertyName = objectAndPropertyName(e);
    if (andPropertyName === null) return;
    const [object, identifier] = andPropertyName;
    if (
      !hasDanglingUnderscore(identifier) ||
      (this.allowAfterThis && object.tag() === ExprTag.This) ||
      (this.allowAfterSuper && object.tag() === ExprTag.Super) ||
      (this.allowAfterThisConstructor && isThisConstructorReference(object)) ||
      isText(identifier, "__proto__") ||
      this.isAllowed(identifier) ||
      !isMemberExpression(e)
    )
      return;
    const name = e.memberName();
    let location: Span;
    if (name !== null && cx.base.file.language.isOxlint) {
      // oxlint doesn't report `a[_b]`.
      location = name.span();
    } else {
      if (name === null && cx.base.file.language.isOxlint) return;
      location = e.span();
    }
    cx.report(location, UNEXPECTED_UNDERSCORE).calledWith(e).data("identifier", identifier).drop();
  }

  /**
   * `A.b` after `implements`, or after the `extends` of an interface, is a `MemberExpression`
   * in ESTree.
   */
  checkHeritage(this: Pinned<NoUnderscoreDangle>, ty: TypeNode, cx: Pinned<Cx<Pinned<NoUnderscoreDangle>>>): void {
    const ref = ty.asRef();
    if (ref === null) return;
    const name = ref[0];
    if (name.len() < 2) return;
    const file = name.file;
    const [from, to]: [usize, usize] = name.names.range();
    const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    let found: boolean = false;
    for (let i = 1; i < names.length; i++) {
      const name = names[i];
      const part = ident(file, name.text, name.pos());
      if (this.isUnexpected(part.bytes()) && !isText(part.bytes(), "__proto__")) {
        found = true;
        break;
      }
    }
    if (!found) return;
    const parent = ty.parent();
    let isHeritage: boolean;
    if (parent.kind === NodeKind.Class) {
      const class_ = parent.value;
      const around = class_.implements().around(ty.span().start, TypeNode);
      isHeritage = around !== null && around.eq(ty);
    } else if (parent.kind === NodeKind.Stmt) {
      const statement = parent.value;
      isHeritage = statement.tag() === StmtTag.Interface;
    } else {
      isHeritage = false;
    }
    const first = name.first();
    if (!(first !== null && isHeritage)) return;
    const nameFile = name.file;
    const [from2, to2]: [usize, usize] = name.names.range();
    const names2: Lasting<SemaHirName[]> = from2 <= to2 && to2 <= nameFile.hir.names.length ? subarray(nameFile.hir.names, from2, to2) : [];
    for (let i = 1; i < names2.length; i++) {
      const name = names2[i];
      const part = ident(nameFile, name.text, name.pos());
      if (!(this.isUnexpected(part.bytes()) && !isText(part.bytes(), "__proto__"))) continue;
      cx.report(first.span().to(part.span()), UNEXPECTED_UNDERSCORE).data("identifier", part).drop();
    }
  }

  /** `at` is the method or class field named `key`. */
  checkKey(this: Pinned<NoUnderscoreDangle>, key: Key, at: Span, cx: Pinned<Cx<Pinned<NoUnderscoreDangle>>>): void {
    // ESTree's `key.name`. In `[a]() {}` it's `a`.
    const kind = key.kind;
    let name: AstNameName;
    if (kind.kind === KeyKindTag.Ident || kind.kind === KeyKindTag.Private) {
      name = kind.value;
    } else if (kind.kind === KeyKindTag.Computed) {
      const name2 = kind.value.asIdent();
      if (name2 !== null) name = name2;
      else return;
    } else {
      return;
    }
    if (this.isUnexpected(withoutPrefix(name.bytes(), letters("#")))) {
      // oxlint prints the name without the `#`.
      if (cx.base.file.language.isOxlint) {
        cx.report(key.innerSpan(cx.base.file), UNEXPECTED_UNDERSCORE)
          .data("identifier", withoutPrefix(name.bytes(), letters("#")))
          .drop();
      } else {
        cx.report(at, UNEXPECTED_UNDERSCORE).data("identifier", name).drop();
      }
    }
  }

  checkClassMember(this: Pinned<NoUnderscoreDangle>, member: Member, cx: Pinned<Cx<Pinned<NoUnderscoreDangle>>>): void {
    const kind = member.kind();
    const isEnforced =
      kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter
        ? this.enforceInMethodNames
        : kind === MemberKind.Property && this.enforceInClassFields && (member.flags() & FLAGS_ACCESSOR) === 0;
    if (isEnforced && (member.flags() & FLAGS_ABSTRACT) === 0 && !member.isSignature()) {
      const key = member.key();
      if (key !== null) this.checkKey(key, member.span(), cx);
    }
  }

  checkProperty(this: Pinned<NoUnderscoreDangle>, prop: Prop, cx: Pinned<Cx<Pinned<NoUnderscoreDangle>>>): void {
    if (prop.kind() === PropKind.Method) {
      const key = prop.key();
      if (key !== null) this.checkKey(key, prop.span(), cx);
    }
  }

  static new(options: Lasting<Json[]>): NoUnderscoreDangle {
    const options2 = optionsObject(options, 0);
    const list = mappedList<string, Bytes>(objectStrings(options2, "allow").all(), item => bytesNear(item));
    return new NoUnderscoreDangle(
      /* allow */ list.moved(),
      /* allowAfterSuper */ objectBoolOr(options2, "allowAfterSuper", false),
      /* allowAfterThis */ objectBoolOr(options2, "allowAfterThis", false),
      /* allowAfterThisConstructor */ objectBoolOr(options2, "allowAfterThisConstructor", false),
      /* allowFunctionParams */ objectBoolOr(options2, "allowFunctionParams", true),
      /* allowInArrayDestructuring */ objectBoolOr(options2, "allowInArrayDestructuring", true),
      /* allowInObjectDestructuring */ objectBoolOr(options2, "allowInObjectDestructuring", true),
      /* allowInUsingDeclarations */ objectBoolOr(options2, "allowInUsingDeclarations", false),
      /* enforceInClassFields */ objectBoolOr(options2, "enforceInClassFields", false),
      /* enforceInMethodNames */ objectBoolOr(options2, "enforceInMethodNames", false),
    );
  }

  narrow(this: Pinned<NoUnderscoreDangle>, file: File): On {
    let on: Pinned<On> = On.new().withStmts([StmtTag.Fn]).varDecls().withExprs([ExprTag.Dot]);
    if (!file.language.isOxlint) on = on.withExprs([ExprTag.Index]);
    if (!file.isJs) on = on.withTypes([TypeTag.Ref]);
    if (!this.allowFunctionParams) on = on.params();
    if (this.enforceInMethodNames || this.enforceInClassFields) on = on.getMembers();
    if (this.enforceInMethodNames) on = on.props();
    return on.copy();
  }

  onExpr(this: Pinned<NoUnderscoreDangle>, e: Expr, cx: Pinned<Cx<Pinned<NoUnderscoreDangle>>>): void {
    const start = e.memberNameStart();
    let nameSpan: Span;
    if (start !== null) {
      nameSpan = Span.new(start, e.span().end);
    } else {
      const index = e.index();
      if (index !== null && index.tag() === ExprTag.Ident) nameSpan = index.span();
      else return;
    }
    if (mayDangle(cx.base.file.hir.text, nameSpan)) this.checkMemberExpression(e, cx);
  }

  onStmt(this: Pinned<NoUnderscoreDangle>, statement: Stmt, cx: Pinned<Cx<Pinned<NoUnderscoreDangle>>>): void {
    this.checkFunctionDeclaration(statement, cx);
  }

  onTy(this: Pinned<NoUnderscoreDangle>, ty: TypeNode, cx: Pinned<Cx<Pinned<NoUnderscoreDangle>>>): void {
    this.checkHeritage(ty, cx);
  }

  onMember(this: Pinned<NoUnderscoreDangle>, member: Member, cx: Pinned<Cx<Pinned<NoUnderscoreDangle>>>): void {
    this.checkClassMember(member, cx);
  }

  onProp(this: Pinned<NoUnderscoreDangle>, prop: Prop, cx: Pinned<Cx<Pinned<NoUnderscoreDangle>>>): void {
    this.checkProperty(prop, cx);
  }

  onParam(this: Pinned<NoUnderscoreDangle>, param: Param, cx: Pinned<Cx<Pinned<NoUnderscoreDangle>>>): void {
    this.checkParam(param, cx);
  }

  onVarDecl(this: Pinned<NoUnderscoreDangle>, declaration: VarDecl, cx: Pinned<Cx<Pinned<NoUnderscoreDangle>>>): void {
    const pat = declaration.pat();
    const mayReport =
      pat.tag() === PatTag.Ident
        ? mayDangle(cx.base.file.hir.text, pat.span())
        : !(this.allowInArrayDestructuring && this.allowInObjectDestructuring);
    if (mayReport) this.checkVariable(declaration, cx);
  }

  start(this: Pinned<NoUnderscoreDangle>, given: File): true | null {
    return true;
  }
}

const UNEXPECTED_UNDERSCORE: Message = Message.new("unexpectedUnderscore", "Unexpected dangling '_' in '{{identifier}}'.");

function hasDanglingUnderscore(identifier: Bytes): boolean {
  "use inline";
  return !isText(identifier, "_") && (startsWithText(identifier, "_") || endsWithText(identifier, "_"));
}

/**
 * Fast check: true if the name at `nameSpan` may have a dangling underscore. It can be private, and an underscore can
 * be written as an escape: `\u005f`, `\u{5f}`.
 */
function mayDangle(text: Bytes, nameSpan: Span): boolean {
  "use inline";
  const at = nameSpan.start;
  if (at < text.length && (text[at] === 95 || text[at] === 35 || text[at] === 92)) return true;
  const at2 = (nameSpan.end - 1) >>> 0;
  return at2 < text.length && (text[at2] === 95 || text[at2] === 102 || text[at2] === 70 || text[at2] === 125);
}

/** ESTree's `object` and `property.name` of a `MemberExpression`. In `a[b]` the name is `b`. */
function objectAndPropertyName(e: Expr): [Expr, Bytes] | null {
  const dot = e.asDot();
  if (dot !== null) {
    const [obj, name] = dot;
    return [obj, withoutPrefix(name.bytes(), letters("#"))];
  }
  const index2 = e.asIndex();
  if (index2 === null) return null;
  const [obj, index] = index2;
  const ident = index.asIdent();
  if (ident === null) return null;
  return [obj, ident.bytes()];
}

function isThisConstructorReference(object: Expr): boolean {
  if (!!isChainRoot(object)) return false;
  const andPropertyName = objectAndPropertyName(object);
  return andPropertyName !== null && isText(andPropertyName[1], "constructor") && andPropertyName[0].tag() === ExprTag.This;
}
