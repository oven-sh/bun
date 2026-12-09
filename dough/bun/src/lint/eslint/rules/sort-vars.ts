"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { lastPositionFrom, positionFrom } from "../../../../rust/lists.ts";
import { Vec, pinned, vecCopied } from "../../../../rust/vec.ts";
import { int, subarray } from "dough";
import { orderUtf16 } from "../../../bun-core/string/immutable.ts";
import { mergeSortSliceBy } from "../../../collections/index-sort.ts";
import { slice } from "../../ast/index.ts";
import { PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtTag, VarDecl } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { commentsIn } from "../../tokens/index.ts";
import { isLiteral } from "../../utils/ast-utils.ts";
import { toLowerCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import type { Json } from "../../../sema/json.ts";

/** Require variables within the same declaration block to be sorted. */
export class SortVars implements Value {
  constructor(readonly ignoreCase: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("sort-vars", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Var]);
  }

  compare(a: VarDecl, b: VarDecl): int {
    const a2 = sortVarsNameOf(a);
    const b2 = sortVarsNameOf(b);
    if (this.ignoreCase) return orderUtf16(cowDeref_U8s(toLowerCase(a2)), cowDeref_U8s(toLowerCase(b2)));
    return orderUtf16(a2, b2);
  }

  sortedText(declarations: Lasting<VarDecl[]>, file: File): Buf {
    // `sort((a, b) => name(a) > name(b) ? 1 : -1)`: if two have the same name, the later one ends up first.
    const named = pinned(new Vec<[Cow<Bytes, Pinned<Buf>>, VarDecl]>());
    named.reserve(declarations.length);
    for (let i = declarations.length - 1; i >= 0; i--) {
      const declaration = declarations[i];
      const name = sortVarsNameOf(declaration);
      named.push([this.ignoreCase ? toLowerCase(name) : { kind: CowKind.Borrowed, value: name }, declaration]);
    }
    mergeSortSliceBy<[Cow<Bytes, Pinned<Buf>>, VarDecl]>(named.all(), (a, b) => orderUtf16(cowDeref_U8s(a[0]), cowDeref_U8s(b[0])));
    const cows = named.all();
    const sorted = pinned(new Vec<VarDecl>());
    sorted.reserve(cows.length);
    for (const cow of cows) sorted.push(cow[1]);
    return sortVarsTextOf(sorted.all(), declarations, file);
  }

  /**
   * oxlint's rule. It compares each declaration with the previous one, and its fix sorts a run of adjacent movable
   * declarations.
   */
  checkAsOxlint(all: Lasting<VarDecl[]>, cx: Pinned<Cx<SortVars>>): void {
    let previous: VarDecl | null = null;
    // Declarations before this index are already covered by a fix. One fix handles the whole run it moves.
    let unfixedFrom: usize = 0;
    for (let i = 0; i < all.length; i++) {
      const it = all[i];
      if (it.pat().tag() !== PatTag.Ident) continue;
      const isSorted = previous === null || this.compare(it, previous) !== -1;
      previous = it as VarDecl | null;
      if (isSorted) continue;
      const report = pinned(cx.report(it, SORT_VARS));
      let reportLives = true;
      try {
        if (!(i <= all.length && i <= all.length)) continue;
        const before = subarray(all, 0, i);
        const after = subarray(all, i);
        if (i < unfixedFrom || !(it.pat().tag() === PatTag.Ident && !hasDynamicInit(it))) continue;
        const x = lastPositionFrom(0, before.length, i2 => {
          const declaration = before[i2];
          return !(declaration.pat().tag() === PatTag.Ident && !hasDynamicInit(declaration));
        });
        const start = x !== null ? x + 1 : 0;
        const x2 = positionFrom(0, after.length, i2 => {
          const declaration = after[i2];
          return !(declaration.pat().tag() === PatTag.Ident && !hasDynamicInit(declaration));
        });
        unfixedFrom = x2 !== null ? i + x2 : all.length;
        if (!(start <= unfixedFrom && unfixedFrom <= all.length && unfixedFrom - start > 1)) continue;
        const moved = subarray(all, start, unfixedFrom);
        reportLives = false;
        const gone = pinned(
          report.fix((fixer): Pinned<Fix> | null => {
            if (moved.length === 0) return null;
            const spannedSpan = moved[0].spannedSpan();
            if (moved.length === 0) return null;
            const whole = spannedSpan.to(moved[moved.length - 1].spannedSpan());
            if (commentsIn(fixer, whole).next() !== null) return null;
            const sorted = pinned(vecCopied(moved));
            mergeSortSliceBy(sorted.all(), (a, b): int => this.compare(a, b));
            return fixerReplace<Span, Pinned<Buf>>(fixer, whole, sortVarsTextOf(sorted.all(), moved, fixer));
          }),
        );
        gone.drop();
      } finally {
        if (reportLives) report.drop();
      }
    }
  }

  static new(options: Lasting<Json[]>): SortVars {
    "use inline";
    return new SortVars(objectBoolOr(optionsObject(options, 0), "ignoreCase", false));
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<SortVars>>): void {
    const all = statement.asVar();
    if (all === null) return;
    if (all.getLen(VarDecl) < 2) return;
    if (cx.base.file.language.isOxlint) {
      this.checkAsOxlint(all.collect(VarDecl).all(), cx);
      return;
    }
    const vec = pinned(new Vec<VarDecl>());
    for (const varDecl of all.each(VarDecl)) {
      if (varDecl.pat().tag() !== PatTag.Ident) continue;
      vec.push(varDecl);
    }
    let rest = vec.all();
    const left = rest;
    if (left.length > 0) rest = subarray(left, 1);
    if (left.length === 0) return;
    let memo = left[0];
    let isFixed: boolean = false;
    for (const declaration of rest) {
      if (this.compare(declaration, memo) !== -1) {
        memo = declaration;
        continue;
      }
      const report = pinned(cx.report(declaration, SORT_VARS));
      let reportLives = true;
      try {
        if (!isFixed) {
          const found = all.some(VarDecl, varDecl => {
            if (varDecl.pat().tag() !== PatTag.Ident) return false;
            return hasDynamicInit(varDecl);
          });
          if (!found) {
            reportLives = false;
            const gone = pinned(
              report.fix((fixer: File): Pinned<Fix> | null => {
                const declarations = pinned(new Vec<VarDecl>());
                for (const varDecl of all.each(VarDecl)) {
                  if (varDecl.pat().tag() !== PatTag.Ident) continue;
                  declarations.push(varDecl);
                }
                if (declarations.length === 0) return null;
                if (declarations.length === 0) return null;
                const first = declarations.room[0];
                const last = declarations.room[declarations.length - 1];
                const text = pinned(this.sortedText(declarations.all(), fixer));
                return fixerReplace<Span, Pinned<Buf>>(fixer, first.spannedSpan().to(last.spannedSpan()), text);
              }),
            );
            gone.drop();
          }
        }
        isFixed = true;
      } finally {
        if (reportLives) report.drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const SORT_VARS: Message = Message.new("sortVars", "Variables within the same declaration block should be sorted alphabetically.");

function sortVarsNameOf(declaration: VarDecl): Bytes {
  const ident = declaration.pat().asIdent();
  const bytes = ident !== null ? ident.bytes() : null;
  return bytes ?? NOTHING;
}

/** True if moving the declaration could change behavior, because its initializer isn't a `Literal`. */
function hasDynamicInit(declaration: VarDecl): boolean {
  const init = declaration.init();
  return init !== null && !isLiteral(init);
}

/** Returns the declarations in the order of `sorted`, separated by the text between the declarations of `original`. */
function sortVarsTextOf(sorted: Lasting<VarDecl[]>, original: Lasting<VarDecl[]>, file: File): Buf {
  const out = pinned(new Buf());
  for (let i = 0; i < sorted.length; i++) {
    const declaration = sorted[i];
    out.add(declaration.text());
    const at = i + 1;
    if (i < original.length && at < original.length) {
      const here = original[i];
      const next = original[at];
      out.add(slice(file, here.spannedSpan().between(next.spannedSpan())));
    }
  }
  return out.moved();
}
