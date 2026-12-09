"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { cut, isText } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { partitionPoint } from "../../../rust/vec.ts";
import { exprTag, isInErrorType, parents } from "../../ahead.ts";
import { hasSyntheticNodes, isInJsdoc, jsdocCastOperand } from "./index.ts";
import { type PatTag, patTagOf } from "./pat.ts";
import { type StmtTag, stmtTagOf, wrappedIn } from "./stmt.ts";
import { type TypeTag, typeTagOf } from "./ty.ts";
import type { File } from "../runner.ts";
import { ParentKind, PatParentKind, scopeIdIsSome } from "../../sema/bind/index.ts";
import {
  type Expr,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  type ExprTag,
  ModuleNameKind,
  type Pat,
  type PatId,
  PatKindTag,
  type PropId,
  type StmtId,
  StmtKindTag,
  fnIdIsSome,
} from "../../sema/hir.ts";

/** Used in place of the kind for an element that isn't a node. See `File.expr_tags_in_tree`. */
export const NOT_IN_TREE: u8 = 255;

/**
 * Fills `out` with the kind, as a number, of each element of the HIR vector, or `NOT_IN_TREE` for an
 * element that isn't a node.
 */
export function patTagsInTree(self: File, out: Pinned<Buf>): void {
  const end = self.hir.pats.length;
  out.length = 0;
  // Most files have no synthesized nodes, so they skip that check entirely.
  if (hasSyntheticNodes(self)) {
    for (let i = 0; i < end; i++) {
      const i2 = i >>> 0;
      out.push(patTagInTree(self, i2, true) ?? NOT_IN_TREE);
    }
    return;
  }
  for (let i = 0; i < end; i++) {
    const i2 = i >>> 0;
    out.push(patTagInTree(self, i2, false) ?? NOT_IN_TREE);
  }
}

/**
 * Fills `out` with the kind, as a number, of each element of the HIR vector, or `NOT_IN_TREE` for an
 * element that isn't a node.
 */
export function stmtTagsInTree(self: File, out: Pinned<Buf>): void {
  const end = self.hir.stmts.length;
  out.length = 0;
  // Most files have no synthesized nodes, so they skip that check entirely.
  if (hasSyntheticNodes(self)) {
    for (let i = 0; i < end; i++) {
      const i2 = i >>> 0;
      out.push(stmtTagInTree(self, i2, true) ?? NOT_IN_TREE);
    }
    return;
  }
  for (let i = 0; i < end; i++) {
    const i2 = i >>> 0;
    out.push(stmtTagInTree(self, i2, false) ?? NOT_IN_TREE);
  }
}

/**
 * Fills `out` with the kind, as a number, of each element of the HIR vector, or `NOT_IN_TREE` for an
 * element that isn't a node.
 */
export function typeTagsInTree(self: File, out: Pinned<Buf>): void {
  const end = self.hir.types.length;
  out.length = 0;
  // Most files have no synthesized nodes, so they skip that check entirely.
  if (hasSyntheticNodes(self)) {
    for (let i = 0; i < end; i++) {
      const i2 = i >>> 0;
      out.push(typeTagInTree(self, i2, true) ?? NOT_IN_TREE);
    }
    return;
  }
  for (let i = 0; i < end; i++) {
    const i2 = i >>> 0;
    out.push(typeTagInTree(self, i2, false) ?? NOT_IN_TREE);
  }
}

/** Like `File.expr_tags_in_tree`, but stores `encode(kind, expression)` instead of the kind. */
export function exprTagsInTreeAs(self: File, out: Pinned<Buf>, encode: (a: ExprTag, b: Expr) => u8): void {
  const all = self.hir.exprs;
  out.length = 0;
  if (hasSyntheticNodes(self)) {
    for (let i = 0; i < all.length; i++) {
      const raw = all[i];
      const tag = exprTagInTree(self, i >>> 0, true);
      out.push(tag !== null ? encode(tag, raw) : NOT_IN_TREE);
    }
    return;
  }
  for (let i = 0; i < all.length; i++) {
    const raw = all[i];
    const tag = exprTagInTree(self, i >>> 0, false);
    out.push(tag !== null ? encode(tag, raw) : NOT_IN_TREE);
  }
}

/**
 * True if the file may have an `ExprKind.Missing`: a hole in an array, the empty `{}`
 * of JSX. `false` is certain.
 */
export function mayHaveMissingExprs(self: File): boolean {
  "use inline";
  const counts = self.bound.exprKindCounts;
  let sum: usize = 0;
  for (const count of counts) sum += count;
  return counts.length === 0 || sum !== self.hir.exprs.length;
}

/** The kind of the expression at index `i` in the HIR. `null` if it isn't a node. */
export function exprInTree(self: File, i: usize): ExprTag | null {
  return exprTagInTree(self, i >>> 0, true);
}

/** The kind of the type at index `i` in the HIR. `null` if it isn't a node. */
export function typeInTree(self: File, i: usize): TypeTag | null {
  return typeTagInTree(self, i >>> 0, true);
}

/** The kind of the pattern at index `i` in the HIR. `null` if it isn't a node. */
export function patInTree(self: File, i: usize): PatTag | null {
  return patTagInTree(self, i >>> 0, true);
}

