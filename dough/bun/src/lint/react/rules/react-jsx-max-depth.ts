"use on demand";
"use among threads";
import { u32OfFloat } from "../../../../rust/formatting.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfSemanticScopeAndNameName, OfU32 } from "../../../common/manuals.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, type ExprKind, ExprKindTag, type Jsx, getValueOfExprKind_8 } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsExpr, nodeParent, nodeSpan } from "../../ast/node.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectNumber, optionsObject } from "../../options.ts";
import { isJsx } from "../react.ts";
import { variableFromContext } from "../util-variable.ts";
import { Kind, Message, Meta, On, Plugin, newNodeTags, nodeTagsExprs } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  Reference,
  type Scope,
  type SemanticSymbol,
  declarationNode,
  newDeclaration,
  nodeScope,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { VariableKindTag, isClassName } from "../../semantic/variable.ts";
import type { Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import "../../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce JSX maximum depth */
export class JsxMaxDepth implements Value {
  constructor(readonly max: u32) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-max-depth", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withEnter(nodeTagsExprs(newNodeTags(), [ExprTag.Jsx]))
      .withExit(nodeTagsExprs(newNodeTags(), [ExprTag.Jsx]))
      .finish();
  }

  static new(options: Lasting<Json[]>): JsxMaxDepth {
    "use inline";
    const number2 = objectNumber(optionsObject(options, 0), "max");
    return new JsxMaxDepth(number2 !== null ? u32OfFloat(number2) : 2);
  }

  start(file: File): Pinned<State> | null {
    return isJsx(file) && file.hasExprs([ExprTag.Jsx]) ? State.default() : null;
  }

  enter(node: Node, cx: Pinned<Cx<JsxMaxDepth, Pinned<State>>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const parent = nodeParent(node);
    const isChild = parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Jsx;
    // `getDepth`. oxlint counts the enclosing elements, whatever is in between.
    let depth: u32 = 0;
    if (cx.state.depths.length > 0) {
      const enclosingDepth = cx.state.depths.room[cx.state.depths.length - 1];
      if (isOxlint || isChild) depth = (enclosingDepth + 1) >>> 0;
    }
    cx.state.depths.push(depth);
    const expr = nodeAsExpr(node);
    const exprKind = expr !== null ? expr.kind() : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Jsx)) return;
    const jsx = exprKind.value;
    // `hasJSX`. oxlint skips what's in braces.
    // Only elements without child elements are checked.
    if (!jsx.children().some(Expr, it => it.tag() === ExprTag.Jsx && !(isOxlint && it.jsxContainerSpan() !== null))) {
      // oxlint adds the depth of the variables inside it. Upstream looks into them separately.
      const inside = isOxlint ? Parts.fromElement(jsx).depth(cx.state.variables) : 0;
      if ((depth + inside) >>> 0 > this.max) {
        const node2 = nodeSpan(node);
        cx.state.found.push(new Found(node2.start, node2, (depth + inside) >>> 0));
      }
    } else if (!isOxlint) {
      // These parents are certainly not a reference's `writeExpr`.
      let holds: boolean;
      switch (parent.kind) {
        case NodeKind.Func:
        case NodeKind.Prop:
          holds = false;
          break;
        case NodeKind.Stmt: {
          const tag = parent.value.tag();
          holds = !(tag === StmtTag.Return || tag === StmtTag.Expr);
          break;
        }
        case NodeKind.Expr:
          holds = parent.value.tag() === ExprTag.Assign;
          break;
        default:
          holds = true;
      }
      cx.state.mayAssignNestedJsx ||= holds;
    }
    if (isOxlint) return;
    const iterator: Pinned<Iter<Prop>> = jsx.attrs().iter();
    const children: Pinned<Iter<Expr>> = jsx.children().iter();
    for (let next: Prop | null = iterator.next(Prop); next !== null; next = iterator.next(Prop)) {
      if (next.kind() === PropKind.Spread) continue;
      const expr = next.value();
      if (expr === null) continue;
      if (expr.tag() !== ExprTag.Ident) continue;
      cx.state.containers.push([expr, 0]);
    }
    for (let next: Expr | null = children.next(Expr); next !== null; next = children.next(Expr)) {
      const item = (depth + 1) >>> 0;
      if (next.tag() !== ExprTag.Ident) continue;
      cx.state.containers.push([next, item]);
    }
  }

  exit(given: Node, cx: Pinned<Cx<JsxMaxDepth, Pinned<State>>>): void {
    "use inline";
    if (cx.state.depths.length > 0) cx.state.depths.pop();
  }

  finish(cx: Pinned<Cx<JsxMaxDepth, Pinned<State>>>): void {
    const found = pinned(cx.state.found.taken());
    // upstream's `JSXExpressionContainer`
    if (cx.state.mayAssignNestedJsx) {
      const known = pinned(HashMap.default2<[Scope, Name], Jsx | null, typeof OfSemanticScopeAndNameName>(OfSemanticScopeAndNameName));
      const passingDepths = pinned(HashMap.default2<u32, u32, typeof OfU32>(OfU32));
      const all = cx.state.containers.taken().all();
      for (const [expression, baseDepth] of all) {
        const element = findJsxElementOrFragment(expression, known);
        if (element === null) continue;
        const start = element.openingSpan().start;
        const before = found.length;
        // If an element is fine at some depth, it's also fine at any lower depth.
        const passingDepthsFinish = passingDepths.find(start);
        if (passingDepthsFinish !== null && baseDepth <= passingDepths.rows.values.room[passingDepthsFinish]) continue;
        this.checkDescendant(expression.span().start, baseDepth, element, found);
        if (found.length === before) passingDepths.insert(start, baseDepth);
      }
    }
    // Several reports can be at the same node.
    sortSliceByKey(found.all(), it => it.listener, u32Cmp);
    // oxlint has its own message.
    let message: Message;
    let depth: string;
    let max: string;
    if (cx.base.file.language.isOxlint) {
      message = JSX_MAX_DEPTH;
      depth = "depth";
      max = "max";
    } else {
      message = WRONG_DEPTH;
      depth = "found";
      max = "needed";
    }
    for (const it of found.all()) cx.report(it.node, message).data<u32>(depth, it.depth).data<u32>(max, this.max).drop();
  }

  /** upstream's `checkDescendant`, for the children of `element`. */
  checkDescendant(listener: u32, baseDepth: u32, element: Jsx, found: Pinned<Vec<Found>>): void {
    const pending = pinned(new Vec<[Jsx, u32]>(224));
    pending.push([element, (baseDepth + 1) >>> 0]);
    while (pending.length > 0) {
      const jsx = pending.pop();
      const [element, depth] = jsx;
      for (const node of element.children().each(Expr)) {
        const kind = node.kind();
        if (kind.kind !== ExprKindTag.Jsx) continue;
        const jsx = kind.value;
        const container = node.jsxContainerSpan();
        if (depth > this.max) {
          found.push(new Found(listener, container ?? node.span(), depth));
        } else if (container === null) {
          // Braces have no children.
          pending.push([jsx, (depth + 1) >>> 0]);
        }
      }
    }
  }
}

