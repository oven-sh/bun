"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { u64 } from "dough";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { u8Cmp } from "../../common/answers.ts";
import { nodeTypeField } from "../estree/index.ts";
import type { NodeType } from "../estree/schema.ts";
import { copied3U64 } from "../members.ts";
import {
  type Bound,
  BoundKind,
  type Op,
  OpKind,
  type Program,
  Run,
  copyOp,
  propertyIsNodeProperty,
  typeSetIntersection,
  typeSetOf,
  typeSetUnion,
  withFirstOfOp,
} from "./program.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";

const COST_TABLE: Inline<Bytes, 16> = new Uint8Array([0, 1, 1, 1, 1, 3, 4, 4, 4, 5, 4, 4, 4, 4, 2, 3]);

/** The results of ESLint's `analyzeParsedSelector`. */
export class Analysis implements Value {
  constructor(
    /** The number of attributes, fields and `:nth-child()`s. */
    public attributeCount: u32,
    /** The number of type names. */
    public identifierCount: u32,
    /**
     * True if so many combinators are chained that they don't fit on the stack. `esquery` throws
     * when it matches.
     */
    public isTooDeep: boolean,
  ) {}

  static default(): Analysis {
    return new Analysis(0, 0, false);
  }

  /** ESLint's `analyzeSelector`: the node types that selector `id` can match. `null` means any. */
  analyze(this: Pinned<Analysis>, program: Pinned<Program>, id: u32): Lasting<u64[]> | null {
    if (!isSafeToRecurse(init())) {
      this.isTooDeep = true;
      return null;
    }
    if (id >= program.ops.length) return null;
    const op = program.ops.room[id];
    let left: u32;
    let right: u32;
    switch (op.kind) {
      case OpKind.Identifier: {
        const nodeType = op.nodeType !== 255 ? (op.nodeType as NodeType) : null;
        const isExact = op.isExact;
        this.identifierCount = (this.identifierCount + 1) >>> 0;
        const x = nodeType !== null && isExact ? typeSetOf([nodeType]) : null;
        return x !== null ? x : [0n, 0n, 0n];
      }
      case OpKind.NotAny:
        for (const it of op.value.of<u32>(program.lists.all())) this.analyze(program, it);
        return null;
      case OpKind.Any: {
        const list = op.value;
        let union: Lasting<u64[]> | null = [0n, 0n, 0n];
        for (const it of list.of<u32>(program.lists.all())) {
          const types = this.analyze(program, it);
          union = union !== null && types !== null ? typeSetUnion(union.slice(), types.slice()) : null;
        }
        return union === null ? null : union.slice();
      }
      case OpKind.All: {
        const list = op.value;
        let intersection: Lasting<u64[]> | null = null as Lasting<u64[]> | null;
        for (const it of list.of<u32>(program.lists.all())) {
          const types = this.analyze(program, it);
          if (types !== null) intersection = intersection !== null ? typeSetIntersection(intersection.slice(), types) : copied3U64(types);
        }
        return intersection === null ? null : intersection.slice();
      }
      case OpKind.Attribute:
      case OpKind.Field:
      case OpKind.NthChild:
        this.attributeCount = (this.attributeCount + 1) >>> 0;
        return null;
      case OpKind.Child: {
        const { first: left2, second: right2 } = op;
        left = left2;
        right = right2;
        break;
      }
      case OpKind.Descendant: {
        const { first: left2, second: right2 } = op;
        left = left2;
        right = right2;
        break;
      }
      case OpKind.Sibling: {
        const { left: left2, right: right2 } = op;
        left = left2;
        right = right2;
        break;
      }
      case OpKind.Adjacent: {
        const { left: left2, right: right2 } = op;
        left = left2;
        right = right2;
        break;
      }
      case OpKind.Class:
        if (op.isFunctionClass) {
          const types = copied3U64(op.types);
          return types.slice();
        }
        return null;
      case OpKind.Wildcard:
      case OpKind.ExactNode:
      case OpKind.Has:
      case OpKind.UnknownClass:
        return null;
    }
    this.analyze(program, left);
    return this.analyze(program, right);
  }
}

/**
 * The node types that `esquery` can match against selector `id`. `null` means any.
 *
 * ESLint's analysis can't replace this: it goes by how names are spelled, and it only knows one class.
 */
export function possibleTypes(program: Pinned<Program>, id: u32): Lasting<u64[]> | null {
  if (id >= program.ops.length) return null;
  const op = program.ops.room[id];
  let left: u32;
  let right: u32;
  let isEither: boolean;
  switch (op.kind) {
    case OpKind.Identifier: {
      const nodeType = op.nodeType !== 255 ? (op.nodeType as NodeType) : null;
      const x = nodeType !== null ? typeSetOf([nodeType]) : null;
      return x !== null ? x : [0n, 0n, 0n];
    }
    case OpKind.Class: {
      const types = copied3U64(op.types);
      return types.slice();
    }
    case OpKind.UnknownClass:
      return [0n, 0n, 0n];
    case OpKind.Any: {
      const all = op.value.of<u32>(program.lists.all());
      let sum: Lasting<u64[]> | null = [0n, 0n, 0n];
      for (const item of all) {
        const a: Lasting<u64[]> | null = sum === null ? null : sum.slice();
        const b = possibleTypes(program, item);
        sum = a !== null && b !== null ? typeSetUnion(a.slice(), b.slice()) : null;
      }
      return sum;
    }
    case OpKind.All: {
      const all = op.value.of<u32>(program.lists.all());
      let sum: Lasting<u64[]> | null = null;
      for (const item of all) {
        const other = possibleTypes(program, item);
        if (other === null) continue;
        sum = sum === null ? other : typeSetIntersection(sum.slice(), other);
      }
      return sum;
    }
    case OpKind.Child: {
      const right = op.second;
      return possibleTypes(program, right);
    }
    case OpKind.Descendant: {
      const right = op.second;
      return possibleTypes(program, right);
    }
    case OpKind.Sibling: {
      const { left: left2, right: right2, leftIsSubject: isEither2 } = op;
      left = left2;
      right = right2;
      isEither = isEither2;
      break;
    }
    case OpKind.Adjacent: {
      const { left: left2, right: right2, rightIsSubject: isEither2 } = op;
      left = left2;
      right = right2;
      isEither = isEither2;
      break;
    }
    default:
      return null;
  }
  if (isEither) {
    const a = possibleTypes(program, left);
    const b = possibleTypes(program, right);
    return a !== null && b !== null ? typeSetUnion(a.slice(), b.slice()) : null;
  }
  return possibleTypes(program, right);
}

