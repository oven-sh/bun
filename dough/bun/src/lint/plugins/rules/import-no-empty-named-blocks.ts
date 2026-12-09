"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { defined } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { jsWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { ImportSpec, Prop } from "../../ast/decl.ts";
import { slice } from "../../ast/index.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { findNextTokenWithin } from "../../oxlint/text.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { TokenKind, type TokensToken, isSpaceBetween, tokenAfter, tokens, tokensIn } from "../../tokens/index.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid empty named import blocks. */
export class NoEmptyNamedBlocks implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-empty-named-blocks", Kind.Suggestion)
      .withFixable(Fixable.Code)
      .getHasSuggestions()
      .reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import]);
  }

  static new(given: Lasting<Json[]>): NoEmptyNamedBlocks {
    return new NoEmptyNamedBlocks();
  }

  start(given: File): [u32, string] | null | undefined | Empty {
    return undefined;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoEmptyNamedBlocks, [u32, string] | null | undefined>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Import) return;
    const import_ = kind.value;
    if (!import_.named().isEmpty(ImportSpec)) return;
    // oxlint checks the AST. The plugin checks the tokens for any `{` followed by a `}`, including `with {}`.
    if (!cx.base.file.language.isOxlint) {
      if (import_.hasNamedImports() || import_.attributes()?.entries().isEmpty(Prop) === true) checkTokens(stmt, cx);
      return;
    }
    if (import_.namespace() !== null) return;
    const specifier = import_.default();
    if (specifier === null) {
      // Removing `import {} from "a"` means the module `a` no longer runs, so that's only a suggestion. An
      // `import type` never runs anything.
      if (import_.hasNamedImports()) {
        const report = pinned(cx.report(stmt, NO_EMPTY_NAMED_BLOCKS));
        let reportLives = true;
        try {
          if (import_.isTypeOnly()) {
            reportLives = false;
            report.fix(fixer => pinned(fixerRemove(fixer, stmt))).drop();
          } else {
            reportLives = false;
            report.suggest(NO_EMPTY_NAMED_BLOCKS, fixer => pinned(fixerRemove(fixer, stmt))).drop();
          }
        } finally {
          if (reportLives) report.drop();
        }
      }
      return;
    }
    // Like oxlint, finds a `,` and a `from` anywhere in the rest of the statement, even in the specifier or the
    // attributes.
    const start = specifier.span().end;
    const end = stmt.span().end;
    const comma = findNextTokenWithin(cx.base.file, Span.new(start, end), letters(","));
    if (comma !== null) {
      const from = findNextTokenWithin(cx.base.file, Span.new(comma, end), letters("from"));
      if (from !== null) {
        cx.report(stmt, NO_EMPTY_NAMED_BLOCKS)
          .fix(fixer => pinned(fixerReplace(fixer, Span.new(start, from), " ")))
          .drop();
      }
    }
  }
}

const UNEXPECTED: Message = Message.new("", "Unexpected empty named import block");
const REMOVE_IMPORT: Message = Message.new("", "Remove unused import");
const REMOVE_BLOCK: Message = Message.new("", "Remove empty import block");
const NO_EMPTY_NAMED_BLOCKS: Message = Message.new("", "Unexpected empty named `import` block.");

function hasValue(token: TokensToken, values: Lasting<string[]>): boolean {
  "use inline";
  const cow = token.decodedValue();
  return values.some(x => isText(cowDeref_U8s(cow), x));
}

function checkTokens(stmt: Stmt, cx: Pinned<Cx<NoEmptyNamedBlocks, [u32, string] | null | undefined>>): void {
  "use cold";
  const file = cx.base.file;
  const iterator = pinned(tokensIn(file, stmt));
  let found: boolean = false;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    if (it.raw.kind === TokenKind.Identifier && !hasValue(it, ["from", "type", "typeof"])) {
      found = true;
      break;
    }
  }
  let previous: TokensToken | null = null;
  const iterator2 = pinned(tokensIn(file, stmt));
  const all = pinned(new Vec<TokensToken>());
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) all.push(next);
  let tokens = all.all();
  for (;;) {
    const left = tokens;
    if (left.length > 0) tokens = subarray(left, 1);
    if (left.length === 0) break;
    const open = left[0];
    if (open.isPunctuator("{")) {
      if (tokens.length > 0 && tokens[0].isPunctuator("}")) {
        const close = tokens[0];
        // upstream's `getEmptyBlockRange`
        const token2 = previous !== null && hasValue(previous, [",", "type", "typeof"]) ? previous : null;
        const start = (token2 ?? open).raw.start;
        const block = Span.new(start, close.raw.end);
        const report = pinned(cx.report(stmt, UNEXPECTED));
        let reportLives = true;
        try {
          if (found) {
            reportLives = false;
            report.fix((fixer: File): Pinned<Fix> => pinned(fixerRemove(fixer, block))).drop();
          } else {
            reportLives = false;
            const gone = pinned(
              report
                .suggest(REMOVE_IMPORT, (fixer: File): Pinned<Fix> => pinned(fixerRemove(fixer, stmt)))
                .suggest(REMOVE_BLOCK, (fixer2: File): Pinned<Fix> | null => {
                  if (cx.state === undefined) cx.state = upToFrom(file);
                  const defined2 = defined(cx.state);
                  if (defined2 === null) return null;
                  const [end, filler] = defined2;
                  return pinned(fixerReplace(fixer2, Span.new(start, end), filler));
                }),
            );
            gone.drop();
          }
        } finally {
          if (reportLives) report.drop();
        }
      }
    }
    previous = open;
  }
}

/**
 * Returns where the suggestion that leaves `import 'mod'` ends its replacement, and the replacement text. Upstream
 * uses the program's first `from` and first `import`, no matter which import it's fixing. It throws if there's no
 * `from` or nothing after it.
 */
function upToFrom(file: File): [u32, string] | null {
  const iterator = pinned(tokens(file));
  let from2: TokensToken | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (hasValue(next, ["from"])) {
      from2 = next;
      break;
    }
  }
  if (from2 === null) return null;
  const iterator2 = pinned(tokens(file));
  let token: TokensToken | null = null;
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    if (hasValue(next, ["import"])) {
      token = next;
      break;
    }
  }
  if (token === null) return null;
  const after = tokenAfter(file, from2);
  if (after === null) return null;
  const spaceBetween = isSpaceBetween(file, from2, after);
  const end = spaceBetween
    ? (from2.raw.end + (Math.max(jsWhitespaceLen(slice(file, from2.span().between(after.span()))), 1) >>> 0)) >>> 0
    : from2.raw.end;
  return [end, isSpaceBetween(file, token, after) ? "" : " "];
}
