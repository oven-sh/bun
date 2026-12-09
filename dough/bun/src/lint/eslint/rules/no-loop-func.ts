"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { orderOf } from "../../../../rust/core.ts";
import { orderOfOptions } from "../../../../rust/formatting.ts";
import { either } from "../../../../rust/lists.ts";
import { type One, oneOf } from "../../../../rust/pointers.ts";
import { partitionOfRecords } from "../../../../rust/records.ts";
import { Vec, partitionPoint, pinned, sortPart } from "../../../../rust/vec.ts";
import { ch, letters, subarray, swap } from "dough";
import { sortSliceByKey, sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfU32, OfUsize } from "../../../common/manuals.ts";
import type { Func } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { nodeAncestors, nodeAsStmt, nodeEq, nodeFile, nodeFromAstStmtStmt, nodeFromDeclFunc } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { global } from "../../linter/globals/index.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationKind,
  Reference,
  type SemanticSymbol,
  declarationKind_586,
  declarationNameSpan,
  declarationNode,
  declarationParent,
  fileScope,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isFunctionWithBody } from "../../utils/ast-utils.ts";
import { EntryKind, HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { FnKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const OF_TABLE_2: Lasting<StmtTag[]> = [StmtTag.For, StmtTag.ForIn, StmtTag.ForOf, StmtTag.While, StmtTag.DoWhile];

/** Disallow function declarations that contain unsafe references inside loop statements. */
export class NoLoopFunc implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-loop-func", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(given: Lasting<Json[]>): NoLoopFunc {
    return new NoLoopFunc();
  }

  start(file: File): Pinned<Known> | null {
    return Known.of(file);
  }

  onFunc(func: Func, cx: Pinned<Cx<NoLoopFunc, Pinned<Known>>>): void {
    noLoopFuncCheck(func, Dialect.Eslint, cx);
  }
}

const UNSAFE_REFS: Message = Message.new(
  "unsafeRefs",
  "Function declared in a loop contains unsafe references to variable(s) {{ varNames }}.",
);

/**
 * Whose rule this is. typescript-eslint's treats every reference in a type as safe, and lists a variable once per
 * reference.
 */
export const enum Dialect {
  Eslint,
  TypeScript,
}

/** ESLint's `isIIFE`. */
function isIife(func: Func): boolean {
  const owner = func.owner();
  if (owner.kind !== NodeKind.Expr) return false;
  const e = owner.value;
  const kind = func.kind();
  if (!(kind === FnKind.Expr || kind === FnKind.Arrow)) return false;
  const parent = e.parent();
  return parent.kind === NodeKind.Expr && parent.value.asCall()?.callee().eq2(e) === true;
}

/**
 * True if `func`, which is in a loop, is one of ESLint's `SKIPPED_IIFE_NODES`: it's invoked immediately and called
 * nowhere else, so its contents count as part of the loop.
 */
function isSkippedIife(func: Func): boolean {
  if (func.isAsync() || func.isGenerator() || !isIife(func)) return false;
  const name = func.getName();
  const scope = func.scope();
  if (name !== null && scope !== null) {
    const span = func.span();
    const all = referenceList(func.file).all.all();
    const rest = subarray(
      all,
      partitionOfRecords(all, 0, all.length, it => it.pos < span.start),
    );
    const within = subarray(
      rest,
      0,
      partitionOfRecords(rest, 0, rest.length, it => it.pos < span.end),
    );
    const found = within.some(item => {
      const it = new Reference(func.file, item);
      if (!scope.contains(it.scope())) return false;
      const symbol2 = it.symbol();
      if (!(symbol2 === null || !scope.contains(symbol2.scope()))) return false;
      return it.getName().eq2(name.name);
    });
    return !found;
  }
  return true;
}

/** Where a variable is written to. */
class Writes implements Value {
  constructor(
    /** True if it's written in a function other than the one that declares it. */
    readonly isInOtherFunction: boolean,
    /** The start of the last write. */
    readonly last: u32 | null,
  ) {}

