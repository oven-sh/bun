"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { OfAstNodeNodeAndNameNameAndBoolean } from "../../../common/manuals.ts";
import type { Func } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsStmt } from "../../ast/node.ts";
import { Stmt, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectObject, objectStr, optionsObject, optionsStr } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { IdSet } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag, FLAGS_DEFAULT, FLAGS_EXPORT, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce the consistent use of either `function` declarations or expressions assigned to variables. */
export class FuncStyle implements Value {
  constructor(
    readonly enforceDeclarations: boolean,
    readonly allowArrowFunctions: boolean,
    readonly allowTypeAnnotation: boolean,
    /** `overrides.namedExports` */
    readonly namedExports: Style | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("func-style", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Fn]).withExprs([ExprTag.Fn, ExprTag.This, ExprTag.Super]).finish();
  }

  checkExpression(e: Expr, cx: Pinned<Cx<FuncStyle, Pinned<State>>>): void {
    const func = e.asFn();
    if (func === null) return;
    if (func.isArrow() && this.allowArrowFunctions) return;
    const parent = e.parent();
    if (parent.kind !== NodeKind.VarDecl) return;
    const declarator = parent.value;
    // For oxlint, parentheses are a node between the two.
    if (cx.base.file.language.isOxlint && e.isParenthesized()) return;
    const style = this.namedExports;
    const expectsDeclaration =
      style !== null && (declarator.flags() & FLAGS_EXPORT) !== 0 ? style === Style.Declaration : this.enforceDeclarations;
    if (!expectsDeclaration || (this.allowTypeAnnotation && declarator.ty() !== null)) return;
    if (func.isArrow()) {
      cx.state.candidates.push([func, declarator]);
      return;
    }
    cx.report(declarator, DECLARATION).drop();
  }

  checkThisOrSuper(e: Expr, cx: Pinned<Cx<FuncStyle, Pinned<State>>>): void {
    // ESLint doesn't treat a static block or a property initializer as a function.
    const function_ = cx.state.functions.find({ kind: NodeKind.Expr, value: e }, (given, ancestor) => {
      if (ancestor.kind === NodeKind.Func) {
        const func = ancestor.value;
        switch (func.kind()) {
          case FnKind.Decl:
          case FnKind.Expr:
          case FnKind.Arrow:
          case FnKind.Method:
          case FnKind.Getter:
          case FnKind.Setter:
          case FnKind.Constructor:
            return func;
        }
      }
      return null;
    });
    if (function_ !== null && function_.isArrow()) cx.state.withThisOrSuper.insert(function_);
  }

  static new(options: Lasting<Json[]>): FuncStyle {
    const object = optionsObject(options, 1);
    const enforceDeclarations = optionsStr(options, 0) === "declaration";
    const allowArrowFunctions = objectBoolOr(object, "allowArrowFunctions", false);
    const allowTypeAnnotation = objectBoolOr(object, "allowTypeAnnotation", false);
    const str2 = objectStr(objectObject(object, "overrides"), "namedExports");
    return new FuncStyle(
      enforceDeclarations,
      allowArrowFunctions,
      allowTypeAnnotation,
      /* namedExports */ str2 !== null && str2 === "declaration"
        ? Style.Declaration
        : str2 !== null && str2 === "expression"
          ? Style.Expression
          : str2 !== null && str2 === "ignore"
            ? Style.Ignore
            : null,
    );
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new();
    if (!this.enforceDeclarations || this.namedExports === Style.Expression) on = on.withStmts([StmtTag.Fn]);
    if (this.enforceDeclarations || this.namedExports === Style.Declaration) {
      on = on.withExprs([ExprTag.Fn]);
      if (!this.allowArrowFunctions) {
        on = on.withExprs([ExprTag.This, ExprTag.Super]);
        on = on.finish();
      }
    }
    return on.copy();
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<FuncStyle, Pinned<State>>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Fn) {
      this.checkExpression(e, cx);
      return;
    }
    if (tag === ExprTag.This || tag === ExprTag.Super) this.checkThisOrSuper(e, cx);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<FuncStyle, Pinned<State>>>): void {
    const func = statement.asFn();
    if (func === null) return;
    const flags = func.flags();
    if (!func.hasBody() || (flags & FLAGS_DEFAULT) !== 0) return;
    const isExported = (flags & FLAGS_EXPORT) !== 0;
    const style = this.namedExports;
    const expectsExpression = style !== null && isExported ? style === Style.Expression : !this.enforceDeclarations;
    // oxlint skips a function that's declared more than once: merged with a namespace, interface or type of the
    // same name.
    const isMerged = cx.base.file.language.isOxlint && isSomeAnd(func.symbol(), symbol2 => symbol2.declarationCount() > 1);
    if (expectsExpression && !isMerged && !isOverloadedFunction(statement, func, isExported, cx)) {
      cx.report(statement.spanWithoutExport(), EXPRESSION).calledWith(func).drop();
    }
  }

  finish(cx: Pinned<Cx<FuncStyle, Pinned<State>>>): void {
    const all = cx.state.candidates.all();
    for (const [func, declarator] of all) if (!cx.state.withThisOrSuper.contains(func)) cx.report(declarator, DECLARATION).drop();
  }
}

