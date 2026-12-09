"use on demand";
"use among threads";
import { Buf, charInBytes, concat, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, cut } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { isWhitespaceChar } from "../../../../rust/texts.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { immutableLastIndexOfChar } from "../../../bun-core/string/immutable.ts";
import type { Iter, List } from "../../ast/index.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Details } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove } from "../../fix.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { equalTokens } from "../../utils/ast-utils.ts";
import { VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Checks if the `if` and `else` blocks contain shared code that can be moved out of the blocks. */
export class BranchesSharingCode implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "branches-sharing-code", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.If]);
  }

  static new(given: Lasting<Json[]>): BranchesSharingCode {
    return new BranchesSharingCode();
  }

  onStmt(ifStmt: Stmt, cx: Pinned<Cx<BranchesSharingCode>>): void {
    const bodies = extractIfSequence(ifStmt);
    if (bodies === null) return;
    const [startEq, endEq] = scanBlocksForEq(cx.base.file, bodies);
    const start = ifStmt.span().start;
    const ifSpan = Span.new(start, (start + 2) >>> 0);
    if (startEq !== null && !duplicatedStmtsAreEmpty(startEq, bodies, false)) {
      const report = pinned(
        cx.report(ifSpan, AT_START).labelsWith((labels: Pinned<Details>): void => {
          label(labels, startEq, bodies, false);
        }),
      );
      let reportLives = true;
      try {
        if (startEq === 1) {
          reportLives = false;
          const gone = pinned(
            report.suggest(MOVE_BEFORE, (fixer: File): Pinned<Vec<Pinned<Fix>>> | null => {
              const indent = getPrecedingIndentStr(fixer.hir.text, start);
              if (indent === null) return null;
              if (bodies.length === 0) return null;
              const bodiesStmt = bodies.room[0].first(Stmt);
              if (bodiesStmt === null) return null;
              const movedCode = bodiesStmt.text();
              const fix = pinned(
                vecOf<Pinned<Fix>>([fixerInsertBefore<Stmt, Pinned<Buf>>(fixer, ifStmt, concat(movedCode, letters("\n"), indent))]),
              );
              for (const body of bodies.all()) {
                const bodyStmt = body.first(Stmt);
                if (bodyStmt === null) return null;
                const duplicated = bodyStmt.span();
                const start = duplicated.start;
                const stmt2 = body.get(1, Stmt);
                fix.push(pinned(fixerRemove(fixer, Span.new(start, stmt2 !== null ? stmt2.span().start : duplicated.end))));
              }
              return fix;
            }),
          );
          gone.drop();
        }
      } finally {
        if (reportLives) report.drop();
      }
    }
    if (endEq !== null && !duplicatedStmtsAreEmpty(endEq, bodies, true)) {
      const report = pinned(
        cx.report(ifSpan, AT_END).labelsWith((labels: Pinned<Details>): void => {
          label(labels, endEq, bodies, true);
        }),
      );
      let reportLives = true;
      try {
        if (endEq === 1) {
          reportLives = false;
          const gone = pinned(
            report.suggest(MOVE_AFTER, (fixer: File): Pinned<Vec<Pinned<Fix>>> | null => {
              const indent = getPrecedingIndentStr(fixer.hir.text, start);
              if (indent === null) return null;
              if (bodies.all().some(x => duplicatedEndReferencesBranchLocals(x))) return null;
              if (bodies.length === 0) return null;
              const bodiesStmt = bodies.room[0].last(Stmt);
              if (bodiesStmt === null) return null;
              const movedCode = bodiesStmt.text();
              const fix = pinned(
                vecOf<Pinned<Fix>>([fixerInsertAfter<Stmt, Pinned<Buf>>(fixer, ifStmt, concat(letters("\n"), indent, movedCode))]),
              );
              for (const body of bodies.all()) {
                const bodyStmt = body.last(Stmt);
                if (bodyStmt === null) return null;
                const duplicated = bodyStmt.span();
                const len = body.getLen(Stmt);
                const before = len >= 2 ? body.get(len - 2, Stmt) : null;
                fix.push(pinned(fixerRemove(fixer, Span.new(before !== null ? before.span().end : duplicated.start, duplicated.end))));
              }
              return fix;
            }),
          );
          gone.drop();
          return;
        }
        return;
      } finally {
        if (reportLives) report.drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const AT_START: Message = Message.new("", "All `if` blocks contain the same code at the start");
const AT_END: Message = Message.new("", "All `if` blocks contain the same code at the end");
const MOVE_BEFORE: Message = Message.new("", "Move the shared statements before the `if` statement.");
const MOVE_AFTER: Message = Message.new("", "Move the shared statements after the `if` statement.");

/**
 * Returns the blocks if `ifStmt` doesn't itself follow an `else`, the chain ends with an `else`, and every branch is
 * a block. oxlint sees no statements in a branch that isn't a block, so nothing would be shared.
 */
function extractIfSequence(ifStmt: Stmt): Pinned<Vec<List<Stmt>>> | null {
  const ifStmtIf = ifStmt.asIf();
  if (!(ifStmtIf !== null && ifStmtIf[2] !== null)) return null;
  const parent = ifStmt.parent();
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const if2 = parent2.asIf();
    if (if2 !== null && if2[2] !== null && if2[2].eq(ifStmt)) return null;
  }
  const bodies = pinned(new Vec<List<Stmt>>(80));
  let current = ifStmt;
  for (let item = current.asIf(); item !== null; item = current.asIf()) {
    const [, yes, no] = item;
    const block = yes.asBlock();
    if (block === null) return null;
    bodies.push(block);
    if (no === null) return null;
    current = no;
  }
  const block = current.asBlock();
  if (block === null) return null;
  bodies.push(block);
  return bodies;
}

/** Returns the statement at `offset` from the start, or from the end, where the last statement is at 1. */
function statementAt(body: List<Stmt>, offset: usize, reverse: boolean): Stmt | null {
  let x: usize;
  if (reverse) {
    const len = body.getLen(Stmt);
    if (len < offset) return null;
    x = len - offset;
  } else {
    x = offset;
  }
  return body.get(x, Stmt);
}

/** oxlint compares the ASTs. This compares the tokens, except a trailing `;`. */
function contentEq(file: File, left: Stmt, right: Stmt): boolean {
  if (left.tag() !== right.tag()) return false;
  const start = left.span().start;
  const semicolon = left.semicolon();
  const x = Span.new(start, semicolon !== null ? semicolon.start : left.span().end);
  const rightStart = right.span().start;
  const rightSemicolon = right.semicolon();
  return equalTokens(file, x, Span.new(rightStart, rightSemicolon !== null ? rightSemicolon.start : right.span().end));
}

/** Returns how many statements all the blocks start with, and how many they all end with. */
function scanBlocksForEq(file: File, bodies: Pinned<Vec<List<Stmt>>>): [usize | null, usize | null] {
  if (bodies.length === 0) return [null, null];
  const firstStmts = bodies.room[0];
  const others = subarray(bodies.room, 1, bodies.length);
  const all = bodies.all();
  let best: usize | null = null;
  let top: usize | null = null;
  for (const item of all) {
    const len = item.getLen(Stmt);
    if (top === null || orderOf(len, top) < 0) {
      best = len;
      top = len;
    }
  }
  const minStmtCount = best ?? 0;
  let count = 0;
  for (let offset = 0; offset < minStmtCount; offset++) {
    const stmt = statementAt(firstStmts, offset, false);
    if (!(
      stmt !== null &&
      others.every(x => {
        const left = statementAt(x, offset, false);
        return left !== null && contentEq(file, left, stmt);
      })
    )) {
      break;
    }
    count++;
  }
  if (count >= minStmtCount) return [null, null];
  const end = minStmtCount - count + 1;
  let count2 = 0;
  for (let offset = 1; offset < end; offset++) {
    const stmt = statementAt(firstStmts, offset, true);
    if (!(
      stmt !== null &&
      others.every(x => {
        const left = statementAt(x, offset, true);
        return left !== null && contentEq(file, left, stmt);
      })
    )) {
      break;
    }
    count2++;
  }
  const hasRemainingCodeForEnd = bodies.all().some(x => Math.max(x.getLen(Stmt) - count2, 0) > count);
  return [count > 0 ? count : null, count2 > 0 && hasRemainingCodeForEnd ? count2 : null];
}

/** Labels the `if`, and the shared statements in each block. */
function label(labels: Pinned<Details>, count: usize, bodies: Pinned<Vec<List<Stmt>>>, reverse: boolean): void {
  labels.first("`if` statement declared here");
  for (const body of bodies.all()) {
    const skipped = reverse ? Math.max(body.getLen(Stmt) - count, 0) : 0;
    const iterator: Pinned<Iter<Stmt>> = body.iter();
    const vec = pinned(new Vec<Stmt>());
    let count2 = 0;
    let count3 = 0;
    while (count2 < count) {
      const next: Stmt | null = iterator.next(Stmt);
      if (next === null) break;
      if (!(count3++ >= skipped)) continue;
      count2++;
      vec.push(next);
    }
    let left = vec.all();
    let found: Span | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      found = left2[0].span();
      break;
    }
    const first = found ?? Span.default();
    const start = first.start;
    let sum: Span | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      sum = left2[0].span();
    }
    labels.push(Span.new(start, (sum ?? first).end), "");
  }
}

