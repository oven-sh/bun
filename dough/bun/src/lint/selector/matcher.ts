"use on demand";
"use among threads";
import { isSomeAnd, unreachable } from "../../../rust/core.ts";
import { usizeOfInt } from "../../../rust/integers.ts";
import { type Aim, aim, aimed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { pinned } from "../../../rust/vec.ts";
import { subarray } from "dough";
import type { StackCheck } from "../../bun-core/util.ts";
import { type Dialect, type FieldEntry, nodeTypeField } from "../estree/index.ts";
import { NodeType, nodeTypeFields } from "../estree/schema.ts";
import { type Nodes, ValueKind } from "../estree/value.ts";
import type { VNode } from "../estree/vnode.ts";
import { copied3U64 } from "../members.ts";
import { type Bound, BoundKind, type Key, type Op, OpKind, type Program, Relation, TestKind, typeSetContains } from "./program.ts";
import {
  type Val,
  ValKind,
  copyVal,
  valCompare,
  valElements,
  valEquals,
  valFromField,
  valGet,
  valIsNullish,
  valJsType,
  valWithString,
} from "./value.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";

/** Where `esquery` passes a node's ancestors along, this gets the parent from the node. */
export class Matcher implements Value {
  constructor(
    public program: Pinned<Program>,
    readonly dialect: Dialect,
    /** The node that a `:has()` is being tested on. Selectors inside the parentheses can't see above it. */
    readonly limit: VNode | null,
    readonly stack: StackCheck,
    /**
     * Set if the selector didn't fit on the stack, where `esquery` throws. `Matcher.matches`'s
     * result is meaningless then.
     */
    readonly isTooDeep: Aim<boolean>,
  ) {}

  /** `ancestry[0]` */
  parent(this: Pinned<Matcher>, node: VNode): VNode | null {
    "use inline";
    if (this.limit !== null && this.limit.equals(node)) return null;
    return node.parent();
  }

  /**
   * Loops over nodes check this before each node. Otherwise every enclosing `:has()` would
   * descend this far again for each of its nodes.
   */
  shouldContinue(this: Pinned<Matcher>): boolean {
    return !aimed<boolean>(this.isTooDeep);
  }

  children(this: Pinned<Matcher>, node: VNode, nodeType: NodeType): Children {
    return new Children(node, /* entries */ nodeTypeFields(nodeType), /* list */ null, this.dialect);
  }

  /** `getPath` */
  follow(this: Pinned<Matcher>, value: Val, path: Lasting<Key[]>): Val {
    let val = copyVal(value);
    for (const key of path) {
      if (valIsNullish(val)) break;
      val = valGet(val, key, this.dialect);
    }
    return copyVal(val);
  }

  test(this: Pinned<Matcher>, test: u32, value: Val): boolean {
    const test2 = test < this.program.tests.length ? this.program.tests.room[test] : null;
    if (test2 === null) return false;
    if (test2 !== null && test2.kind === TestKind.Exists) return !valIsNullish(value);
    if (test2 !== null && test2.kind === TestKind.Regex && !test2.isNegated) {
      const regex = test2.regex;
      if (value.kind === ValKind.Str) {
        const text = value.value;
        return regex.test(text);
      }
      if (value.kind === ValKind.Short) return valWithString<boolean>(value, text => regex.test(text));
      return false;
    }
    if (test2 !== null && test2.kind === TestKind.Regex && test2.isNegated) {
      const regex = test2.regex;
      return !valWithString(value, text => regex.test(text));
    }
    if (test2 !== null && test2.kind === TestKind.Type) {
      const jsType = test2.jsType;
      const isNegated = test2.isNegated;
      return (jsType === valJsType(value)) !== isNegated;
    }
    if (test2 !== null && test2.kind === TestKind.Equals) {
      const literal = test2.literal;
      const isNegated = test2.isNegated;
      return valEquals(value, literal) !== isNegated;
    }
    if (!(test2 !== null && test2.kind === TestKind.Compare)) unreachable();
    const { literal, relation } = test2;
    const compare2 = valCompare(value, literal);
    if (
      (compare2 !== null && compare2 < 0 && (relation === Relation.Less || relation === Relation.LessOrEqual)) ||
      (compare2 !== null && compare2 === 0 && (relation === Relation.LessOrEqual || relation === Relation.GreaterOrEqual)) ||
      (compare2 !== null && compare2 > 0 && (relation === Relation.Greater || relation === Relation.GreaterOrEqual))
    )
      return true;
    return false;
  }

  /** `inPath` */
  isInPath(this: Pinned<Matcher>, node: VNode, ancestor: Val, path: Lasting<Key[]>): boolean {
    let current = copyVal(ancestor);
    for (let i = 0; i < path.length; i++) {
      const key = path[i];
      if (valIsNullish(current)) return false;
      current = valGet(current, key, this.dialect);
      const nodes = valElements(current);
      if (nodes !== null) {
        const from = i + 1;
        const rest: Lasting<Key[]> = from <= path.length ? subarray(path, from) : [];
        let found: boolean = false;
        for (let next: VNode | null | undefined = nodes.next(); next !== undefined; next = nodes.next()) {
          if (this.isInPath(node, next !== null ? { kind: ValKind.Node, value: next } : { kind: ValKind.Null }, rest)) {
            found = true;
            break;
          }
        }
        return found;
      }
    }
    if (current.kind === ValKind.Node && current.value.equals(node)) return true;
    return false;
  }

  /** `sibling` */
  hasSibling(this: Pinned<Matcher>, node: VNode, selector: u32, side: Side): boolean {
    const dialect = this.dialect;
    const parent = this.parent(node);
    const all: Lasting<FieldEntry[]> = parent !== null ? nodeTypeFields(parent.nodeType()) : [];
    let found: [Pinned<Nodes>, usize] | null = null;
    for (const item of all) {
      if (!item.isChild) break;
      if (!item.isIn(dialect)) continue;
      const f = (it: FieldEntry): Pinned<Nodes> | null => {
        if (parent === null) return null;
        const value = it.get(parent);
        if (value.kind === ValueKind.Nodes) return value.value.copy().copy();
        return null;
      };
      const nodes = f(item);
      if (nodes === null) continue;
      const f2 = (it: Pinned<Nodes>): [Pinned<Nodes>, usize] | null => {
        const x = pinned(it.copy());
        const indexOf = it.indexOf(node);
        if (indexOf === null) return null;
        return [x, indexOf];
      };
      const f22 = f2(nodes);
      if (f22 !== null) {
        found = f22;
        break;
      }
    }
    if (found === null) return false;
    const list = pinned(found[0].copy());
    const at = found[1];
    if (side === Side.Left) {
      const iterator = pinned(list.copy());
      let holds: boolean = false;
      let count = 0;
      while (count < at) {
        const it = iterator.next();
        if (it === undefined) break;
        count++;
        if (!this.shouldContinue()) break;
        if (it !== null && this.matchesNode(selector, it)) {
          holds = true;
          break;
        }
      }
      return holds;
    }
    const iterator = pinned(list.copy());
    let holds: boolean = false;
    let count = 0;
    for (let it = iterator.next(); it !== undefined; it = iterator.next()) {
      if (!(count++ >= at + 1)) continue;
      if (!this.shouldContinue()) break;
      if (it !== null && this.matchesNode(selector, it)) {
        holds = true;
        break;
      }
    }
    return holds;
  }

  /** `adjacent` */
  hasAdjacent(this: Pinned<Matcher>, node: VNode, selector: u32, side: Side): boolean {
    const dialect = this.dialect;
    const parent = this.parent(node);
    const all: Lasting<FieldEntry[]> = parent !== null ? nodeTypeFields(parent.nodeType()) : [];
    let found: [Pinned<Nodes>, usize] | null = null;
    for (const item of all) {
      if (!item.isChild) break;
      if (!item.isIn(dialect)) continue;
      const f = (it: FieldEntry): Pinned<Nodes> | null => {
        if (parent === null) return null;
        const value = it.get(parent);
        if (value.kind === ValueKind.Nodes) return value.value.copy().copy();
        return null;
      };
      const nodes = f(item);
      if (nodes === null) continue;
      const f2 = (it: Pinned<Nodes>): [Pinned<Nodes>, usize] | null => {
        const x = pinned(it.copy());
        const indexOf = it.indexOf(node);
        if (indexOf === null) return null;
        return [x, indexOf];
      };
      const f22 = f2(nodes);
      if (f22 !== null) {
        found = f22;
        break;
      }
    }
    if (found === null) return false;
    const list = pinned(found[0].copy());
    const at = found[1];
    const neighbor: usize | null = side === Side.Left ? (at >= 1 ? at - 1 : null) : at + 1;
    const x: VNode | null | undefined = neighbor !== null ? list.get(neighbor) : undefined;
    const neighbor2 = x !== undefined ? x : null;
    return neighbor2 !== null && this.matchesNode(selector, neighbor2);
  }

  /** `nthChild` */
  isNthChild(this: Pinned<Matcher>, node: VNode, nth: i32): boolean {
    const dialect = this.dialect;
    const parent = this.parent(node);
    const all: Lasting<FieldEntry[]> = parent !== null ? nodeTypeFields(parent.nodeType()) : [];
    let found: boolean = false;
    for (const item of all) {
      if (!item.isChild) break;
      if (!item.isIn(dialect)) continue;
      const f = (it: FieldEntry): Pinned<Nodes> | null => {
        if (parent === null) return null;
        const value = it.get(parent);
        if (value.kind === ValueKind.Nodes) return value.value.copy().copy();
        return null;
      };
      const list = f(item);
      if (list === null) continue;
      let at: usize | null;
      if (nth === 0) {
        at = null;
      } else if (nth >= 1) {
        at = usizeOfInt(nth) - 1;
      } else {
        const len = list.len();
        const y = Math.abs(nth);
        at = len >= y ? len - y : null;
      }
      const x = at !== null ? list.get(at) : undefined;
      if (x !== undefined && x !== null && x.equals(node)) {
        found = true;
        break;
      }
    }
    return found;
  }

  has(this: Pinned<Matcher>, selectors: Lasting<u32[]>, isAboutChildren: boolean, node: VNode, nodeType: NodeType): boolean {
    const inside = pinned(new Matcher(this.program, this.dialect, /* limit */ node, this.stack, this.isTooDeep));
    if (selectors.some(x => inside.matches(x, node, nodeType))) return true;
    const open = pinned(new Records<Children>(640));
    open.push(this.children(node, nodeType));
    for (;;) {
      const last = open.length - 1;
      if (!(open.length > 0 && this.shouldContinue())) break;
      const innermost = open.room[last];
      const child = innermost.next();
      if (child === null) {
        open.length > 0 ? pinned(open.pop()) : null;
        continue;
      }
      const nodeType = child.nodeType();
      if (selectors.some(x => inside.matches(x, child, nodeType))) return true;
      if (!isAboutChildren) open.push(this.children(child, nodeType));
    }
    return false;
  }

  matchesNode(this: Pinned<Matcher>, id: u32, node: VNode): boolean {
    "use inline";
    const op = id < this.program.ops.length ? this.program.ops.room[id] : null;
    return (op !== null && op.kind === OpKind.Wildcard) || this.matches(id, node, node.nodeType());
  }

  attribute(this: Pinned<Matcher>, path: Lasting<Key[]>, test: u32, first: Bound, node: VNode, nodeType: NodeType): boolean {
    const rest: Lasting<Key[]> = 1 <= path.length ? subarray(path, 1) : [];
    let value: Val;
    switch (first.kind) {
      case BoundKind.Entry: {
        const entry = first.value;
        value = this.follow(valFromField(node, entry, this.dialect), rest);
        break;
      }
      case BoundKind.Missing:
        value = { kind: ValKind.Undefined };
        break;
      case BoundKind.Field: {
        const field = first.value;
        const entry = nodeTypeField(nodeType, field);
        if (entry !== null) value = this.follow(valFromField(node, entry, this.dialect), rest);
        else value = { kind: ValKind.Undefined };
        break;
      }
      case BoundKind.No:
        value = this.follow({ kind: ValKind.Node, value: node }, path);
        break;
    }
    return this.test(test, value);
  }

  /** True if `node`, whose type is `nodeType`, matches selector `id`. */
  matches(this: Pinned<Matcher>, id: u32, node: VNode, nodeType: NodeType): boolean {
    const program = this.program;
    const op = id < program.ops.length ? program.ops.room[id] : null;
    if (op === null) return false;
    if (!isSafeToRecurse(this.stack)) {
      aim<boolean>(this.isTooDeep, true);
      return false;
    }
    if (op !== null && op.kind === OpKind.Wildcard) return true;
    if (op !== null && op.kind === OpKind.Identifier) {
      const wanted = op.nodeType !== 255 ? (op.nodeType as NodeType) : null;
      return wanted === nodeType;
    }
    if (op !== null && op.kind === OpKind.All) return op.value.of<u32>(program.lists.all()).every(x => this.matches(x, node, nodeType));
    if (op !== null && op.kind === OpKind.Any) return op.value.of<u32>(program.lists.all()).some(x => this.matches(x, node, nodeType));
    if (op !== null && op.kind === OpKind.NotAny) return !op.value.of<u32>(program.lists.all()).some(x => this.matches(x, node, nodeType));
    if (op !== null && op.kind === OpKind.Attribute) {
      const { path, test, first } = op;
      return this.attribute(path.of(program.keys.all()), test, first, node, nodeType);
    }
    if (op !== null && op.kind === OpKind.Child) {
      const { first: left, second: right } = op;
      if (!this.matches(right, node, nodeType)) return false;
      const parent = this.parent(node);
      return parent !== null && this.matchesNode(left, parent);
    }
    if (op === null) unreachable();
    return this.matchesOther(op, node, nodeType);
  }

  /**
   * The rest of `Matcher.matches`, split off so that the ops most selectors consist of need
   * little stack space.
   */
  matchesOther(this: Pinned<Matcher>, op: Op, node: VNode, nodeType: NodeType): boolean {
    "use noinline";
    const program = this.program;
    switch (op.kind) {
      case OpKind.Class: {
        const types = copied3U64(op.types);
        const excludesNamesOfMetaProperties = op.excludesNamesOfMetaProperties;
        const holds =
          typeSetContains(types, nodeType) &&
          !(
            excludesNamesOfMetaProperties &&
            nodeType === NodeType.Identifier &&
            isSomeAnd(this.parent(node), parent => parent.nodeType() === NodeType.MetaProperty)
          );
        return holds;
      }
      case OpKind.ExactNode:
        return this.limit !== null && this.limit.equals(node);
      case OpKind.Field: {
        const path = op.value;
        const path2 = path.of(program.keys.all());
        let sum: VNode | null = node;
        for (const item of path2) {
          if (sum === null) break;
          sum = this.parent(sum);
        }
        return sum !== null && this.isInPath(node, { kind: ValKind.Node, value: sum }, path2);
      }
      case OpKind.Has: {
        const { selectors, isAboutChildren } = op;
        return this.has(selectors.of<u32>(program.lists.all()), isAboutChildren, node, nodeType);
      }
      case OpKind.Descendant: {
        const { first: left, second: right } = op;
        if (!this.matches(right, node, nodeType)) return false;
        const iterator: Pinned<Successors<VNode>> = new Successors<VNode>(this.parent(node), it => this.parent(it));
        let found: boolean = false;
        for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
          if (!this.shouldContinue()) break;
          if (this.matchesNode(left, next)) {
            found = true;
            break;
          }
        }
        return found;
      }
      case OpKind.Sibling: {
        const { left, right, leftIsSubject } = op;
        return (
          (this.matches(right, node, nodeType) && this.hasSibling(node, left, Side.Left)) ||
          (leftIsSubject && this.matches(left, node, nodeType) && this.hasSibling(node, right, Side.Right))
        );
      }
      case OpKind.Adjacent: {
        const { left, right, rightIsSubject } = op;
        return (
          (this.matches(right, node, nodeType) && this.hasAdjacent(node, left, Side.Left)) ||
          (rightIsSubject && this.matches(left, node, nodeType) && this.hasAdjacent(node, right, Side.Right))
        );
      }
      case OpKind.NthChild: {
        const nth = op.value;
        return this.isNthChild(node, nth);
      }
      default:
        // `matches` handles the others.
        return false;
    }
  }
}

