"use on demand";
"use among threads";
import { Buf, concat, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isSame } from "../../../../rust/bytes.ts";
import { caught, orNull } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { Notation, parseAs } from "../../json.ts";
import { objectBoolOr, objectStr, objectStrings, optionsObject } from "../../options.ts";
import type { Ast } from "../../regex/ast.ts";
import { Regex } from "../../regex/index.ts";
import { parseLiteral } from "../../regex/parser.ts";
import { Options, ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { TokenKind, type TokensToken, commentsBefore } from "../../tokens/index.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { LazyLock } from "../../../model/std/sync/lazy-lock.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce a leading comment with the webpackChunkName for dynamic imports. */
export class DynamicImportChunkname implements Value {
  constructor(
    readonly importFunctions: Pinned<Vec<Bytes>>,
    readonly allowEmpty: boolean,
    readonly chunkSubstrFormat: string,
    /** `null` if the pattern isn't a valid regex, which `validate` has already reported. */
    readonly chunkSubstrRegex: Pinned<Regex> | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "dynamic-import-chunkname", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return DYNAMIC_IMPORT_CHUNKNAME_ON;
  }

  run(node: Expr, arg: Expr, cx: Pinned<Cx<DynamicImportChunkname>>): void {
    const chunkSubstrRegex = this.chunkSubstrRegex;
    if (chunkSubstrRegex === null) return;
    let hasComments: boolean = false;
    let isChunknamePresent: boolean = false;
    let isEagerModePresent: boolean = false;
    const iterator = pinned(commentsBefore(cx.base.file, arg));
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      const value = comment.commentValue();
      const problem =
        comment.raw.kind !== TokenKind.Block
          ? LINE_COMMENT
          : !PADDED_COMMENT_REGEX.deref().test(value)
            ? NOT_PADDED
            : !COMMENT_STYLE_REGEX.deref().test(value) || !evaluates(value)
              ? INVALID_SYNTAX
              : null;
      if (problem !== null) {
        cx.report(node, problem).drop();
        return;
      }
      hasComments = true;
      const more = EAGER_MODE_REGEX.deref().test(value);
      isEagerModePresent ||= more;
      const chunkSubstrRegexMore = chunkSubstrRegex.test(value);
      isChunknamePresent ||= chunkSubstrRegexMore;
    }
    if (this.allowEmpty && !isChunknamePresent) return;
    if (!hasComments) {
      cx.report(node, NO_COMMENT).drop();
      return;
    }
    if (!isEagerModePresent && !isChunknamePresent) {
      cx.report(node, NO_CHUNK_NAME).data("format", this.chunkSubstrFormat).drop();
      return;
    }
    if (isEagerModePresent && isChunknamePresent) {
      const gone = pinned(
        cx
          .report(node, EAGER_WITH_NAME)
          .suggest(REMOVE_CHUNK_NAME, fixer => removeFromComment(fixer, arg, chunkSubstrRegex))
          .suggest(REMOVE_MODE, fixer => removeFromComment(fixer, arg, EAGER_MODE_REGEX.deref())),
      );
      gone.drop();
    }
  }

  static new(options: Lasting<Json[]>): DynamicImportChunkname {
    const substrFormat = chunkSubstrFormat(options);
    const options2 = optionsObject(options, 0);
    const importFunctions = mappedList<string, Bytes>(objectStrings(options2, "importFunctions").all(), item => bytesNear(item));
    return new DynamicImportChunkname(
      importFunctions,
      /* allowEmpty */ objectBoolOr(options2, "allowEmpty", false),
      substrFormat,
      /* chunkSubstrRegex */ orNull(() => Regex.new(substrFormat, ""), ThrownValidatorSyntaxError),
    );
  }

  static validate(options: Lasting<Json[]>): void {
    const result = caught((): Pinned<Regex> => Regex.new(chunkSubstrFormat(options), ""), ThrownValidatorSyntaxError);
    if (!(result instanceof ThrownValidatorSyntaxError)) return;
    throw new ThrownVecU8(Buf.ofText(result.error.message));
  }

  narrow(given: File): On {
    if (this.importFunctions.length === 0) return On.new().withExprs([ExprTag.ImportCall]);
    return DYNAMIC_IMPORT_CHUNKNAME_ON.copy();
  }

  onExpr(e: Expr, cx: Pinned<Cx<DynamicImportChunkname>>): void {
    const kind = e.kind();
    let args: List<Expr>;
    if (kind.kind === ExprKindTag.ImportCall) {
      args = kind.args;
    } else if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      const callee = call.callee().asIdent();
      if (callee === null) return;
      if (
        !this.importFunctions.all().some(x => {
          return isSame(callee.bytes(), x);
        })
      ) {
        return;
      }
      args = call.args();
    } else {
      return;
    }
    // Upstream throws if there's no argument.
    const arg = args.first(Expr);
    if (arg !== null) this.run(e, arg, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_COMMENT: Message = Message.new("", "dynamic imports require a leading comment with the webpack chunkname");
const LINE_COMMENT: Message = Message.new("", "dynamic imports require a /* foo */ style comment, not a // foo comment");
const NOT_PADDED: Message = Message.new("", "dynamic imports require a block comment padded with spaces - /* foo */");
const INVALID_SYNTAX: Message = Message.new("", 'dynamic imports require a "webpack" comment with valid syntax');
const EAGER_WITH_NAME: Message = Message.new("", "dynamic imports using eager mode do not need a webpackChunkName");
const REMOVE_CHUNK_NAME: Message = Message.new("", "Remove webpackChunkName");
const REMOVE_MODE: Message = Message.new("", "Remove webpackMode");
const NO_CHUNK_NAME: Message = Message.new("", "dynamic imports require a leading comment in the form /*{{format}}*/");

const PADDED_COMMENT_REGEX: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () => pinned(Regex.literal("/^ (\\S[\\s\\S]+\\S) $/")));

const COMMENT_STYLE_REGEX: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () =>
  pinned(
    Regex.literal(
      "/^( ((webpackChunkName: .+)|((webpackPrefetch|webpackPreload): (true|false|-?[0-9]+))|(webpackIgnore: (true|false))|((webpackInclude|webpackExclude): \\/.*\\/)|(webpackMode: [\"'](lazy|lazy-once|eager|weak)[\"'])|(webpackExports: (['\"]\\w+['\"]|\\[(['\"]\\w+['\"], *)+(['\"]\\w+['\"]*)\\]))),?)+ $/",
    ),
  ),
);

