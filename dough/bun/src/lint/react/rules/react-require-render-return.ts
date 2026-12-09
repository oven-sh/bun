"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { both, either } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { Class, FnBodyKind, Func, type Key } from "../../ast/decl.ts";
import type { List } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { Case, Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { asFunction, asMethodDefinition, asObjectProperty, asPropertyDefinition, staticName } from "../../oxlint/ast-util.ts";
import { isEs5Component as reactReactIsEs5Component, isEs6Component as reactReactIsEs6Component, isJsx } from "../react.ts";
import { RENDER_BIT_2, RENDER_OR_RENDER_BITS } from "./tables.ts";
import { getComponentProperties, getPropertyName, propertyFunc, propertyNode } from "../util-ast.ts";
import {
  Pragmas,
  isEs5Component as reactUtilComponentUtilIsEs5Component,
  isEs6Component as reactUtilComponentUtilIsEs6Component,
} from "../util-component-util.ts";
import { Components } from "../util-components.ts";
import { AT_END, type ComponentId, OfComponentId, Queue, atEnter } from "../util-components-list.ts";
import { mentionsCreateClass as reactUtilPragmaMentionsCreateClass } from "../util-pragma.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isFunctionWithBody } from "../../utils/ast-utils.ts";
import { estreeParent, estreeSpan, estreeTypeName } from "../../utils/estree-compat.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { EMPTY_ID_LIST, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

function equalsJump(jump: Jump, jump2: Jump): boolean {
  switch (jump.kind) {
    case JumpKind.Break:
      return (
        jump2.kind === JumpKind.Break &&
        (jump.value === null || jump2.value === null ? jump.value === null && jump2.value === null : jump.value.eq2(jump2.value))
      );
    case JumpKind.Continue:
      return (
        jump2.kind === JumpKind.Continue &&
        (jump.value === null || jump2.value === null ? jump.value === null && jump2.value === null : jump.value.eq2(jump2.value))
      );
  }
}

/** Enforce ES5 or ES6 class for returning value in render function */
export class RequireRenderReturn implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "require-render-return", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs().finish();
  }

  static new(given: Lasting<Json[]>): RequireRenderReturn {
    return new RequireRenderReturn();
  }

  narrow(file: File): On {
    // For upstream, what counts as a component depends on the code before it, so the work happens in `finish`.
    if (file.language.isOxlint) return On.new().funcs();
    return On.new().finish();
  }

  start(file: File): true | null {
    // Upstream treats `#render` like `render`.
    const isCandidate = file.language.isOxlint
      ? isJsx(file) && mentionsBit(file, RENDER_BIT_2)
      : RENDER_OR_RENDER_BITS.some(x => mentionsBit(file, x)) && Components.mayHaveAny(file);
    return isCandidate ? true : null;
  }

  /** oxlint detects components by name, and uses its control flow graph to check that `render` reaches a `return`. */
  onFunc(func: Func, cx: Pinned<Cx<RequireRenderReturn>>): void {
    if (asFunction({ kind: NodeKind.Func, value: func }) === null) return;
    // The method or property whose value is the function.
    const owner = func.owner();
    const parent = owner.kind === NodeKind.Expr && !owner.value.isParenthesized() ? owner.value.parent() : owner;
    let key: Key | null;
    let isInComponent: boolean;
    if (parent.kind === NodeKind.Member && (asMethodDefinition(parent) ?? asPropertyDefinition(parent)) !== null) {
      const member = parent.value;
      key = member.key();
      isInComponent = reactReactIsEs6Component(member.parent());
    } else if (parent.kind === NodeKind.Prop && asObjectProperty(parent) !== null) {
      const property = parent.value;
      const propertyParent = property.parent();
      const isInEs5Component =
        propertyParent.kind === NodeKind.Expr &&
        !propertyParent.value.isParenthesized() &&
        reactReactIsEs5Component(propertyParent.value.parent());
      key = property.key();
      isInComponent = isInEs5Component;
    } else {
      return;
    }
    const key2 = key !== null ? (staticName(key)?.is("render") === true ? key : null) : null;
    if (key2 !== null && isInComponent && !containsReturnStatement(func))
      cx.report(key2.innerSpan(cx.base.file), REQUIRE_RENDER_RETURN).drop();
  }

  /**
   * Runs upstream's `ReturnStatement` and `ArrowFunctionExpression` listeners in ESLint's traversal order, then its
   * `Program:exit`.
   */
  finish(cx: Pinned<Cx<RequireRenderReturn>>): void {
    const file = cx.base.file;
    const pragmas = Pragmas.new(file);
    // Checking whether anything can be reported at all doesn't need the component list.
    const mentionsCreateClass = reactUtilPragmaMentionsCreateClass(file, pragmas.createClass);
    const end = file.hir.classes.length;
    let found: boolean = false;
    for (let i = 0; i < end; i++) {
      const fromRaw = Class.fromRaw(file, i >>> 0);
      if (!fromRaw.isInTree()) continue;
      if (renderOfComponent({ kind: NodeKind.Class, value: fromRaw }, pragmas) !== null) {
        found = true;
        break;
      }
    }
    if (
      !found &&
      !(
        mentionsCreateClass &&
        file.exprsOf(ExprTag.Object).some(x => renderOfComponent({ kind: NodeKind.Expr, value: groupedExpr(file, x) }, pragmas) !== null)
      )
    )
      return;
    const queue = pinned(Queue.default());
    const isInRender = pinned(AncestorMemo.default<boolean>());
    const fileEnd = file.hir.fns.length;
    for (let i = 0; i < fileEnd; i++) {
      const func = Func.fromRaw(file, i >>> 0);
      if (!func.isInTree()) continue;
      if (!isFunctionWithBody(func)) continue;
      const node: Node = { kind: NodeKind.Func, value: func };
      if (func.body().kind === FnBodyKind.Expr) {
        if (isValueOfRender(func)) queue.push(atEnter(node), 0, node);
      } else if (isInRender.findWith(node, estreeParent, renderOrFunction) === true) {
        const { file, id: at } = func;
        const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
        const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
        for (const id of ids) {
          const statement: Node = { kind: NodeKind.Stmt, value: Stmt.new(file, id) };
          queue.push(atEnter(statement), 0, statement);
        }
      }
    }
    const components = pinned(Components.new(file));
    const hasReturnStatement = pinned(HashSet.default2<ComponentId, typeof OfComponentId>(OfComponentId));
    for (let event = queue.popUntil(AT_END); event !== null; event = queue.popUntil(AT_END)) {
      components.advance(event.at);
      hasReturnStatement.extend2(components.set(event.node));
    }
    components.finish();
    for (const id of components.getList().all()) {
      if (!hasReturnStatement.has(id)) {
        const render = renderOfComponent(components.component(id).node, pragmas);
        if (render !== null) cx.report(estreeSpan(render), NO_RENDER_RETURN).atTheEnd().drop();
      }
    }
  }
}