const enum Style {
  Declaration,
  Expression,
  Ignore,
}

const EXPRESSION: Message = Message.new("expression", "Expected a function expression.");

const DECLARATION: Message = Message.new("declaration", "Expected a function declaration.");

export class State implements Value {
  constructor(
    /** The arrow functions that should be declarations unless they use `this` or `super`, each with its declarator. */
    readonly candidates: Inline<Pinned<Vec<[Func, VarDecl]>>>,
    /** The arrow functions that are the innermost function around a `this` or a `super`. */
    readonly withThisOrSuper: Inline<Pinned<IdSet<Func>>>,
    readonly functions: Inline<Pinned<AncestorMemo<Func>>>,
    /**
     * The file's overload signatures, built the first time a function declaration needs them: the owner of the
     * statement list, the name, and whether it's exported.
     */
    public overloads: Pinned<HashSet<[Node, Name, boolean], typeof OfAstNodeNodeAndNameNameAndBoolean>> | null,
  ) {}

  moved(): State {
    return new State(this.candidates.moved(), this.withThisOrSuper.moved(), this.functions.moved(), this.overloads);
  }

  static default(): State {
    "use inline";
    return new State(
      /* candidates */ new Vec<[Func, VarDecl]>(),
      /* withThisOrSuper */ IdSet.default(),
      /* functions */ AncestorMemo.default(),
      /* overloads */ null,
    );
  }
}

/**
 * Returns the node that owns the statement list containing `statement`. All the clauses of a `switch` count as one
 * list.
 */
function statementListOwner(statement: Stmt): Node | null {
  const parent = statement.parent();
  switch (parent.kind) {
    case NodeKind.File:
    case NodeKind.Func:
      return parent;
    case NodeKind.Case: {
      const case_ = parent.value;
      const it = case_.parent();
      const stmt = nodeAsStmt(it);
      return stmt !== null && stmt.tag() === StmtTag.Switch ? it : null;
    }
    case NodeKind.Stmt: {
      const parent2 = parent.value;
      return parent2.asBlock() !== null || parent2.tag() === StmtTag.Module ? { kind: NodeKind.Stmt, value: parent2 } : null;
    }
    default:
      return null;
  }
}

function funcStyleOverloads(file: File): HashSet<[Node, Name, boolean], typeof OfAstNodeNodeAndNameNameAndBoolean> {
  const all = file.stmtsOf(StmtTag.Fn);
  const set = pinned(
    HashSet.default2<[Node, Name, boolean], typeof OfAstNodeNodeAndNameNameAndBoolean>(OfAstNodeNodeAndNameNameAndBoolean),
  );
  for (const item of all) {
    const f = (statement: Stmt): [Node, Name, boolean] | null => {
      const func = statement.asFn();
      if (func === null) return null;
      const flags = func.flags();
      if (func.hasBody()) return null;
      const other = FLAGS_EXPORT | FLAGS_DEFAULT;
      if ((flags & other) >>> 0 === other) return null;
      const listOwner = statementListOwner(statement);
      if (listOwner === null) return null;
      const name = func.getName();
      if (name === null) return null;
      return [listOwner, name.name, (flags & FLAGS_EXPORT) !== 0];
    };
    const value = f(Stmt.fromRaw(file, item));
    if (value === null) continue;
    set.insert(value);
  }
  return set.moved();
}

/**
 * True if a sibling of the function declaration `statement` is an overload signature with the same name, exported the
 * same way.
 */
function isOverloadedFunction(statement: Stmt, func: Func, isExported: boolean, cx: Pinned<Cx<FuncStyle, Pinned<State>>>): boolean {
  const file = cx.base.file;
  if (cx.state.overloads === null) cx.state.overloads = funcStyleOverloads(file);
  const overloads = cx.state.overloads;
  if (overloads.all.length === 0) return false;
  const name = func.getName();
  const astNodeNode = statementListOwner(statement);
  let holds: boolean;
  if (name !== null && astNodeNode !== null) {
    const value = name.name;
    holds = overloads.has([astNodeNode, value, isExported]);
  } else {
    holds = false;
  }
  return holds;
}
