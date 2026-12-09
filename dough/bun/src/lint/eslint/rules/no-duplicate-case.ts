"use on demand";
"use among threads";
import { type Bytes, isSame } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { containsAny, firstNonAscii } from "../../../bun-core/string/immutable.ts";
import { OfU8AndBytes } from "../../../common/manuals.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Iter, List } from "../../ast/index.ts";
import { Case, type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Parser } from "../../language.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf } from "../../source.ts";
import { Span } from "../../span.ts";
import { equalTokens } from "../../utils/ast-utils.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow duplicate case labels. */
export class NoDuplicateCase implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-duplicate-case", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Switch]);
  }

  static new(given: Lasting<Json[]>): NoDuplicateCase {
    return new NoDuplicateCase();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoDuplicateCase>>): void {
    const stmtSwitch = stmt.asSwitch();
    if (stmtSwitch === null) return;
    const cases = stmtSwitch[1];
    // Avoids tokenizing the file for `case Kind.A: case Kind.B:`.
    const found = cases.some(Case, case2 => {
      const it = case2.test();
      if (it === null) return false;
      return !isSingleToken(it) && canBeWrittenDifferently(it);
    });
    const isTextEnough = !found;
    if (isTextEnough && cases.getLen(Case) > 8) {
      checkByText(cases, cx);
      return;
    }
    let count = 0;
    for (const case_ of cases.each(Case)) {
      const i = count++;
      const test = case_.test();
      if (test === null) continue;
      const iterator: Pinned<Iter<Case>> = cases.iter();
      const all = pinned(new Vec<Case>());
      let count2 = 0;
      while (count2 < i) {
        const next: Case | null = iterator.next(Case);
        if (next === null) break;
        count2++;
        all.push(next);
      }
      let left = all.all();
      let expr: Expr | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const test2 = left2[0].test();
        if (test2 === null) continue;
        if (equal(cx.base.file, test2, test, isTextEnough)) {
          expr = test2;
          break;
        }
      }
      if (expr !== null) noDuplicateCaseReport(case_, expr.span(), cx);
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Duplicate case label.");

/** True if `e` is a single token, so two of them are equal only if their text is. */
function isSingleToken(e: Expr): boolean {
  switch (e.tag()) {
    case ExprTag.This:
    case ExprTag.Null:
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.Number:
    case ExprTag.String:
    case ExprTag.BigInt:
    case ExprTag.Regex:
      return true;
    default:
      return false;
  }
}

/**
 * True if `e` could contain whitespace, a comment or an escape sequence. Otherwise its text is exactly its tokens'
 * text.
 */
function canBeWrittenDifferently(e: Expr): boolean {
  const text = e.text();
  return containsAny(text, letters(" \t\n\r\u000b\f/\\")) || firstNonAscii(text) !== null;
}

/**
 * True if the two consist of the same tokens, so they differ at most in whitespace and comments. `isTextEnough`
 * means no test in the `switch` can be written differently.
 */
function equal(file: File, a: Expr, b: Expr, isTextEnough: boolean): boolean {
  if (a.tag() !== b.tag()) return false;
  if (isSame(a.text(), b.text())) return true;
  // espree's token value is the name, and typescript-estree's is the source text: `\u0061` and `a`.
  const a2 = a.asIdent();
  const b2 = b.asIdent();
  if (a2 !== null && b2 !== null) return a2.eq2(b2) && file.language.parser === Parser.Espree;
  if (isTextEnough || isSingleToken(a)) return false;
  return (canBeWrittenDifferently(a) || canBeWrittenDifferently(b)) && equalTokens(file, a, b);
}

/** oxlint reports at the first test that's the same. */
function noDuplicateCaseReport(case_: Case, first: Span, cx: Pinned<Cx<NoDuplicateCase>>): void {
  const report = pinned(
    cx
      .report(cx.base.file.language.isOxlint ? first : case_.span(), UNEXPECTED)
      .hintWith(() => `Only the first one runs, on line ${lineOf(cx.base.file, first.start)}.`),
  );
  const gone = pinned(
    report.labelsWith(labels => {
      const test = case_.test();
      const span = test !== null ? test.span() : null;
      labels.push(span ?? Span.default(), "is duplicated here");
    }),
  );
  gone.drop();
}

/**
 * For a `switch` where no test can be written differently: two tests are `equal` if they have the same kind and the
 * same text.
 */
function checkByText(cases: List<Case>, cx: Pinned<Cx<NoDuplicateCase>>): void {
  "use noinline";
  const firstOf2 = pinned(HashMap.default2<[u8, Bytes], Expr, typeof OfU8AndBytes>(OfU8AndBytes));
  for (const case_ of cases.each(Case)) {
    const test = case_.test();
    if (test === null) continue;
    const first = firstOf2.getOrInsert([test.tag(), test.text()], test);
    if (!first.eq2(test)) noDuplicateCaseReport(case_, first.span(), cx);
  }
}