const NO_RENDER_RETURN: Message = Message.new("noRenderReturn", "Your render method should have a return statement");

const REQUIRE_RENDER_RETURN: Message = Message.new("", "Your `render` method should have a `return` statement.");

/** Upstream's `findRenderMethod`, for a node that `isES5Component` or `isES6Component` accepts. */
function renderOfComponent(node: Node, pragmas: Pragmas): Node | null {
  const render =
    getComponentProperties(node)
      .all()
      .find(item => propertyFunc(item) !== null && isCalledRender(propertyNode(item))) ?? null;
  if (render === null) return null;
  const isComponent =
    reactUtilComponentUtilIsEs5Component(node, pragmas) ||
    (node.kind === NodeKind.Class && reactUtilComponentUtilIsEs6Component(node.value, pragmas));
  return isComponent ? propertyNode(render) : null;
}

/** One step of the ancestor walk from a function. `true` at a member named `render`, `false` at the next function. */
function renderOrFunction(given: Node, ancestor: Node): boolean | null {
  if (ancestor.kind === NodeKind.Func)
    return !(estreeTypeName(ancestor).endsWith("FunctionExpression") || estreeTypeName(ancestor).endsWith("FunctionDeclaration")) && null;
  if (ancestor.kind === NodeKind.Member || ancestor.kind === NodeKind.Prop || ancestor.kind === NodeKind.PatProp)
    return (
      (isCalledRender(ancestor) &&
        (estreeTypeName(ancestor).endsWith("MethodDefinition") ||
          estreeTypeName(ancestor).endsWith("Property") ||
          estreeTypeName(ancestor).endsWith("PropertyDefinition"))) ||
      null
    );
  return null;
}

function isCalledRender(node: Node): boolean {
  "use inline";
  const propertyName = getPropertyName(node);
  return propertyName !== null && isText(propertyName, "render");
}

/** `astUtil.getPropertyName(node.parent) === "render"`. Also true for the `a` in `a.render`. */
function isValueOfRender(arrow: Func): boolean {
  const value = nodeAsExpr(arrow.owner());
  const parent = estreeParent({ kind: NodeKind.Func, value: arrow });
  // If the arrow is a member's decorator or a pattern property's default, ESTree has a node in between.
  let isChild: boolean;
  switch (parent.kind) {
    case NodeKind.Member: {
      const member = parent.value;
      const init = member.init();
      isChild = init === null || value === null ? init === null && value === null : init.eq2(value);
      break;
    }
    case NodeKind.Prop: {
      const property = parent.value;
      const expr = property.value();
      isChild = expr === null || value === null ? expr === null && value === null : expr.eq2(value);
      break;
    }
    case NodeKind.PatProp:
      isChild = false;
      break;
    default:
      isChild = true;
  }
  return isChild && isCalledRender(parent);
}

const enum JumpKind {
  Break,
  Continue,
}
type Jump =
  { readonly kind: JumpKind.Break; readonly value: Name | null } | { readonly kind: JumpKind.Continue; readonly value: Name | null };