const EAGER_MODE_REGEX: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () => pinned(Regex.literal("/webpackMode: [\"']eager[\"'],? /")));

/** Matches a string, or a regex literal in value position (group 2) with the punctuation before it (group 1). */
const STRING_OR_REGEX: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () =>
  pinned(
    Regex.literal(
      "/\"(?:[^\"\\\\\\n\\r]|\\\\[^])*\"|'(?:[^'\\\\\\n\\r]|\\\\[^])*'|([:,[]\\s*)(\\/(?:[^/\\\\[\\n\\r\\u2028\\u2029]|\\\\.|\\[(?:[^\\]\\\\\\n\\r\\u2028\\u2029]|\\\\.)*\\])+\\/[\\w$]*)/g",
    ),
  ),
);

function chunkSubstrFormat(options: Lasting<Json[]>): string {
  "use inline";
  const format = objectStr(optionsObject(options, 0), "webpackChunknameFormat");
  return `webpackChunkName: ["']${format ?? "([0-9a-zA-Z-_/.]|\\[(request|index)\\])+"}["'],? `;
}

/**
 * True if `({<value>})` is an object of literals. Upstream evaluates it and checks whether that throws, so anything
 * else that evaluates without throwing, like `a: 1 + 1`, passes upstream but is rejected here.
 */
function evaluates(value: Bytes): boolean {
  let isValid: boolean = true;
  const withoutRegexes = STRING_OR_REGEX.deref().replaceWith(value, (found, out): void => {
    const literal = found.get(2);
    if (literal !== null) {
      const ast = caught((): Pinned<Ast> => parseLiteral(literal.asBytes(), Options.default()), ThrownValidatorSyntaxError);
      isValid &&= !(ast instanceof ThrownValidatorSyntaxError);
      out.add(found.bytes(1));
      out.push(ch("0"));
      return;
    }
    out.add(found.asBytes());
  });
  return (
    isValid &&
    !(
      caught(
        () => parseAs(Notation.Json5, concat(letters("{"), cowDeref_U8s(withoutRegexes), letters("}")).bytes()),
        ThrownVecU8,
      ) instanceof ThrownVecU8
    )
  );
}

/** Shared by both suggestions: removes `part` from the first comment that contains it. */
function removeFromComment(fixer: File, arg: Expr, part: Pinned<Regex>): Pinned<Fix> | null {
  "use cold";
  const iterator = pinned(commentsBefore(fixer, arg));
  let comment: TokensToken | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (part.test(next.commentValue())) {
      comment = next;
      break;
    }
  }
  if (comment === null) return null;
  const replacement = part.replace(comment.commentValue(), NOTHING);
  const replacement2 = trimJsWhitespace(cowDeref_U8s(replacement));
  const replacement3 = stripSuffix(replacement2, ",") ?? replacement2;
  if (replacement3.length === 0) return pinned(fixerRemove(fixer, comment));
  return fixerReplace<TokensToken, Pinned<Buf>>(fixer, comment, concat(letters("/* "), replacement3, letters(" */")));
}

const DYNAMIC_IMPORT_CHUNKNAME_ON: Pinned<On> = On.new().withExprs([ExprTag.Call, ExprTag.ImportCall]);