  withIsInOtherFunction(value: boolean): Writes {
    "use inline";
    return new Writes(value, this.last);
  }

  withLast(value: u32 | null): Writes {
    "use inline";
    return new Writes(this.isInOtherFunction, value);
  }
}

/** Cached facts about a file. */
export class Known implements Value {
  constructor(
    /** The spans of the outermost loops, in source order. */
    readonly loops: Inline<Pinned<Vec<Span>>>,
    /** ESLint's `getContainingLoopNode`. */
    readonly containingLoops: Inline<Pinned<AncestorMemo<Stmt | null, Stmt | null | undefined>>>,
    readonly writesToVariables: Inline<Pinned<HashMap<usize, Writes, typeof OfUsize>>>,
    readonly writesToGlobals: Inline<Pinned<HashMap<Name, Writes, typeof OfNameName>>>,
    /** The sorted offsets where a variable is assigned, not counting declarations. */
    readonly assignments: Inline<Pinned<HashMap<usize, Pinned<Vec<u32>>, typeof OfUsize>>>,
    /** The start offsets of the functions reported the way oxlint does. */
    readonly reportedAsOxlint: Inline<Pinned<HashSet<u32, typeof OfU32>>>,
  ) {}

  moved(): Known {
    return new Known(
      this.loops.moved(),
      this.containingLoops.moved(),
      this.writesToVariables.moved(),
      this.writesToGlobals.moved(),
      this.assignments.moved(),
      this.reportedAsOxlint.moved(),
    );
  }

  /** `null` if there is nothing to check in `file`. */
  static of(file: File): Pinned<Known> | null {
    const loops = pinned(new Vec<Span>(64));
    for (const part of OF_TABLE_2) {
      for (const item of file.stmtsOf(part)) loops.push(Stmt.fromRaw(file, item).span());
    }
    if (loops.length === 0) return null;
    sortSliceUnstableByKey(loops.all(), it => it.start, u32Cmp);
    let end: u32 = 0;
    let kept = 0;
    for (let i = 0; i < loops.length; i++) {
      const isOutermost = loops.room[i].end > end;
      end = Math.max(end, loops.room[i].end);
      if (isOutermost) swap(loops.room, kept++, i);
    }
    loops.length = kept;
    return new Known(
      loops.moved(),
      /* containingLoops */ AncestorMemo.default(),
      /* writesToVariables */ HashMap.default2(OfUsize),
      /* writesToGlobals */ HashMap.default2(OfNameName),
      /* assignments */ HashMap.default2(OfUsize),
      /* reportedAsOxlint */ HashSet.default2(OfU32),
    );
  }

  isInLoop(this: Pinned<Known>, offset: u32): boolean {
    "use inline";
    const after = partitionPoint(this.loops.room, 0, this.loops.length, it => it.start <= offset);
    let span: Span | null;
    if (after >= 1) {
      const at = after - 1;
      span = at < this.loops.length ? this.loops.room[at] : null;
    } else {
      span = null;
    }
    return span !== null && offset < span.end;
  }

