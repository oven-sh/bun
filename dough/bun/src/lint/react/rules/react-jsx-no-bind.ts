"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { int } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { isDomComponent } from "../util-jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag, FnKind, PropKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `.bind()` or arrow functions in JSX props. */
export class JsxNoBind implements Value {
  constructor(
    readonly allowArrowFunctions: boolean,
    readonly allowBind: boolean,
    readonly allowFunctions: boolean,
    readonly ignoreRefs: boolean,
    readonly ignoreDomComponents: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-no-bind", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]).finish();
  }

  static new(options: Lasting<Json[]>): JsxNoBind {
    const options2 = optionsObject(options, 0);
    return new JsxNoBind(
      /* allowArrowFunctions */ objectBoolOr(options2, "allowArrowFunctions", false),
      /* allowBind */ objectBoolOr(options2, "allowBind", false),
      /* allowFunctions */ objectBoolOr(options2, "allowFunctions", false),
      /* ignoreRefs */ objectBoolOr(options2, "ignoreRefs", false),
      /* ignoreDomComponents */ objectBoolOr(options2, "ignoreDOMComponents", false),
    );
  }

  start(file: File): Pinned<State> | null {
    "use inline";
    return file.hasExprs([ExprTag.Jsx]) ? State.default() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxNoBind, Pinned<State>>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    if (this.ignoreDomComponents && isDomComponent(jsx)) return;
    for (const attribute of jsx.attrs().each(Prop)) {
      // A value that isn't in braces is a string or an element.
      const value = attribute.value();
      if (!(value !== null && attribute.kind() !== PropKind.Spread)) continue;
      if (this.ignoreRefs && attribute.key()?.is("ref") === true) continue;
      const name = value.asIdent();
      if (name !== null) {
        cx.state.identifiers.push(new Mention(name, attribute.span(), null));
      } else {
        const violation = this.getNodeViolationType(value);
        if (violation !== null) cx.report(attribute, violationMessage(violation)).drop();
      }
    }
  }

  /**
   * Upstream fills the blocks' sets during its traversal, so an attribute only sees declarations that come before
   * it.
   */
  finish(cx: Pinned<Cx<JsxNoBind, Pinned<State>>>): void {
    const mentions = pinned(cx.state.identifiers.taken());
    if (mentions.length === 0) return;
    // What each name is declared as in the blocks around the final loop's current position, innermost last.
    const all = mentions.all();
    const map = pinned(HashMap.default2<Name, Pinned<Vec<Declared>>, typeof OfNameName>(OfNameName));
    for (const item of all) {
      const v = pinned(new Vec<Declared>(64));
      map.insert(item.name, v);
    }
    const blocks = pinned(AncestorMemo.default<Span>());
    if (!this.allowFunctions) {
      for (const item of cx.base.file.stmtsOf(StmtTag.Fn)) {
        const statement = Stmt.fromRaw(cx.base.file, item);
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.Fn) {
          const function_ = kind.value;
          if (function_.hasBody()) {
            const name = function_.getName();
            if (name !== null) {
              const name2 = name.name;
              if (map.has(name2)) {
                const block = enclosingBlock(statement, blocks);
                if (block !== null) {
                  const declared: Declared | null = new Declared(block, Violation.Func);
                  mentions.push(new Mention(name2, statement.span(), declared));
                }
              }
            }
          }
        }
      }
    }
    for (const item of cx.base.file.stmtsOf(StmtTag.Var)) {
      const statement = Stmt.fromRaw(cx.base.file, item);
      const kind = statement.kind();
      if (kind.kind !== StmtKindTag.Var) continue;
      const declarations = kind.value;
      for (const declaration of declarations.each(VarDecl)) {
        if (declaration.varKind() !== VarKind.Const) continue;
        const name = declaration.pat().asIdent();
        if (name !== null) {
          if (map.has(name)) {
            const init = declaration.init();
            const violation = init !== null ? this.getNodeViolationType(init) : null;
            if (violation !== null) {
              const block = enclosingBlock(statement, blocks);
              if (block !== null) {
                const declared: Declared | null = new Declared(block, violation);
                mentions.push(new Mention(name, declaration.span(), declared));
              }
            }
          }
        }
      }
    }
    sortSliceUnstableByKey(mentions.all(), it => it.span.start, u32Cmp);
    for (const mention of mentions.all()) {
      const open = map.lookUp(mention.name);
      if (open === undefined) continue;
      while (open.length > 0 && open.room[open.length - 1].block.end <= mention.span.start) if (open.length > 0) open.pop();
      const declared = mention.declared;
      if (declared !== null) {
        const last = open.length - 1;
        if (open.length > 0 && open.room[last].block.equals(declared.block)) {
          const other = open.room[last].violation;
          const violation = declared.violation;
          open.room[last] = open.room[last].withViolation(violationCmp(violation, other) < 0 ? violation : other);
        } else {
          open.push(declared);
        }
      } else if (open.length > 0) {
        const last = open.room[open.length - 1];
        cx.report(mention.span, violationMessage(last.violation)).drop();
      }
    }
  }

  getNodeViolationType(node: Expr): Violation | null {
    const pending = pinned(new Vec<Expr>(64));
    for (;;) {
      const kind = node.kind();
      let violation: Violation | null;
      switch (kind.kind) {
        case ExprKindTag.Cond: {
          const { test, yes } = kind;
          pending.pushAll(kind.no, yes);
          node = test;
          continue;
        }
        case ExprKindTag.Call: {
          const call = kind.value;
          const isBind = !this.allowBind && isMemberCalledBind(call.callee()) && !node.isChainRoot();
          violation = isBind ? Violation.BindCall : null;
          break;
        }
        case ExprKindTag.Fn: {
          const function_ = kind.value;
          if (function_.isArrow()) {
            violation = !this.allowArrowFunctions ? Violation.ArrowFunc : null;
            break;
          }
          violation = !this.allowFunctions ? Violation.Func : null;
          break;
        }
        default:
          violation = null;
      }
      if (violation !== null) return violation;
      if (pending.length === 0) return null;
      const expr = pending.pop();
      node = expr;
    }
  }
}

