"use on demand";
"use among threads";
import { charInBytes } from "../../../rust/buf.ts";
import { type Bytes, cut, isAsciiLower } from "../../../rust/bytes.ts";
import { holdsFor, isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { isAsciiCode } from "../../../rust/formatting.ts";
import { ThrownUsize, allFrom } from "../../../rust/lists.ts";
import { defined } from "../../../rust/pointers.ts";
import { Records, copyRecords, partitionOfRecords } from "../../../rust/records.ts";
import { toUppercaseChar } from "../../../rust/texts.ts";
import { ScrapOfRecords, scrapOfLongs, scrapOfWords } from "../../../rust/scraps.ts";
import { Vec, filled, mappedList, partitionPoint, pinned, reversePart, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, int, subarray, u64, wrapU64 } from "dough";
import { indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { sortIndices } from "../../collections/index-sort.ts";
import { hasSyntheticNodes, isInJsdoc } from "../ast/index.ts";
import type { File } from "../runner.ts";
import {
  REFERENCE_FLAGS_INIT,
  REFERENCE_FLAGS_READ,
  REFERENCE_FLAGS_TYPE,
  REFERENCE_FLAGS_VALUE,
  REFERENCE_FLAGS_WRITE,
  type ReferenceFlags,
  ScopeKind,
  hasOxcScopes,
} from "./index.ts";
import { inCreationOrder as orderInCreationOrder } from "./order.ts";
import { BlockKind, type Cursor, NONE, type ScopeData, type ScopeTree, type Step, StepKind, isJavascriptMode } from "./scopes.ts";
import { DEEP_PATTERNS_PLAIN_STEPS, type DeepPatterns, TYPE, VALUE, Variables, type VariablesVariable } from "./variables.ts";
import { skipTrivia } from "../tokens/index.ts";
import { KNOWN_this, type SemaAtom, atomIsNone, empty } from "../../sema/atom.ts";
import { ParentKind, type PatParent, PatParentKind, scopeIdIsSome } from "../../sema/bind/index.ts";
import {
  EXPR_ID_NONE,
  type ExportSpecId,
  type Expr,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  ExprTag,
  FLAGS_REST,
  FN_ID_NONE,
  type ImportEqualsId,
  ImportEqualsTargetKind,
  type PatId,
  PatKindTag,
  PropKind,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  type TypeNodeId,
  TypeNodeKindTag,
  UnOp,
  exprIdCmp,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  patIdSome,
} from "../../sema/hir.ts";

let keptRawReference: PerThread<Pinned<ScrapOfRecords<RawReference>> | null> = null;
const scrapOfRawReference = (): Pinned<ScrapOfRecords<RawReference>> => (keptRawReference ??= pinned(new ScrapOfRecords<RawReference>()));

export function equalsReferenceSite(referenceSite: ReferenceSite, referenceSite2: ReferenceSite): boolean {
  switch (referenceSite.kind) {
    case ReferenceSiteKind.Expr:
      return referenceSite2.kind === ReferenceSiteKind.Expr && referenceSite.value === referenceSite2.value;
    case ReferenceSiteKind.Pat:
      return referenceSite2.kind === ReferenceSiteKind.Pat && referenceSite.value === referenceSite2.value;
    case ReferenceSiteKind.TypeName:
      return referenceSite2.kind === ReferenceSiteKind.TypeName && referenceSite.value === referenceSite2.value;
    case ReferenceSiteKind.Predicate:
      return referenceSite2.kind === ReferenceSiteKind.Predicate && referenceSite.value === referenceSite2.value;
    case ReferenceSiteKind.ImportEquals:
      return referenceSite2.kind === ReferenceSiteKind.ImportEquals && referenceSite.value === referenceSite2.value;
    case ReferenceSiteKind.ExportSpec:
      return referenceSite2.kind === ReferenceSiteKind.ExportSpec && referenceSite.value === referenceSite2.value;
    case ReferenceSiteKind.ExportAsNamespace:
      return referenceSite2.kind === ReferenceSiteKind.ExportAsNamespace && referenceSite.value === referenceSite2.value;
    case ReferenceSiteKind.JsxName:
      return referenceSite2.kind === ReferenceSiteKind.JsxName && referenceSite.value === referenceSite2.value;
    case ReferenceSiteKind.Declaration:
      return referenceSite2.kind === ReferenceSiteKind.Declaration && referenceSite.value === referenceSite2.value;
  }
}

/** Where a reference appears in the syntax. */
export const enum ReferenceSiteKind {
  /** An identifier expression. */
  Expr,
  /** The name of a declaration that gives it a value. */
  Pat,
  /** The first name in a type reference's entity name. */
  TypeName,
  /** The `x` of `x is T`. */
  Predicate,
  /** The `a` of `import x = a.b`. */
  ImportEquals,
  /** The `a` of `export { a }`. */
  ExportSpec,
  /** The `N` of `export as namespace N`. */
  ExportAsNamespace,
  /** The tag `A-b`, or part of the tag `a:b`, which the HIR stores as a string. Also the tag `this`. */
  JsxName,
  /** The name in the first declaration of the variable at this index, for JSX's implicit use of `React`. */
  Declaration,
}
export type ReferenceSite =
  | { readonly kind: ReferenceSiteKind.Expr; readonly value: ExprId }
  | { readonly kind: ReferenceSiteKind.Pat; readonly value: PatId }
  | { readonly kind: ReferenceSiteKind.TypeName; readonly value: TypeNodeId }
  | { readonly kind: ReferenceSiteKind.Predicate; readonly value: TypeNodeId }
  | { readonly kind: ReferenceSiteKind.ImportEquals; readonly value: ImportEqualsId }
  | { readonly kind: ReferenceSiteKind.ExportSpec; readonly value: ExportSpecId }
  | { readonly kind: ReferenceSiteKind.ExportAsNamespace; readonly value: StmtId }
  | { readonly kind: ReferenceSiteKind.JsxName; readonly value: ExprId }
  | { readonly kind: ReferenceSiteKind.Declaration; readonly value: u32 };

export class RawReference implements Value {
  constructor(
    public site: ReferenceSite,
    public pos: u32,
    public name: SemaAtom,
    /** An index into `Variables.list`. */
    public variable: u32,
    /** ESLint's `reference.from`. */
    public from: u32,
    /** ESLint's `reference.writeExpr`. */
    public write: ExprId,
    public flags: ReferenceFlags,
  ) {}

  moved(): RawReference {
    return new RawReference(this.site, this.pos, this.name, this.variable, this.from, this.write, this.flags);
  }

  become(this: Pinned<RawReference>, other: RawReference): void {
    this.site = other.site;
    this.pos = other.pos;
    this.name = other.name;
    this.variable = other.variable;
    this.from = other.from;
    this.write = other.write;
    this.flags = other.flags;
  }

  copy(): RawReference {
    return new RawReference(this.site, this.pos, this.name, this.variable, this.from, this.write, this.flags);
  }
}

export class References implements Value {
  constructor(
    /** In source order. */
    readonly all: Inline<Pinned<Records<RawReference>>>,
    /**
     * Indices into `all`, with each destructuring pattern's names before everything else in it.
     * Empty if that's the same as source order.
     */
    readonly visitingOrder: Inline<Pinned<Vec<u32>>>,
    /**
     * The references in `all` that aren't visited at their source position: the index, and the
     * position it's visited at.
     */
    readonly moved_: Inline<Pinned<Vec<[u32, u32]>>>,
    /**
     * Indices into `all` in the order the scope manager creates the references. `null` means the
     * same as `visitingOrder`. Computed on demand.
     */
    public inCreationOrder: Pinned<Vec<u32>> | null | undefined,
    /**
     * Indices into `all`, variable by variable, in `visitingOrder` order. The unresolved
     * references come after the last variable.
     */
    readonly byVariable: Inline<Pinned<Vec<u32>>>,
    /**
     * For each variable, the start of its references in `byVariable`. It has two more entries
     * than there are variables.
     */
    readonly variableStarts: Inline<Pinned<Vec<u32>>>,
    /** For each variable: `HAS_READ`, `HAS_WRITE`, `HAS_MODIFYING_WRITE`. */
    readonly marks: Inline<Pinned<Vec<u32>>>,
    /**
     * For each identifier expression, the index in `Variables.list` of the value that the name
     * resolves to at that position.
     */
    readonly exprVariables: Inline<Pinned<Vec<u32>>>,
    /**
     * Indices into `all`, scope by scope, in `inCreationOrder` order, and the start of each scope's
     * references. Computed on demand.
     */
    public byScope: [Pinned<Vec<u32>>, Pinned<Vec<u32>>] | null,
    /** The same in `visitingOrder` order, used as long as nothing has requested `byScope`. */
    public byScopeInSomeOrder: [Pinned<Vec<u32>>, Pinned<Vec<u32>>] | null,
    readonly scopeCount: usize,
    /** The unresolved references, by name and then in that order. Computed on demand. */
    public unresolvedByName: Pinned<Vec<u32>> | null,
  ) {}

  static new(file: File, tree: Pinned<ScopeTree>, variables: Pinned<Variables>): References {
    const hir = file.hir;
    const isJavascript = isJavascriptMode(file);
    const collector = pinned(
      new Collector(
        file,
        isJavascript,
        /* found */ scrapOfRawReference().roomy(0 + Math.trunc(hir.pats.length / 2), hir.pats.length + 16),
        /* typeNames */ scrapOfLongs().roomy(0 + Math.trunc(hir.types.length / 2), hir.types.length),
      ),
    );
    collector.patterns(tree, variables.deepPatterns);
    collector.typeQueryOperands();
    collector.exportSpecifiers();
    if (hir.jsx.length !== 0) collector.jsxNames();
    if (!isJavascript) {
      collector.types(tree);
      if (hir.jsx.length !== 0) collector.jsxPragmas(tree, variables);
    }
    // Each part is already nearly sorted. References at the same position keep their order.
    sortByPos(collector.found.all());
    // More wouldn't fit next to the marks in `Resolver.counts`.
    const found = collector.found.length + collector.typeNames.length;
    if (hir.exprs.length + found >= COUNT) {
      collector.found.length = 0;
      collector.typeNames.length = 0;
    }
    const merge = pinned(collector.merge(tree, variables));
    const { all, exprVariables, counts, moved_: moved, isVisitingOrder, movedOnDemand } = merge;
    const countsAll = counts.all();
    const marks = pinned(scrapOfWords().roomy(Math.max(countsAll.length - 1, 0)));
    for (let i = 1; i < countsAll.length; i++) marks.push((countsAll[i] & ~COUNT) >>> 0);
    const all2 = counts.all();
    for (let i = 0; i < all2.length; i++) all2[i] &= COUNT;
    const visitingOrder = pinned(new Vec<u32>());
    if (!isVisitingOrder) {
      const rawReferences = all.all();
      const visits = pinned(scrapOfWords().roomy(rawReferences.length));
      for (const rawReference of rawReferences) visits.push(rawReference.pos);
      const movedAll = moved.all();
      for (const [index, visit] of movedAll) visits.room[index] = visit;
      const end = all.length;
      for (let item = 0; item < end; item++) visitingOrder.push(item);
      sortIndices(visitingOrder.all(), (a, b) => {
        return orderOf(visits.room[a], visits.room[b]);
      });
    }
    moved.add(movedOnDemand.all());
    const key: Key = { kind: KeyKind.Variable, value: variables.list.length };
    const [byVariable, variableStarts]: [Pinned<Vec<u32>>, Pinned<Vec<u32>>] = groupBy(all.all(), visitingOrder.all(), counts, key);
    return new References(
      all.moved(),
      visitingOrder.moved(),
      moved.moved(),
      /* inCreationOrder */ undefined,
      byVariable.moved(),
      variableStarts.moved(),
      marks.moved(),
      exprVariables.moved(),
      /* byScope */ null,
      /* byScopeInSomeOrder */ null,
      /* scopeCount */ tree.scopes.length,
      /* unresolvedByName */ null,
    );
  }

  static group(indices: Lasting<u32[]>, starts: Lasting<u32[]>, from: usize, to: usize): Lasting<u32[]> {
    "use inline";
    const at = to + 1;
    if (from < starts.length && at < starts.length) {
      const start = starts[from];
      const end = starts[at];
      return start <= end && end <= indices.length ? subarray(indices, start, end) : [];
    }
    return [];
  }

  /** The references to the variable at `index` in `Variables.list`. */
  ofVariable(this: Pinned<References>, index: u32): Lasting<u32[]> {
    "use inline";
    return References.group(this.byVariable.all(), this.variableStarts.all(), index, index);
  }

  /** The index in `Variables.list` of the value that the identifier `e` resolves to. */
  variableOfExpr(this: Pinned<References>, e: ExprId): u32 | null {
    "use inline";
    return e < this.exprVariables.length && this.exprVariables.room[e] !== NONE ? this.exprVariables.room[e] : null;
  }

  /**
   * Indices into `all`, with each destructuring pattern's names before everything else in it.
   * Empty if that's `all`'s order.
   */
  getVisitingOrder(this: Pinned<References>): Lasting<u32[]> {
    return this.visitingOrder.all();
  }

  /** Indices into `all` in the order the scope manager creates the references. Empty if that's `all`'s order. */
  withInCreationOrder(this: Pinned<References>, file: File): Lasting<u32[]> {
    if (this.inCreationOrder === undefined) this.inCreationOrder = orderInCreationOrder(file, this.all.all(), this.moved_.all());
    const made = defined(this.inCreationOrder);
    return made !== null ? made.all() : this.visitingOrder.all();
  }

  /** True if the variable at `index` in `Variables.list` has one of `marks`. */
  hasMark(this: Pinned<References>, index: u32, marks: u32): boolean {
    "use inline";
    return index < this.marks.length && (this.marks.room[index] & marks) !== 0;
  }

  unresolved(this: Pinned<References>): Lasting<u32[]> {
    "use inline";
    const last = Math.max(this.variableStarts.length - 2, 0);
    return References.group(this.byVariable.all(), this.variableStarts.all(), last, last);
  }

  /** The unresolved references to `name`. */
  unresolvedNamed(this: Pinned<References>, name: SemaAtom): Lasting<u32[]> {
    if (this.unresolvedByName === null) {
      // The name and the list index are packed into one number. That way references with the
      // same name keep their order, and this `u64` sort is already compiled for other lists.
      const unresolved = this.unresolved();
      const keys = pinned(scrapOfLongs().roomy(unresolved.length));
      for (let i = 0; i < unresolved.length; i++) keys.push(wrapU64(u64(this.all.room[unresolved[i]].name) << 32n) | u64(i));
      sortPart(keys.room, 0, keys.length, (x, y) => orderOf(x, y));
      this.unresolvedByName = mappedList<u64, u32>(keys.all(), item => unresolved[int(item & 0xffffffffn)]);
    }
    const sorted = this.unresolvedByName;
    const start = partitionPoint(sorted.room, 0, sorted.length, given => this.all.room[given].name < name);
    const len = partitionPoint(sorted.room, start, sorted.length, given => this.all.room[given].name === name);
    return subarray(sorted.room, start, start + len);
  }

  /** `byScope`, in `order`. */
  groupByScope(this: Pinned<References>, order: Lasting<u32[]>): [Pinned<Vec<u32>>, Pinned<Vec<u32>>] {
    const counts = pinned(scrapOfWords().filled(this.scopeCount + 1, 0));
    for (const item of this.all.all()) {
      const at = item.from + 1;
      counts.room[at] = (counts.room[at] + 1) >>> 0;
    }
    return groupBy(this.all.all(), order, counts, { kind: KeyKind.Scope });
  }

  /** The references in the scopes `first..=last`, with each scope's in creation order. */
  inScopes(this: Pinned<References>, file: File, first: u32, last: u32): Lasting<u32[]> {
    this.byScope ??= this.groupByScope(this.withInCreationOrder(file));
    const [byScope, starts] = this.byScope;
    return References.group(byScope.all(), starts.all(), first, last);
  }

  /** Same, for callers that don't care about the order, which then isn't computed. */
  inScopesInSomeOrder(this: Pinned<References>, first: u32, last: u32): Lasting<u32[]> {
    const made = this.byScope;
    let x: [Pinned<Vec<u32>>, Pinned<Vec<u32>>];
    if (made !== null) {
      x = made;
    } else {
      this.byScopeInSomeOrder ??= this.groupByScope(this.visitingOrder.all());
      x = this.byScopeInSomeOrder!;
    }
    const [byScope, starts] = x;
    return References.group(byScope.all(), starts.all(), first, last);
  }

  /** Same, in `visitingOrder` order, regardless of what else has been requested. */
  inScopeAsVisited(this: Pinned<References>, scope: u32): Lasting<u32[]> {
    this.byScopeInSomeOrder ??= this.groupByScope(this.visitingOrder.all());
    const [byScope, starts] = this.byScopeInSomeOrder;
    return References.group(byScope.all(), starts.all(), scope, scope);
  }

  /** The first reference at `pos`. */
  at(this: Pinned<References>, pos: u32): Pinned<RawReference> | null {
    const at = partitionOfRecords(this.all.room, 0, this.all.length, it => it.pos < pos);
    return at < this.all.length && this.all.room[at].pos === pos ? this.all.room[at] : null;
  }
}

const READ: ReferenceFlags = REFERENCE_FLAGS_READ | REFERENCE_FLAGS_VALUE;
const WRITE: ReferenceFlags = REFERENCE_FLAGS_WRITE | REFERENCE_FLAGS_VALUE;

/** How an identifier expression is used. */
const enum AccessKind {
  Read,
  /** `a += value`, `a++` */
  ReadWrite,
  /** The assigned values are written to `access`'s `values` argument, in the order of ESLint's references. */
  Write,
}
type Access =
  | { readonly kind: AccessKind.Read }
  | { readonly kind: AccessKind.ReadWrite; readonly value: ExprId }
  | { readonly kind: AccessKind.Write; readonly start: u32; readonly isInPattern: boolean };

/** Some reference to the variable reads it. */
export const HAS_READ: u32 = 1 << 29;

/** Some reference writes it. */
export const HAS_WRITE: u32 = 1 << 30;

/** Some reference writes it, other than its declaration. */
export const HAS_MODIFYING_WRITE: u32 = (1 << 31) >>> 0;

const COUNT: u32 = HAS_READ - 1;

/**
 * Sorts by position. References at the same position keep their order. The sort runs on numbers
 * that pack each one's position and list index, because that `u64` sort is already compiled for
 * other lists.
 */
function sortByPos(found: Lasting<RawReference[]>): void {
  "use noinline";
  if (
    allFrom(1, found.length, i => {
      return orderOf(found[i - 1].pos, found[i].pos) <= 0;
    })
  ) {
    return;
  }
  const count = found.length;
  const keys = pinned(scrapOfLongs().roomy(count));
  for (let i = 0; i < count; i++) {
    const at: u64 = 0n + u64(i);
    keys.push(wrapU64(u64(found[i].pos) << 32n) | at);
  }
  sortPart(keys.room, 0, keys.length, (x, y) => orderOf(x, y));
  const all = keys.all();
  const sorted = pinned(scrapOfRawReference().roomy(count));
  for (const item of all) {
    const at = int(item & 0xffffffffn);
    if (at >= found.length) continue;
    sorted.push(found[at].copy());
  }
  copyRecords<RawReference>(found, 0, sorted.all(), x => pinned(x.copy()));
}

/**
 * Sorts numbers that are each close to their final position, with an insertion sort. If that turns
 * out to take many moves, it falls back to the standard library's sort.
 */
export function sortNearlySorted(numbers: Lasting<u64[]>): void {
  let moves: usize = 0;
  const end = numbers.length;
  for (let at = 1; at < end; at++) {
    const number = numbers[at];
    let to: usize = at;
    while (to > 0 && numbers[to - 1] > number) {
      numbers[to] = numbers[to - 1];
      to--;
    }
    numbers[to] = number;
    moves += at - to;
    if (moves > 8 * numbers.length) {
      sortPart(numbers, 0, numbers.length, (x, y) => orderOf(x, y));
      return;
    }
  }
}

class Collector implements Value {
  constructor(
    readonly file: File,
    readonly isJavascript: boolean,
    /** Everything except identifier expressions and `typeNames`. */
    readonly found: Inline<Pinned<Records<RawReference>>>,
    /** The type references: the position of the first name, then the `TypeNodeId`. */
    readonly typeNames: Inline<Pinned<Vec<u64>>>,
  ) {}

  push(this: Pinned<Collector>, site: ReferenceSite, pos: u32, name: SemaAtom, flags: ReferenceFlags, write: ExprId): void {
    this.pushWrite(site, [pos, pos], name, flags, write);
  }

  /**
   * `Referencer.visitPattern` creates the references for all of a pattern's names before it
   * visits the defaults and computed keys in it. `at` is the name's position and the position
   * it's visited at. The latter is stored in `from` until the references are sorted.
   */
  pushWrite(this: Pinned<Collector>, site: ReferenceSite, at: [u32, u32], name: SemaAtom, flags: ReferenceFlags, write: ExprId): void {
    const made = pinned(this.make(site, at, name, flags, write));
    this.found.push(made.copy());
  }

  make(this: Pinned<Collector>, site: ReferenceSite, at: [u32, u32], name: SemaAtom, flags: ReferenceFlags, write: ExprId): RawReference {
    "use inline";
    return new RawReference(
      site,
      /* pos */ at[0],
      name,
      /* variable */ NONE,
      /* from */ at[1],
      exprIdIsSome(write) ? this.withoutCasts(write) : write,
      flags,
    );
  }

  /** To ESLint, `/** @type {T} * / (e)` in JavaScript is just `e` in parentheses. */
  withoutCasts(this: Pinned<Collector>, e: ExprId): ExprId {
    while (this.file.isJs) {
      const exprKind = e < this.file.hir.exprs.length ? this.file.hir.exprs[e].kind : null;
      if (!(exprKind !== null && (exprKind.kind === ExprKindTag.As || exprKind.kind === ExprKindTag.Satisfies))) break;
      e = exprKind.expr;
    }
    return e;
  }

  /**
   * The right side, if the expression statement `s` is the left side of a `for`-`in` or
   * `for`-`of`.
   */
  iteratedBy(this: Pinned<Collector>, s: StmtId): ExprId | null {
    const parentOfStmt = this.file.bound.parentOfStmt(s);
    if (parentOfStmt.kind !== ParentKind.Stmt) return null;
    const owner = parentOfStmt.value;
    if (owner >= this.file.hir.stmts.length) return null;
    const kind = this.file.hir.stmts[owner].kind;
    if (kind.kind === StmtKindTag.ForIn) {
      const { left, expr } = kind;
      if (left === s) return expr;
    }
    if (kind.kind === StmtKindTag.ForOf) {
      const { left, expr } = kind;
      if (left === s) return expr;
    }
    return null;
  }

  /**
   * `Referencer.AssignmentExpression`, `UpdateExpression`, `visitForIn` and `PatternVisitor`,
   * seen from the identifier `e`.
   */
  access(this: Pinned<Collector>, e: ExprId, values: Pinned<Vec<ExprId>>): Access {
    const { hir, bound } = this.file;
    values.length = 0;
    let at: ExprId = e;
    // The number of `a!`, `a as T`, `<T>a` and `a satisfies T` wrappers since the last part of a pattern.
    let wrappers: i32 = 0;
    let hasSatisfies: boolean = false;
    // One bit per entry in `values`: set if it can be a standalone assignment. Any of them can
    // be a default in a pattern.
    let isAssignment: u32 = 0;
    // The target of each entry in `values`.
    const targets = pinned(new Vec<u32>(64));
    let iterated: ExprId | null = null;
    outer: for (;;) {
      const parentOfExpr = bound.parentOfExpr(at);
      switch (parentOfExpr.kind) {
        case ParentKind.Expr: {
          const parent = parentOfExpr.value;
          const exprKind = parent < hir.exprs.length ? hir.exprs[parent].kind : null;
          if (exprKind !== null && exprKind.kind === ExprKindTag.Assign && exprKind.op === 255 && exprKind.target === at) {
            const value = exprKind.value;
            // typescript-estree doesn't turn a parenthesized literal into a pattern.
            const holds =
              !this.isJavascript &&
              holdsFor(at, at2 =>
                isSomeAnd(
                  at2 < hir.exprs.length ? hir.exprs[at2].kind : null,
                  exprKind => exprKind.kind === ExprKindTag.Array || exprKind.kind === ExprKindTag.Object,
                ),
              );
            let isLiteralInParentheses = holds;
            if (isLiteralInParentheses) {
              const key = at;
              isLiteralInParentheses = !(
                searchBy(hir.parens, x => {
                  return orderOf(x[0], key);
                }) instanceof ThrownUsize
              );
            }
            // `visitExpressionTarget` looks through one wrapper.
            if (wrappers <= 1 && !hasSatisfies && !isLiteralInParentheses && values.length < 32)
              isAssignment = (isAssignment | (1 << values.length)) >>> 0;
            values.push(value);
            targets.push(at);
            at = parent;
            wrappers = 0;
            hasSatisfies = false;
          } else {
            if (exprKind !== null && exprKind.kind === ExprKindTag.Assign && exprKind.op !== 255) {
              const target = exprKind.target;
              const value = exprKind.value;
              if (target === at && values.length === 0 && this.isIdentifier(at, e)) return { kind: AccessKind.ReadWrite, value };
            }
            if (
              exprKind !== null &&
              exprKind.kind === ExprKindTag.Unary &&
              (exprKind.op === UnOp.PreInc ||
                exprKind.op === UnOp.PreDec ||
                exprKind.op === UnOp.PostInc ||
                exprKind.op === UnOp.PostDec) &&
              values.length === 0 &&
              this.isIdentifier(at, e)
            ) {
              return { kind: AccessKind.ReadWrite, value: EXPR_ID_NONE };
            }
            if (exprKind !== null && (exprKind.kind === ExprKindTag.Array || exprKind.kind === ExprKindTag.Spread)) {
              at = parent;
              wrappers = 0;
              hasSatisfies = false;
            } else if (
              exprKind !== null &&
              (exprKind.kind === ExprKindTag.As || exprKind.kind === ExprKindTag.Satisfies) &&
              this.file.isJs
            ) {
              at = parent;
            } else if (
              exprKind !== null &&
              (exprKind.kind === ExprKindTag.As || exprKind.kind === ExprKindTag.AsConst || exprKind.kind === ExprKindTag.NonNull)
            ) {
              at = parent;
              wrappers = (wrappers + 1) | 0;
            } else if (exprKind !== null && exprKind.kind === ExprKindTag.Satisfies) {
              at = parent;
              wrappers = (wrappers + 1) | 0;
              hasSatisfies = true;
            } else {
              break outer;
            }
          }
          break;
        }
        case ParentKind.Prop: {
          const p = parentOfExpr.value;
          const owner = p < bound.propOwner.length ? bound.propOwner[p] : EXPR_ID_NONE;
          const isPartOfPattern =
            p < hir.props.length &&
            (hir.props[p].kind === PropKind.Init || hir.props[p].kind === PropKind.Shorthand || hir.props[p].kind === PropKind.Spread) &&
            isSomeAnd(owner < hir.exprs.length ? hir.exprs[owner].kind : null, exprKind => exprKind.kind === ExprKindTag.Object);
          if (!isPartOfPattern) break outer;
          at = owner;
          wrappers = 0;
          hasSatisfies = false;
          break;
        }
        case ParentKind.Stmt:
          iterated = this.iteratedBy(parentOfExpr.value);
          break outer;
        default:
          break outer;
      }
    }
    while (iterated === null) {
      if (values.length < 1) break;
      const last = values.length - 1;
      if (!(last >= 32 || (isAssignment & (1 << last)) === 0)) break;
      if (values.length > 0) values.pop();
      if (targets.length > 0) targets.pop();
    }
    const pattern: ExprId | null = iterated !== null ? at : targets.length > 0 ? targets.room[targets.length - 1] : null;
    const it: Expr | null = pattern !== null ? (pattern < hir.exprs.length ? hir.exprs[pattern] : null) : null;
    let literal: Expr | null;
    if (it !== null) {
      const kind = it.kind;
      literal = kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Object ? it : null;
    } else {
      literal = null;
    }
    const expr = literal ?? (e < hir.exprs.length ? hir.exprs[e] : null);
    const start = expr !== null ? expr.pos : 0;
    const isInPattern = literal !== null || iterated !== null;
    // So far the values are innermost first. All but the outermost are defaults, which ESLint
    // lists outermost first, before the value itself.
    const len = values.length;
    if (iterated !== null) {
      reversePart(values.room, 0, values.length);
      values.push(iterated);
    } else {
      if (iterated === null && len === 0) return { kind: AccessKind.Read };
      if (iterated !== null) unreachable();
      const to = len - 1;
      reversePart(values.room, 0, to);
    }
    return { kind: AccessKind.Write, start, isInPattern };
  }

  /** True if `at` is `e`, or `e` inside a wrapper that `visitExpressionTarget` looks through. */
  isIdentifier(this: Pinned<Collector>, at: ExprId, e: ExprId): boolean {
    if (at === e) return true;
    const exprKind = at < this.file.hir.exprs.length ? this.file.hir.exprs[at].kind : null;
    if (
      exprKind !== null &&
      (exprKind.kind === ExprKindTag.As || exprKind.kind === ExprKindTag.AsConst || exprKind.kind === ExprKindTag.NonNull)
    ) {
      const expr =
        exprKind.kind === ExprKindTag.As
          ? exprKind.expr
          : exprKind.kind === ExprKindTag.AsConst
            ? exprKind.value
            : exprKind.kind === ExprKindTag.NonNull
              ? exprKind.value
              : unreachable();
      if (expr === e) return true;
    }
    return false;
  }

  /** The closing tags, which `eslint-scope` doesn't visit. Before ESLint 10 it doesn't visit any tags. Sorted. */
  unvisitedTags(this: Pinned<Collector>): Vec<ExprId> {
    const hir = this.file.hir;
    const skipped = pinned(new Vec<u32>());
    if (this.isJavascript && !hasOxcScopes(this.file)) {
      const skipsOpeningTags = this.file.language.eslintMajor < 10;
      for (const jsx of hir.jsx) {
        const tags = jsx.closeTag;
        const tags2 = skipsOpeningTags ? jsx.tag : null;
        const all: Lasting<(u32 | null)[]> = [tags, tags2];
        for (const at of all) {
          if (at === null) continue;
          let at2: ExprId = at;
          for (;;) {
            const exprKind: ExprKind | null = at2 < hir.exprs.length ? hir.exprs[at2].kind : null;
            if (!(exprKind !== null && exprKind.kind === ExprKindTag.Dot)) break;
            at2 = exprKind.obj;
          }
          skipped.push(at2);
        }
      }
      sortPart(skipped.room, 0, skipped.length, (x, y) => exprIdCmp(x, y));
    }
    return skipped.moved();
  }

  /** The names in the operands of `typeof` in types. The parser stores them after the rest. */
  typeQueryOperands(this: Pinned<Collector>): void {
    const file = this.file;
    for (const id of file.bound.typeQueryOperands) {
      if (id < file.hir.exprs.length) {
        const e = file.hir.exprs[id];
        const kind = e.kind;
        if (kind.kind === ExprKindTag.Ident) {
          const name = kind.value;
          if (
            file.bound.parentOfExpr(id).kind !== ParentKind.None &&
            name !== empty &&
            !(hasSyntheticNodes(file) && isInJsdoc(file, e.pos))
          ) {
            this.push({ kind: ReferenceSiteKind.Expr, value: id }, e.pos, name, READ, EXPR_ID_NONE);
          }
        }
      }
    }
  }

  /** The positions of the first entries in `found` and `typeNames` that haven't been passed on. */
  nextFound(this: Pinned<Collector>, merge: Pinned<Merge>): [u32, u32] {
    "use inline";
    const { passed: at, passedTypeNames: at2 } = merge;
    const found = at < this.found.length ? this.found.room[at] : null;
    const typeName = at2 < this.typeNames.length ? this.typeNames.room[at2] : null;
    return [found !== null ? found.pos : 0xffffffff, typeName !== null ? int((typeName >> 32n) & 0xffffffffn) : 0xffffffff];
  }

  /** Passes on the entries of `found` and `typeNames` before `pos`, in source order. */
  passOnBefore(this: Pinned<Collector>, pos: u32, merge: Pinned<Merge>): void {
    "use noinline";
    const hir = this.file.hir;
    for (;;) {
      const [found, typeName]: [u32, u32] = this.nextFound(merge);
      merge.nextFound = Math.min(found, typeName);
      if (merge.nextFound >= pos) return;
      if (found <= typeName) {
        const at = merge.passed;
        if (at < this.found.length) {
          const before = this.found.room[at];
          merge.into.add(before.copy());
        }
        merge.passed++;
        continue;
      }
      const at = merge.passedTypeNames;
      const id = at < this.typeNames.length ? int(this.typeNames.room[at] & 0xffffffffn) : TYPE_NODE_ID_NONE;
      const typeNodeKind = id < hir.types.length ? hir.types[id].kind : null;
      if (typeNodeKind !== null && typeNodeKind.kind === TypeNodeKindTag.Ref) {
        const at = typeNodeKind.name.start;
        if (at < hir.names.length) {
          const first = hir.names[at];
          merge.into.addTypeName(id, typeName, first.text);
        }
      }
      merge.passedTypeNames++;
    }
  }

  /**
   * True if an identifier's surroundings are enough to tell that it's a reference that reads a
   * value.
   */
  isOnlyRead(this: Pinned<Collector>, id: ExprId): boolean {
    "use noinline";
    const { hir, bound } = this.file;
    const parentOfExpr = bound.parentOfExpr(id);
    switch (parentOfExpr.kind) {
      case ParentKind.Expr: {
        const parent = parentOfExpr.value;
        const kind = parent < hir.exprs.length ? hir.exprs[parent].kind : null;
        if (kind === null || (kind !== null && kind.kind === ExprKindTag.Jsx)) return false;
        if (kind !== null && kind.kind === ExprKindTag.Assign) return kind.target !== id;
        if (kind !== null && kind.kind === ExprKindTag.Unary) {
          const op = kind.op;
          return !(op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec);
        }
        if (kind !== null && canBePartOfTarget(kind)) {
          const parentOfExpr = bound.parentOfExpr(parent);
          if (parentOfExpr.kind === ParentKind.Expr) {
            const grandparent = parentOfExpr.value;
            return grandparent < hir.exprs.length && !canBePartOfTarget(hir.exprs[grandparent].kind);
          }
          if (parentOfExpr.kind === ParentKind.None || parentOfExpr.kind === ParentKind.Prop || parentOfExpr.kind === ParentKind.Stmt)
            return false;
          return true;
        }
        return true;
      }
      case ParentKind.Stmt: {
        const s = parentOfExpr.value;
        return !(
          s >= hir.stmts.length ||
          (s < hir.stmts.length &&
            (hir.stmts[s].kind.kind === StmtKindTag.ExportDefault ||
              hir.stmts[s].kind.kind === StmtKindTag.ExportAssign ||
              hir.stmts[s].kind.kind === StmtKindTag.Expr))
        );
      }
      case ParentKind.Prop: {
        const p = parentOfExpr.value;
        // The value of a property in an object literal that's an argument, a return value or a
        // variable's initializer. Or an attribute's value.
        const owner = p < bound.propOwner.length ? bound.propOwner[p] : EXPR_ID_NONE;
        const boundParentOfExpr = bound.parentOfExpr(owner);
        switch (boundParentOfExpr.kind) {
          case ParentKind.Expr: {
            const ownerParent = boundParentOfExpr.value;
            const exprKind = ownerParent < hir.exprs.length ? hir.exprs[ownerParent].kind : null;
            if (
              exprKind !== null &&
              (exprKind.kind === ExprKindTag.Call || exprKind.kind === ExprKindTag.New || exprKind.kind === ExprKindTag.Jsx)
            )
              return true;
            return false;
          }
          case ParentKind.Stmt: {
            const s = boundParentOfExpr.value;
            const stmtKind = s < hir.stmts.length ? hir.stmts[s].kind : null;
            if (stmtKind !== null && stmtKind.kind === StmtKindTag.Return) return true;
            return false;
          }
          case ParentKind.VarInit:
          case ParentKind.FnBody:
          case ParentKind.MemberInit:
            return true;
          default:
            return false;
        }
        break;
      }
      case ParentKind.None:
        return false;
      default:
        return true;
    }
  }

  /**
   * Passes on the references for the identifier `e`, after the entries of `found` (which is
   * sorted) that come before it. Returns false without doing anything if it's before the last
   * identifier.
   */
  identifier(this: Pinned<Collector>, id: ExprId, e: Expr, name: SemaAtom, skipped: Lasting<ExprId[]>, merge: Pinned<Merge>): boolean {
    "use noinline";
    const file = this.file;
    const { hir, bound } = file;
    let flags: ReferenceFlags = READ;
    let isReference: boolean = true;
    const parentOfExpr = bound.parentOfExpr(id);
    let access: Access;
    switch (parentOfExpr.kind) {
      case ParentKind.None:
        return true;
      case ParentKind.Expr: {
        const parent = parentOfExpr.value;
        const exprKind = parent < hir.exprs.length ? hir.exprs[parent].kind : null;
        if (
          exprKind !== null &&
          (exprKind.kind === ExprKindTag.Assign ||
            (exprKind.kind === ExprKindTag.Unary &&
              (exprKind.op === UnOp.PreInc ||
                exprKind.op === UnOp.PreDec ||
                exprKind.op === UnOp.PostInc ||
                exprKind.op === UnOp.PostDec)) ||
            exprKind.kind === ExprKindTag.Array ||
            exprKind.kind === ExprKindTag.Spread ||
            exprKind.kind === ExprKindTag.As ||
            exprKind.kind === ExprKindTag.AsConst ||
            exprKind.kind === ExprKindTag.NonNull ||
            exprKind.kind === ExprKindTag.Satisfies)
        ) {
          access = this.access(id, merge.values);
        } else if (exprKind !== null && exprKind.kind === ExprKindTag.Jsx) {
          const jsx = exprKind.value;
          const isTag = jsx < hir.jsx.length && holdsFor(hir.jsx[jsx], it => it.tag === id || it.closeTag === id);
          isReference = !isTag || isComponentName(file.atoms.bytes(name));
          access = { kind: AccessKind.Read };
        } else {
          access = { kind: AccessKind.Read };
        }
        break;
      }
      case ParentKind.Prop:
        access = this.access(id, merge.values);
        break;
      case ParentKind.Stmt: {
        const s = parentOfExpr.value;
        const stmtKind = s < hir.stmts.length ? hir.stmts[s].kind : null;
        if (
          stmtKind !== null &&
          (stmtKind.kind === StmtKindTag.ExportDefault || stmtKind.kind === StmtKindTag.ExportAssign) &&
          !this.isJavascript
        ) {
          // "this could be a type or a variable"
          flags |= REFERENCE_FLAGS_TYPE;
          access = { kind: AccessKind.Read };
        } else if (stmtKind !== null && stmtKind.kind === StmtKindTag.Expr) {
          access = this.access(id, merge.values);
        } else {
          access = { kind: AccessKind.Read };
        }
        break;
      }
      default:
        access = { kind: AccessKind.Read };
    }
    const operands = bound.typeQueryOperands;
    if (id >= merge.nextOperand) {
      const at = partitionPoint(operands, 0, operands.length, it => it <= id);
      merge.nextOperand = at < operands.length ? operands[at] : 0xffffffff;
    }
    isReference &&= skipped.length === 0 || searchBy(skipped, x => exprIdCmp(x, id)) instanceof ThrownUsize;
    if (
      name === empty ||
      (operands.length !== 0 && !(searchBy(operands, x => exprIdCmp(x, id)) instanceof ThrownUsize)) ||
      (hasSyntheticNodes(file) && isInJsdoc(file, e.pos))
    )
      return true;
    if (e.pos < merge.last) return false;
    if (e.pos >= merge.nextJsdoc) {
      const comments = hir.jsdocComments;
      const at = partitionPoint(comments, 0, comments.length, it => it[0] <= e.pos);
      merge.nextJsdoc = at < comments.length ? comments[at][0] : 0xffffffff;
    }
    merge.last = e.pos;
    this.passOnBefore(e.pos, merge);
    if (!isReference) {
      merge.into.addName(id, e.pos, name);
      return true;
    }
    const site: ReferenceSite = { kind: ReferenceSiteKind.Expr, value: id };
    const { pos: here, pos: here2 } = e;
    switch (access.kind) {
      case AccessKind.Read:
        if (flags === READ) {
          merge.into.addRead(id, e.pos, name);
          break;
        }
        merge.into.add(this.make(site, [here, here2], name, flags, EXPR_ID_NONE));
        break;
      case AccessKind.ReadWrite: {
        const value = access.value;
        merge.into.add(this.make(site, [here, here2], name, READ | WRITE, value));
        break;
      }
      case AccessKind.Write: {
        const start = access.start;
        for (const value of merge.values.all()) merge.into.add(this.make(site, [e.pos, start], name, WRITE, value));
        break;
      }
    }
    return true;
  }

  /** Returns all the references, in source order and resolved. `found` must be sorted. */
  merge(this: Pinned<Collector>, tree: Pinned<ScopeTree>, variables: Pinned<Variables>): Resolver {
    const exprs = this.file.hir.exprs;
    const exprs2: Lasting<Expr[]> = exprs.length < COUNT ? exprs : [];
    const skipped = pinned(this.unvisitedTags());
    // Before the first of them.
    let merge: Pinned<Merge> = new Merge(
      /* into */ Resolver.new(this.file, tree, variables, 0 + Math.trunc(exprs2.length / 3) + this.found.length + this.typeNames.length),
      /* passed */ 0,
      /* passedTypeNames */ 0,
      /* nextFound */ 0,
      /* last */ 0,
      /* nextJsdoc */ this.file.hir.jsdocComments.length > 0 ? this.file.hir.jsdocComments[0][0] : 0xffffffff,
      /* nextOperand */ this.file.bound.typeQueryOperands.length > 0 ? this.file.bound.typeQueryOperands[0] : 0xffffffff,
      /* values */ new Vec<u32>(64),
    );
    const isSimple = merge.into.isPlain && skipped.length === 0;
    // Which expressions are identifiers, if the binder recorded the kinds.
    const kinds = this.file.bound.exprKinds;
    const bound = this.file.bound;
    // They're already grouped if the groups are built from these kinds. Where the binder didn't
    // record them, any expression could be one.
    const isGrouped = this.file.usesBinderExprKinds() && exprs2.length === this.file.hir.exprs.length;
    let notGrouped: Pinned<Vec<u32>>;
    if (isGrouped) {
      notGrouped = new Vec<u32>();
    } else {
      const end = exprs2.length;
      const all = pinned(new Vec<u32>());
      for (let item = 0; item < end; item++) {
        if (!(item >= kinds.length || kinds[item] === IDENT)) continue;
        all.push(item);
      }
      notGrouped = all;
    }
    const identifiers: Lasting<u32[]> = isGrouped ? this.file.exprsOf(ExprTag.Ident) : notGrouped.all();
    // The parser stores nearly every file in source order.
    let found: boolean = true;
    for (const identifier of identifiers) {
      // Returns false if the expression at `i` is an identifier that comes before the previous one.
      if (!(identifier >= exprs2.length)) {
        const e = exprs2[identifier];
        const kind = e.kind;
        if (kind.kind === ExprKindTag.Ident) {
          const name = kind.value;
          const id = identifier >>> 0;
          // In most positions an identifier can only be a value that's read.
          const parentOfExpr = bound.parentOfExpr(id);
          let isOnlyRead: boolean;
          if (parentOfExpr.kind === ParentKind.Expr) {
            const parent = parentOfExpr.value;
            const holds =
              parent < exprs2.length &&
              holdsFor(
                exprs2[parent],
                it =>
                  !canBePartOfTarget(it.kind) &&
                  holdsFor(it.kind, kind => !(kind.kind === ExprKindTag.Unary || kind.kind === ExprKindTag.Jsx)),
              );
            isOnlyRead = holds;
          } else if (
            parentOfExpr.kind === ParentKind.None ||
            parentOfExpr.kind === ParentKind.Prop ||
            parentOfExpr.kind === ParentKind.Stmt
          ) {
            isOnlyRead = false;
          } else {
            isOnlyRead = true;
          }
          if (
            isSimple &&
            e.pos >= merge.last &&
            e.pos < merge.nextJsdoc &&
            id < merge.nextOperand &&
            name !== empty &&
            (isOnlyRead || this.isOnlyRead(id))
          ) {
            if (merge.nextFound < e.pos) this.passOnBefore(e.pos, merge);
            merge.last = e.pos;
            merge.into.addSimpleRead(id, e.pos, name);
          } else {
            if (!this.identifier(id, e, name, skipped.all(), merge)) {
              found = false;
              break;
            }
          }
        }
      }
    }
    if (!found) {
      merge = new Merge(
        /* into */ Resolver.new(this.file, tree, variables, 0 + Math.trunc(exprs2.length / 3) + this.found.length + this.typeNames.length),
        /* passed */ 0,
        /* passedTypeNames */ 0,
        /* nextFound */ 0,
        /* last */ 0,
        /* nextJsdoc */ this.file.hir.jsdocComments.length > 0 ? this.file.hir.jsdocComments[0][0] : 0xffffffff,
        /* nextOperand */ this.file.bound.typeQueryOperands.length > 0 ? this.file.bound.typeQueryOperands[0] : 0xffffffff,
        /* values */ new Vec<u32>(64),
      );
      const inOrder = pinned(new Vec<u64>());
      for (let item = 0; item < exprs2.length; item++) {
        const expr = exprs2[item];
        if (expr.kind.kind !== ExprKindTag.Ident) continue;
        inOrder.push(wrapU64(u64(expr.pos) << 32n) | u64(item));
      }
      sortPart(inOrder.room, 0, inOrder.length, (x, y) => orderOf(x, y));
      for (const key of inOrder.all()) {
        const at = int(key & 0xffffffffn);
        if (at < exprs2.length) {
          const e = exprs2[at];
          const kind = e.kind;
          if (kind.kind === ExprKindTag.Ident) {
            const name = kind.value;
            this.identifier(int(key & 0xffffffffn), e, name, skipped.all(), merge);
          }
        }
      }
    }
    this.passOnBefore(0xffffffff, merge);
    return merge.into.moved();
  }

  /**
   * `Referencer.VariableDeclaration`, `visitFunction`, `CatchClause`: a declaration writes the
   * values it gives to its names.
   */
  patterns(this: Pinned<Collector>, tree: Pinned<ScopeTree>, deepPatterns: Pinned<DeepPatterns>): void {
    const file = this.file;
    const { hir, bound } = file;
    const values = pinned(new Vec<u32>(64));
    const all = hir.pats;
    for (let i = 0; i < all.length; i++) {
      const pat = all[i];
      const kind = pat.kind;
      if (kind.kind !== PatKindTag.Ident) continue;
      const name = kind.value;
      // Nothing is written to a plain parameter.
      const patParent = i < bound.patParent.length ? bound.patParent[i] : null;
      if (patParent !== null && patParent.kind === PatParentKind.Param) {
        const p = patParent.value;
        if (p < hir.params.length && exprIdIsNone(hir.params[p].default_)) continue;
      }
      values.length = 0;
      // Innermost first.
      let at: PatId = i >>> 0;
      let steps: u32 = 0;
      let root: PatParent;
      for (;;) {
        // Nothing up to there has a default value.
        if (steps >= DEEP_PATTERNS_PLAIN_STEPS) {
          const above = deepPatterns.get(at);
          if (above !== null) at = patIdSome(above.withDefault) ?? above.top;
        }
        const root2 = at < bound.patParent.length ? bound.patParent[at] : null;
        let outer: u32;
        let default_: u32 | null;
        if (root2 !== null && root2.kind === PatParentKind.Prop) {
          const { first: outer2, second: p } = root2;
          outer = outer2;
          default_ = p < hir.patProps.length ? hir.patProps[p].default_ : null;
        } else if (root2 !== null && root2.kind === PatParentKind.Elem) {
          const { first: outer2, second: e } = root2;
          outer = outer2;
          default_ = e < hir.patElems.length ? hir.patElems[e].default_ : null;
        } else {
          if (root2 !== null) {
            root = root2;
            break;
          }
          root = { kind: PatParentKind.None };
          break;
        }
        if (default_ !== null && exprIdIsSome(default_)) values.push(default_);
        at = outer;
        steps = (steps + 1) >>> 0;
      }
      let last: ExprId = EXPR_ID_NONE;
      const patParent2 = root as PatParent;
      if (patParent2.kind === PatParentKind.Var) {
        const d = patParent2.value;
        if (d >= hir.varDecls.length) continue;
        const declaration = hir.varDecls[d];
        reversePart(values.room, 0, values.length);
        const exprId = exprIdSome(declaration.init);
        if (exprId !== null) values.push(exprId);
        if (d < bound.varStmt.length) {
          const statement = bound.varStmt[d];
          const parentOfStmt = bound.parentOfStmt(statement);
          if (!(parentOfStmt.kind === ParentKind.FnBody || parentOfStmt.kind === ParentKind.File))
            last = this.iteratedBy(statement) ?? EXPR_ID_NONE;
        }
      } else if (patParent2.kind === PatParentKind.Param) {
        const p = patParent2.value;
        const function_ = p < bound.paramFn.length ? bound.paramFn[p] : FN_ID_NONE;
        let scope: ScopeData | null;
        if (function_ < tree.scopeOfFn.length) {
          const at = tree.scopeOfFn.room[function_];
          scope = at < tree.scopes.length ? tree.scopes.room[at] : null;
        } else {
          scope = null;
        }
        if (scope === null || scope.kind !== ScopeKind.Function) continue;
        // typescript-estree drops the initializer of a rest parameter, which is an error.
        const param = p < hir.params.length && (hir.params[p].flags & FLAGS_REST) === 0 ? hir.params[p] : null;
        const exprId = param !== null ? exprIdSome(param.default_) : null;
        if (exprId !== null) values.push(exprId);
        reversePart(values.room, 0, values.length);
      } else {
        continue;
      }
      if (hasSyntheticNodes(file) && isInJsdoc(file, pat.pos)) continue;
      const site: ReferenceSite = { kind: ReferenceSiteKind.Pat, value: i >>> 0 };
      const flags = WRITE | REFERENCE_FLAGS_INIT;
      let x: [u32, u32];
      if (at < hir.pats.length) {
        const it = hir.pats[at];
        x = [it.pos, it.end];
      } else {
        x = [pat.pos, pat.pos];
      }
      const [start, end] = x;
      for (const value of values.all()) this.pushWrite(site, [pat.pos, start], name, flags, value);
      // `visitForIn` visits the declaration first, and then its names again.
      if (exprIdIsSome(last)) this.pushWrite(site, [pat.pos, Math.max(end, pat.pos)], name, flags, last);
    }
  }

  /** `TypeVisitor` */
  types(this: Pinned<Collector>, tree: Pinned<ScopeTree>): void {
    const file = this.file;
    const { hir, bound } = file;
    const start = this.found.length;
    const all = hir.types;
    for (let i = 0; i < all.length; i++) {
      const ty = all[i];
      const id = i >>> 0;
      const kind = ty.kind;
      if (!(hasSyntheticNodes(file) && isInJsdoc(file, ty.pos))) {
        if (kind.kind === TypeNodeKindTag.Ref && i < bound.typeScope.length && scopeIdIsSome(bound.typeScope[i])) {
          const name = kind.name;
          const at = name.start;
          if (at < hir.names.length && !name.isEmpty()) {
            const first = hir.names[at];
            this.typeNames.push(wrapU64(u64(first.pos()) << 32n) | u64(i));
          }
        } else if (kind.kind === TypeNodeKindTag.Predicate) {
          const { param, asserts } = kind;
          if (param !== KNOWN_this && i < bound.typeScope.length && scopeIdIsSome(bound.typeScope[i])) {
            const pos = asserts ? skipTrivia(hir.text, (ty.pos + ("asserts".length >>> 0)) >>> 0) : ty.pos;
            this.push({ kind: ReferenceSiteKind.Predicate, value: id }, pos, param, READ, EXPR_ID_NONE);
          }
        }
      }
    }
    // A type is stored after its parts.
    sortByPos(subarray(this.found.room, start, this.found.length));
    sortNearlySorted(this.typeNames.all());
    for (const id of tree.namespaceExports.all()) {
      if (id < hir.stmts.length) {
        const stmt = hir.stmts[id];
        const kind = stmt.kind;
        if (kind.kind === StmtKindTag.ExportAsNamespace) {
          const name = kind.value;
          let pos: u32 = stmt.start;
          for (const keyword of ["export", "as", "namespace"] as const) pos = skipTrivia(hir.text, (pos + (keyword.length >>> 0)) >>> 0);
          this.push({ kind: ReferenceSiteKind.ExportAsNamespace, value: id }, pos, name, READ, EXPR_ID_NONE);
        }
      }
    }
    const importEquals = hir.importEquals;
    for (let i = 0; i < importEquals.length; i++) {
      const import_ = importEquals[i];
      const target = import_.target;
      if (target.kind === ImportEqualsTargetKind.Entity) {
        const names = target.value;
        const at = names.start;
        if (at < hir.names.length && !names.isEmpty()) {
          const first = hir.names[at];
          const site: ReferenceSite = { kind: ReferenceSiteKind.ImportEquals, value: i >>> 0 };
          this.push(site, first.pos(), first.text, READ, EXPR_ID_NONE);
        }
      }
    }
  }

  /** `visitJSXElement`, for the tags that aren't expressions outside JSX. */
  jsxNames(this: Pinned<Collector>): void {
    const file = this.file;
    // `eslint-scope` supports them since ESLint 10.
    if (this.isJavascript && file.language.eslintMajor < 10) return;
    const start = this.found.length;
    for (const jsx of file.hir.jsx) {
      // `eslint-scope` doesn't visit closing elements.
      const tags = jsx.tag;
      const tags2 = !this.isJavascript ? jsx.closeTag : null;
      const all: Lasting<(u32 | null)[]> = [tags, tags2];
      for (const tag of all) {
        if (tag === null) continue;
        const expr = tag < file.hir.exprs.length ? file.hir.exprs[tag] : null;
        if (!(expr !== null && expr.kind.kind === ExprKindTag.String)) {
          if (expr !== null && expr.kind.kind === ExprKindTag.This) {
            const pos = expr.pos;
            if (!this.isJavascript) {
              // "the only case we want to visit a lower-cased component has its name as "this""
              this.push({ kind: ReferenceSiteKind.JsxName, value: tag }, pos, KNOWN_this, READ, EXPR_ID_NONE);
              continue;
            }
          }
          continue;
        }
        const exprName = expr.kind.value;
        const exprPos = expr.pos;
        const text = file.atoms.bytes(exprName);
        const colon = indexOfCharUsize(text, ch(":"));
        if (!(colon !== null && this.isJavascript)) {
          if (colon !== null) {
            // `eslint-scope` doesn't treat a namespaced name as a component.
            const parts: [[usize, Bytes], [usize, Bytes]] = [
              [0, cut(text, 0, colon)],
              [colon + 1, cut(text, colon + 1)],
            ];
            for (const [offset, part] of [parts[0], parts[1]] as const) {
              const filePart = file.atoms.intern(part);
              this.push({ kind: ReferenceSiteKind.JsxName, value: tag }, (exprPos + (offset >>> 0)) >>> 0, filePart, READ, EXPR_ID_NONE);
            }
          } else if (colon === null && isComponentName(text)) {
            this.push({ kind: ReferenceSiteKind.JsxName, value: tag }, exprPos, exprName, READ, EXPR_ID_NONE);
          }
        }
      }
    }
    sortByPos(subarray(this.found.room, start, this.found.length));
  }

  /** `ExportVisitor` */
  exportSpecifiers(this: Pinned<Collector>): void {
    const hir = this.file.hir;
    const all = hir.exportSpecs;
    for (let i = 0; i < all.length; i++) {
      const spec = all[i];
      const at = spec.export_;
      if (at >= hir.exports.length) continue;
      const export_ = hir.exports[at];
      const isBound = this.file.bound.parentOfStmt(export_.stmt).kind !== ParentKind.None;
      // The name can be a string only before `from`.
      if (export_.hasModuleSpecifier || !isBound || atomIsNone(spec.local)) continue;
      const x = export_.typeOnly || spec.typeOnly;
      const flags = this.isJavascript
        ? READ
        : !(this.isJavascript as boolean) && x
          ? REFERENCE_FLAGS_READ | REFERENCE_FLAGS_TYPE
          : READ | REFERENCE_FLAGS_TYPE;
      const site: ReferenceSite = { kind: ReferenceSiteKind.ExportSpec, value: i >>> 0 };
      this.push(site, spec.localPos, spec.local, flags, EXPR_ID_NONE);
    }
  }

  /**
   * `Referencer.referenceJsxPragma`, `referenceJsxFragment`: "Searches for a variable named
   * "name" in the upper scopes and adds a pseudo-reference from itself to itself".
   */
  jsxPragmas(this: Pinned<Collector>, tree: Pinned<ScopeTree>, variables: Pinned<Variables>): void {
    const file = this.file;
    const language = file.language;
    const names: [[Bytes | null, boolean], [Bytes | null, boolean]] = [
      [language.jsxPragma, false],
      [language.jsxFragmentName, true],
    ];
    const all: Lasting<[Bytes | null, boolean][]> = [names[0], names[1]];
    for (const [name, onlyFragments] of all) {
      if (name === null) continue;
      const fileName = file.atoms.intern(name);
      const exprs = file.hir.exprs;
      const elements = pinned(new Vec<u32>());
      for (let item = 0; item < exprs.length; item++) {
        const expr = exprs[item];
        const kind = expr.kind;
        const x =
          kind.kind === ExprKindTag.Jsx &&
          (!onlyFragments || (kind.value < file.hir.jsx.length && exprIdIsNone(file.hir.jsx[kind.value].tag)));
        if (!(x && file.bound.parentOfExpr(item >>> 0).kind !== ParentKind.None)) continue;
        elements.push(expr.pos);
      }
      sortPart(elements.room, 0, elements.length, (x, y) => orderOf(x, y));
      // A class's name is declared before its decorators are visited, even though they come
      // before it in the source.
      const decorators = pinned(new Vec<[u32, u32]>());
      for (const classe of file.hir.classes) {
        if (classe.name !== fileName) continue;
        decorators.push([classe.start, classe.namePos]);
      }
      sortPart(decorators.room, 0, decorators.length, (x, y) => {
        const x2 = x[0];
        const x3 = y[0];
        const x4 = x[1];
        const x5 = y[1];
        return orderOf(x2, x3) || orderOf(x4, x5);
      });
      // `Some(None)` is the variable that a class declaration has for its name in its own scope.
      const elementsAll = elements.all();
      let found: [u32, u32] | null | undefined = undefined;
      for (const item of elementsAll) {
        const f = (given: u32): [u32, u32] | null | undefined => {
          let scope: u32 = tree.scopeAt(given);
          for (;;) {
            const at = scope;
            if (at >= tree.scopes.length) break;
            const data = tree.scopes.room[at];
            // It's in its scope's `set` from the point where the Referencer has visited its declaration.
            const variable = variables.get(scope, fileName);
            let index: u32 | null;
            if (variable !== null) {
              let holds: boolean = variables.list.room[variable].firstPos < given;
              if (!holds) {
                const after = partitionPoint(decorators.room, 0, decorators.length, it => it[0] <= given);
                let class_: [u32, u32] | null;
                if (after >= 1) {
                  const at = after - 1;
                  class_ = at < decorators.length ? decorators.room[at] : null;
                } else {
                  class_ = null;
                }
                holds = class_ !== null && given < class_[1];
              }
              index = holds ? variable : null;
            } else {
              index = null;
            }
            if (index !== null) return [index, given];
            if (variable === null) {
              const block = data.block;
              if (block.kind === BlockKind.Class) {
                const class_ = block.value;
                if (class_ < file.hir.classes.length) {
                  const fileClass = file.hir.classes[class_];
                  if (fileClass.name === fileName) return null;
                }
              }
            }
            scope = data.parent;
          }
          return undefined;
        };
        const f2 = f(item);
        if (f2 !== undefined) {
          found = f2;
          break;
        }
      }
      if (found !== undefined && found !== null) {
        const [index, element] = found;
        const pos = variables.list.room[index].firstPos;
        this.pushWrite({ kind: ReferenceSiteKind.Declaration, value: index }, [pos, element], fileName, READ, EXPR_ID_NONE);
      }
    }
  }
}

/** Tracks what each name resolves to at a position that advances through the file. */
class Visible implements Value {
  constructor(
    readonly tree: Pinned<ScopeTree>,
    readonly variables: Pinned<Variables>,
    /**
     * For each `Variable.slot`: the variable in the innermost scope enclosing the position that
     * declares the name.
     */
    readonly innermost: Inline<Pinned<Vec<u32>>>,
    /** For each variable of a scope enclosing the position: the previous value of `innermost`. */
    readonly hidden: Inline<Pinned<Vec<u32>>>,
    /** For each scope: true if the position is in a part of it that's evaluated in the enclosing scope. */
    readonly isSuspended: Inline<Pinned<Vec<boolean>>>,
    public suspended: u32,
  ) {}

  moved(): Visible {
    return new Visible(this.tree, this.variables, this.innermost.moved(), this.hidden.moved(), this.isSuspended.moved(), this.suspended);
  }

  take(this: Pinned<Visible>, step: Step): void {
    // Half of the scopes declare nothing.
    if (step.kind === StepKind.Enter) {
      const scope = step.value;
      const rangeOfScope = this.variables.rangeOfScope(scope);
      if (rangeOfScope[0] >= rangeOfScope[1]) return;
    }
    if (step.kind === StepKind.Leave) {
      const scope = step.value;
      const rangeOfScope = this.variables.rangeOfScope(scope);
      if (rangeOfScope[0] >= rangeOfScope[1]) return;
    }
    this.takeEffectiveStep(step);
  }

  takeEffectiveStep(this: Pinned<Visible>, step: Step): void {
    "use noinline";
    switch (step.kind) {
      case StepKind.Enter: {
        const scope = step.value;
        if (scope >= this.tree.scopes.length || this.tree.scopes.room[scope].kind === ScopeKind.With) return;
        const stepScope = step.value;
        const range = this.variables.rangeOfScope(stepScope);
        const [from, to] = range;
        const here: Lasting<VariablesVariable[]> =
          from <= to && to <= this.variables.list.length ? subarray(this.variables.list.room, from, to) : [];
        const [rangeFrom, end] = range;
        const count = Math.min(Math.max(end - rangeFrom, 0), here.length);
        const [from2, rangeTo] = range;
        const count2 = Math.min(count, rangeTo - from2);
        for (let i = 0; i < count2; i++) {
          const index = rangeFrom + i;
          const variable = here[i];
          const at = variable.slot;
          const old = this.innermost.room[at];
          this.innermost.room[at] = index >>> 0;
          this.hidden.room[from2 + i] = old;
        }
        // `WithScope#__close` passes every reference on to the enclosing scope.
        return;
      }
      case StepKind.Leave: {
        const scope = step.value;
        if (scope >= this.tree.scopes.length || this.tree.scopes.room[scope].kind === ScopeKind.With) return;
        const stepScope = step.value;
        const range = this.variables.rangeOfScope(stepScope);
        const [from, to] = range;
        const here: Lasting<VariablesVariable[]> =
          from <= to && to <= this.variables.list.length ? subarray(this.variables.list.room, from, to) : [];
        const [rangeFrom, rangeTo] = range;
        const count = Math.min(here.length, rangeTo - rangeFrom);
        for (let i = 0; i < count; i++) {
          const variable = here[i];
          const hidden = this.hidden.room[rangeFrom + i];
          this.innermost.room[variable.slot] = hidden;
        }
        return;
      }
      case StepKind.Suspend: {
        const scope = step.value;
        this.isSuspended.room[scope] = true;
        this.suspended = (this.suspended + 1) >>> 0;
        return;
      }
      case StepKind.Resume: {
        const scope = step.value;
        this.isSuspended.room[scope] = false;
        this.suspended = (this.suspended - 1) >>> 0;
        return;
      }
    }
  }

  /** `Variables.resolve` for a reference at `pos`, which must be the current position. */
  resolve(this: Pinned<Visible>, name: SemaAtom, pos: u32, wantedFlags: u8): u32 {
    "use inline";
    let index: u32 = this.innermost.room[this.variables.slotOf(name)];
    for (;;) {
      if (index >= this.variables.list.length) break;
      const it = this.variables.list.room[index];
      if (
        (it.flags & wantedFlags) !== 0 &&
        !(pos < it.bodyStart && (it.firstPos >= it.bodyStart || Variables.isImplicit(it))) &&
        (this.suspended === 0 || !this.isSuspended.room[it.scope])
      )
        break;
      index = this.hidden.room[index];
    }
    return index;
  }
}

/** Takes the references in source order and finds each one's scope and what it resolves to. */
class Resolver implements Value {
  constructor(
    readonly variables: Pinned<Variables>,
    readonly visible: Inline<Pinned<Visible>>,
    /** Text ranges in which nothing is a reference. */
    readonly unvisited: Lasting<[u32, u32][]>,
    readonly cursor: Inline<Pinned<Cursor>>,
    readonly all: Inline<Pinned<Records<RawReference>>>,
    /** `References.exprVariables` */
    readonly exprVariables: Inline<Pinned<Vec<u32>>>,
    /**
     * The number of references that resolve to each variable, at the variable's index plus one.
     * The last entry counts the unresolved ones. The highest bits are `HAS_READ`, `HAS_WRITE`,
     * `HAS_MODIFYING_WRITE`.
     */
    readonly counts: Inline<Pinned<Vec<u32>>>,
    /** True if `unvisited` is empty. */
    readonly isPlain: boolean,
    /**
     * The references in `all` that aren't visited at their source position: the index, and the
     * position it's visited at.
     */
    readonly moved_: Inline<Pinned<Vec<[u32, u32]>>>,
    /** The highest position in `moved`. */
    public lastMovedTo: u32,
    /** True if the references so far are visited in `all`'s order. */
    public isVisitingOrder: boolean,
    /** Like `moved`, for the ones that only `References.inCreationOrder` moves. */
    readonly movedOnDemand: Inline<Pinned<Vec<[u32, u32]>>>,
  ) {}

  moved(): Resolver {
    return new Resolver(
      this.variables,
      this.visible.moved(),
      this.unvisited,
      this.cursor.moved(),
      this.all.moved(),
      this.exprVariables.moved(),
      this.counts.moved(),
      this.isPlain,
      this.moved_.moved(),
      this.lastMovedTo,
      this.isVisitingOrder,
      this.movedOnDemand.moved(),
    );
  }

  static new(file: File, tree: Pinned<ScopeTree>, variables: Pinned<Variables>, capacity: usize): Resolver {
    const visible = pinned(
      new Visible(
        tree,
        variables,
        /* innermost */ scrapOfWords().filled(variables.slotCount(), NONE),
        /* hidden */ scrapOfWords().filled(variables.list.length, NONE),
        /* isSuspended */ vecOf<boolean>(filled<boolean>(tree.scopes.length, false)),
        /* suspended */ 0,
      ),
    );
    const unvisited: Lasting<[u32, u32][]> = isJavascriptMode(file) ? [] : tree.unvisited.all();
    const cursor = pinned(tree.cursor());
    const all = pinned(scrapOfRawReference().roomy(capacity, capacity));
    const exprVariables = pinned(scrapOfWords().filled(file.hir.exprs.length, NONE));
    const counts = pinned(scrapOfWords().filled(variables.list.length + 2, 0));
    const isPlain2 = isJavascriptMode(file) || tree.unvisited.length === 0;
    return new Resolver(
      variables,
      visible.moved(),
      unvisited,
      cursor.moved(),
      all.moved(),
      exprVariables.moved(),
      counts.moved(),
      isPlain2,
      /* moved_ */ new Vec<[u32, u32]>(),
      /* lastMovedTo */ 0,
      /* isVisitingOrder */ true,
      /* movedOnDemand */ new Vec<[u32, u32]>(),
    );
  }

  /** The scope that the text at `pos` belongs to. `pos` must not be lower than in the previous call. */
  goTo(this: Pinned<Resolver>, pos: u32): u32 {
    "use inline";
    const visible = this.visible;
    return this.cursor.seekBySteps(pos, step => {
      visible.take(step);
    });
  }

  /** For an identifier expression that isn't a reference. */
  addName(this: Pinned<Resolver>, id: ExprId, pos: u32, name: SemaAtom): void {
    this.goTo(pos);
    if (id < this.exprVariables.length) this.exprVariables.room[id] = this.visible.resolve(name, pos, VALUE);
  }

  /** `add` for an identifier expression that's read. */
  addRead(this: Pinned<Resolver>, id: ExprId, pos: u32, name: SemaAtom): void {
    if (this.isPlain) {
      this.addSimpleRead(id, pos, name);
      return;
    }
    this.add(
      new RawReference(
        { kind: ReferenceSiteKind.Expr, value: id },
        pos,
        name,
        /* variable */ NONE,
        /* from */ pos,
        /* write */ EXPR_ID_NONE,
        /* flags */ READ,
      ),
    );
  }

  /** Same, if `unvisited` is empty. */
  addSimpleRead(this: Pinned<Resolver>, id: ExprId, pos: u32, name: SemaAtom): void {
    "use inline";
    if (pos < this.lastMovedTo) this.isVisitingOrder = false;
    const from = this.goTo(pos);
    const variable = this.visible.resolve(name, pos, VALUE);
    const at = Math.min(variable, this.variables.list.length) + 1;
    this.counts.room[at] = ((this.counts.room[at] + 1) | HAS_READ) >>> 0;
    if (id < this.exprVariables.length) this.exprVariables.room[id] = variable;
    this.all.push(
      new RawReference({ kind: ReferenceSiteKind.Expr, value: id }, pos, name, variable, from, /* write */ EXPR_ID_NONE, /* flags */ READ),
    );
  }

  /** `add` for the first name of the type reference `id`. */
  addTypeName(this: Pinned<Resolver>, id: TypeNodeId, pos: u32, name: SemaAtom): void {
    if (this.unvisited.length !== 0 && this.unvisited.some(x => pos >= x[0] && pos < x[1])) return;
    this.isVisitingOrder &&= pos >= this.lastMovedTo;
    const from = this.goTo(pos);
    const variable = this.visible.resolve(name, pos, TYPE);
    const at = Math.min(variable, this.variables.list.length) + 1;
    this.counts.room[at] = ((this.counts.room[at] + 1) | HAS_READ) >>> 0;
    this.all.push(
      new RawReference(
        { kind: ReferenceSiteKind.TypeName, value: id },
        pos,
        name,
        variable,
        from,
        /* write */ EXPR_ID_NONE,
        REFERENCE_FLAGS_READ | REFERENCE_FLAGS_TYPE,
      ),
    );
  }

  count(this: Pinned<Resolver>, it: Pinned<RawReference>): void {
    "use inline";
    const isModifying =
      (it.flags & REFERENCE_FLAGS_WRITE) === REFERENCE_FLAGS_WRITE && (it.flags & REFERENCE_FLAGS_INIT) !== REFERENCE_FLAGS_INIT;
    const marks =
      ((bitOf((it.flags & REFERENCE_FLAGS_READ) === REFERENCE_FLAGS_READ) * HAS_READ) |
        (bitOf((it.flags & REFERENCE_FLAGS_WRITE) === REFERENCE_FLAGS_WRITE) * HAS_WRITE) |
        (bitOf(isModifying) * HAS_MODIFYING_WRITE)) >>>
      0;
    const at = Math.min(it.variable, this.variables.list.length) + 1;
    this.counts.room[at] = ((this.counts.room[at] + 1) | marks) >>> 0;
  }

  /** For `it.from`, see `Collector.pushWrite`. */
  add(this: Pinned<Resolver>, it: Pinned<RawReference>): void {
    "use noinline";
    const it2 = pinned(it.copy());
    if (this.unvisited.length !== 0 && this.unvisited.some(x => it2.pos >= x[0] && it2.pos < x[1])) return;
    if (it2.from === it2.pos) {
      this.isVisitingOrder &&= it2.pos >= this.lastMovedTo;
    } else {
      if (it2.site.kind === ReferenceSiteKind.Declaration) {
        this.isVisitingOrder &&= it2.pos >= this.lastMovedTo;
        this.movedOnDemand.push([this.all.length, it2.from]);
      } else {
        let lastVisit: u32;
        done3: {
          if (this.moved_.length > 0) {
            const index = this.moved_.room[this.moved_.length - 1][0];
            const visit = this.moved_.room[this.moved_.length - 1][1];
            if (index + 1 === this.all.length) {
              lastVisit = visit;
              break done3;
            }
          }
          lastVisit = this.all.length > 0 ? this.all.room[this.all.length - 1].pos : 0;
        }
        this.isVisitingOrder &&= it2.from >= lastVisit;
        this.moved_.push([this.all.length, it2.from]);
        this.lastMovedTo = Math.max(this.lastMovedTo, it2.from);
      }
    }
    it2.from = this.goTo(it2.pos);
    const wantedFlags =
      bitOf((it2.flags & REFERENCE_FLAGS_VALUE) === REFERENCE_FLAGS_VALUE) * VALUE +
      bitOf((it2.flags & REFERENCE_FLAGS_TYPE) === REFERENCE_FLAGS_TYPE) * TYPE;
    const site = it2.site;
    let variable: u32;
    if (site.kind === ReferenceSiteKind.Declaration) {
      const index = site.value;
      it2.from = this.variables.list.room[index].scope;
      variable = this.variables.resolve(this.visible.tree, it2.from, it2.name, it2.pos, wantedFlags) ?? NONE;
    } else {
      variable = this.visible.resolve(it2.name, it2.pos, wantedFlags);
    }
    it2.variable = variable;
    const site2 = it2.site;
    if (site2.kind === ReferenceSiteKind.Expr) {
      const e = site2.value;
      if (e < this.exprVariables.length)
        this.exprVariables.room[e] = wantedFlags === VALUE ? it2.variable : this.visible.resolve(it2.name, it2.pos, VALUE);
    }
    this.count(it2);
    this.all.push(it2.copy());
  }
}

/** The state that `Collector.identifier` carries from one identifier to the next. */
class Merge implements Value {
  constructor(
    readonly into: Inline<Pinned<Resolver>>,
    /** The number of entries in `Collector.found` and `Collector.typeNames` passed on so far. */
    public passed: usize,
    public passedTypeNames: usize,
    /** The position of the next one. */
    public nextFound: u32,
    /** The position of the last identifier. */
    public last: u32,
    /** There's no JSDoc comment of a JavaScript file between `last` and this position. */
    public nextJsdoc: u32,
    /** No expression between the last identifier and this one is the operand of a `typeof` in a type. */
    public nextOperand: u32,
    readonly values: Inline<Pinned<Vec<ExprId>>>,
  ) {}
}

const IDENT: u8 = 2;

/**
 * True if `PatternVisitor` visits `e`, i.e. a destructuring pattern, a `for`-`in` or a `for`-`of`
 * assigns to it.
 */
export function isInPattern(file: File, e: ExprId): boolean {
  const collector = pinned(
    new Collector(file, isJavascriptMode(file), /* found */ new Records<RawReference>(), /* typeNames */ new Vec<u64>()),
  );
  const access = collector.access(e, pinned(new Vec<u32>(64)));
  if (access.kind === AccessKind.Write && access.isInPattern) return true;
  return false;
}

/** True if a direct child of an expression of this kind can be an assignment target. */
function canBePartOfTarget(kind: ExprKind): boolean {
  "use inline";
  switch (kind.kind) {
    case ExprKindTag.Assign:
      return true;
    case ExprKindTag.Unary:
      if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) return true;
      break;
    case ExprKindTag.Array:
    case ExprKindTag.Spread:
    case ExprKindTag.As:
    case ExprKindTag.AsConst:
    case ExprKindTag.NonNull:
    case ExprKindTag.Satisfies:
      return true;
  }
  return false;
}

/** `name[0].toUpperCase() === name[0]` */
function isComponentName(name: Bytes): boolean {
  if (name.length > 0) {
    const first = name[0];
    if (isAsciiCode(first)) return !isAsciiLower(first);
  }
  let first: u32 | null = null;
  for (let next: usize = 0; next < name.length;) {
    const char = charInBytes(name, next);
    next = next + char[1];
    first = char[0];
    break;
  }
  if (first !== null) {
    const left = toUppercaseChar(first);
    const all: Lasting<u32[]> = [first];
    const count = left.length;
    return count === 1 && allFrom(0, count, i => left[i] === all[i]);
  }
  return false;
}

/** The key that `groupBy` groups by. */
const enum KeyKind {
  /** `RawReference.variable`, or this value if it's unresolved. */
  Variable,
  /** `RawReference.from` */
  Scope,
}
type Key = { readonly kind: KeyKind.Variable; readonly value: usize } | { readonly kind: KeyKind.Scope };

/**
 * Groups `all` by `key`. Returns the indices group by group, and the start of each group. `counts`
 * has the size of each group, at the index after its key. Within a group they're in `order`, which
 * is empty to mean `all`'s order.
 */
function groupBy(
  all: Lasting<RawReference[]>,
  order: Lasting<u32[]>,
  counts: Pinned<Vec<u32>>,
  key: Key,
): [Pinned<Vec<u32>>, Pinned<Vec<u32>>] {
  const end = counts.length;
  for (let i = 1; i < end; i++) counts.room[i] = (counts.room[i] + counts.room[i - 1]) >>> 0;
  const next = pinned(scrapOfWords().copied(counts.all()));
  const indices = pinned(scrapOfWords().filled(all.length, 0));
  if (order.length === 0) {
    const count = all.length;
    for (let item = 0; item < count; item++) {
      const it = all[item];
      const x: usize = key.kind === KeyKind.Variable ? Math.min(it.variable, key.value) : it.from;
      indices.room[next.room[x]] = item;
      next.room[x] = (next.room[x] + 1) >>> 0;
    }
  } else {
    for (const item of order) {
      const it = all[item];
      const x: usize = key.kind === KeyKind.Variable ? Math.min(it.variable, key.value) : it.from;
      indices.room[next.room[x]] = item;
      next.room[x] = (next.room[x] + 1) >>> 0;
    }
  }
  return [indices, counts];
}