  /** ESLint's `getContainingLoopNode`. */
  getContainingLoopNode(this: Pinned<Known>, node: Node): Stmt | null {
    const isOxlint = nodeFile(node).language.isOxlint;
    const found = this.containingLoops.find_2(node, (current, parent) => {
      if (parent.kind === NodeKind.Stmt) {
        const statement = parent.value;
        const kind = statement.kind();
        let expr: Expr;
        switch (kind.kind) {
          case StmtKindTag.For: {
            const body = kind.body;
            if (isOxlint) {
              // For oxlint, code in a loop's head belongs to the body of the enclosing loop.
              return nodeEq(current, { kind: NodeKind.Stmt, value: body }) ? statement : undefined;
            }
            const init = kind.init;
            // `init` is outside the loop.
            let isInit: boolean;
            if (init !== null) {
              const kind = init.kind();
              isInit =
                kind.kind === StmtKindTag.Expr
                  ? nodeEq(current, { kind: NodeKind.Expr, value: kind.value })
                  : nodeEq(current, { kind: NodeKind.Stmt, value: init });
            } else {
              isInit = false;
            }
            return !isInit ? statement : undefined;
          }
          case StmtKindTag.ForIn: {
            const body = kind.body;
            if (isOxlint) return nodeEq(current, { kind: NodeKind.Stmt, value: body }) ? statement : undefined;
            expr = kind.expr;
            break;
          }
          case StmtKindTag.ForOf: {
            const body = kind.body;
            if (isOxlint) return nodeEq(current, { kind: NodeKind.Stmt, value: body }) ? statement : undefined;
            expr = kind.expr;
            break;
          }
          case StmtKindTag.While: {
            const body = kind.body;
            if (isOxlint) return nodeEq(current, { kind: NodeKind.Stmt, value: body }) ? statement : undefined;
            return statement;
          }
          case StmtKindTag.DoWhile: {
            const body = kind.body;
            if (isOxlint) return nodeEq(current, { kind: NodeKind.Stmt, value: body }) ? statement : undefined;
            return statement;
          }
          default:
            return undefined;
        }
        // `right` is outside the loop.
        return !nodeEq(current, { kind: NodeKind.Expr, value: expr }) ? statement : undefined;
      }
      if (parent.kind === NodeKind.Func) {
        const func = parent.value;
        if (isFunctionWithBody(func) && !isSkippedIife(func)) return null;
      }
      return undefined;
    });
    return found !== undefined ? found : null;
  }

  /**
   * True if `last` isn't before ESLint's `getTopLoopNode`: the outermost loop among `node` and its enclosing loops
   * that starts at or after `border`.
   */
  isWrittenInTopLoop(this: Pinned<Known>, node: Stmt, border: u32, last: u32): boolean {
    let at = node;
    for (;;) {
      if (at.span().start <= last) return true;
      const outer = this.getContainingLoopNode(nodeFromAstStmtStmt(at));
      if (outer !== null && outer.spannedSpan().start >= border) at = outer;
      else return false;
    }
  }

  /**
   * True if one of the `writes` to a variable can modify it between iterations of the loop: it's in another
   * function, or it isn't before the loop.
   */
  hasUnsafeWrite(this: Pinned<Known>, writes: Writes, loopNode: Stmt, excludedEnd: u32): boolean {
    "use inline";
    return writes.isInOtherFunction || (writes.last !== null && this.isWrittenInTopLoop(loopNode, excludedEnd, writes.last));
  }
}

/**
 * oxlint's `is_unsafe_reference`, which goes by `variable`'s first declaration. `null` means the caller falls back to
 * ESLint's check, which is given the end of the declaration.
 */