/** `MAY_BE_SYNTHETIC`, here and below, means the file may have nodes synthesized from JSDoc comments. */
function isInSource<MAY_BE_SYNTHETIC extends Exact<boolean>>(self: File, pos: u32, mayBeSynthetic: MAY_BE_SYNTHETIC): boolean {
  "use inline";
  return !mayBeSynthetic || !isInJsdoc(self, pos);
}

function exprTagInTree<MAY_BE_SYNTHETIC extends Exact<boolean>>(self: File, i: u32, mayBeSynthetic: MAY_BE_SYNTHETIC): ExprTag | null {
  "use inline";
  if (i >= self.hir.exprs.length) return null;
  const raw = self.hir.exprs[i];
  const attributes = self.hir.importAttributes;
  const holds = self.bound.parentOfExpr(i).kind !== ParentKind.None && raw.kind.kind !== ExprKindTag.Missing;
  const isNode =
    holds &&
    isInSource(self, raw.pos, mayBeSynthetic) &&
    (!mayBeSynthetic || jsdocCastOperand(self, i) === null) &&
    (attributes.length === 0 || (raw.kind as ExprKind).kind !== ExprKindTag.Object || !isImportAttributes(self, i));
  return isNode ? exprTag(self, i, raw) : null;
}

function stmtTagInTree<MAY_BE_SYNTHETIC extends Exact<boolean>>(self: File, i: u32, mayBeSynthetic: MAY_BE_SYNTHETIC): StmtTag | null {
  "use inline";
  if (i >= self.hir.stmts.length) return null;
  const raw = self.hir.stmts[i];
  const parentOfStmt = self.bound.parentOfStmt(i);
  const isNode =
    parentOfStmt.kind !== ParentKind.None &&
    isInSource(self, raw.start, mayBeSynthetic) &&
    wrappedIn(self, i) === null &&
    !isNestedNamespace(self, i);
  return isNode ? stmtTagOf(raw.kind) : null;
}

function typeTagInTree<MAY_BE_SYNTHETIC extends Exact<boolean>>(self: File, i: u32, mayBeSynthetic: MAY_BE_SYNTHETIC): TypeTag | null {
  "use inline";
  if (i >= self.hir.types.length) return null;
  const raw = self.hir.types[i];
  const isNode =
    i < self.bound.typeScope.length &&
    scopeIdIsSome(self.bound.typeScope[i]) &&
    isInSource(self, raw.pos, mayBeSynthetic) &&
    !isInErrorType(self, i);
  return isNode ? typeTagOf(raw.kind) : null;
}

function patTagInTree<MAY_BE_SYNTHETIC extends Exact<boolean>>(self: File, i: u32, mayBeSynthetic: MAY_BE_SYNTHETIC): PatTag | null {
  "use inline";
  if (i >= self.hir.pats.length) return null;
  const raw = self.hir.pats[i];
  const isBound = !(
    i >= self.bound.patParent.length ||
    (i < self.bound.patParent.length && self.bound.patParent[i].kind === PatParentKind.None)
  );
  const isNode = raw.kind.kind !== PatKindTag.Missing && isInSource(self, raw.pos, mayBeSynthetic) && (isBound || isThisName(self, i, raw));
  return isNode ? patTagOf(raw.kind) : null;
}

/** True if `pat` is the `this` of a `this` parameter whose function is a node. */
function isThisName(self: File, pat: PatId, raw: Pat): boolean {
  if (!(raw.pos <= raw.end && raw.end <= self.hir.text.length && isText(cut(self.hir.text, raw.pos, raw.end), "this"))) return false;
  const param = parents(self).ofThis(pat);
  return param !== null && param < self.bound.paramFn.length && fnIdIsSome(self.bound.paramFn[param]);
}

/** True if the statement `id` is the `B` of `namespace A.B`. Such a statement starts with its name. */
export function isNestedNamespace(self: File, id: StmtId): boolean {
  const stmt = id < self.hir.stmts.length ? self.hir.stmts[id] : null;
  if (stmt !== null && stmt.kind.kind === StmtKindTag.Module) {
    const m = stmt.kind.value;
    const start = stmt.start;
    const holds =
      m < self.hir.modules.length && holdsFor(self.hir.modules[m], it => it.namePos === start && it.name.kind === ModuleNameKind.Ident);
    return holds && self.bound.parentOfStmt(id).kind === ParentKind.Module;
  }
  return false;
}

/** True if `prop` is a `key: "value"` entry of `with { .. }`, which isn't an object property. */
export function isImportAttribute(self: File, prop: PropId): boolean {
  "use inline";
  return (
    self.hir.importAttributes.length !== 0 && prop < self.bound.propOwner.length && isImportAttributes(self, self.bound.propOwner[prop])
  );
}

/** True if `object` is the `{ .. }` of import attributes, which isn't a node. */
export function isImportAttributes(self: File, object: ExprId): boolean {
  return indexOfImportAttributes(self, object) !== null;
}

/**
 * The index in `Hir.importAttributes` of the clause whose `{ .. }` is `object`. The list is sorted by keyword
 * position, and there can't be another keyword between a keyword and its `{`.
 */
export function indexOfImportAttributes(self: File, object: ExprId): usize | null {
  const start = object < self.hir.exprs.length ? self.hir.exprs[object].pos : 0;
  const all = self.hir.importAttributes;
  const x = partitionPoint(all, 0, all.length, it => it[0] < start);
  if (x < 1) return null;
  const index = x - 1;
  if (index >= all.length) return null;
  return all[index][1] === object ? index : null;
}
