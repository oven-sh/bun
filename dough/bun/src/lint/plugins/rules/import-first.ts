"use on demand";
"use among threads";
import { Buf, rotateBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, startsWithText } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import {
  containsJsLineBreak,
  jsWhitespaceLen,
  trimJsWhitespaceEnd,
  trimJsWhitespaceStart,
} from "../../../bun-core/string/immutable/whitespace.ts";
import { ImportEqualsTargetKind } from "../../ast/decl.ts";
import { body, hasBom, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerEndWithTrailingComments, fixerInsertAfter, fixerReplace, fixerStartOfFirstStatement } from "../../fix.ts";
import { optionsStr } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, nodeDeclaredSymbols, referenceList } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import {
  TokenKind,
  type TokensToken,
  commentContaining,
  firstToken_SpanSpan,
  tokenAfter,
  tokenBefore,
  tokensIn,
} from "../../tokens/index.ts";
import { continuesStatement, isOnOneLine, isTokenOnSameLine } from "../../utils/ast-utils.ts";
import type { Json } from "../../../sema/json.ts";

/** Ensure all imports appear before other statements. `OLD_NAME`: registered under the deprecated name `imports-first`. */
export class First<OLD_NAME extends boolean> implements Value {
  constructor(readonly absoluteFirst: boolean) {}