/**
 * ESLint's `isAlwaysMatchingSelector`: true if every node of a type that selector `id` can match
 * does match.
 */
export function alwaysMatches(program: Pinned<Program>, id: u32): boolean {
  const op = id < program.ops.length ? program.ops.room[id] : null;
  if (op !== null && (op.kind === OpKind.Identifier || op.kind === OpKind.Wildcard)) return true;
  if (op !== null && op.kind === OpKind.Any) return op.value.of<u32>(program.lists.all()).every(x => alwaysMatches(program, x));
  return false;
}

/** A rough cost of testing a node against `op`. */
function cost(op: Op): u8 {
  return COST_TABLE[op.kind];
}

function costOfOp(ops: Lasting<Op[]>, id: u32): u8 {
  return id < ops.length ? cost(ops[id]) : 0;
}

/** Rewrites `program` to get the same matches with less work. */
export function optimize(program: Pinned<Program>): void {
  const end = program.ops.length;
  for (let id = 0; id < end; id++) {
    const op = program.ops.room[id];
    switch (op.kind) {
      case OpKind.All: {
        const list = op.value;
        const ops = program.ops;
        const costOf2 = (id: u32): u8 => costOfOp(ops.all(), id);
        sortSliceByKey(list.ofMut(program.lists.all()), costOf2, u8Cmp);
        bind(program, list);
        // `*` adds nothing, unless it's the only selector.
        const all = list.of<u32>(program.lists.all());
        let count = 0;
        for (const item of all) {
          if (costOfOp(program.ops.all(), item) !== 0) break;
          count++;
        }
        const wildcards = count >>> 0;
        const skipped = Math.min(wildcards, Math.max(list.len - 1, 0));
        const rest: Run = new Run((list.start + skipped) >>> 0, (list.len - skipped) >>> 0);
        const x = rest.of<u32>(program.lists.all());
        const op2: Op =
          x.length === 1
            ? x[0] < program.ops.length
              ? copyOp(program.ops.room[x[0]])
              : { kind: OpKind.All, value: rest }
            : { kind: OpKind.All, value: rest };
        program.ops.room[id] = op2;
        continue;
      }
      case OpKind.Attribute:
        if (op.first.kind === BoundKind.No) {
          const { path, test } = op;
          const all = path.of(program.keys.all());
          if (all.length > 0 && !propertyIsNodeProperty(all[0].property)) {
            const key = all[0];
            const field = key.field;
            const first: Bound = field !== null ? { kind: BoundKind.Field, value: field } : { kind: BoundKind.Missing };
            program.ops.room[id] = { kind: OpKind.Attribute, path, test, first } as Op;
          }
          continue;
        }
        break;
      case OpKind.Has: {
        const selectors = op.selectors;
        const all = selectors.of<u32>(program.lists.all());
        let isAboutChildren: boolean = true;
        for (const item of all) {
          const op = item < program.ops.length ? program.ops.room[item] : null;
          if (op !== null && op.kind === OpKind.Child) {
            const left = op.first;
            const op2 = left < program.ops.length ? program.ops.room[left] : null;
            if (op2 !== null && op2.kind === OpKind.ExactNode) continue;
          }
          isAboutChildren = false;
          break;
        }
        program.ops.room[id] = { kind: OpKind.Has, selectors, isAboutChildren } as Op;
        continue;
      }
    }
  }
}

/**
 * `all` is a list of selectors that a node has to match all of. If one of them is a type name, the
 * first key of each attribute is resolved as a field of that type.
 */
function bind(program: Pinned<Program>, all: Run): void {
  const { ops, lists, keys } = program;
  const all2 = all.of<u32>(lists.all());
  let found: NodeType | null = null;
  for (const item of all2) {
    const op = item < ops.length ? ops.room[item] : null;
    if (op !== null && op.kind === OpKind.Identifier) {
      const nodeType = op.nodeType !== 255 ? (op.nodeType as NodeType) : null;
      if (nodeType !== null) {
        found = nodeType;
        break;
      }
    }
  }
  if (found === null) return;
  for (const id of all2) {
    const x = id < ops.length ? ops.room[id] : null;
    if (x !== null && x.kind === OpKind.Attribute) {
      const path = x.path;
      let first = x.first;
      const pathKeys = path.of(keys.all());
      if (pathKeys.length > 0) {
        const key = pathKeys[0];
        if (!propertyIsNodeProperty(key.property)) {
          const keyField = key.field;
          const entry = keyField !== null ? nodeTypeField(found, keyField) : null;
          first = entry !== null ? { kind: BoundKind.Entry, value: entry } : { kind: BoundKind.Missing };
          ops.room[id] = withFirstOfOp(ops.room[id], first);
        }
      }
    }
  }
}