const BIND_CALL: Message = Message.new("bindCall", "JSX props should not use .bind()");

const ARROW_FUNC: Message = Message.new("arrowFunc", "JSX props should not use arrow functions");

const FUNC: Message = Message.new("func", "JSX props should not use functions");

function violationCmp(self: Violation, other: Violation): int {
  return orderOf(self, other);
}

/** In the order upstream looks a name up in a block's sets. */
const enum Violation {
  ArrowFunc,
  BindCall,
  Func,
}

function violationMessage(self: Violation): Message {
  "use inline";
  switch (self) {
    case Violation.ArrowFunc:
      return ARROW_FUNC;
    case Violation.BindCall:
      return BIND_CALL;
    default:
      return FUNC;
  }
}

/** A name's declaration in a `BlockStatement`, the nearest one around it. */
class Declared implements Value {
  constructor(
    readonly block: Span,
    readonly violation: Violation,
  ) {}

  withViolation(value: Violation): Declared {
    "use inline";
    return new Declared(this.block, value);
  }
}

/** An attribute whose value is the identifier `name`, or a declaration of that name. */
class Mention implements Value {
  constructor(
    readonly name: Name,
    readonly span: Span,
    readonly declared: Declared | null,
  ) {}
}

export class State implements Value {
  constructor(
    /** The attributes whose value is an identifier. */
    readonly identifiers: Inline<Pinned<Vec<Mention>>>,
  ) {}

  moved(): State {
    return new State(this.identifiers.moved());
  }

  static default(): State {
    return new State(new Vec<Mention>());
  }
}

/** `a.bind`, `a[bind]` */
function isMemberCalledBind(callee: Expr): boolean {
  const kind = callee.kind();
  const isCalledBind =
    kind.kind === ExprKindTag.Dot
      ? kind.name.name.is("bind")
      : kind.kind === ExprKindTag.Index
        ? kind.index.asIdent()?.is("bind") === true
        : false;
  return isCalledBind && !callee.isChainRoot();
}

/** The first of upstream's `getBlockStatementAncestors`. */
function enclosingBlock(statement: Stmt, known: Pinned<AncestorMemo<Span>>): Span | null {
  // The parameters aren't in the body. A static block isn't a `BlockStatement`.
  return known.find({ kind: NodeKind.Stmt, value: statement }, (child: Node, parent: Node): Span | null => {
    if (parent.kind === NodeKind.Stmt) {
      const it = parent.value;
      if (it.tag() === StmtTag.Block) return it.span();
    }
    if (parent.kind === NodeKind.Func) {
      const it = parent.value;
      if (child.kind === NodeKind.Stmt && it.kind() !== FnKind.StaticBlock) return it.bodySpan();
    }
    return null;
  });
}