const WRONG_DEPTH: Message = Message.new(
  "wrongDepth",
  "Expected the depth of nested jsx elements to be <= {{needed}}, but found {{found}}.",
);

const JSX_MAX_DEPTH: Message = Message.new("", "JSX nesting depth of {{depth}} exceeds the configured maximum of {{max}}");

export class State implements Value {
  constructor(
    /** The depth of each enclosing element and fragment, innermost last. */
    readonly depths: Inline<Pinned<Vec<u32>>>,
    /** `calculate_variable_jsx_depth`. 0 while it's being computed. */
    readonly variables: Inline<Pinned<IdMap<SemanticSymbol, u32>>>,
    /** The identifiers in braces, each with the braces' `getDepth`. */
    readonly containers: Inline<Pinned<Vec<[Expr, u32]>>>,
    /** True if an element that contains elements may be assigned to a variable. */
    public mayAssignNestedJsx: boolean,
    readonly found: Inline<Pinned<Vec<Found>>>,
  ) {}

  moved(): State {
    return new State(this.depths.moved(), this.variables.moved(), this.containers.moved(), this.mayAssignNestedJsx, this.found.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      /* depths */ new Vec<u32>(),
      /* variables */ IdMap.default(() => HashMap.default2<u32, u32, typeof OfU32>(OfU32)),
      /* containers */ new Vec<[Expr, u32]>(),
      /* mayAssignNestedJsx */ false,
      new Vec<Found>(),
    );
  }
}

