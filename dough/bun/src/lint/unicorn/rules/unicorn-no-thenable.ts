"use on demand";
"use among threads";
import { type ExportSpec, type Key, KeyKindTag, type Member, Modifier, type Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import {
  type Declaration,
  declarationIsCatchParameter,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  variables,
} from "../../semantic/index.ts";
import { findName, mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, FLAGS_ACCESSOR, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const DEFINE_PROPERTY_OR_FROM_ENTRIES_BITS: Lasting<u32[]> = bitsOfNames(["defineProperty", "fromEntries"]);

/** Disallow defining a `then` property. */
export class NoThenable implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-thenable", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return NO_THENABLE_ON;
  }

  static new(given: Lasting<Json[]>): NoThenable {
    return new NoThenable();
  }

  narrow(file: File): On {
    if (DEFINE_PROPERTY_OR_FROM_ENTRIES_BITS.some(x => mentionsBit(file, x))) return NO_THENABLE_ON.copy();
    return On.new().props().getMembers().withStmts([StmtTag.Var, StmtTag.Fn, StmtTag.Class]).exportSpecs().withExprs([ExprTag.Assign]);
  }

  start(file: File): Pinned<State> | null {
    "use inline";
    const then = findName(file, "then");
    if (then === null) return null;
    return new State(then, null);
  }

  onProp(prop: Prop, cx: Pinned<Cx<NoThenable, Pinned<State>>>): void {
    if (prop.kind() !== PropKind.Spread && !prop.isJsxAttribute()) {
      const span = containsThen(prop.key(), cx.state, cx.base.file);
      if (span !== null) {
        const parent = prop.parent();
        if (parent.kind === NodeKind.Expr && !parent.value.isAssignmentTarget()) cx.report(span, OBJECT).drop();
      }
    }
  }

  onMember(member: Member, cx: Pinned<Cx<NoThenable, Pinned<State>>>): void {
    if (!member.isSignature()) {
      const span = containsThen(member.key(), cx.state, cx.base.file);
      if (span !== null && (member.flags() & FLAGS_ACCESSOR) === 0) cx.report(span, CLASS).drop();
    }
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoThenable, Pinned<State>>>): void {
    if (stmt.modifiers().isEmpty(Modifier) || !stmt.isExported() || stmt.isDefaultExport()) return;
    const then = cx.state.then;
    const kind = stmt.kind();
    let name: Ident | null;
    switch (kind.kind) {
      case StmtKindTag.Var: {
        const declarations = kind.value;
        for (const declaration of declarations.each(VarDecl)) {
          declaration.pat().forEachBinding(pat => {
            if (pat.asIdent()?.eq2(then) === true) {
              cx.report(pat, EXPORT).drop();
              return;
            }
          });
        }
        name = null;
        break;
      }
      case StmtKindTag.Fn:
        name = kind.value.getName();
        break;
      case StmtKindTag.Class:
        name = kind.value.getName();
        break;
      default:
        name = null;
    }
    if (name !== null && name.name.eq2(then)) cx.report(name, EXPORT).drop();
  }

  onExportSpec(spec: ExportSpec, cx: Pinned<Cx<NoThenable, Pinned<State>>>): void {
    if (spec.exported().name.eq2(cx.state.then)) cx.report(spec.exported(), EXPORT).drop();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoThenable, Pinned<State>>>): void {
    const tag = e.tag();
    if (tag === ExprTag.Call) {
      const call = e.asCall();
      if (call !== null) {
        checkCallExpression(call, cx);
        return;
      }
      return;
    }
    if (tag === ExprTag.Assign) {
      const target = e.left();
      if (target === null) return;
      const name = target.memberName();
      let span: Span | null;
      if (name !== null) {
        span = name.name.eq2(cx.state.then) ? target.span() : null;
      } else {
        const index = target.index();
        span = index !== null ? checkExpression(index, cx.state) : null;
      }
      // A default value in a pattern isn't an assignment.
      if (span !== null && !e.isAssignmentTarget()) cx.report(span, CLASS).drop();
    }
  }
}

const OBJECT: Message = Message.new("", "Do not add `then` to an object.");
const EXPORT: Message = Message.new("", "Do not export `then`.");
const CLASS: Message = Message.new("", "Do not add `then` to a class.");

export class State implements Value {
  constructor(
    /** The name `then`. */
    readonly then: Name,
    /** True if the file has the string `"then"`, which could initialize a variable. */
    public hasString: boolean | null,
  ) {}