  static META<OLD_NAME extends Exact<boolean>>(oldName: OLD_NAME): Pinned<Meta> {
    "use inline";
    return oldName
      ? Meta.withPlugin(Plugin.Import, "imports-first", Kind.Suggestion).withFixable(Fixable.Code).deprecated()
      : Meta.withPlugin(Plugin.Import, "first", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<OLD_NAME extends boolean>(options: Lasting<Json[]>): First<OLD_NAME> {
    "use inline";
    return new First<OLD_NAME>(optionsStr(options, 0) === "absolute-first");
  }

  start(file: File): true | null {
    return file.hasStmtsStmtStmtTagAndStmtStmtTag([StmtTag.Import, StmtTag.ImportEquals]) || null;
  }

  finish(cx: Pinned<Cx<First<OLD_NAME>>>): void {
    const file = cx.base.file;
    const isOxlint = file.language.isOxlint;
    let anyExpressions: boolean = false;
    let hasNonImport: boolean = false;
    let anyRelative: boolean = false;
    const previous = Span.default();
    let lastLegalImp: Stmt | null = null as Stmt | null;
    let previous2 = previous;
    const errorInfos = pinned(new Vec<ErrorInfo>(80));
    for (const stmt of body(file).each(Stmt)) {
      const next = stmt.span();
      const old = previous2;
      previous2 = next;
      const range = Span.after(old, stmt.span().end);
      const kind = stmt.kind();
      let source: Name | null;
      matched: {
        switch (kind.kind) {
          case StmtKindTag.Import:
            source = kind.value.spec();
            break matched;
          case StmtKindTag.ImportEquals: {
            const import_ = kind.value;
            if (!stmt.isExported()) {
              const target = import_.target();
              if (target.kind === ImportEqualsTargetKind.Require && target.value !== null) source = target.value;
              else source = null;
              break matched;
            }
            break;
          }
          case StmtKindTag.Expr: {
            const e = kind.value;
            if (!anyExpressions && e.asString() !== null && !(isOxlint && e.isParenthesized())) continue;
            break;
          }
        }
        anyExpressions = true;
        hasNonImport = true;
        // oxlint doesn't treat a parenthesized string as a directive.
        continue;
      }
      anyExpressions = true;
      // oxlint skips `import a = b.c`.
      if (isOxlint && source === null) continue;
      if (this.absoluteFirst && source !== null) {
        // oxlint treats `.a` as absolute and `/a` as relative.
        const source3 = source.bytes();
        const isRelative = isOxlint ? isRelativePath(source3) : startsWithText(source3, ".");
        if (isRelative) {
          anyRelative = true;
        } else if (anyRelative) {
          const kind = stmt.kind();
          let span: Span | null;
          if (kind.kind === StmtKindTag.ImportEquals && !isOxlint) {
            // oxlint reports the string even in `import a = require("a")`.
            span = kind.value.requireSpan();
          } else {
            span = stmt.moduleSpecifierSpan();
          }
          if (span !== null) cx.report(span, isOxlint ? ABSOLUTE_FIRST : ABSOLUTE_AFTER_RELATIVE).drop();
        }
      }
      if (hasNonImport) errorInfos.push(new ErrorInfo(stmt, range));
      else lastLegalImp = stmt as Stmt | null;
    }
    let sorted: [usize, Pinned<Fix> | null] | null = null as [usize, Pinned<Fix> | null] | null;
    const all = errorInfos.all();
    for (let index = 0; index < all.length; index++) {
      const info = all[index];
      // oxlint has no fix.
      if (isOxlint) {
        cx.report(info.node.span(), FIRST).drop();
        continue;
      }
      const gone = pinned(
        cx.report(info.node.span(), IN_BODY).fix((fixer: File): Pinned<Fix> | null => {
          if (sorted === null) {
            sorted = null;
            const last = ErrorInfo.lastToSort(errorInfos.all());
            const to = last + 1;
            sorted = [last, ErrorInfo.sort(to <= errorInfos.length ? subarray(errorInfos.room, 0, to) : [], lastLegalImp, fixer)];
          }
          const [last, fix] = sorted!;
          if (fix === null) return null;
          const order = orderOf(index, last);
          if (order < 0) return pinned(fixerInsertAfter(fixer, info.node, ""));
          if (order === 0) return fix.clone();
          return null;
        }),
      );
      gone.drop();
    }
  }
}

const IN_BODY: Message = Message.new("", "Import in body of module; reorder to top.");
const ABSOLUTE_AFTER_RELATIVE: Message = Message.new("", "Absolute imports should come before relative imports.");
const FIRST: Message = Message.new("", "Import statements must come first");
const ABSOLUTE_FIRST: Message = Message.new("", "Relative imports before absolute imports are prohibited");

function isRelativePath(path: Bytes): boolean {
  "use inline";
  return startsWithText(path, "./") || startsWithText(path, "../") || startsWithText(path, "/");
}

/** An import that comes after a non-import statement. */
class ErrorInfo implements Value {
  constructor(
    readonly node: Stmt,
    /** Starts at the end of the previous statement. */
    readonly range: Span,
  ) {}

  /** True if a binding it declares is referenced before the import ends. */
  isUsedBefore(): boolean {
    return nodeDeclaredSymbols({ kind: NodeKind.Stmt, value: this.node })
      .all()
      .some(x => {
        const ofVariable = referenceList(x.file).ofVariable(x.index);
        const list = referenceList(x.file).all.all();
        return ofVariable.some(x2 => new Reference(x.file, list[x2]).ident().start < this.range.end);
      });
  }

  /**
   * `lastSortNodesIndex`: the index of the last import before the first one that can't be moved. The very first
   * import is always moved.
   */
  static lastToSort(errorInfos: Lasting<ErrorInfo[]>): usize {
    "use inline";
    let count = 0;
    for (const errorInfo of errorInfos) {
      if (errorInfo.isUsedBefore()) break;
      count++;
    }
    return Math.max(count - 1, 0);
  }

  /**
   * Moves all of `sortNodes` after the last import that's already at the top, or to the start of the file's first
   * statement if there is none. Comments above and beside an import move with it. Returns `null` if the move would
   * change the program's behavior.
   */
  static sort(sortNodes: Lasting<ErrorInfo[]>, lastLegalImp: Stmt | null, fixer: File): Pinned<Fix> | null {
    "use cold";
    // The plugin inserts at the end of the import itself, or before the first statement, which can be
    // `"use client"`.
    let insertAt: u32;
    let isOpen: boolean;
    if (lastLegalImp !== null) {
      const end = endWithComments(lastLegalImp, fixer);
      insertAt = end[0];
      isOpen = end[1];
    } else {
      insertAt = fixerStartOfFirstStatement(fixer);
      isOpen = false;
    }
    let isOpen2 = isOpen;
    const insertSourceCode = pinned(new Buf());
    const removed = pinned(new Vec<Span>(64));
    for (const info of sortNodes) {
      const [end, endsOpen]: [u32, boolean] = endWithComments(info.node, fixer);
      const range = Span.new(fixerEndWithTrailingComments(fixer, info.range.start), end);
      const nodeSourceCode = slice(fixer, range);
      const isBlankFirst = jsWhitespaceLen(nodeSourceCode) > 0;
      if (!isBlankFirst || (isOpen2 && !startsOnANewLine(nodeSourceCode))) {
        insertSourceCode.push(10);
        insertSourceCode.add(trimJsWhitespaceStart(nodeSourceCode));
      } else {
        insertSourceCode.add(nodeSourceCode);
      }
      isOpen2 = endsOpen;
      const last = removed.length - 1;
      if (removed.length > 0 && removed.room[last].end === range.start) removed.room[last] = removed.room[last].withEnd(range.end);
      else removed.push(range);
    }
    if (removed.length === 0) return null;
    if (removed.length === 0) return null;
    const first = removed.room[0];
    const last = removed.room[removed.length - 1];
    // Modules are evaluated in source order, and `export .. from` loads a module too, so an import can't move past
    // one.
    let found: boolean = false;
    for (const it of body(fixer).each(Stmt)) {
      if (!Span.empty(insertAt).between(last).contains(it.spannedSpan())) continue;
      const tag = it.tag();
      if ((tag === StmtTag.ExportNamed || tag === StmtTag.ExportStar) && it.moduleSpecifierSpan() !== null) {
        found = true;
        break;
      }
    }
    if (found || removed.all().some(x => joinsStatements(fixer, x))) return null;
    if (lastLegalImp === null) {
      const withoutStart = trimJsWhitespaceStart(insertSourceCode.bytes());
      const startLen = insertSourceCode.length - withoutStart.length;
      const endLen = withoutStart.length - trimJsWhitespaceEnd(withoutStart).length;
      insertSourceCode.truncate(insertSourceCode.length - endLen);
      rotateBytes(insertSourceCode.room, 0, insertSourceCode.length, startLen);
      const codeLen = insertSourceCode.length - startLen;
      if (codeLen > insertSourceCode.length) return null;
      const code = cut(insertSourceCode.room, 0, codeLen);
      const blank = cut(insertSourceCode.room, codeLen, insertSourceCode.length);
      if ((isOpen2 || containsJsLineBreak(code)) && !containsJsLineBreak(blank)) {
        insertSourceCode.truncate(codeLen);
        insertSourceCode.push(10);
      }
    } else if (isOpen2 && !startsOnANewLine(slice(fixer, Span.empty(insertAt).between(first)))) {
      insertSourceCode.push(10);
    }
    const startOfText = hasBom(fixer) ? 3 : 0;
    const replaceSourceCode = pinned(Buf.of(slice(fixer, Span.new(startOfText, insertAt))));
    replaceSourceCode.add(insertSourceCode.bytes());
    insertSourceCode.length = 0;
    let retainedFrom: u32 = insertAt;
    for (const range of removed.all()) {
      replaceSourceCode.add(slice(fixer, Span.before(retainedFrom, range)));
      retainedFrom = range.end;
    }
    return fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(startOfText, retainedFrom), replaceSourceCode);
  }
}

/**
 * Returns the end of `import` including its trailing comments, and true if nothing may follow on that line, because
 * the import has no `;` or its last comment is a `//`. A `;` on a later line isn't part of the import. It's there to
 * keep that line from continuing the previous one, as in `;[a].map(b)`.
 */
function endWithComments(import_: Stmt, fixer: File): [u32, boolean] {
  const iterator = pinned(tokensIn(fixer, import_));
  const all = pinned(new Vec<TokensToken>());
  for (let next = iterator.nextBack(); next !== null; next = iterator.nextBack()) all.push(next);
  let tokens = all.all();
  const left = tokens;
  if (left.length > 0) tokens = subarray(left, 1);
  const last = left.length > 0 ? left[0] : null;
  const left2 = tokens;
  if (left2.length > 0) tokens = subarray(left2, 1);
  let codeEnd: u32;
  let hasSemicolon: boolean;
  done: {
    if (last !== null && left2.length > 0) {
      const before = left2[0];
      if (last.is(";")) {
        if (isTokenOnSameLine(fixer, before, last)) {
          codeEnd = last.raw.end;
          hasSemicolon = true;
        } else {
          codeEnd = before.raw.end;
          hasSemicolon = false;
        }
        break done;
      }
    }
    codeEnd = import_.span().end;
    hasSemicolon = false;
  }
  const end = fixerEndWithTrailingComments(fixer, codeEnd);
  return [end, !hasSemicolon || isEndOfLineComment(fixer, end)];
}

function isEndOfLineComment(file: File, at: u32): boolean {
  const comment = at >= 1 ? commentContaining(file, at - 1) : null;
  return comment !== null && comment.raw.kind === TokenKind.Line;
}

/** True if `text` starts with whitespace that contains a line break. */
function startsOnANewLine(text: Bytes): boolean {
  const blank = text.length - trimJsWhitespaceStart(text).length;
  return containsJsLineBreak(blank <= text.length ? cut(text, 0, blank) : NOTHING);
}

/**
 * True if deleting `removed`, whose first token is an `import`, would make the next statement continue the statement
 * before `removed`, or become part of a `//` comment there.
 */
function joinsStatements(file: File, removed: Span): boolean {
  const before = tokenBefore(file, removed);
  const import_ = firstToken_SpanSpan(file, removed);
  const after = tokenAfter(file, removed);
  if (!(before !== null && import_ !== null && after !== null)) return false;
  const followsOnTheLine = isOnOneLine(file, removed.between(after.span()));
  if (followsOnTheLine && isEndOfLineComment(file, removed.start)) return true;
  if (before.is(";")) return false;
  // If an import follows `before` on the same line, `before` ends its statement without a `;` or a line break, so
  // another statement can follow it too.
  if (followsOnTheLine && isOnOneLine(file, before.span().between(removed))) return !isTokenOnSameLine(file, before, import_);
  return continuesStatement(file, before, after);
}