/** A pending report. */
class Found implements Value {
  constructor(
    /** The start of the node where upstream's listener finds it. */
    readonly listener: u32,
    readonly node: Span,
    readonly depth: u32,
  ) {}
}

/** upstream's `findJSXElementOrFragment`, for the identifier in the braces. */
function findJsxElementOrFragment(
  startNode: Expr,
  known: Pinned<HashMap<[Scope, Name], Jsx | null, typeof OfSemanticScopeAndNameName>>,
): Jsx | null {
  const scope2 = nodeScope({ kind: NodeKind.Expr, value: startNode });
  const ident = startNode.asIdent();
  if (ident === null) return null;
  let name = ident;
  const names = pinned(new Vec<Name>(64));
  let element: Jsx | null;
  for (;;) {
    // A name that comes up again in the same search is a cycle.
    const knownEntry = known.entry([scope2, name]);
    if (knownEntry.kind === EntryKind.Occupied) {
      const found = knownEntry.value;
      element = found.rows.values.room[found.at];
      break;
    }
    const entry = knownEntry.value;
    entry.rows.add(entry.hash, entry.key, null);
    names.push(name);
    const it = variableFromContext({ kind: NodeKind.Expr, value: startNode }, name);
    let lastWrite: Reference | null;
    if (it !== null) {
      const list = referenceList(it.file);
      const symbol = it.symbol();
      const candidates = symbol !== null ? list.ofVariable(symbol.index) : list.unresolvedNamed(it.getName().atom);
      const kind = it.kind;
      let isAll: boolean;
      switch (kind.kind) {
        case VariableKindTag.Declared: {
          const symbol2 = kind.value;
          isAll = !isClassName(symbol2);
          break;
        }
        case VariableKindTag.FileArguments:
          isAll = true;
          break;
        case VariableKindTag.NameInClass:
        case VariableKindTag.Global:
          isAll = false;
          break;
      }
      const all = referenceList(it.file).all.all();
      let found: Reference | null = null;
      for (let i = candidates.length - 1; i >= 0; i--) {
        const reference = new Reference(it.file, all[candidates[i]]);
        if (!(isAll || reference.variable()?.eq(it) === true)) continue;
        if (reference.isWrite()) {
          found = reference;
          break;
        }
      }
      lastWrite = found;
    } else {
      lastWrite = null;
    }
    const expr = lastWrite !== null ? lastWrite.writeExpr() : null;
    const exprKind = expr !== null ? expr.kind() : null;
    if (exprKind !== null && exprKind.kind === ExprKindTag.Jsx) {
      element = exprKind.value;
      break;
    }
    if (exprKind !== null && exprKind.kind === ExprKindTag.Ident) {
      name = exprKind.value;
    } else {
      element = null;
      break;
    }
  }
  if (element !== null) {
    for (const name of names.all()) known.insert_2([scope2, name], element);
  }
  return element;
}

/** oxlint only: what determines the depth of an element, or of a variable's initializer. */
class Parts implements Value {
  constructor(
    /** How deeply elements are nested inside it. */
    public elementsDepth: u32,
    /**
     * The variables `a` of the `{a}` children inside it, each with the number of its elements around it. `null` for
     * `const b = a`.
     */
    readonly variables: Inline<Pinned<Vec<[SemanticSymbol, u32 | null]>>>,
    /** How many of them have been resolved. */
    public known: usize,
  ) {}

  moved(): Parts {
    return new Parts(this.elementsDepth, this.variables.moved(), this.known);
  }

  static default(): Parts {
    "use inline";
    return new Parts(0, new Vec<[SemanticSymbol, u32 | null]>(80), 0);
  }

