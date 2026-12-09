"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { saturatingAddI64 } from "../../../../rust/integers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { i64, wrapI64 } from "dough";
import { immutableCountChar } from "../../../bun-core/string/immutable.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32AndU32CmpOrd2 } from "../../../common/answers.ts";
import { Modifier } from "../../ast/decl.ts";
import type { Call, Expr } from "../../ast/expr.ts";
import { type List, body as astBody, slice, span } from "../../ast/index.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerRepeat } from "../../fix.ts";
import { objectBoolOr, objectUsize, optionsObject } from "../../options.ts";
import { isDecoratorExpression, isGlobalReferenceName } from "../../oxlint/ast-util.ts";
import { staticRequire } from "../module-visitor.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf, lineSpan, mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { commentsIn } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ExprTag, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce a newline after import statements. */
export class NewlineAfterImport implements Value {
  constructor(
    readonly count: usize,
    readonly exactCount: boolean,
    readonly considerComments: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "newline-after-import", Kind.Layout).withFixable(Fixable.Whitespace);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]).withStmts([StmtTag.Import, StmtTag.ImportEquals]).finish();
  }

  static new(options: Lasting<Json[]>): NewlineAfterImport {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NewlineAfterImport(
      objectUsize(options2, "count") ?? 1,
      objectBoolOr(options2, "exactCount", false),
      objectBoolOr(options2, "considerComments", false),
    );
  }

  narrow(file: File): On {
    const on = pinned(On.new().withStmts([StmtTag.Import, StmtTag.ImportEquals]));
    if (mentionsBit(file, REQUIRE_BIT)) return on.withExprs([ExprTag.Call]).finish();
    return on.copy();
  }

  start(file: File): Pinned<State> | null {
    return new State(file.language.isOxlint, new Vec<[u32, Expr]>(), AncestorMemo.default());
  }

  onExpr(e: Expr, cx: Pinned<Cx<NewlineAfterImport, Pinned<State>>>): void {
    if (isTopLevelStaticRequireCall(e, cx.state.isOxlint, cx.state.hidden)) {
      const stmt = astBody(cx.base.file).around(e.span().start, Stmt);
      if (stmt !== null) cx.state.requires.push([stmt.span().start, e]);
    }
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NewlineAfterImport, Pinned<State>>>): void {
    if (!isImportStatement(stmt)) return;
    // Only the `Program` node has `comments`.
    let siblings: List<Stmt>;
    const parent = stmt.parent();
    let commentsFrom: u32 | null;
    if (parent.kind === NodeKind.File) {
      const file = parent.value;
      siblings = astBody(file);
      commentsFrom = stmt.span().end;
    } else if (parent.kind === NodeKind.Stmt && !cx.state.isOxlint) {
      const parent2 = parent.value;
      // oxlint only checks top-level statements.
      const kind = parent2.kind();
      if (kind.kind === StmtKindTag.Module) {
        siblings = kind.value.innermost().body();
        commentsFrom = null;
      } else {
        return;
      }
    } else {
      return;
    }
    const next = siblings.after(stmt.span().start, Stmt);
    this.check(stmt, { kind: AfterImportAfterKind.Import }, next, next !== null && isImportStatement(next), commentsFrom, cx);
  }

  finish(cx: Pinned<Cx<NewlineAfterImport, Pinned<State>>>): void {
    const body = astBody(cx.base.file);
    const requires = pinned(cx.state.requires.taken());
    sortSliceUnstableByKey<[u32, Expr], [u32, u32]>(requires.all(), it => [it[0], it[1].span().end], u32AndU32CmpOrd2);
    // Keep only the last call of each statement.
    requires.dedupAt((i, k) => {
      const isInSameStatement = requires.room[i][0] === requires.room[k][0];
      if (isInSameStatement) requires.room[k] = [requires.room[k][0], requires.room[i][1]];
      return isInSameStatement;
    });
    const all = requires.all();
    for (let index = 0; index < all.length; index++) {
      const [start, call] = all[index];
      const stmt = body.around(start, Stmt);
      const next = body.after(start, Stmt);
      if (!(stmt !== null && next !== null)) continue;
      const at = index + 1;
      const nextIsSameKind = at < requires.length && requires.room[at][0] === next.span().start;
      // oxlint still looks for a comment between two `require` statements.
      if (!nextIsSameKind || cx.state.isOxlint) {
        const callEnd: u32 | null = call.span().end;
        this.check(stmt, { kind: AfterImportAfterKind.Require, value: call }, next, nextIsSameKind, callEnd, cx);
      }
    }
  }

  /** `commentsFrom`: the end of the import or call, if comments can count. */
  check(
    stmt: Stmt,
    after: AfterImportAfter,
    next: Stmt | null,
    nextIsSameKind: boolean,
    commentsFrom: u32 | null,
    cx: Pinned<Cx<NewlineAfterImport, Pinned<State>>>,
  ): void {
    const file = cx.base.file;
    const isOxlint = cx.state.isOxlint;
    // ESLint's node starts at the `export`, after the decorators.
    const exportSpan = stmt.exportSpan();
    const node = exportSpan !== null && !isOxlint ? exportSpan : stmt.span();
    // oxlint counts `\n` characters.
    const nextStart = next !== null ? nextStatementStart(next) : null;
    const expectedLineDiff = saturatingAddI64(i64(this.count), 1n);
    // Only the first comment matters, because the others are further away.
    let comment: u32 | null;
    if (commentsFrom !== null && this.considerComments) {
      const f = (from: u32): u32 | null => {
        if (isOxlint) {
          // oxlint searches between the two statements.
          if (nextStart === null) return null;
          const comments = commentsIn(file, Span.after(node, nextStart)).next();
          if (comments === null) return null;
          const first = comments.raw.start;
          return (isOxlint
            ? i64(immutableCountChar(slice(file, Span.after(node, first)), 10))
            : i64(lineOf(file, first)) - i64(lineOf(file, node.end))) <= expectedLineDiff
            ? first
            : null;
        }
        const line = lineOf(file, from);
        const comments = commentsIn(file, lineSpan(file, line).to(span(file))).next();
        if (comments === null) return null;
        const first = comments.raw.start;
        return i64((lineOf(file, first) - line) >>> 0) <= expectedLineDiff ? first : null;
      };
      comment = f(commentsFrom);
    } else {
      comment = null;
    }
    const to = comment ?? (nextStart !== null && !nextIsSameKind ? nextStart : null);
    if (to === null) return;
    const lineDiff = isOxlint
      ? i64(immutableCountChar(slice(file, Span.after(node, to)), 10))
      : i64(lineOf(file, to)) - i64(lineOf(file, node.end));
    const isTooFar = this.exactCount && comment === null && lineDiff > expectedLineDiff;
    if (lineDiff >= expectedLineDiff && !isTooFar) return;
    const keyword = after.kind === AfterImportAfterKind.Import ? "import" : "require";
    let report: Pinned<Report>;
    if (isOxlint && after.kind === AfterImportAfterKind.Import) {
      report = pinned(cx.report(node, NEWLINE_AFTER_IMPORT));
    } else if (isOxlint && after.kind === AfterImportAfterKind.Require) {
      const call = after.value;
      report = pinned(cx.report(node, NEWLINE_AFTER_IMPORT).calledWith(call));
    } else {
      // ESLint gets the line the node ends on, and the node's start column if it starts on that line, else 0.
      report = cx.reportAt(Math.max(node.start, lineSpan(file, lineOf(file, node.end)).start), NEWLINE_AFTER_IMPORT);
    }
    let report3 = pinned(
      report
        .data<usize>("count", this.count)
        .data("line_suffix", this.count === 1 ? "" : "s")
        .data("keyword", keyword),
    );
    let report3Lives = true;
    try {
      if (lineDiff >= expectedLineDiff) return;
      if (isOxlint) {
        // oxlint's label for its fix.
        report3Lives = false;
        // Upstream checks the `require` calls in `Program:exit`.
        const next = pinned(
          report3.helpString(
            after.kind === AfterImportAfterKind.Import ? "Add empty line(s) after import" : "Add empty line(s) after require",
          ),
        );
        if (report3Lives) report3.drop();
        report3 = next;
        report3Lives = true;
      }
      const at = after.kind === AfterImportAfterKind.Require ? Span.empty(0) : node;
      const missing = cx.repeatCount(Number(wrapI64(expectedLineDiff - lineDiff)), at);
      if (missing === null) return;
      report3Lives = false;
      const gone = pinned(
        report3.fix((fixer): Pinned<Fix> | null => {
          const buf = fixerRepeat(fixer, 10, missing);
          if (buf === null) return null;
          return fixerInsertAfter<Span, Pinned<Buf>>(fixer, node, buf);
        }),
      );
      gone.drop();
      return;
    } finally {
      if (report3Lives) report3.drop();
    }
  }
}