  moved(): State {
    return new State(this.then, this.hasString);
  }
}

const NO_THENABLE_ON: Pinned<On> = On.new()
  .withExprs([ExprTag.Assign])
  .methodCalls(["defineProperty", "fromEntries"])
  .withStmts([StmtTag.Var, StmtTag.Fn, StmtTag.Class])
  .getMembers()
  .props()
  .exportSpecs();

function checkCallExpression(call: Call, cx: Pinned<Cx<NoThenable, Pinned<State>>>): void {
  const callee = call.callee();
  const args = call.args();
  if (call.isOptional() || callee.isOptional() || callee.isParenthesized()) return;
  const method = staticPropertyName(callee);
  const calleeObject = callee.object();
  const object = calleeObject !== null ? getInnerExpression(calleeObject).asIdent() : null;
  const first = args.first(Expr);
  if (!(method !== null && object !== null && first !== null)) return;
  if (method.is("defineProperty") && object.isAny(["Reflect", "Object"])) {
    if (args.getLen(Expr) >= 3 && first.tag() !== ExprTag.Spread) {
      const expr = args.get(1, Expr);
      const span = expr !== null ? checkExpression(expr, cx.state) : null;
      if (span !== null) {
        cx.report(span, OBJECT).drop();
        return;
      }
    }
    return;
  }
  if (method.is("fromEntries") && object.is("Object") && args.getLen(Expr) === 1 && !first.isParenthesized()) {
    const kind = first.kind();
    if (kind.kind === ExprKindTag.Array) {
      const entries = kind.value;
      for (const entry of entries.each(Expr)) {
        if (entry.isParenthesized()) continue;
        const kind = entry.kind();
        if (kind.kind === ExprKindTag.Array) {
          const entry = kind.value;
          const expr = entry.first(Expr);
          const span = expr !== null ? checkExpression(expr, cx.state) : null;
          if (span !== null) cx.report(span, OBJECT).drop();
        }
      }
    }
  }
}

/** Returns the span of the string `then` if `e` is that string or a variable initialized with it. */
function checkExpression(e: Expr, state: Pinned<State>): Span | null {
  if (e.isParenthesized()) return null;
  const then = state.then;
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.String:
      return kind.value.eq2(then) ? e.span() : null;
    case ExprKindTag.Template: {
      const template = kind.value;
      const templateStatic = template.asStatic();
      if (templateStatic === null) return null;
      return templateStatic.eq2(then) ? e.span() : null;
    }
    case ExprKindTag.Ident: {
      state.hasString ??= e.file.exprsOf(ExprTag.String).some(x => {
        const string2 = groupedExpr(e.file, x).asString();
        return string2 !== null && string2.eq2(then);
      });
      if (!state.hasString) return null;
      const symbol2 = e.symbol();
      if (symbol2 === null) return null;
      const file = symbol2.file;
      const variable = symbol2.variable();
      const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const symbol3 = e.symbol();
      if (symbol3 === null) return null;
      const file2 = symbol3.file;
      const variable2 = symbol3.variable();
      const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
      let declaration: Declaration | null = null;
      for (const decl of decls) {
        declaration = newDeclaration(file2, decl);
        break;
      }
      if (!(declaration !== null && !declarationIsCatchParameter(declaration))) return null;
      const declarationNode = lintSemanticDeclarationNode(declaration);
      if (declarationNode === null) return null;
      if (declarationNode.kind !== NodeKind.VarDecl) return null;
      const declarator = declarationNode.value;
      const init = declarator.init();
      if (!(init !== null && !init.isParenthesized())) return null;
      const initString = init.asString();
      if (initString === null) return null;
      return initString.eq2(then) ? init.span() : null;
    }
    default:
      return null;
  }
}

function containsThen(key: Key | null, state: Pinned<State>, file: File): Span | null {
  if (key === null) return null;
  const then = state.then;
  const kind = key.kind;
  let name: Name;
  switch (kind.kind) {
    case KeyKindTag.Ident:
      name = kind.value;
      break;
    case KeyKindTag.String:
      name = kind.value;
      break;
    case KeyKindTag.ComputedString: {
      const name = kind.value;
      return name.eq2(then) ? key.innerSpan(file) : null;
    }
    case KeyKindTag.Computed:
      return checkExpression(kind.value, state);
    default:
      return null;
  }
  return name.eq2(then) ? key.span(file) : null;
}