function isUnsafeForOxlint(loopNode: Stmt, variable: SemanticSymbol, known: Pinned<Known>): boolean | null {
  const isSafe: boolean | null = false as boolean | null;
  const file = variable.file;
  const variable2 = variable.variable();
  const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
  const variableFile = variable.file;
  const variable3 = variable.variable();
  const decls: Lasting<Decl[]> = variable3 !== null ? variables(variableFile).declarationsOf(variable3) : [];
  let first: Declaration | null = null;
  for (const decl of decls) {
    first = newDeclaration(variableFile, decl);
    break;
  }
  if (first === null) return isSafe;
  const declarationSpan = declarationNameSpan(first);
  const whole = loopNode.span();
  if (declarationSpan === null) return isSafe;
  const firstNode = declarationNode(first);
  const varKind: VarKind | null = firstNode !== null && firstNode.kind === NodeKind.VarDecl ? firstNode.value.varKind() : null;
  const declarationKind = declarationKind_586(first);
  if (declarationKind === null) return null;
  if (
    declarationKind === DeclarationKind.CatchClause ||
    (declarationKind === DeclarationKind.Variable && varKind !== null && varKind === VarKind.Let)
  ) {
    // All iterations share it. Otherwise only assignments inside the loop count, and declarations don't.
    let contains: boolean = whole.contains(declarationSpan);
    if (!contains) {
      let isInLoop = known.isInLoop(declarationSpan.start);
      if (isInLoop) {
        const iterator = pinned(nodeAncestors({ kind: NodeKind.Stmt, value: loopNode }));
        const nodes: Lasting<Node[]> = [{ kind: NodeKind.Stmt, value: loopNode }];
        let holds: boolean = false;
        outer: {
          for (const node2 of nodes) {
            const f = (it: Node): [Span, boolean] | null => {
              const stmt = nodeAsStmt(it);
              if (stmt === null) return null;
              const stmtKind = stmt.kind();
              if (stmtKind.kind === StmtKindTag.For) {
                const init = stmtKind.init;
                const update = stmtKind.update;
                if (init === null) return null;
                return [init.span(), update !== null];
              }
              if (stmtKind.kind === StmtKindTag.ForIn || stmtKind.kind === StmtKindTag.ForOf) return [stmtKind.left.span(), true];
              return null;
            };
            const span = f(node2);
            if (span === null) continue;
            if (span[0].contains(declarationSpan)) {
              holds = true;
              break outer;
            }
          }
          until: {
            for (let it = iterator.next(); it !== null; it = iterator.next()) {
              if (it.kind === NodeKind.Func) break until;
              const f = (it: Node): [Span, boolean] | null => {
                const stmt = nodeAsStmt(it);
                if (stmt === null) return null;
                const stmtKind = stmt.kind();
                if (stmtKind.kind === StmtKindTag.For) {
                  const init = stmtKind.init;
                  const update = stmtKind.update;
                  if (init === null) return null;
                  return [init.span(), update !== null];
                }
                if (stmtKind.kind === StmtKindTag.ForIn || stmtKind.kind === StmtKindTag.ForOf) return [stmtKind.left.span(), true];
                return null;
              };
              const span = f(it);
              if (span === null) continue;
              if (span[0].contains(declarationSpan)) {
                holds = true;
                break outer;
              }
            }
          }
        }
        isInLoop = holds;
      }
      contains = isInLoop;
    }
    return contains ? false : null;
  }
  if (
    declarationKind === DeclarationKind.Parameter ||
    (declarationKind === DeclarationKind.Variable && varKind !== null && varKind === VarKind.Var)
  ) {
    if (whole.contains(declarationSpan)) return true;
    if (known.isInLoop(declarationSpan.start)) {
      const iterator = pinned(nodeAncestors({ kind: NodeKind.Stmt, value: loopNode }));
      const nodes: Lasting<Node[]> = [{ kind: NodeKind.Stmt, value: loopNode }];
      let holds: boolean = false;
      outer: {
        for (const node2 of nodes) {
          const f = (it: Node): [Span, boolean] | null => {
            const stmt = nodeAsStmt(it);
            if (stmt === null) return null;
            const stmtKind = stmt.kind();
            if (stmtKind.kind === StmtKindTag.For) {
              const init = stmtKind.init;
              const update = stmtKind.update;
              if (init === null) return null;
              return [init.span(), update !== null];
            }
            if (stmtKind.kind === StmtKindTag.ForIn || stmtKind.kind === StmtKindTag.ForOf) return [stmtKind.left.span(), true];
            return null;
          };
          const span = f(node2);
          if (span === null) continue;
          if (span[0].contains(declarationSpan) && span[1]) {
            holds = true;
            break outer;
          }
        }
        until: {
          for (let it = iterator.next(); it !== null; it = iterator.next()) {
            if (it.kind === NodeKind.Func) break until;
            const f = (it: Node): [Span, boolean] | null => {
              const stmt = nodeAsStmt(it);
              if (stmt === null) return null;
              const stmtKind = stmt.kind();
              if (stmtKind.kind === StmtKindTag.For) {
                const init = stmtKind.init;
                const update = stmtKind.update;
                if (init === null) return null;
                return [init.span(), update !== null];
              }
              if (stmtKind.kind === StmtKindTag.ForIn || stmtKind.kind === StmtKindTag.ForOf) return [stmtKind.left.span(), true];
              return null;
            };
            const span = f(it);
            if (span === null) continue;
            if (span[0].contains(declarationSpan) && span[1]) {
              holds = true;
              break outer;
            }
          }
        }
      }
      if (holds) return true;
    }
    const entry = known.assignments.entry(variable.index);
    let assignments: Pinned<Vec<u32>>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      assignments = it.rows.values.room[it.at];
    } else {
      const it = entry.value;
      const ofVariable = referenceList(variable.file).ofVariable(variable.index);
      const list = referenceList(variable.file).all.all();
      const starts = pinned(new Vec<u32>());
      for (const item of ofVariable) {
        const it = new Reference(variable.file, list[item]);
        if (!(it.isWrite() && !it.isInit())) continue;
        starts.push(it.ident().start);
      }
      sortPart(starts.room, 0, starts.length, (x, y) => orderOf(x, y));
      assignments = it.insertUsize(starts);
    }
    const at = partitionPoint(assignments.room, 0, assignments.length, given => given < whole.start);
    const firstInLoop: u32 | null = at < assignments.length ? assignments.room[at] : null;
    return firstInLoop !== null && firstInLoop < whole.end;
  }
  return isSafe;
}

