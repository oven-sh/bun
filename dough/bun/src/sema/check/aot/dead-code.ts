"use on demand";
"use among threads";
import { Records } from "../../../../rust/records.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { ctz64, u64, wrapU64 } from "dough";
import type { HashMap } from "../../../model/std/collections/hash/map.ts";
import { type BoundInInArena, DeclKind, type Parent, ParentKind } from "../../bind/index.ts";
import { checkerIsInCompileBuild } from "./compiled-file.ts";
import { pushLeftOutFunctions } from "./left-out-bodies.ts";
import { startOf } from "../errors.ts";
import { type FileDirectives, directivesPreceding } from "../errors-aliases.ts";
import { neverCheck, removeDiagnosticsInUncheckedRanges } from "../errors-statements.ts";
import type { Checker } from "../flow.ts";
import { checkerBound, checkerHir } from "../index.ts";
import type { Reported } from "../sink.ts";
import { endOfExpr, endOfNameAt, endOfNode } from "../spans.ts";
import type { Decisions } from "../../fold.ts";
import { type ExprId, ExprKindTag, FLAGS_REPLACED_BODY, type FnId, type StmtId, StmtKindTag, stmtIdIsSome } from "../../hir.ts";
import { type FileInInArena, type Node, NodeDataKind, exprIdToNode, fnIdToNode, nodeIsSome, stmtIdToNode } from "../../node.ts";
import type { FileId, OfFileId } from "../../program.ts";
import { filesCompiled } from "../../program/code-graph.ts";
import { sharedSortUnstable3 } from "../../util.ts";

export class DeadCodeRanges implements Value {
  constructor(
    readonly ranges: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly sortedRanges: Inline<Pinned<Vec<[u32, u32]>>>,
  ) {}

  become(this: Pinned<DeadCodeRanges>, other: DeadCodeRanges): void {
    this.ranges.become(other.ranges);
    this.sortedRanges.become(other.sortedRanges);
  }

  static default(): DeadCodeRanges {
    "use inline";
    return new DeadCodeRanges(new Vec<[u32, u32]>(), new Vec<[u32, u32]>());
  }
}

function isInRanges(ranges: Lasting<[u32, u32][]>, position: u32): boolean {
  "use inline";
  return ranges.some(x => position >= x[0] && position < x[1]);
}

function keepOutermost(ranges: Pinned<Vec<[u32, u32]>>): void {
  "use inline";
  sharedSortUnstable3<u32, u32>(ranges.all());
  let maxEnd: u32 = 0;
  ranges.retain(([, end]) => {
    const isNested = end <= maxEnd;
    maxEnd = Math.max(maxEnd, end);
    return !isNested;
  });
}

function isInOutermost(ranges: Lasting<[u32, u32][]>, position: u32): boolean {
  "use inline";
  const after = partitionPoint(ranges, 0, ranges.length, ([start]) => {
    return start <= position;
  });
  return after !== 0 && position < ranges[after - 1][1];
}

/** Whether the statement or expression right above `node` is dead. */
function isInDeadNode(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, decisions: Pinned<Decisions>, node: Node): boolean {
  const data = hir.data(node);
  let known: Parent;
  if (data.kind === NodeDataKind.Expr) {
    known = bound.parentOfExpr(data.value);
  } else {
    if (data.kind === NodeDataKind.Stmt && !bound.isHeadOfFor(hir, data.value)) known = bound.parentOfStmt(data.value);
    else known = { kind: ParentKind.None };
  }
  // The binder knows most of them, and the parents of the whole file aren't asked for.
  switch (known.kind) {
    case ParentKind.File:
      return false;
    case ParentKind.Expr: {
      const e = known.value;
      if (hir.exprs[e].kind.kind !== ExprKindTag.Assign) return decisions.isDeadExpr(e);
      break;
    }
    case ParentKind.Stmt: {
      const s = known.value;
      if (stmtIdIsSome(s) && !bound.isHeadOfFor(hir, s)) return decisions.isDeadStmt(s);
      break;
    }
  }
  let above: Node = hir.parent(node);
  while (nodeIsSome(above)) {
    const data = hir.data(above);
    if (data.kind === NodeDataKind.Stmt) {
      const statement = data.value;
      return decisions.isDeadStmt(statement);
    }
    if (data.kind === NodeDataKind.Expr) {
      const expression = data.value;
      return decisions.isDeadExpr(expression);
    }
    above = hir.parent(above);
  }
  return false;
}

export function computeDeadCodeRanges(self: Checker, file: FileId): void {
  const ranges = pinned(self.deadCode.ranges.taken());
  const sortedRanges = pinned(self.deadCode.sortedRanges.taken());
  if (checkerIsInCompileBuild(self, file)) collectDeadCodeRanges(self, file, ranges);
  sortedRanges.add(ranges.all());
  keepOutermost(sortedRanges);
  self.deadCode.become(new DeadCodeRanges(ranges.moved(), sortedRanges.moved()));
}

export function clearDeadCodeRanges(self: Checker): void {
  "use inline";
  self.deadCode.ranges.length = 0;
  self.deadCode.sortedRanges.length = 0;
}