  static fromElement(jsx: Jsx): Parts {
    const parts = pinned(Parts.default());
    const pending = pinned(new Vec<[Jsx, u32]>(224));
    pending.push([jsx, 0]);
    while (pending.length > 0) {
      const [jsx2, level] = pending.pop();
      parts.elementsDepth = Math.max(parts.elementsDepth, level);
      for (const child of jsx2.children().each(Expr)) {
        const kind = child.kind();
        if (kind.kind === ExprKindTag.Jsx && child.jsxContainerSpan() === null) {
          const childJsx = kind.value;
          pending.push([childJsx, (level + 1) >>> 0]);
        } else if (kind.kind === ExprKindTag.Ident && child.jsxContainerSpan() !== null && !child.isParenthesized()) {
          const childSymbol = child.symbol();
          if (childSymbol !== null) parts.variables.push([childSymbol, level]);
        }
      }
    }
    return parts.moved();
  }

  /** `calculate_expression_jsx_depth` of `variable`'s initializer. */
  static fromVariable(variable: SemanticSymbol): Parts {
    const file = variable.file;
    const variable2 = variable.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    const variableFile = variable.file;
    const variable3 = variable.variable();
    const decls: Lasting<Decl[]> = variable3 !== null ? variables(variableFile).declarationsOf(variable3) : [];
    let semanticDeclaration: Declaration | null = null;
    for (const decl of decls) {
      semanticDeclaration = newDeclaration(variableFile, decl);
      break;
    }
    const node2: Node | null = semanticDeclaration !== null ? declarationNode(semanticDeclaration) : null;
    const init: Expr | null = node2 !== null && node2.kind === NodeKind.VarDecl ? node2.value.init() : null;
    const expr: [Expr, ExprKind] | null = init !== null ? [init, init.kind()] : null;
    if (expr !== null && expr[1].kind === ExprKindTag.Jsx) {
      const jsx = getValueOfExprKind_8(expr[1]);
      return Parts.fromElement(jsx);
    }
    if (expr !== null && expr[1].kind === ExprKindTag.Ident) {
      const ident = expr[0];
      const identSymbol = ident.symbol();
      const symbols: Lasting<[SemanticSymbol, u32 | null][]> = identSymbol !== null ? [[identSymbol, null]] : [];
      return new Parts(0, vecOf(symbols), 0);
    }
    return Parts.default();
  }

  /**
   * Visits each variable once per file. oxlint visits each one once per starting element, so a variable that it
   * reaches by two paths only counts on the first.
   */
  depth(this: Pinned<Parts>, known: Pinned<IdMap<SemanticSymbol, u32>>): u32 {
    const stack = pinned(vecOf<[SemanticSymbol | null, Pinned<Parts>]>([[null, this]]));
    // Every entry except the first is paired with its variable.
    let depth: u32 = 0;
    for (;;) {
      const last = stack.length - 1;
      if (stack.length === 0) break;
      const parts = stack.room[last][1];
      const at = parts.known;
      if (at < parts.variables.length) {
        const variable = parts.variables.room[at][0];
        parts.known++;
        let isNew: boolean = false;
        const to = known.ids.getOrInsertWithVec(variable.index, () => {
          isNew = true;
          return 0;
        });
        if (isNew) stack.push([variable, Parts.fromVariable(variable)]);
        continue;
      }
      const all = parts.variables.all();
      let sum: u32 = parts.elementsDepth;
      for (const item of all) {
        const depth2 = sum;
        const [variable, level] = item;
        const variableDepth = known.get(variable) ?? 0;
        sum = Math.max(
          depth2,
          level !== null && variableDepth > 0 ? (((level + variableDepth) >>> 0) + 1) >>> 0 : level !== null ? 0 : variableDepth,
        );
      }
      depth = sum;
      const stackSymbol = stack.length > 0 ? stack.pop() : null;
      if (stackSymbol !== null && stackSymbol[0] !== null) {
        const variable = stackSymbol[0];
        known.insertSymbol(variable, depth);
      }
    }
    return depth;
  }
}