/** True if `reference` resolves to something and ESLint's `isSafe` is false for it. */
function isUnsafe(loopNode: Stmt, reference: Reference, dialect: Dialect, known: Pinned<Known>): boolean {
  if (dialect === Dialect.TypeScript && reference.isType()) return false;
  const isOxlint = loopNode.file.language.isOxlint;
  const variable = reference.symbol();
  if (variable === null) {
    const name = reference.getName();
    const file = loopNode.file;
    if (isOxlint) return false;
    if (global(file, name.bytes())?.accepts(reference.isType()) !== true) return false;
    const entry = known.writesToGlobals.entry(name);
    let one: One<Writes>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      one = oneOf(it.rows.values.room, at);
    } else {
      const it = entry.value;
      const name2 = name.bytes();
      const all = referenceList(file).unresolvedNamed(file.atoms.intern(name2));
      const list = referenceList(file).all.all();
      const variableScope = fileScope(file);
      let writes: Writes = new Writes(false, null);
      for (const item of all) {
        const reference = new Reference(file, list[item]);
        if (!reference.isWrite()) continue;
        const more = !reference.scope().variableScope().eq2(variableScope);
        writes = writes.withIsInOtherFunction(either(writes.isInOtherFunction, more));
        const x = writes.last;
        const start = reference.ident().start;
        writes = writes.withLast(orderOfOptions(start, x, (x, y) => orderOf(x, y)) < 0 ? x : start);
      }
      const at = it.rows.add(it.hash, it.key, writes);
      one = oneOf(it.rows.values.room, at);
    }
    const writes = one[0];
    return known.hasUnsafeWrite(writes, loopNode, 0);
  }
  if (isOxlint) {
    const isUnsafe2 = isUnsafeForOxlint(loopNode, variable, known);
    if (isUnsafe2 !== null) return isUnsafe2;
  }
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
  const node = semanticDeclaration !== null ? declarationParent(semanticDeclaration) : null;
  let declaration: [VarKind, Span] | null;
  if (node !== null && node.kind === NodeKind.Stmt) {
    const statement = node.value;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Var) {
      const declarations = kind.value;
      const varDecl = declarations.first(VarDecl);
      declaration = varDecl !== null ? [varDecl.varKind(), statement.spanWithoutExport()] : null;
    } else {
      declaration = null;
    }
  } else {
    declaration = null;
  }
  if (
    declaration !== null &&
    (declaration[0] === VarKind.Const || declaration[0] === VarKind.Using || declaration[0] === VarKind.AwaitUsing)
  )
    return false;
  let excludedEnd: u32;
  if (declaration !== null && declaration[0] === VarKind.Let) {
    const declaration2 = declaration[1];
    // It's a different instance in each iteration.
    const whole = loopNode.span();
    if (declaration2.start > whole.start && declaration2.end < whole.end) return false;
    excludedEnd = declaration2.end;
  } else {
    excludedEnd = 0;
  }
  const entry = known.writesToVariables.entry(variable.index);
  let one: One<Writes>;
  if (entry.kind === EntryKind.Occupied) {
    const it = entry.value;
    const at = it.at;
    one = oneOf(it.rows.values.room, at);
  } else {
    const it = entry.value;
    const ofVariable = referenceList(variable.file).ofVariable(variable.index);
    const list = referenceList(variable.file).all.all();
    const variableScope = variable.scope().variableScope();
    let writes: Writes = new Writes(false, null);
    for (const item of ofVariable) {
      const reference = new Reference(variable.file, list[item]);
      if (!reference.isWrite()) continue;
      const more = !reference.scope().variableScope().eq2(variableScope);
      writes = writes.withIsInOtherFunction(either(writes.isInOtherFunction, more));
      const x = writes.last;
      const start = reference.ident().start;
      writes = writes.withLast(orderOfOptions(start, x, (x, y) => orderOf(x, y)) < 0 ? x : start);
    }
    const at = it.rows.add(it.hash, it.key, writes);
    one = oneOf(it.rows.values.room, at);
  }
  const writes = one[0];
  return known.hasUnsafeWrite(writes, loopNode, excludedEnd);
}