export function isInDeadCode(self: Checker, position: u32): boolean {
  return isInOutermost(self.deadCode.sortedRanges.all(), position);
}

function collectDeadCodeRanges(self: Checker, file: FileId, deadCode: Pinned<Vec<[u32, u32]>>): void {
  const compiled = filesCompiled(self.files, file);
  if (compiled === null) return;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const decisions = compiled.analysis.decisions;
  const all = decisions.deadStmts;
  for (let part = 0; part < all.length; part++) {
    const word = all[part];
    let rest: u64 = word;
    const next = (): usize | null => {
      const position: usize | null = rest !== 0n ? part * 64 + ctz64(rest) : null;
      rest &= wrapU64(rest - 1n);
      return position;
    };
    for (let id = next(); id !== null; id = next()) {
      const id2 = id >>> 0;
      const statement = hir.stmts[id2];
      if (statement.kind.kind !== StmtKindTag.Empty && !isInDeadNode(hir, bound, decisions, hir.node<StmtId>(id2, stmtIdToNode)))
        deadCode.push([statement.start, statement.loc.end]);
    }
  }
  const dead = decisions.deadExprs;
  const links = decisions.shortCircuitedLinks;
  const end = Math.max(dead.length, links.length);
  for (let part = 0; part < end; part++) {
    let rest: u64 = (part < dead.length ? dead[part] : 0n) | (part < links.length ? links[part] : 0n);
    const next = (): ExprId | null => {
      const position: usize | null = rest !== 0n ? part * 64 + ctz64(rest) : null;
      rest &= wrapU64(rest - 1n);
      return position !== null ? position >>> 0 : null;
    };
    for (let id = next(); id !== null; id = next()) {
      if (decisions.isShortCircuitedLink(id) || !isInDeadNode(hir, bound, decisions, hir.node<ExprId>(id, exprIdToNode)))
        deadCode.push([startOf(self, file, id), endOfExpr(self, file, id)]);
    }
  }
}

export function neverCheckDeadCode(self: Checker, file: FileId): Vec<[u32, u32]> {
  if (!checkerIsInCompileBuild(self, file)) return new Vec<[u32, u32]>();
  const deadCode = pinned(self.deadCode.ranges.clone());
  pushImportsUsedOnlyInDeadCode(self, file, deadCode);
  pushReplacedFunctions(self, file, deadCode);
  pushLeftOutFunctions(self, deadCode);
  const all = deadCode.all();
  for (const [start, end] of all) neverCheck(self, file, start, end);
  return deadCode.moved();
}

function pushReplacedFunctions(self: Checker, file: FileId, deadCode: Pinned<Vec<[u32, u32]>>): void {
  const hir = checkerHir(self, file);
  const all = hir.fns;
  for (let index = 0; index < all.length; index++) {
    const function_ = all[index];
    if ((function_.flags & FLAGS_REPLACED_BODY) !== 0) {
      const node = hir.node<FnId>(index >>> 0, fnIdToNode);
      deadCode.push([function_.start, endOfNode(self, file, node)]);
    }
  }
}

function pushImportsUsedOnlyInDeadCode(self: Checker, file: FileId, deadCode: Pinned<Vec<[u32, u32]>>): void {
  const compiled = filesCompiled(self.files, file);
  if (compiled === null) return;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  for (const symbol of compiled.analysis.importsUsedOnlyInDeadCode) {
    for (const declaration of bound.symbol(symbol).decls) {
      if (declaration.kind === DeclKind.ImportSpec) {
        const spec = declaration.value;
        deadCode.push([hir.importSpecs[spec].start, hir.importSpecs[spec].end]);
      } else if (declaration.kind === DeclKind.ImportDefault) {
        const import_ = declaration.value;
        const start = hir.imports[import_].defaultPos;
        deadCode.push([start, endOfNameAt(self, file, start)]);
      }
    }
  }
}

export function removeDiagnosticsInDeadCode(self: Checker, file: FileId, deadCode: Lasting<[u32, u32][]>): void {
  "use inline";
  if (deadCode.length !== 0) removeDiagnosticsInUncheckedRanges(self, file);
}

export function removeExpectedErrorsInDeadCode(
  self: Checker,
  file: FileId,
  deadCode: Lasting<[u32, u32][]>,
  directives: Pinned<HashMap<FileId, Pinned<FileDirectives> | null, typeof OfFileId>>,
  expectedErrors: Pinned<Records<Reported>>,
): void {
  if (expectedErrors.length === 0 || deadCode.length === 0) return;
  const hir = checkerHir(self, file);
  const aboveDeadCode = pinned(new Vec<u32>());
  aboveDeadCode.reserve(deadCode.length);
  for (const [start] of deadCode) aboveDeadCode.push(directivesPreceding(directives, file, hir, start));
  expectedErrors.retain(unused => {
    if (!!isInRanges(deadCode, unused.start)) return false;
    const start = unused.start;
    return !aboveDeadCode.all().includes(start);
  });
}