/**
 * Follows the same paths through a function as oxlint does in its control flow graph. It doesn't enter a `catch` or
 * `finally`, doesn't continue past a `try` that has a `finally`, and always continues after a `while` or `for`.
 */
class Walk implements Value {
  constructor(
    /** Reached a `return` with a value. */
    public found: boolean,
    /** The `break`s and `continue`s reached so far whose target statement is still being walked. */
    readonly jumps: Inline<Pinned<Vec<Jump>>>,
  ) {}

  static default(): Walk {
    return new Walk(false, new Vec<Jump>(80));
  }

  /** True if control reaches the end of the list. */
  list(this: Pinned<Walk>, statements: List<Stmt>): boolean {
    return statements.every(Stmt, it => !!this.statement(it));
  }

  /** Removes the jumps at index `from` and later that match `isTarget`. Returns true if any were removed. */
  takeJumps(this: Pinned<Walk>, from: usize, isTarget: (a: Jump) => boolean): boolean {
    const before = this.jumps.length;
    const all = this.jumps.drainFrom(Math.min(from, before));
    const others = pinned(new Vec<Jump>(80));
    for (const item of all) {
      if (isTarget(item)) continue;
      others.push(item);
    }
    this.jumps.add(others.all());
    return this.jumps.length < before;
  }

  /** True if control reaches the end of the statement. */
  statement(this: Pinned<Walk>, statement: Stmt): boolean {
    if (this.found) return false;
    // Too deep to walk, so assume it returns something.
    if (!isSafeToRecurse(init())) {
      this.found = true;
      return false;
    }
    const from = this.jumps.length;
    const targetsLoop = (jump: Jump): boolean => {
      if ((jump.kind === JumpKind.Break && jump.value === null) || (jump.kind === JumpKind.Continue && jump.value === null)) return true;
      return false;
    };
    const kind = statement.kind();
    matched: {
      let body: Stmt;
      switch (kind.kind) {
        case StmtKindTag.Return:
          if (kind.value !== null) {
            this.found = true;
            return false;
          }
          if (kind.value === null) return false;
          return true;
        case StmtKindTag.Throw:
          return false;
        case StmtKindTag.Break: {
          const label = kind.value;
          this.jumps.push({ kind: JumpKind.Break, value: label });
          return false;
        }
        case StmtKindTag.Continue: {
          const label = kind.value;
          this.jumps.push({ kind: JumpKind.Continue, value: label });
          return false;
        }
        case StmtKindTag.Block: {
          const statements = kind.value;
          return this.list(statements);
        }
        case StmtKindTag.With:
          return this.statement(kind.body);
        case StmtKindTag.If: {
          // Loop over an `else if` chain instead of recursing.
          let at = statement;
          let completes: boolean = false;
          for (;;) {
            const kind = at.kind();
            if (kind.kind !== StmtKindTag.If) return either(completes, this.statement(at));
            const yes = kind.yes;
            const no = kind.no;
            const more = this.statement(yes);
            completes ||= more;
            if (no !== null) at = no;
            else return true;
          }
          break matched;
        }
        case StmtKindTag.While:
          body = kind.body;
          break;
        case StmtKindTag.For:
          body = kind.body;
          break;
        case StmtKindTag.ForIn:
          body = kind.body;
          break;
        case StmtKindTag.ForOf:
          body = kind.body;
          break;
        case StmtKindTag.DoWhile:
          return either(this.statement(kind.body), this.takeJumps(from, targetsLoop));
        case StmtKindTag.Labeled: {
          const label = kind.label;
          return either(
            this.statement(kind.body),
            this.takeJumps(from, jump => {
              if (jump.kind === JumpKind.Break && jump.value !== null && jump.value.eq2(label)) return true;
              if (jump.kind === JumpKind.Continue && jump.value !== null && jump.value.eq2(label)) return true;
              return false;
            }),
          );
        }
        case StmtKindTag.Switch: {
          const cases = kind.cases;
          let hasDefault: boolean = false;
          let lastCompletes: boolean = true;
          for (const case_ of cases.each(Case)) {
            hasDefault ||= case_.isDefault();
            lastCompletes = this.list(case_.body());
          }
          return either(
            either(
              this.takeJumps(from, jump => equalsJump(jump, { kind: JumpKind.Break, value: null })),
              lastCompletes,
            ),
            !hasDefault,
          );
        }
        case StmtKindTag.Try: {
          const block = kind.block;
          const finalizer = kind.finalizer;
          return both(this.statement(block), finalizer === null);
        }
        default:
          return true;
      }
      this.statement(body);
      this.takeJumps(from, targetsLoop);
      return true;
    }
  }
}

function containsReturnStatement(func: Func): boolean {
  const body = func.body();
  switch (body.kind) {
    case FnBodyKind.Block: {
      const statements = body.value;
      const walk = pinned(Walk.default());
      walk.list(statements);
      return walk.found;
    }
    case FnBodyKind.Expr:
      return true;
    case FnBodyKind.None:
      return false;
  }
}