const NEWLINE_AFTER_IMPORT: Message = Message.new(
  "",
  "Expected {{count}} empty line{{line_suffix}} after {{keyword}} statement not followed by another {{keyword}}.",
);

/** The kind of statement the blank line has to follow. */
const enum AfterImportAfterKind {
  Import,
  /** The last `require` call in its statement. */
  Require,
}
type AfterImportAfter =
  { readonly kind: AfterImportAfterKind.Import } | { readonly kind: AfterImportAfterKind.Require; readonly value: Expr };

export class State implements Value {
  constructor(
    readonly isOxlint: boolean,
    /** Each `require("a")` that counts, with the start of its top-level statement. */
    readonly requires: Inline<Pinned<Vec<[u32, Expr]>>>,
    /** Caches whether a node is inside a function, block, object literal or decorator. */
    readonly hidden: Inline<Pinned<AncestorMemo<true>>>,
  ) {}

  moved(): State {
    return new State(this.isOxlint, this.requires.moved(), this.hidden.moved());
  }
}

function isImportStatement(stmt: Stmt): boolean {
  return stmt.tag() === StmtTag.Import || (stmt.tag() === StmtTag.ImportEquals && !stmt.isExported());
}

/** `require("a")` that isn't inside a function, block, object literal or decorator. */
function isTopLevelStaticRequireCall(e: Expr, isOxlint: boolean, hidden: Pinned<AncestorMemo<true>>): boolean {
  const call2 = e.asCall();
  if (call2 === null) return false;
  const f = (call: Call): [Call, Expr] | null => {
    const require = staticRequire(call);
    if (require === null) return null;
    return [call, require];
  };
  const f2 = f(call2);
  if (f2 === null) return false;
  const [call, argument] = f2;
  // oxlint rejects a parenthesized argument, and (below) a `require` that's declared in the file.
  if (isOxlint && argument.isParenthesized()) return false;
  return (
    hidden.find({ kind: NodeKind.Expr, value: e }, (child: Node, parent: Node): true | null => {
      let holds: boolean;
      switch (parent.kind) {
        case NodeKind.Func: {
          const func = parent.value;
          // oxlint also counts a function without a body and an object pattern that's assigned to.
          holds = func.kind() !== FnKind.StaticBlock && (isOxlint || func.hasBody());
          break;
        }
        case NodeKind.Stmt: {
          const stmt = parent.value;
          if (stmt.kind().kind === StmtKindTag.Block) holds = true;
          else holds = false;
          break;
        }
        case NodeKind.Expr: {
          const e = parent.value;
          holds = e.tag() === ExprTag.Object && (isOxlint || !e.isAssignmentTarget());
          break;
        }
        case NodeKind.Class:
        case NodeKind.Member:
          if (child.kind === NodeKind.Expr && isDecoratorExpression(child.value)) holds = true;
          else holds = false;
          break;
        default:
          holds = false;
      }
      return holds ? true : null;
    }) === null &&
    (!isOxlint || isGlobalReferenceName(call.callee(), "require"))
  );
}

/** Returns where `stmt` starts for this rule: at its first decorator, which can come after the `export`. */
function nextStatementStart(stmt: Stmt): u32 {
  const kind = stmt.kind();
  const firstDecorator =
    kind.kind === StmtKindTag.Class ? kind.value.modifiers().find(Modifier, modifier => modifier.decorator() !== null) : null;
  return firstDecorator !== null ? firstDecorator.span().start : stmt.span().start;
}
