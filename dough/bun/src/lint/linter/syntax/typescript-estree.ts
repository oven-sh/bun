"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWith, endsWithText, isAsciiDigit, isText, startsWithText } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd, orderOf, unreachable } from "../../../../rust/core.ts";
import { saturatingAddU32, saturatingMulU32 } from "../../../../rust/integers.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import {
  Class as AstDeclClass,
  Member as AstDeclMember,
  Param,
  Prop as AstDeclProp,
  TypeParam as AstDeclTypeParam,
} from "../../ast/decl.ts";
import { Expr as AstExprExpr, ExprKindTag as ExprExprKindTag } from "../../ast/expr.ts";
import { endOfTokenBefore, isInJsdoc, isParenthesized, slice } from "../../ast/index.ts";
import { exprInTree } from "../../ast/reach.ts";
import { Stmt as StmtStmt, StmtKindTag as StmtStmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import { OxcDetails, SyntaxError } from "./index.ts";
import { Candidate, When, orderFirst } from "./order.ts";
import { loopWithHead } from "./oxc.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { Span as LintSpanSpan } from "../../span.ts";
import { skipTrivia, tokenLen } from "../../tokens/index.ts";
import { atomIsNone, atomIsSome } from "../../../sema/atom.ts";
import { ClassOwnerKind, FnOwnerKind, MemberOwnerKind, ParentKind as SemaBindParentKind, scopeIdIsSome } from "../../../sema/bind/index.ts";
import {
  BinOp,
  type Case,
  Chain,
  type Diagnostic,
  type ExprId,
  type ExprKind as HirExprKind,
  ExprKindTag as HirExprKindTag,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_COMPUTED_NAME,
  FLAGS_CONST,
  FLAGS_DEFAULT,
  FLAGS_DEFINITE,
  FLAGS_EXPORT,
  FLAGS_GENERATOR,
  FLAGS_IN,
  FLAGS_OUT,
  FLAGS_OVERRIDE,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_REPARSED,
  FLAGS_REST,
  FLAGS_STATIC,
  FLAGS_STRING_NAME,
  FLAGS_TYPE_ONLY,
  type Flags,
  FnBodyKind,
  FnKind,
  type IdList,
  ImportEqualsTargetKind,
  type Interface,
  MemberKind,
  type Modifier,
  type ModifierId,
  ModifierKindTag,
  NameKind,
  PatKindTag,
  PropKind,
  type Span as HirSpan,
  type StmtId,
  type StmtKind as HirStmtKind,
  StmtKindTag as HirStmtKindTag,
  type TypeNode,
  type TypeNodeId,
  TypeNodeKindTag,
  UnOp,
  type VarDecl,
  VarKind,
  equalsModifierKind,
  exprIdIsNone,
  exprIdIsSome,
  modifierKindFlag,
  modifierText,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  varDeclIdFrom,
} from "../../../sema/hir.ts";

const CANNOT_HAVE_AN: Bytes = letters("' cannot have an implementation because it is marked abstract.");
const EXPRESSIONS_TABLE: Lasting<ExprTag[]> = [ExprTag.TaggedTemplate, ExprTag.PrivateIdentifier, ExprTag.Unary, ExprTag.ImportCall];

/** `ts.SyntaxKind` of a node with modifiers, reduced to the kinds `checkModifiers` distinguishes. */
const enum Kind {
  FunctionDeclaration,
  ClassDeclaration,
  ClassExpression,
  PropertyDeclaration,
  PropertySignature,
  MethodDeclaration,
  MethodSignature,
  /** `GetAccessor`, `SetAccessor` */
  Accessor,
  IndexSignature,
  TypeParameter,
  Parameter,
  /** `PropertyAssignment`, `ShorthandPropertyAssignment`. `ts.canHaveModifiers` is false for these. */
  PropertyAssignment,
  /** The other kinds for which `ts.canHaveModifiers` is true. */
  Other,
}

/** `node.parent`, reduced the same way. */
const enum ParentKind {
  /** `ts.isClassLike` */
  Class,
  /** `InterfaceDeclaration`, `TypeAliasDeclaration` */
  InterfaceOrTypeAlias,
  /** `ModuleBlock`, `SourceFile` */
  ModuleOrFile,
  ObjectLiteral,
  Other,
}

/** `nodeCanBeDecorated` */
const enum Decorated {
  Validly,
  /** A method without a body. */
  Overload,
  Invalidly,
}

const ACCESSIBILITY: Flags = FLAGS_PUBLIC | FLAGS_PRIVATE | FLAGS_PROTECTED;

function hasKeyword(modifiers: Lasting<Modifier[]>, keyword: Flags): boolean {
  "use inline";
  return modifiers.some(x => equalsModifierKind(x.kind, { kind: ModifierKindTag.Keyword, value: keyword }));
}

function varKindText(kind: VarKind): string {
  "use inline";
  switch (kind) {
    case VarKind.Var:
      return "var";
    case VarKind.Let:
      return "let";
    case VarKind.Const:
      return "const";
    case VarKind.Using:
      return "using";
    default:
      return "await using";
  }
}

class Checks implements Value {
  constructor(
    readonly file: File,
    readonly forPrettier: boolean,
    /** The failed checks. `errors` has the matching error at the same index. */
    readonly candidates: Inline<Pinned<Vec<Candidate>>>,
    readonly errors: Inline<Pinned<Records<SyntaxError>>>,
  ) {}

  /** `throw createError(at, message)` while `node` is checked. */
  fail(this: Pinned<Checks>, node: LintSpanSpan, at: u32, message: string): void {
    this.failAtStep(node, 0, at, message);
  }

  /** `throw createError(at, message)` while `node` is checked. */
  failBuf(this: Pinned<Checks>, node: LintSpanSpan, at: u32, message: Pinned<Buf>): void {
    this.failAtStepBuf(node, 0, at, message);
  }

  /**
   * Like `Checks.fail`, for a check that runs after the ones reported with `fail`. Such checks run in `step`
   * order.
   */
  failAtStep(this: Pinned<Checks>, node: LintSpanSpan, step: u32, at: u32, message: string): void {
    this.failWhen(When.First, node, step, at, message);
  }

  /**
   * Like `Checks.fail`, for a check that runs after the ones reported with `fail`. Such checks run in `step`
   * order.
   */
  failAtStepBuf(this: Pinned<Checks>, node: LintSpanSpan, step: u32, at: u32, message: Pinned<Buf>): void {
    this.failWhenBuf(When.First, node, step, at, message);
  }

  failWhen(this: Pinned<Checks>, when: When, node: LintSpanSpan, step: u32, at: u32, message: string): void {
    // Nodes synthesized from JSDoc aren't real syntax.
    if (!isInJsdoc(this.file, at)) {
      this.candidates.push(new Candidate(node, when, step));
      this.errors.push(new SyntaxError(at, /* end */ 0, Buf.ofText(message), OxcDetails.default()));
    }
  }

  failWhenBuf(this: Pinned<Checks>, when: When, node: LintSpanSpan, step: u32, at: u32, message: Pinned<Buf>): void {
    // Nodes synthesized from JSDoc aren't real syntax.
    if (!isInJsdoc(this.file, at)) {
      this.candidates.push(new Candidate(node, when, step));
      this.errors.push(new SyntaxError(at, /* end */ 0, message.moved(), OxcDetails.default()));
    }
  }

  /** `<>` at `at`. */
  failForEmptyList(this: Pinned<Checks>, when: When, at: u32): void {
    "use inline";
    const message = when === When.TypeParameters ? "Type parameter list cannot be empty." : "Type argument list cannot be empty.";
    this.failWhen(when, LintSpanSpan.empty(at), 0, at, message);
  }

  modifiers(this: Pinned<Checks>, list: HirSpan<ModifierId>): Lasting<Modifier[]> {
    const [from, to]: [usize, usize] = list.range();
    return from <= to && to <= this.file.hir.modifiers.length ? subarray(this.file.hir.modifiers, from, to) : [];
  }

  /** `node.getStart()` of an expression, including any parentheses around it. */
  startOf(this: Pinned<Checks>, id: ExprId): u32 {
    return AstExprExpr.new(this.file, id).outerSpan().start;
  }

  /** The token at `at`. */
  tokenAt(this: Pinned<Checks>, at: u32): Bytes {
    const rest = at <= this.file.hir.text.length ? cut(this.file.hir.text, at) : NOTHING;
    const to = tokenLen(rest);
    return to <= rest.length ? cut(rest, 0, to) : rest;
  }

  byte(this: Pinned<Checks>, at: u32): u8 {
    "use inline";
    return at < this.file.hir.text.length ? this.file.hir.text[at] : 0;
  }

  /** True if the token at `at` is a `StringLiteral`. */
  isStringLiteral(this: Pinned<Checks>, at: u32): boolean {
    "use inline";
    const byte = this.byte(at);
    if (byte === 34 || byte === 39) return true;
    return false;
  }

  /** `checkModifiers`. `decorated` is `nodeCanBeDecorated(node)`, called only if there's a decorator. */
  checkModifiers(
    this: Pinned<Checks>,
    owner: [Kind, ParentKind, LintSpanSpan],
    modifiers: Lasting<Modifier[]>,
    decorated: (a: Pinned<Checks>) => Decorated,
  ): void {
    this.checkModifiersWith(owner, modifiers, decorated, null);
  }

  /**
   * Like `Checks.checkModifiers`. `other` is a set of modifiers and the error to report if the node has one of
   * them.
   */
  checkModifiersWith(
    this: Pinned<Checks>,
    given: [Kind, ParentKind, LintSpanSpan],
    modifiers: Lasting<Modifier[]>,
    decorated: (a: Pinned<Checks>) => Decorated,
    other: [Flags, string] | null,
  ): void {
    const [kind, parentKind, node] = given;
    if (kind === Kind.PropertyAssignment) {
      const it = modifiers.find(item => item.kind.kind === ModifierKindTag.Keyword) ?? null;
      if (it !== null)
        this.fail(node, it.pos, ["'", modifierText(modifierKindFlag(it.kind)), "' modifier ", "cannot be used here."].join(""));
      return;
    }
    const it = modifiers.find(item => item.kind.kind === ModifierKindTag.Decorator) ?? null;
    if (it !== null) {
      const decorated2 = decorated(this);
      let message: string | null;
      switch (decorated2) {
        case Decorated.Validly:
          message = null;
          break;
        case Decorated.Overload:
          message = "A decorator can only decorate a method implementation, not an overload.";
          break;
        default:
          message = "Decorators are not valid here.";
          break;
      }
      if (message !== null) {
        this.fail(node, it.pos, message);
        return;
      }
    }
    for (const it of modifiers) {
      const kind2 = it.kind;
      if (kind2.kind !== ModifierKindTag.Keyword) continue;
      const modifier = kind2.value;
      const holds =
        modifier !== FLAGS_READONLY && holdsFor(kind as Kind, kind2 => kind2 === Kind.PropertySignature || kind2 === Kind.MethodSignature);
      let message: string;
      if (holds) {
        message = ["'", modifierText(modifier), "' modifier ", "cannot appear on a type member"].join("");
      } else if (
        modifier !== FLAGS_READONLY &&
        (kind as Kind) === Kind.IndexSignature &&
        (modifier !== FLAGS_STATIC || parentKind !== ParentKind.Class)
      ) {
        message = ["'", modifierText(modifier), "' modifier ", "cannot appear on an index signature"].join("");
      } else if ((kind as Kind) === Kind.TypeParameter && ((FLAGS_IN | FLAGS_OUT | FLAGS_CONST) & modifier) >>> 0 !== modifier) {
        message = ["'", modifierText(modifier), "' modifier ", "cannot appear on a type parameter"].join("");
      } else {
        const holds =
          ((FLAGS_IN | FLAGS_OUT) & modifier) >>> 0 === modifier &&
          holdsFor(
            (kind as Kind) !== Kind.TypeParameter ||
              holdsFor(parentKind, parentKind2 => !(parentKind2 === ParentKind.Class || parentKind2 === ParentKind.InterfaceOrTypeAlias)),
            it => it,
          );
        if (holds) {
          message = [
            "'",
            modifierText(modifier),
            "' modifier ",
            "can only appear on a type parameter of a class, interface or type alias",
          ].join("");
        } else {
          const holds =
            modifier === FLAGS_READONLY &&
            holdsFor(
              kind as Kind,
              kind2 =>
                !(
                  kind2 === Kind.PropertyDeclaration ||
                  kind2 === Kind.PropertySignature ||
                  kind2 === Kind.IndexSignature ||
                  kind2 === Kind.Parameter
                ),
            );
          if (holds) {
            message = ["'", modifierText(modifier), "' modifier ", "can only appear on a property declaration or index signature."].join(
              "",
            );
          } else if (modifier === FLAGS_AMBIENT && parentKind === ParentKind.Class && (kind as Kind) !== Kind.PropertyDeclaration) {
            message = ["'", modifierText(modifier), "' modifier ", "cannot appear on class elements of this kind."].join("");
          } else {
            const holds =
              modifier === FLAGS_ABSTRACT &&
              holdsFor(
                kind as Kind,
                kind2 =>
                  !(
                    kind2 === Kind.ClassDeclaration ||
                    kind2 === Kind.MethodDeclaration ||
                    kind2 === Kind.PropertyDeclaration ||
                    kind2 === Kind.Accessor
                  ),
              );
            if (holds) {
              message = ["'", modifierText(modifier), "' modifier ", "can only appear on a class, method, or property declaration."].join(
                "",
              );
            } else if (((FLAGS_STATIC | ACCESSIBILITY) & modifier) >>> 0 === modifier && parentKind === ParentKind.ModuleOrFile) {
              message = ["'", modifierText(modifier), "' modifier ", "cannot appear on a module or namespace element."].join("");
            } else if (modifier === FLAGS_ACCESSOR && (kind as Kind) !== Kind.PropertyDeclaration) {
              message = ["'", modifierText(modifier), "' modifier ", "can only appear on a property declaration."].join("");
            } else {
              if (
                modifier === FLAGS_ASYNC &&
                holdsFor(kind as Kind, kind2 => !(kind2 === Kind.MethodDeclaration || kind2 === Kind.FunctionDeclaration))
              ) {
                message = ["'", modifierText(modifier), "' modifier ", "cannot be used here."].join("");
              } else if (
                (kind as Kind) === Kind.Parameter &&
                ((FLAGS_STATIC | FLAGS_EXPORT | FLAGS_AMBIENT | FLAGS_ASYNC) & modifier) >>> 0 === modifier
              ) {
                message = ["'", modifierText(modifier), "' modifier ", "cannot appear on a parameter."].join("");
              } else {
                const modifiersModifier =
                  modifiers.find(
                    item =>
                      (ACCESSIBILITY & modifier) >>> 0 === modifier &&
                      item.pos !== it.pos &&
                      (ACCESSIBILITY & modifierKindFlag(item.kind)) !== 0,
                  ) ?? null;
                if (modifiersModifier !== null) {
                  this.fail(node, modifiersModifier.pos, "Accessibility modifier already seen.");
                  return;
                }
                if (other !== null && (other[0] & modifier) >>> 0 === modifier) {
                  const otherMessage = other[1];
                  message = otherMessage;
                } else if (
                  parentKind === ParentKind.ObjectLiteral &&
                  (modifier !== FLAGS_ASYNC || (kind as Kind) !== Kind.MethodDeclaration)
                ) {
                  message = ["'", modifierText(modifier), "' modifier ", "cannot be used here."].join("");
                } else {
                  continue;
                }
              }
            }
          }
        }
      }
      this.fail(node, it.pos, message);
      return;
    }
  }

  statementParentKind(this: Pinned<Checks>, id: usize): ParentKind {
    const parentOfStmt = this.file.bound.parentOfStmt(id >>> 0);
    if (parentOfStmt.kind === SemaBindParentKind.File || parentOfStmt.kind === SemaBindParentKind.Module) return ParentKind.ModuleOrFile;
    return ParentKind.Other;
  }

  statements(this: Pinned<Checks>): void {
    const { hir, bound } = this.file;
    const all = hir.stmts;
    for (let i = 0; i < all.length; i++) {
      const raw = all[i];
      let isEmpty = !hir.stmtModifiers(i >>> 0).isEmpty();
      if (!isEmpty) {
        switch (raw.kind.kind) {
          case HirStmtKindTag.Switch:
          case HirStmtKindTag.Throw:
          case HirStmtKindTag.Try:
          case HirStmtKindTag.Fn:
          case HirStmtKindTag.ForIn:
          case HirStmtKindTag.ForOf:
          case HirStmtKindTag.ImportEquals:
            isEmpty = true;
            break;
          default:
            isEmpty = false;
        }
      }
      const hasCheck = isEmpty || holdsFor(raw.kind, kind => kind.kind === HirStmtKindTag.Var && kind.value.isEmpty());
      if (!hasCheck || bound.parentOfStmt(i >>> 0).kind === SemaBindParentKind.None) continue;
      const node = LintSpanSpan.new(raw.start, raw.loc.end);
      const modifiers = this.modifiers(hir.stmtModifiers(i >>> 0));
      // A class's modifiers are checked in `classes`.
      if (modifiers.length !== 0 && (raw.kind as HirStmtKind).kind !== HirStmtKindTag.Class) {
        const kind = (raw.kind as HirStmtKind).kind === HirStmtKindTag.Fn ? Kind.FunctionDeclaration : Kind.Other;
        const rawKind = raw.kind as HirStmtKind;
        let using: string | null;
        if (rawKind.kind === HirStmtKindTag.Var) {
          const [from, to]: [usize, usize] = rawKind.value.range();
          const varDecl = from <= to && to <= hir.varDecls.length ? (to - from > 0 ? hir.varDecls[from] : null) : null;
          if (varDecl !== null && varDecl.kind === VarKind.Using) {
            using = "'declare' modifier cannot appear on a 'using' declaration.";
          } else if (varDecl !== null && varDecl.kind === VarKind.AwaitUsing) {
            using = "'declare' modifier cannot appear on a 'await using' declaration.";
          } else {
            using = null;
          }
        } else {
          using = null;
        }
        const owner = this.statementParentKind(i);
        this.checkModifiersWith(
          [kind, owner, node],
          modifiers,
          given => Decorated.Invalidly,
          using !== null ? [FLAGS_AMBIENT, using] : null,
        );
      }
      const kind = raw.kind as HirStmtKind;
      switch (kind.kind) {
        case HirStmtKindTag.Switch: {
          const [from, to]: [usize, usize] = kind.cases.range();
          const cases: Lasting<Case[]> = from <= to && to <= hir.cases.length ? subarray(hir.cases, from, to) : [];
          let count = 0;
          for (const case2 of cases) {
            if (!exprIdIsNone(case2.test)) continue;
            count++;
          }
          if (count > 1) this.fail(node, node.start, "A 'default' clause cannot appear more than once in a 'switch' statement.");
          break;
        }
        case HirStmtKindTag.Throw: {
          const thrown = kind.value;
          if (thrown >= hir.exprs.length || holdsFor(hir.exprs[thrown], it => it.pos === it.end))
            this.fail(node, node.start, "A throw statement must throw an expression.");
          break;
        }
        case HirStmtKindTag.Try: {
          const param = kind.param;
          if (param < hir.varDecls.length && exprIdIsSome(hir.varDecls[param].init)) {
            const init = hir.varDecls[param].init;
            const clause = StmtStmt.fromRaw(this.file, i >>> 0).catchClauseSpan() ?? node;
            const message = "Catch clause variable cannot have an initializer.";
            this.failWhen(When.CatchClause, clause, 0, this.startOf(init), message);
          }
          break;
        }
        case HirStmtKindTag.Fn: {
          const func = kind.value;
          if (func >= hir.fns.length) continue;
          const func2 = hir.fns[func];
          const hasBody = func2.body.kind !== FnBodyKind.None;
          const isGenerator = (func2.flags & FLAGS_GENERATOR) !== 0;
          let message: string;
          if (hasKeyword(modifiers, FLAGS_AMBIENT)) {
            if (hasBody) message = "An implementation cannot be declared in ambient contexts.";
            else if (hasKeyword(modifiers, FLAGS_ASYNC)) message = "'async' modifier cannot be used in an ambient context.";
            else if (isGenerator) message = "Generators are not allowed in an ambient context.";
            else continue;
          } else if (!hasBody && isGenerator) {
            message = "A function signature cannot be declared as a generator.";
          } else {
            continue;
          }
          this.fail(node, node.start, message);
          break;
        }
        case HirStmtKindTag.Var: {
          const list = kind.value;
          const isStatement = !this.isInHeadOfLoop(i);
          if (list.isEmpty() && isStatement) {
            const message = "A variable declaration list must have at least one variable declarator.";
            this.fail(node, node.start, message);
          }
          if (hasKeyword(modifiers, FLAGS_AMBIENT)) {
            const from = list.start;
            const end = (list.start + list.len) >>> 0;
            for (let i2 = from; i2 < end; i2++) {
              const it = varDeclIdFrom(i2);
              this.variableDeclaration(it);
            }
          }
          break;
        }
        case HirStmtKindTag.ForIn:
          this.checkForStatementDeclaration(node, kind.left, "for...in");
          break;
        case HirStmtKindTag.ForOf:
          this.checkForStatementDeclaration(node, kind.left, "for...of");
          break;
        case HirStmtKindTag.ImportEquals: {
          const import_ = kind.value;
          if (import_ < hir.importEquals.length) {
            const it = hir.importEquals[import_];
            if ((it.flags & FLAGS_TYPE_ONLY) !== 0 && it.target.kind === ImportEqualsTargetKind.Entity)
              this.fail(node, node.start, "An import alias cannot use 'import type'");
          }
          break;
        }
      }
    }
  }

  isInHeadOfLoop(this: Pinned<Checks>, id: usize): boolean {
    return loopWithHead(this.file, id) !== null;
  }

  /** `checkForStatementDeclaration` */
  checkForStatementDeclaration(this: Pinned<Checks>, node: LintSpanSpan, left: StmtId, name: string): void {
    const hir = this.file.hir;
    if (left >= hir.stmts.length) return;
    const left2 = hir.stmts[left];
    const kind = left2.kind;
    if (kind.kind === HirStmtKindTag.Var) {
      const [from, to]: [usize, usize] = kind.value.range();
      const declarations: Lasting<VarDecl[]> = from <= to && to <= hir.varDecls.length ? subarray(hir.varDecls, from, to) : [];
      if (declarations.length !== 1) {
        const message: string = ["Only a single variable declaration is allowed in a '", name, "' statement."].join("");
        this.fail(node, left2.start, message);
        return;
      }
      const declaration = declarations[0];
      const at = declaration.pat;
      const start = at < hir.pats.length ? hir.pats[at].pos : left2.start;
      if (exprIdIsSome(declaration.init)) {
        const message: string = ["The variable declaration of a '", name, "' statement cannot have an initializer."].join("");
        this.fail(node, start, message);
        return;
      }
      if (typeNodeIdIsSome(declaration.ty)) {
        const message: string = ["The variable declaration of a '", name, "' statement cannot have a type annotation."].join("");
        this.fail(node, start, message);
        return;
      }
      return;
    }
    if (kind.kind === HirStmtKindTag.Expr) {
      const target = kind.value;
      const exprKind = target < hir.exprs.length ? hir.exprs[target].kind : null;
      const isPattern =
        exprKind !== null &&
        (exprKind.kind === HirExprKindTag.Object || exprKind.kind === HirExprKindTag.Array) &&
        !isParenthesized(this.file, target);
      if (!isPattern && !this.isValidAssignmentTarget(target)) {
        const message: string = ["The left-hand side of a '", name, "' statement must be a variable or a property access."].join("");
        this.fail(node, this.startOf(target), message);
      }
    }
  }

  /** `isValidAssignmentTarget` */
  isValidAssignmentTarget(this: Pinned<Checks>, id: ExprId): boolean {
    for (;;) {
      const exprKind = id < this.file.hir.exprs.length ? this.file.hir.exprs[id].kind : null;
      if (exprKind !== null && exprKind.kind === HirExprKindTag.Ident) return true;
      if (exprKind !== null && (exprKind.kind === HirExprKindTag.Dot || exprKind.kind === HirExprKindTag.Index)) {
        return exprKind.chain === Chain.No;
      }
      if (
        exprKind !== null &&
        (exprKind.kind === HirExprKindTag.As ||
          exprKind.kind === HirExprKindTag.Satisfies ||
          exprKind.kind === HirExprKindTag.Instantiation ||
          exprKind.kind === HirExprKindTag.AsConst ||
          exprKind.kind === HirExprKindTag.NonNull)
      ) {
        const expr =
          exprKind.kind === HirExprKindTag.As
            ? exprKind.expr
            : exprKind.kind === HirExprKindTag.Satisfies
              ? exprKind.expr
              : exprKind.kind === HirExprKindTag.Instantiation
                ? exprKind.expr
                : exprKind.kind === HirExprKindTag.AsConst
                  ? exprKind.value
                  : exprKind.kind === HirExprKindTag.NonNull
                    ? exprKind.value
                    : unreachable();
        id = expr;
      } else {
        return false;
      }
    }
  }

  variableDeclarations(this: Pinned<Checks>): void {
    const all = this.file.hir.varDecls;
    for (let i = 0; i < all.length; i++) {
      const raw = all[i];
      if ((raw.flags & FLAGS_DEFINITE) !== 0 || raw.kind === VarKind.Using || raw.kind === VarKind.AwaitUsing) this.variableDeclaration(i);
    }
  }

  /** `VariableDeclaration` */
  variableDeclaration(this: Pinned<Checks>, id: usize): void {
    const { hir, bound } = this.file;
    if (!(id < hir.varDecls.length && id < bound.varStmt.length)) return;
    const raw = hir.varDecls[id];
    const list = bound.varStmt[id];
    const at = raw.pat;
    if (!(at < hir.pats.length && list < hir.stmts.length)) return;
    const name = hir.pats[at];
    const statement = hir.stmts[list];
    const node = LintSpanSpan.new(name.pos, raw.loc.end);
    const isDefinite = (raw.flags & FLAGS_DEFINITE) !== 0;
    const isIdentifier = name.kind.kind === PatKindTag.Ident;
    if (isDefinite && exprIdIsSome(raw.init)) {
      const message = "Declarations with initializers cannot also have definite assignment assertions.";
      this.fail(node, node.start, message);
      return;
    }
    if (isDefinite && (!isIdentifier || typeNodeIdIsNone(raw.ty))) {
      const message = "Declarations with definite assignment assertions must also have type annotations.";
      this.fail(node, node.start, message);
      return;
    }
    // A `catch` parameter isn't in a declaration list.
    if (statement.kind.kind !== HirStmtKindTag.Var) return;
    const headOf = loopWithHead(this.file, list);
    const kind = varKindText(raw.kind);
    const rawKind = raw.kind;
    if (rawKind === VarKind.Using || rawKind === VarKind.AwaitUsing) {
      if (headOf !== null && headOf.kind === HirStmtKindTag.ForIn) {
        const message = "' declaration.";
        this.fail(node, statement.start, ["The left-hand side of a 'for...in' statement cannot be a '", kind, message].join(""));
        return;
      }
      if (!(headOf !== null && headOf.kind === HirStmtKindTag.ForOf)) {
        if (exprIdIsNone(raw.init)) {
          this.fail(node, node.start, ["'", kind, "' declarations must be initialized."].join(""));
          return;
        }
        if (!isIdentifier) {
          const message: string = ["'", kind, "' declarations may not have binding patterns."].join("");
          this.fail(node, node.start, message);
          return;
        }
      }
    }
    if (headOf !== null) return;
    const isDeclared = hasKeyword(this.modifiers(hir.stmtModifiers(list)), FLAGS_AMBIENT);
    const kind2 = raw.kind;
    const isAssignable = kind2 === VarKind.Let || kind2 === VarKind.Var;
    if (isDefinite && (isDeclared || !isAssignable)) {
      const message = "A definite assignment assertion '!' is not permitted in this context.";
      this.fail(node, node.start, message);
      return;
    }
    if (isDeclared && exprIdIsSome(raw.init) && (isAssignable || typeNodeIdIsSome(raw.ty))) {
      this.fail(node, node.start, "Initializers are not permitted in ambient contexts.");
    }
  }

  classes(this: Pinned<Checks>): void {
    const { hir, bound } = this.file;
    for (let i = 0; i < hir.classes.length; i++) {
      const raw = hir.classes[i];
      const hasCheck = !raw.modifiers.isEmpty() || atomIsNone(raw.name) || !raw.implements_.isEmpty();
      if (!hasCheck || i >= bound.classScope.length || !scopeIdIsSome(bound.classScope[i])) continue;
      if (i >= bound.classOwner.length) continue;
      const owner = bound.classOwner[i];
      const node = AstDeclClass.fromRaw(this.file, i >>> 0).span();
      const modifiers = this.modifiers(raw.modifiers);
      let kind: Kind;
      let parentKind: ParentKind;
      if (owner.kind === ClassOwnerKind.Stmt) {
        const statement = owner.value;
        kind = Kind.ClassDeclaration;
        parentKind = this.statementParentKind(statement);
      } else {
        kind = Kind.ClassExpression;
        parentKind = ParentKind.Other;
      }
      this.checkModifiers([kind, parentKind, node], modifiers, given => Decorated.Validly);
      const isDefaultExport = hasKeyword(modifiers, FLAGS_EXPORT) && hasKeyword(modifiers, FLAGS_DEFAULT);
      if (kind === Kind.ClassDeclaration && atomIsNone(raw.name) && !isDefaultExport)
        this.fail(node, node.start, "A class declaration without the 'default' modifier must have a name.");
      const message = "A class can only implement an identifier/qualified-name with optional type arguments.";
      this.heritage(node, raw.implements_, message);
    }
    for (const raw of hir.interfaces) {
      const at = raw.stmt;
      if (at >= hir.stmts.length) continue;
      const statement = hir.stmts[at];
      const node = LintSpanSpan.new(statement.start, statement.loc.end);
      const message = "Interface declaration can only extend an identifier/qualified name with optional type arguments.";
      this.heritage(node, raw.extends_, message);
      // The HIR has no trace of an `implements` without elements.
      const kind = StmtStmt.new(this.file, raw.stmt).kind();
      if (kind.kind === StmtStmtKindTag.Interface) {
        const afterHead = kind.value.bodySpan().start;
        if (isText(this.tokenAt(afterHead), "implements")) {
          const message = "Interface declaration cannot have 'implements' clause.";
          this.failInHeritage(node, afterHead, 0, message);
        }
      }
      // The elements of the clauses after the first `extends`. The parser has a diagnostic for a second
      // `extends`.
      const [from, to]: [usize, usize] = raw.otherHeritage.range();
      const others: Lasting<u32[]> = from <= to && to <= hir.ids.length ? subarray(hir.ids, from, to) : [];
      for (const element of others) {
        if (element >= hir.types.length) continue;
        const element2 = hir.types[element];
        const keyword = endOfTokenBefore(this.file, element2.pos);
        if (keyword <= this.file.hir.text.length && endsWithText(cut(this.file.hir.text, 0, keyword), "implements")) {
          this.failInHeritage(
            node,
            (keyword - ("implements".length >>> 0)) >>> 0,
            0,
            "Interface declaration cannot have 'implements' clause.",
          );
        }
      }
    }
  }

  /** The elements of a heritage clause have to be entity names. */
  heritage(this: Pinned<Checks>, node: LintSpanSpan, elements: IdList<TypeNodeId>, message: string): void {
    const hir = this.file.hir;
    const [from, to]: [usize, usize] = elements.range();
    const elements2: Lasting<u32[]> = from <= to && to <= hir.ids.length ? subarray(hir.ids, from, to) : [];
    for (const element of elements2) {
      if (element >= hir.types.length) continue;
      const element2 = hir.types[element];
      if (element2.kind.kind === TypeNodeKindTag.Heritage) this.failInHeritage(node, element2.pos, 1, message);
    }
  }

  /**
   * Records that a check of `node`'s heritage clauses fails at `at`. The clauses are checked in source order, after
   * everything else about the node. `rank` orders checks that fail at the same offset.
   */
  failInHeritage(this: Pinned<Checks>, node: LintSpanSpan, at: u32, rank: u32, message: string): void {
    "use inline";
    const step = saturatingAddU32(saturatingMulU32(Math.max(at - node.start, 0), 2), (1 + rank) >>> 0);
    this.failAtStep(node, step, at, message);
  }

  /**
   * Records that a check of `node`'s heritage clauses fails at `at`. The clauses are checked in source order, after
   * everything else about the node. `rank` orders checks that fail at the same offset.
   */
  failInHeritageBuf(this: Pinned<Checks>, node: LintSpanSpan, at: u32, rank: u32, message: Pinned<Buf>): void {
    "use inline";
    const step = saturatingAddU32(saturatingMulU32(Math.max(at - node.start, 0), 2), (1 + rank) >>> 0);
    this.failAtStepBuf(node, step, at, message);
  }

  members(this: Pinned<Checks>): void {
    const { hir, bound } = this.file;
    const all = hir.members;
    for (let i = 0; i < all.length; i++) {
      const raw = all[i];
      const flags = FLAGS_ABSTRACT | FLAGS_DEFINITE | FLAGS_STRING_NAME;
      if (raw.modifiers.isEmpty() && (raw.flags & flags) === 0 && exprIdIsNone(raw.init)) continue;
      const memberOwner = i < bound.memberOwner.length ? bound.memberOwner[i] : null;
      if (memberOwner === null || (memberOwner !== null && memberOwner.kind === MemberOwnerKind.None)) continue;
      const class_ = memberOwner !== null && memberOwner.kind === MemberOwnerKind.Class ? memberOwner.value : null;
      const node = LintSpanSpan.new(raw.start, raw.loc.end);
      const at = raw.func;
      const hasBody = at < hir.fns.length && hir.fns[at].body.kind !== FnBodyKind.None;
      const rawKind = raw.kind;
      const x = class_ !== null;
      let kind: Kind;
      switch (rawKind) {
        case MemberKind.Property:
          if (x) {
            kind = Kind.PropertyDeclaration;
            break;
          }
          if (!x) {
            kind = Kind.PropertySignature;
            break;
          }
          unreachable();
        case MemberKind.Method:
          if (x) {
            kind = Kind.MethodDeclaration;
            break;
          }
          if (!x) {
            kind = Kind.MethodSignature;
            break;
          }
          unreachable();
        case MemberKind.Getter:
        case MemberKind.Setter:
          kind = Kind.Accessor;
          break;
        case MemberKind.IndexSignature:
          kind = Kind.IndexSignature;
          break;
        case MemberKind.Constructor:
          kind = Kind.Other;
          break;
        default:
          // `ts.canHaveModifiers` is false for these.
          continue;
      }
      const kind2 = kind;
      const parentKind = class_ !== null ? ParentKind.Class : ParentKind.Other;
      const isAbstract = (raw.flags & FLAGS_ABSTRACT) !== 0;
      this.checkModifiers([kind2, parentKind, node], this.modifiers(raw.modifiers), checks => {
        switch (kind2) {
          case Kind.PropertyDeclaration: {
            const isDeclaration =
              class_ !== null &&
              isSomeAnd(
                class_ < checks.file.bound.classOwner.length ? checks.file.bound.classOwner[class_] : null,
                classOwner => classOwner.kind === ClassOwnerKind.Stmt,
              );
            if (isDeclaration || !isAbstract) return Decorated.Validly;
            return Decorated.Invalidly;
          }
          case Kind.MethodDeclaration:
            if (hasBody && class_ !== null) return Decorated.Validly;
            return Decorated.Overload;
          case Kind.Accessor:
            if (hasBody && class_ !== null) return Decorated.Validly;
            break;
        }
        return Decorated.Invalidly;
      });
      const file = this.file;
      const member = AstDeclMember.fromRaw(file, i >>> 0);
      switch (kind2) {
        case Kind.PropertyDeclaration: {
          const isDefinite = (raw.flags & FLAGS_DEFINITE) !== 0;
          if (isAbstract && exprIdIsSome(raw.init)) {
            this.fail(node, this.startOf(raw.init), "Abstract property cannot have an initializer.");
          } else if (isDefinite && isAbstract) {
            const message = "A definite assignment assertion '!' is not permitted in this context.";
            const key = member.key();
            this.fail(node, skipTrivia(this.file.hir.text, (key !== null ? key.span(file) : LintSpanSpan.empty(raw.namePos)).end), message);
          } else if (isDefinite && typeNodeIdIsNone(raw.ty)) {
            const message = "Declarations with definite assignment assertions must also have type annotations.";
            this.fail(node, node.start, message);
          } else if (isDefinite && exprIdIsSome(raw.init)) {
            const message = "Declarations with initializers cannot also have definite assignment assertions.";
            this.fail(node, node.start, message);
          } else {
            const holds =
              (raw.flags & FLAGS_STRING_NAME) !== 0 && (raw.flags & FLAGS_COMPUTED_NAME) === 0 && member.key()?.is("constructor") === true;
            if (holds) this.fail(node, raw.namePos, "Classes may not have a field named 'constructor'.");
          }
          continue;
        }
        case Kind.PropertySignature:
          if (exprIdIsSome(raw.init)) {
            this.fail(node, this.startOf(raw.init), "A property signature cannot have an initializer.");
            continue;
          }
          break;
        case Kind.Accessor:
          if (class_ !== null && isAbstract && hasBody) {
            this.fail(node, raw.namePos, "An abstract accessor cannot have an implementation.");
            continue;
          }
          break;
        case Kind.MethodDeclaration:
          if (isAbstract && hasBody) {
            // `declarationNameToString` includes the comments before the name.
            const from = endOfTokenBefore(this.file, raw.namePos);
            const key = member.key();
            const text = trimJsWhitespaceStart(
              slice(this.file, LintSpanSpan.new(from, (key !== null ? key.span(file) : LintSpanSpan.empty(raw.namePos)).end)),
            );
            const namePos = raw.namePos;
            const buf = pinned(new Buf());
            for (const item of [letters("Method '"), text, CANNOT_HAVE_AN] as const) buf.add(item);
            this.failBuf(node, namePos, buf);
            continue;
          }
          break;
      }
    }
  }

  parameters(this: Pinned<Checks>): void {
    const { hir, bound } = this.file;
    const all = hir.modifiersOfParams;
    for (let i = 0; i < all.length; i++) {
      const list = all[i];
      if (!(!list.isEmpty() && i < hir.params.length && i < bound.paramFn.length)) continue;
      const raw = hir.params[i];
      const func = bound.paramFn[i];
      if (func >= hir.fns.length) continue;
      const function_ = hir.fns[func];
      const node = Param.fromRaw(this.file, i >>> 0).span();
      const modifiers = this.modifiers(list);
      const hasBody = function_.body.kind !== FnBodyKind.None;
      const at = raw.pat;
      const patKind = at < hir.pats.length ? hir.pats[at].kind : null;
      const isPattern = patKind !== null && (patKind.kind === PatKindTag.Object || patKind.kind === PatKindTag.Array);
      // `checkParameter`
      const asProperty: string | null =
        function_.kind !== FnKind.Constructor || !hasBody
          ? "A parameter property is only allowed in a constructor implementation."
          : (raw.flags & FLAGS_REST) !== 0
            ? "A parameter property cannot be a rest parameter."
            : isPattern
              ? "A parameter property may not be declared using a binding pattern."
              : null;
      const decorated = (checks: Pinned<Checks>): Decorated => {
        const bound = checks.file.bound;
        const fnOwner = func < bound.fns.length ? bound.fns[func].owner : null;
        let isInClassDeclaration: boolean;
        if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Member) {
          const member = fnOwner.value;
          const memberOwner = member < bound.memberOwner.length ? bound.memberOwner[member] : null;
          if (memberOwner !== null && memberOwner.kind === MemberOwnerKind.Class) {
            const class_ = memberOwner.value;
            const classOwner = class_ < bound.classOwner.length ? bound.classOwner[class_] : null;
            if (classOwner !== null && classOwner.kind === ClassOwnerKind.Stmt) isInClassDeclaration = true;
            else isInClassDeclaration = false;
          } else {
            isInClassDeclaration = false;
          }
        } else {
          isInClassDeclaration = false;
        }
        const kind = function_.kind;
        const allowsDecorators = kind === FnKind.Constructor || kind === FnKind.Method || kind === FnKind.Setter;
        if (hasBody && allowsDecorators && isInClassDeclaration) return Decorated.Validly;
        return Decorated.Invalidly;
      };
      const propertyModifiers = ACCESSIBILITY | FLAGS_READONLY | FLAGS_OVERRIDE;
      this.checkModifiersWith(
        [Kind.Parameter, ParentKind.Other, node],
        modifiers,
        decorated,
        asProperty !== null ? [propertyModifiers, asProperty] : null,
      );
    }
  }

  typeParameters(this: Pinned<Checks>): void {
    const { hir, bound } = this.file;
    const all = hir.typeParams;
    for (let i = 0; i < all.length; i++) {
      const raw = all[i];
      if (raw.modifiers.isEmpty() || i >= bound.typeParamScope.length || !scopeIdIsSome(bound.typeParamScope[i])) continue;
      const parent = AstDeclTypeParam.fromRaw(this.file, i >>> 0).parent();
      let parentKind: ParentKind;
      if (parent.kind === NodeKind.Class) {
        parentKind = ParentKind.Class;
      } else {
        done2: {
          if (parent.kind === NodeKind.Stmt) {
            const raw = parent.value.tryRaw();
            const stmtKind = raw !== null ? raw.kind : null;
            if (stmtKind !== null && (stmtKind.kind === HirStmtKindTag.Interface || stmtKind.kind === HirStmtKindTag.TypeAlias)) {
              parentKind = ParentKind.InterfaceOrTypeAlias;
              break done2;
            }
          }
          parentKind = ParentKind.Other;
        }
      }
      const node = LintSpanSpan.new(raw.start, raw.end);
      this.checkModifiers([Kind.TypeParameter, parentKind, node], this.modifiers(raw.modifiers), given => Decorated.Invalidly);
    }
  }

  /** Reports `<>` at `open`, a position where a type parameter list can start. */
  emptyTypeParametersAt(this: Pinned<Checks>, open: u32): void {
    const text = this.file.hir.text;
    if (this.byte(open) === ch("<") && this.byte(skipTrivia(text, (open + 1) >>> 0)) === ch(">")) {
      this.failForEmptyList(When.TypeParameters, open);
    }
  }

  /**
   * `convertTypeParameters`. The HIR doesn't distinguish an empty list from a missing one, so this looks at the
   * text. For a class the parser has a diagnostic.
   */
  functions(this: Pinned<Checks>): void {
    const { hir, bound } = this.file;
    const text = this.file.hir.text;
    const all = hir.fns;
    for (let i = 0; i < all.length; i++) {
      const raw = all[i];
      const kind = raw.kind;
      const hasList = !(kind === FnKind.Arrow || kind === FnKind.StaticBlock || kind === FnKind.IndexSignature);
      if (!hasList || !raw.typeParams.isEmpty() || raw.anchor === 0) continue;
      // Fast path: the byte before the `(` must be a `>`, or whitespace or a comment that could follow one.
      const at = raw.anchor - 1;
      if (!(
        at < text.length &&
        (text[at] === 62 || text[at] === 32 || text[at] === 9 || text[at] === 10 || text[at] === 13 || text[at] === 47)
      ))
        continue;
      if ((raw.flags & FLAGS_REPARSED) !== 0 || i >= bound.fns.length || bound.fns[i].owner.kind === FnOwnerKind.None) continue;
      const close = endOfTokenBefore(this.file, raw.anchor);
      if (close < 2 || this.byte((close - 1) >>> 0) !== ch(">")) continue;
      const open = endOfTokenBefore(this.file, (close - 1) >>> 0);
      if (open > 0 && this.byte((open - 1) >>> 0) === ch("<")) this.failForEmptyList(When.TypeParameters, (open - 1) >>> 0);
    }
    const file = this.file;
    for (const raw of hir.interfaces) {
      if (!raw.typeParams.isEmpty()) continue;
      const at = raw.namePos;
      this.emptyTypeParametersAt(
        skipTrivia(text, (at + (tokenLen(at <= file.hir.text.length ? cut(file.hir.text, at) : NOTHING) >>> 0)) >>> 0),
      );
    }
    for (const raw of hir.aliases) {
      if (!(raw.typeParams.isEmpty() && (raw.flags & FLAGS_REPARSED) === 0)) continue;
      const at = raw.namePos;
      this.emptyTypeParametersAt(
        skipTrivia(text, (at + (tokenLen(at <= file.hir.text.length ? cut(file.hir.text, at) : NOTHING) >>> 0)) >>> 0),
      );
    }
  }

  properties(this: Pinned<Checks>): void {
    const { hir, bound } = this.file;
    const all = hir.modifiersOfProps;
    for (const [id, list] of all) {
      const raw = id < hir.props.length ? hir.props[id] : null;
      const prop = AstDeclProp.new(this.file, id);
      if (raw === null) continue;
      if (!prop.isInTree()) continue;
      const rawKind = raw.kind;
      const kind =
        rawKind === PropKind.Method
          ? Kind.MethodDeclaration
          : rawKind === PropKind.Getter || rawKind === PropKind.Setter
            ? Kind.Accessor
            : Kind.PropertyAssignment;
      this.checkModifiers([kind, ParentKind.ObjectLiteral, prop.span()], this.modifiers(list), given => Decorated.Invalidly);
    }
    const props = hir.props;
    for (let i = 0; i < props.length; i++) {
      const raw = props[i];
      const kind = raw.kind;
      const isMethod = kind === PropKind.Method || kind === PropKind.Getter || kind === PropKind.Setter;
      if (!isMethod && raw.postfixToken === 0) continue;
      const prop = AstDeclProp.fromRaw(this.file, i >>> 0);
      if (isMethod) {
        const at = raw.value;
        const exprKind = at < hir.exprs.length ? hir.exprs[at].kind : null;
        const hasBody =
          !(exprKind !== null && exprKind.kind === HirExprKindTag.Fn) ||
          exprKind.value >= hir.fns.length ||
          hir.fns[exprKind.value].body.kind !== FnBodyKind.None;
        if (!(i < bound.propOwner.length && !hasBody && prop.isInTree())) continue;
        const object = bound.propOwner[i];
        // This is a check of the `ObjectLiteralExpression`, which is skipped if it's converted as a pattern.
        const object2 = AstExprExpr.new(this.file, object);
        if (!object2.isAssignmentTarget()) this.failAtStep(object2.span(), i >>> 0, Math.max(prop.span().end - 1, 0), "'{' expected.");
        continue;
      }
      if (!prop.isInTree()) continue;
      const rawKind = raw.kind;
      let of: string;
      if (rawKind === PropKind.Init) of = "A property assignment";
      else if (rawKind === PropKind.Shorthand) of = "A shorthand property assignment";
      else continue;
      const token = this.byte(raw.postfixToken) === ch("?") ? " cannot have a question token." : " cannot have an exclamation token.";
      this.fail(prop.span(), raw.postfixToken, [of, token].join(""));
    }
  }

  expressions(this: Pinned<Checks>): void {
    const file = this.file;
    if (!this.forPrettier) {
      for (const kind of EXPRESSIONS_TABLE) {
        for (const item of file.exprsOf(kind)) {
          const it = groupedExpr(file, item);
          this.expression(it);
        }
      }
      return;
    }
    // Nothing else in `bun fmt` needs the index of expressions by kind, so don't build it. It also doesn't matter
    // which error comes first.
    const all = file.hir.exprs;
    for (let i = 0; i < all.length; i++) {
      const raw = all[i];
      const kind = raw.kind;
      const isChecked =
        kind.kind === HirExprKindTag.TaggedTemplate ||
        kind.kind === HirExprKindTag.PrivateIdentifier ||
        kind.kind === HirExprKindTag.Unary ||
        kind.kind === HirExprKindTag.ImportCall;
      if (isChecked && exprInTree(file, i) !== null) this.expression(AstExprExpr.fromRaw(file, i >>> 0));
    }
  }

  expression(this: Pinned<Checks>, it: AstExprExpr): void {
    const file = this.file;
    const raw = it.tryRaw();
    const exprKind = raw !== null ? raw.kind : null;
    if (exprKind !== null && exprKind.kind === HirExprKindTag.TaggedTemplate) {
      const kind = it.kind();
      if (kind.kind !== ExprExprKindTag.TaggedTemplate) return;
      const call = kind.value;
      const tag = call.callee();
      // `node.tag.flags & ts.NodeFlags.OptionalChain`
      const tag2 = tag.tag();
      const isChain = (tag2 === ExprTag.Dot || tag2 === ExprTag.Index || tag2 === ExprTag.Call) && tag.chain() !== Chain.No;
      if (isChain && !tag.isParenthesized()) {
        const message = "Tagged template expressions are not permitted in an optional chain.";
        this.fail(it.span(), it.span().start, message);
        return;
      }
      return;
    }
    if (exprKind !== null && exprKind.kind === HirExprKindTag.PrivateIdentifier) {
      const parent2 = it.parent();
      if (parent2.kind !== NodeKind.Expr) return;
      const parent = parent2.value;
      const raw = parent.tryRaw();
      const exprKind2 = raw !== null ? raw.kind : null;
      let isIn: boolean;
      let left: u32;
      let right: u32;
      if (exprKind2 !== null && exprKind2.kind === HirExprKindTag.Binary) {
        const { op, left: left2, right: right2 } = exprKind2;
        isIn = op === BinOp.In;
        left = left2;
        right = right2;
      } else if (exprKind2 !== null && exprKind2.kind === HirExprKindTag.Assign) {
        const { target, value } = exprKind2;
        isIn = false;
        left = target;
        right = value;
      } else {
        return;
      }
      if (left === it.id && !isIn) {
        const message = "Private identifiers cannot appear on the right-hand-side of an 'in' expression.";
        this.fail(parent.span(), it.span().start, message);
        return;
      }
      if (right === it.id) {
        let holds = isIn;
        if (!holds) {
          const exprKind = left < file.hir.exprs.length ? file.hir.exprs[left].kind : null;
          holds = !(exprKind !== null && exprKind.kind === HirExprKindTag.PrivateIdentifier);
        }
        if (holds) {
          const message = "Private identifiers are only allowed on the left-hand-side of an 'in' expression.";
          this.fail(parent.span(), it.span().start, message);
          return;
        }
      }
      return;
    }
    if (exprKind !== null && exprKind.kind === HirExprKindTag.Unary) {
      const { op, operand } = exprKind;
      const isUpdate = op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec;
      if (isUpdate && !this.isValidAssignmentTarget(operand)) {
        this.fail(it.span(), this.startOf(operand), "Invalid left-hand side expression in unary operation");
        return;
      }
      return;
    }
    if (exprKind !== null && exprKind.kind === HirExprKindTag.ImportCall) {
      const args = exprKind.args;
      // `import.source()` parses because `bun fmt` parses every file in the Babel dialect, which allows it.
      if (this.forPrettier && it.importCallPhase() !== null) {
        const dot = skipTrivia(file.hir.text, (it.span().start + ("import".length >>> 0)) >>> 0);
        // The parser only accepts `defer` or `source` here. The first letter can be `\u0073` or `\u{73}`.
        const from = skipTrivia(file.hir.text, (dot + 1) >>> 0);
        let isSource: boolean;
        if (from <= file.hir.text.length && file.hir.text.length - from >= 1 && file.hir.text[from] === ch("s")) {
          isSource = true;
        } else if (
          from <= file.hir.text.length &&
          file.hir.text.length - from >= 2 &&
          file.hir.text[from] === ch("\\") &&
          file.hir.text[from + 1] === ch("u")
        ) {
          const digits = cut(file.hir.text, from + 2);
          const digits2: Bytes = stripPrefix(digits, "{") ?? digits;
          let count = 0;
          for (const item of digits2) {
            if (item !== ch("0")) break;
            count++;
          }
          isSource = startsWithText(cut(digits2, count), "73");
        } else {
          isSource = false;
        }
        if (isSource) this.fail(it.span(), it.span().start, NO_SOURCE);
      }
      const [from, to]: [usize, usize] = args.range();
      const args2: Lasting<u32[]> = from <= to && to <= file.hir.ids.length ? subarray(file.hir.ids, from, to) : [];
      let hasNone: boolean = false;
      if (args2.length === 1) {
        const only = args2[0];
        const exprKind: HirExprKind | null = only < file.hir.exprs.length ? file.hir.exprs[only].kind : null;
        if (exprKind !== null && exprKind.kind === HirExprKindTag.Missing) hasNone = true;
      }
      const isDeferred = file.hir.deferredImportCalls.some(x => args2.length > 0 && args2[0] === x[0]);
      if ((hasNone || args2.length > 2) && !isDeferred) {
        const at = 2 < args2.length ? this.startOf(args2[2]) : it.span().start;
        this.fail(it.span(), at, "Dynamic import requires exactly one or two arguments.");
      }
    }
  }

  rareNodes(this: Pinned<Checks>): void {
    const hir = this.file.hir;
    for (const raw of hir.enumMembers) {
      const node = LintSpanSpan.new(raw.pos, raw.loc.end);
      const isComputed =
        exprIdIsSome(raw.computedName) || raw.nameKind === NameKind.ComputedString || raw.nameKind === NameKind.ComputedNumber;
      if (isComputed) {
        this.fail(node, raw.pos, "Computed property names are not allowed in enums.");
      } else if ((raw.nameKind as NameKind) === NameKind.NumericLiteral || isAsciiDigit(this.byte(raw.pos))) {
        this.fail(node, raw.pos, "An enum member cannot have a numeric name.");
      }
    }
    const mapped = hir.mapped;
    for (let i = 0; i < mapped.length; i++) {
      const raw = mapped[i];
      const [from, to]: [usize, usize] = raw.members.range();
      const member = from <= to && to <= hir.members.length ? (to - from > 0 ? hir.members[from] : null) : null;
      if (member === null) continue;
      const types = hir.types;
      let found: TypeNode | null = null;
      for (const type2 of types) {
        const kind = type2.kind;
        if (kind.kind === TypeNodeKindTag.Mapped && kind.value === i) {
          found = type2;
          break;
        }
      }
      const node = found !== null ? LintSpanSpan.new(found.pos, found.end) : LintSpanSpan.empty(member.start);
      this.fail(node, member.start, "A mapped type may not declare properties or methods.");
    }
    for (const raw of hir.imports) {
      const at = raw.stmt;
      if (at >= hir.stmts.length) continue;
      const statement = hir.stmts[at];
      const hasBindings = atomIsSome(raw.namespace) || raw.hasNamedImports;
      let message: string;
      if (raw.typeOnly && atomIsSome(raw.default_) && hasBindings) {
        message = "A type-only import can specify a default import or named bindings, but not both.";
      } else if (raw.isDeferred && raw.hasNamedImports) {
        message = "Named imports are not allowed in a deferred import.";
      } else if (raw.isDeferred && atomIsSome(raw.default_)) {
        message = "Default imports are not allowed in a deferred import.";
      } else {
        continue;
      }
      this.fail(LintSpanSpan.new(statement.start, statement.loc.end), raw.clauseStart, message);
    }
    for (const raw of hir.exportSpecs) {
      const at = raw.export_;
      const hasSource = at >= hir.exports.length || atomIsSome(hir.exports[at].spec);
      if (!hasSource && this.isStringLiteral(raw.localPos)) {
        const message = "A string literal cannot be used as a local exported binding without `from`.";
        this.fail(LintSpanSpan.new(raw.start, raw.end), raw.localPos, message);
      }
    }
    if (hir.importAttributes.length !== 0 && !this.forPrettier) this.importAttributes();
  }

  /** `ImportAttribute`. An import type's attributes aren't converted to `ImportAttribute` nodes. */
  importAttributes(this: Pinned<Checks>): void {
    const file = this.file;
    const all = file.hir.stmts;
    for (let i = 0; i < all.length; i++) {
      const raw = all[i];
      const kind = raw.kind;
      if (!(kind.kind === HirStmtKindTag.Import || kind.kind === HirStmtKindTag.ExportNamed || kind.kind === HirStmtKindTag.ExportStar))
        continue;
      const attributes = StmtStmt.fromRaw(file, i >>> 0).importAttributes();
      if (attributes === null) continue;
      for (const entry of attributes.entries().each(AstDeclProp)) {
        const value = entry.value();
        if (value === null) continue;
        const start = value.outerSpan().start;
        if (!this.isStringLiteral(start)) this.fail(value.outerSpan(), start, "String literal expected.");
      }
    }
  }

  /** The class or interface whose head contains `at`, and true if it's an interface. */
  declarationWithHead(this: Pinned<Checks>, at: u32): [LintSpanSpan, boolean] | null {
    const hir = this.file.hir;
    const end = this.file.hir.classes.length;
    const all = hir.interfaces;
    let best: [LintSpanSpan, u32, boolean] | null = null;
    let top: u32 | null = null;
    for (let i = 0; i < end; i++) {
      const fromRaw = AstDeclClass.fromRaw(this.file, i >>> 0);
      if (!fromRaw.isInTree()) continue;
      const f = (it: AstDeclClass): [LintSpanSpan, u32, boolean] | null => {
        const span = it.span();
        const raw = it.tryRaw();
        if (raw === null) return null;
        const members = raw.members;
        const end = it.span().end;
        const [from, to]: [usize, usize] = members.range();
        const member = from <= to && to <= hir.members.length ? (to - from > 0 ? hir.members[from] : null) : null;
        return [span, member !== null ? member.start : end, false];
      };
      const span = f(fromRaw);
      if (span === null) continue;
      if (!(span[0].start <= at && at <= span[1])) continue;
      const key = span[0].start;
      if (top === null || orderOf(key, top) >= 0) {
        best = span;
        top = key;
      }
    }
    for (const item of all) {
      const f = (raw: Interface): [LintSpanSpan, u32, boolean] | null => {
        const at = raw.stmt;
        if (at >= hir.stmts.length) return null;
        const statement = hir.stmts[at];
        const members = raw.members;
        const end = statement.loc.end;
        const [from, to]: [usize, usize] = members.range();
        const member = from <= to && to <= hir.members.length ? (to - from > 0 ? hir.members[from] : null) : null;
        return [LintSpanSpan.new(statement.start, statement.loc.end), member !== null ? member.start : end, true];
      };
      const span = f(item);
      if (span === null) continue;
      if (!(span[0].start <= at && at <= span[1])) continue;
      const key = span[0].start;
      if (top === null || orderOf(key, top) >= 0) {
        best = span;
        top = key;
      }
    }
    return best !== null ? [best[0], best[2]] : null;
  }

  /** The start of the `import` of the meta property whose name starts at `name`. */
  importBefore(this: Pinned<Checks>, name: u32): u32 | null {
    const dot = endOfTokenBefore(this.file, name);
    if (dot < 1) return null;
    const keyword = endOfTokenBefore(this.file, dot - 1);
    let isImport2 = this.byte((dot - 1) >>> 0) === ch(".");
    if (isImport2) {
      if (keyword > this.file.hir.text.length) return null;
      isImport2 = endsWithText(cut(this.file.hir.text, 0, keyword), "import");
    }
    return isImport2 ? (keyword - ("import".length >>> 0)) >>> 0 : null;
  }

  diagnostics(this: Pinned<Checks>): void {
    "use inline";
    for (const diagnostic of this.file.hir.diagnostics) this.diagnostic(diagnostic);
  }

  diagnostic(this: Pinned<Checks>, it: Pinned<Diagnostic>): void {
    const at = it.start;
    const inHeritage = (checks: Pinned<Checks>, at: u32, rank: u32, message: string): void => {
      const declarationWithHead = checks.declarationWithHead(at);
      if (declarationWithHead === null) return;
      const node = declarationWithHead[0];
      // typescript-estree checks for an empty clause first, but the parser reports only one error per clause.
      const keyword = checks.tokenAt(at);
      const isClause = isText(keyword, "extends") || isText(keyword, "implements");
      if (isClause && checks.byte(skipTrivia(checks.file.hir.text, (at + (keyword.length >>> 0)) >>> 0)) === ch("{")) {
        checks.failInHeritageBuf(node, at, 0, concat(letters("'"), keyword, letters("' list cannot be empty.")));
        return;
      }
      checks.failInHeritage(node, at, rank, message);
    };
    switch (it.code) {
      case 1098:
        this.failForEmptyList(When.TypeParameters, at);
        return;
      case 1099:
        this.failForEmptyList(When.TypeArguments, at);
        return;
      case 1097: {
        // Reported at the end of the keyword.
        const keyword = it.args.length > 0 ? it.args[0] : NOTHING;
        const end: u32 =
          at <= this.file.hir.text.length && endsWith(cut(this.file.hir.text, 0, at), keyword) ? at : endOfTokenBefore(this.file, at);
        const start = Math.max(end - (keyword.length >>> 0), 0);
        const declarationWithHead = this.declarationWithHead(start);
        if (declarationWithHead === null) return;
        const [node, isInterface] = declarationWithHead;
        if (isInterface && isText(keyword, "implements")) {
          this.failInHeritage(node, start, 0, "Interface declaration cannot have 'implements' clause.");
          return;
        }
        this.failInHeritageBuf(node, start, 0, concat(letters("'"), keyword, letters("' list cannot be empty.")));
        return;
      }
      case 1172:
        inHeritage(this, at, 1, "'extends' clause already seen.");
        return;
      case 1173:
        inHeritage(this, at, 1, "'extends' clause must precede 'implements' clause.");
        return;
      case 1174:
        inHeritage(this, at, 1, "Classes can only extend a single class.");
        return;
      case 1175:
        inHeritage(this, at, 1, "'implements' clause already seen.");
        return;
      case 2499: {
        // `a?.b` as an element of a clause.
        const message = "Interface declaration can only extend an identifier/qualified name with optional type arguments.";
        inHeritage(this, at, 1, message);
        return;
      }
      case 2500: {
        const message = "A class can only implement an identifier/qualified-name with optional type arguments.";
        inHeritage(this, at, 1, message);
        return;
      }
      case 1141: {
        // A module specifier that isn't a string.
        const isRequire = this.file.hir.importEquals.some(x => {
          const at2 = x.expression;
          return at2 < this.file.hir.exprs.length && this.file.hir.exprs[at2].pos === at;
        });
        const message = isRequire ? "String literal expected." : "Module specifier must be a string literal.";
        this.fail(LintSpanSpan.empty(at), at, message);
        return;
      }
      case 17012:
      case 18061: {
        // `import.a`
        const start = this.importBefore(at);
        if (start === null) return;
        // The name with escapes decoded: `import.\u0061`
        const name = it.args.length > 0 ? it.args[0] : this.tokenAt(at);
        const message = pinned(concat(letters("'"), name, letters("' is not a valid meta-property for keyword 'import'.")));
        this.failBuf(LintSpanSpan.new(start, at), start, message);
        return;
      }
      case 1005:
        if (it.args.length > 0 && isText(it.args[0], "(")) {
          // `import.defer` that isn't called, so the `(` is missing.
          const end = endOfTokenBefore(this.file, at);
          // Only in the Babel dialect.
          const y = "source".length >>> 0;
          if (end >= y) {
            const name = end - y;
            if (isText(slice(this.file, LintSpanSpan.new(name, end)), "source")) {
              const start = this.importBefore(name);
              if (start !== null) this.fail(LintSpanSpan.new(start, end), start, NO_SOURCE);
            }
          }
          const y2 = "defer".length >>> 0;
          if (end < y2) return;
          const name = end - y2;
          if (isText(slice(this.file, LintSpanSpan.new(name, end)), "defer")) {
            const start = this.importBefore(name);
            if (start !== null) {
              // `node.parent.kind !== SyntaxKind.CallExpression`, which is also false for an argument of a call.
              const all = this.file.exprsOf(ExprTag.Dot);
              let found: AstExprExpr | null = null;
              for (const item of all) {
                const it = groupedExpr(this.file, item);
                if (it.span().start === start && !it.isParenthesized()) {
                  found = it;
                  break;
                }
              }
              let isInCall: boolean;
              if (found !== null) {
                const parent = found.parent();
                isInCall = parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Call;
              } else {
                isInCall = false;
              }
              const message = isInCall
                ? "'defer' is not a valid meta-property for keyword 'import'."
                : "'import.defer' is only valid when called. Use 'import.defer()' instead.";
              this.fail(LintSpanSpan.new(start, end), start, message);
              return;
            }
          }
          return;
        }
        break;
    }
  }
}

const NO_SOURCE: string = "'source' is not a valid meta-property for keyword 'import'.";

/** `forPrettier` selects the version bundled with Prettier 3.9, which doesn't check the values of import attributes. */
export function firstError(file: File, forPrettier: boolean): Pinned<SyntaxError> | null {
  const checks = pinned(new Checks(file, forPrettier, /* candidates */ new Vec<Candidate>(), /* errors */ new Records<SyntaxError>()));
  checks.statements();
  checks.variableDeclarations();
  checks.classes();
  checks.members();
  checks.parameters();
  checks.typeParameters();
  checks.functions();
  checks.properties();
  checks.expressions();
  checks.rareNodes();
  checks.diagnostics();
  const first2 = checks.errors.length === 0 || checks.errors.length === 1 ? 0 : (orderFirst(file, checks.candidates.all()) ?? 0);
  return first2 < checks.errors.length ? checks.errors.swapRemove(first2) : null;
}