function duplicatedStmtsAreEmpty(count: usize, bodies: Pinned<Vec<List<Stmt>>>, reverse: boolean): boolean {
  const all = bodies.all();
  let found: boolean = true;
  for (const item of all) {
    const skipped = reverse ? Math.max(item.getLen(Stmt) - count, 0) : 0;
    const iterator: Pinned<Iter<Stmt>> = item.iter();
    let holds: boolean = true;
    let count2 = 0;
    let count3 = 0;
    while (count2 < count) {
      const next: Stmt | null = iterator.next(Stmt);
      if (next === null) break;
      if (!(count3++ >= skipped)) continue;
      count2++;
      if (next.tag() !== StmtTag.Empty) {
        holds = false;
        break;
      }
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

/**
 * True if the block's last statement refers to something that an earlier `let`, `const` or `using` in the block
 * declares.
 */
function duplicatedEndReferencesBranchLocals(body: List<Stmt>): boolean {
  const stmt = body.last(Stmt);
  const duplicated = stmt !== null ? stmt.span() : null;
  if (duplicated === null) return false;
  let isReferenced: boolean = false;
  const iterator: Pinned<Iter<Stmt>> = body.iter();
  const most = body.getLen(Stmt) - 1;
  let count = 0;
  while (count < most) {
    const statement: Stmt | null = iterator.next(Stmt);
    if (statement === null) break;
    count++;
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Var) continue;
    const declarations = kind.value;
    for (const declarator of declarations.each(VarDecl)) {
      if (declarator.varKind() === VarKind.Var) continue;
      declarator.pat().forEachBinding(pat => {
        const it = pat.symbol();
        let holds: boolean;
        if (it !== null) {
          const all = referenceList(it.file).ofVariable(it.index);
          const list = referenceList(it.file).all.all();
          holds = all.some(x => duplicated.contains(new Reference(it.file, list[x]).span()));
        } else {
          holds = false;
        }
        isReferenced ||= holds;
      });
    }
  }
  return isReferenced;
}

/** Returns the last line of the text before `start`, as `str::lines` splits it, if it's blank. */
function getPrecedingIndentStr(text: Bytes, start: u32): Bytes | null {
  if (!(start <= text.length && 0 !== start)) return null;
  const before = cut(text, 0, start);
  // A trailing line break doesn't start another line.
  const lines = stripSuffix(before, "\n");
  let line: Bytes;
  if (lines !== null) {
    const lastIndex = immutableLastIndexOfChar(lines, 10);
    const from = lastIndex !== null ? lastIndex + 1 : 0;
    if (from > lines.length) return null;
    const line2 = cut(lines, from);
    line = stripSuffix(line2, "\r") ?? line2;
  } else {
    const lastIndex = immutableLastIndexOfChar(before, 10);
    const from = lastIndex !== null ? lastIndex + 1 : 0;
    if (from > before.length) return null;
    line = cut(before, from);
  }
  let found: boolean = true;
  for (let next: usize = 0; next < line.length;) {
    const char = charInBytes(line, next);
    next = next + char[1];
    if (!isWhitespaceChar(char[0])) {
      found = false;
      break;
    }
  }
  return found ? line : null;
}
