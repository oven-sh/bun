"use on demand";
"use among threads";
import { bytesNear, cut } from "../../../../rust/bytes.ts";
import { isAscii } from "../../../../rust/highway.ts";
import { pinned } from "../../../../rust/vec.ts";
import { NodeKind } from "../../../ahead.ts";
import { isAllJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { slice } from "../../ast/index.ts";
import { Case, Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia, tokensBefore } from "../../tokens/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow empty block statements. */
export class NoEmpty implements Value {
  constructor(readonly allowEmptyCatch: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-empty", Kind.Suggestion).getHasSuggestions().recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Block, StmtTag.Switch]);
  }

  /**
   * `braces` is a `{ }` with no statements or cases, so it can only contain whitespace and comments. `removed`
   * returns what oxlint suggests removing. `isHandler` returns whether it's the block of a `catch`.
   */
  static check(braces: Span, reportSpan: Span, kind: string, given: [() => Span | null, () => boolean], cx: Pinned<Cx<NoEmpty>>): void {
    const [removed, isHandler] = given;
    const inside = braces.shrink(1, 1);
    if (!isAllJsWhitespace(slice(cx.base.file, inside))) return;
    const data = pinned(cx.report(reportSpan, UNEXPECTED).data("type", kind));
    const report = pinned(
      data.hint(
        isHandler() ? "Handle the error, or add a comment saying why it's ignored." : "Remove it, or add a comment saying why it's empty.",
      ),
    );
    let reportLives = true;
    try {
      if (cx.base.file.language.isOxlint) {
        reportLives = false;
        const gone = pinned(
          report.fix(fixer => {
            const at = removed();
            return at !== null ? pinned(fixerRemove(fixer, at)) : null;
          }),
        );
        gone.drop();
        return;
      }
      reportLives = false;
      const gone = pinned(
        report.suggestWith(SUGGEST_COMMENT, [["type", bytesNear(kind)]], fixer => pinned(fixerReplace(fixer, inside, " /* empty */ "))),
      );
      gone.drop();
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  block(stmt: Stmt, cx: Pinned<Cx<NoEmpty>>): void {
    const stmtBlock = stmt.asBlock();
    if (stmtBlock === null || !stmtBlock.isEmpty(Stmt)) return;
    const isHandler = (): boolean => {
      const parent = stmt.parent();
      if (parent.kind === NodeKind.Stmt) {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (kind.kind === StmtKindTag.Try && kind.handler !== null && kind.handler.eq(stmt)) return true;
      }
      return false;
    };
    if (this.allowEmptyCatch && isHandler()) return;
    NoEmpty.check(stmt.span(), stmt.span(), "block", [(): Span | null => removedByOxlint(stmt), isHandler], cx);
  }

  switch(stmt: Stmt, cx: Pinned<Cx<NoEmpty>>): void {
    const stmtSwitch = stmt.asSwitch();
    if (stmtSwitch === null) return;
    const [expr, cases] = stmtSwitch;
    if (!cases.isEmpty(Case)) return;
    const source = cx.base.file.hir.text;
    const closeParen = skipTrivia(source, expr.outerSpan().end);
    const openBrace = skipTrivia(source, (closeParen + 1) >>> 0);
    const braces = Span.new(openBrace, stmt.span().end);
    if (!cx.base.file.language.isOxlint) {
      NoEmpty.check(braces, braces, "switch", [(): Span | null => null, () => false], cx);
      return;
    }
    // oxlint reports the whole statement, even if it contains a comment.
    if (isAllJsWhitespace(slice(cx.base.file, braces.shrink(1, 1)))) {
      NoEmpty.check(braces, stmt.span(), "switch", [(): Span | null => stmt.span(), () => false], cx);
      return;
    }
    cx.report(stmt, UNEXPECTED)
      .data("type", "switch")
      .fix(fixer => pinned(fixerRemove(fixer, stmt)))
      .drop();
  }

  static new(options: Lasting<Json[]>): NoEmpty {
    "use inline";
    return new NoEmpty(objectBoolOr(optionsObject(options, 0), "allowEmptyCatch", false));
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoEmpty>>): void {
    const tag = stmt.tag();
    if (tag === StmtTag.Block) {
      this.block(stmt, cx);
      return;
    }
    if (tag === StmtTag.Switch) this.switch(stmt, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Empty {{type}} statement.");
const SUGGEST_COMMENT: Message = Message.new("suggestComment", "Add comment inside empty {{type}} statement.");

/**
 * Returns what oxlint suggests removing for the empty `block`: the node that contains it. For a `try` statement that's
 * the `finally` with its block, and nothing for a `catch` block.
 */
function removedByOxlint(block: Stmt): Span | null {
  const blockParent = block.parent();
  if (blockParent.kind !== NodeKind.Stmt) {
    if (blockParent.kind === NodeKind.Case) return blockParent.value.span();
    // The whole file, or a function body.
    return null;
  }
  const parent = blockParent.value;
  const kind = parent.kind();
  if (kind.kind !== StmtKindTag.Try) return parent.span();
  const handler = kind.handler;
  const finalizer = kind.finalizer;
  if (handler !== null && handler.eq(block)) return null;
  if (!(finalizer !== null && finalizer.eq(block))) return parent.span();
  const file = block.file;
  const keyword = tokensBefore(file, block).withComments().next();
  if (!(keyword !== null && keyword.isKeyword("finally"))) return null;
  // oxlint counts characters where it has a byte offset.
  const isFound = keyword.raw.start <= file.hir.text.length && isAscii(cut(file.hir.text, 0, keyword.raw.start));
  return isFound ? Span.new(keyword.raw.start, block.span().end) : null;
}