/** ESLint's `checkForLoops`. */
export function noLoopFuncCheck<R>(func: Func, dialect: Dialect, cx: Pinned<Cx<R, Pinned<Known>>>): void {
  if (isFunctionWithBody(func) && cx.state.isInLoop(func.span().start)) checkInLoop(func, dialect, cx);
}

function checkInLoop<R>(func: Func, dialect: Dialect, cx: Pinned<Cx<R, Pinned<Known>>>): void {
  "use noinline";
  const known = cx.state;
  const loopNode = known.getContainingLoopNode(nodeFromDeclFunc(func));
  if (loopNode === null) return;
  if (isSkippedIife(func)) return;
  const scope = func.scope();
  if (scope === null) return;
  const span = func.span();
  const all = referenceList(func.file).all.all();
  const rest = subarray(
    all,
    partitionOfRecords(all, 0, all.length, it => it.pos < span.start),
  );
  const within = subarray(
    rest,
    0,
    partitionOfRecords(rest, 0, rest.length, it => it.pos < span.end),
  );
  const unsafeRefs = pinned(new Vec<Reference>());
  for (const item of within) {
    const it = new Reference(func.file, item);
    if (!scope.contains(it.scope())) continue;
    const symbol2 = it.symbol();
    if (!(symbol2 === null || !scope.contains(symbol2.scope()))) continue;
    if (!isUnsafe(loopNode, it, dialect, known)) continue;
    unsafeRefs.push(it);
  }
  if (unsafeRefs.length === 0) return;
  sortSliceByKey(unsafeRefs.all(), it => it.ident().start, u32Cmp);
  const listedNames = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
  const references = unsafeRefs.all();
  const varNames = pinned(new Buf());
  for (const reference of references) {
    const name = reference.getName();
    if (!(dialect === Dialect.TypeScript || listedNames.insert(name))) continue;
    const separator = varNames.length === 0 ? letters("'") : letters("', '");
    varNames.add(separator);
    varNames.add(name.bytes());
  }
  varNames.push(ch("'"));
  let reportSpan = func.estreeSpan();
  if (cx.base.file.language.isOxlint) {
    // oxlint looks at the functions directly in the loop, including everything nested in them. So it reports an
    // immediately invoked function once, and not the functions inside it.
    const whole = loopNode.span();
    let at = func;
    for (;;) {
      const outer = at.enclosing();
      if (!(outer !== null && whole.contains(outer.span()))) break;
      if (isFunctionWithBody(outer)) reportSpan = outer.estreeSpan();
      at = outer;
    }
    if (!cx.state.reportedAsOxlint.insert(reportSpan.start)) return;
  }
  cx.report(reportSpan, UNSAFE_REFS).data("varNames", varNames).drop();
}