const enum Side {
  Left,
  Right,
}

/** A node's children, in visitor key order. */
class Children implements Value {
  constructor(
    public node: VNode,
    public entries: Lasting<FieldEntry[]>,
    public list: Pinned<Nodes> | null,
    public dialect: Dialect,
  ) {}

  moved(): Children {
    return new Children(this.node, this.entries, this.list === null ? null : pinned(this.list.copy()), this.dialect);
  }

  become(this: Pinned<Children>, other: Children): void {
    this.node = other.node;
    this.entries = other.entries;
    this.list = other.list === null ? null : pinned(other.list.copy());
    this.dialect = other.dialect;
  }

  next(this: Pinned<Children>): VNode | null {
    for (;;) {
      const list = this.list;
      if (list !== null) {
        let child: VNode | null = null;
        for (let next = list.next(); next !== undefined; next = list.next()) {
          if (next === null) continue;
          child = next;
          break;
        }
        if (child !== null) return child;
      }
      this.list = null as Pinned<Nodes> | null;
      const left = this.entries;
      if (left.length > 0) this.entries = subarray(left, 1);
      if (!(left.length > 0 && left[0].isChild)) return null;
      const entry = left[0];
      if (!entry.isIn(this.dialect)) continue;
      const value = entry.get(this.node);
      if (value.kind === ValueKind.Node) return value.value;
      if (value.kind === ValueKind.Nodes) this.list = value.value.copy().copy();
    }
  }
}
