"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText } from "../../../../rust/bytes.ts";
import { failureOf, holdsFor, isSomeAnd, orNull } from "../../../../rust/core.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { sortSliceUnstable_U8 } from "../../../collections/index-sort.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { ValidatorIgnoreAsHandler } from "../../behind.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { isRegexpCallee } from "../../oxlint/regex-flags.ts";
import { type Ast, NodeType } from "../../regex/ast.ts";
import { parsePattern } from "../../regex/parser.ts";
import { Mode, Options, ThrownValidatorSyntaxError, validateFlags, validatePattern } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { REG_EXP_BIT } from "../../tables.ts";
import { commentsIn, tokenAfter, tokenBefore } from "../../tokens/index.ts";
import {
  TokenOrTextKind,
  canTokensBeAdjacent2,
  canTokensBeAdjacent3,
  isGlobalReference,
  isSpecificMemberAccess,
  memberObject,
} from "../../utils/ast-utils.ts";
import { ReferenceTracker, TRACE_MAP_EMPTY_Unit, TraceMap, TraceMapAsTrace } from "../../utils/eslint-utils/reference-tracker.ts";
import { REGEXPP_LATEST_ECMA_VERSION } from "../../utils/regular-expressions.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const GLOBAL_OR_GLOBAL_THIS_ETC_BITS: Lasting<u32[]> = bitsOfNames(["global", "globalThis", "self", "window"]);

/** Disallow use of the `RegExp` constructor in favor of regular expression literals. */
export class PreferRegexLiterals implements Value {
  constructor(readonly disallowRedundantWrapping: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("prefer-regex-literals", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]).callsNamed(["RegExp"]).finish();
  }

  static new(options: Lasting<Json[]>): PreferRegexLiterals {
    "use inline";
    return new PreferRegexLiterals(objectBoolOr(optionsObject(options, 0), "disallowRedundantWrapping", false));
  }

  start(file: File): true | null {
    // Finding the calls requires resolving every name in the file. ESLint also finds `globalThis["Reg" + "Exp"]`.
    return (
      mentionsBit(file, REG_EXP_BIT) || (!file.language.isOxlint && GLOBAL_OR_GLOBAL_THIS_ETC_BITS.some(x => mentionsBit(file, x))) || null
    );
  }

  narrow(file: File): On {
    if (file.language.isOxlint) return On.new().withExprs([ExprTag.New]).callsNamed(["RegExp"]);
    return On.new().finish();
  }

  /** oxlint goes by the callee's name without resolving the variable, and looks through an `as` around an argument. */
  onExpr(e: Expr, cx: Pinned<Cx<PreferRegexLiterals>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) {
      const call = kind.value;
      if (isRegexpCallee(call.callee())) this.check(e, call, getInnerExpression, cx);
    }
  }

  finish(cx: Pinned<Cx<PreferRegexLiterals>>): void {
    for (const item of ReferenceTracker.new(cx.base.file)
      .iterateGlobalReferences(new TraceMapAsTrace(boxed(TRACE_MAP)))
      .all()) {
      const node = item.expr();
      const call = item.getCall();
      if (node !== null && call !== null) this.check(node, call, argument => argument, cx);
    }
  }

  /** `node` calls `RegExp`. `inner` unwraps an argument to the expression that counts. */
  check(node: Expr, call: Call, inner: (a: Expr) => Expr, cx: Pinned<Cx<PreferRegexLiterals>>): void {
    const arguments_ = call.args();
    const expr = arguments_.first(Expr);
    const first = expr !== null ? inner(expr) : null;
    const expr2 = arguments_.get(1, Expr);
    const second = expr2 !== null ? inner(expr2) : null;
    if (first === null) return;
    if (arguments_.getLen(Expr) > 2) return;
    // The flags, if the second argument is a static string.
    let flags: Cow<Bytes, Pinned<Buf>>;
    if (second !== null) {
      const flags2 = getStringValue(second);
      if (flags2 !== null) flags = flags2;
      else return;
    } else {
      flags = { kind: CowKind.Borrowed, value: NOTHING };
    }
    const flags2 = flags;
    const literal = first.asRegex();
    if (literal !== null) {
      if (!this.disallowRedundantWrapping) return;
      const pattern = literal.pattern();
      if (second === null) {
        const gone = pinned(
          cx
            .report(node, UNEXPECTED_REDUNDANT_REGEXP)
            .suggest(REPLACE_WITH_LITERAL, fixer => replaceWithLiteral(fixer, node, pattern, literal.flags())),
        );
        gone.drop();
        return;
      }
      const report = pinned(
        cx
          .report(node, UNEXPECTED_REDUNDANT_REGEXP_WITH_FLAGS)
          .suggestWith(REPLACE_WITH_LITERAL_AND_FLAGS, [["flags", cowDeref_U8s(flags2)]], fixer =>
            replaceWithLiteral(fixer, node, pattern, cowDeref_U8s(flags2)),
          ),
      );
      let reportLives = true;
      try {
        const mergedFlags = pinned(mergeRegexFlags(literal.flags(), cowDeref_U8s(flags2)));
        if (!areFlagsEqual(mergedFlags.bytes(), cowDeref_U8s(flags2))) {
          reportLives = false;
          const gone = pinned(
            report.suggestWith(REPLACE_WITH_INTENDED_LITERAL_AND_FLAGS, [["flags", mergedFlags.bytes()]], fixer =>
              replaceWithLiteral(fixer, node, pattern, mergedFlags.bytes()),
            ),
          );
          gone.drop();
          return;
        }
        return;
      } finally {
        if (reportLives) report.drop();
      }
    }
    const content = getStringValue(first);
    if (content !== null) {
      const gone = pinned(
        cx
          .report(node, UNEXPECTED_REGEXP)
          .suggest(REPLACE_WITH_LITERAL, fixer => replaceWithEquivalentLiteral(fixer, node, cowDeref_U8s(content), cowDeref_U8s(flags2))),
      );
      gone.drop();
    }
  }
}

const UNEXPECTED_REGEXP: Message = Message.new("unexpectedRegExp", "Use a regular expression literal instead of the 'RegExp' constructor.");
const REPLACE_WITH_LITERAL: Message = Message.new("replaceWithLiteral", "Replace with an equivalent regular expression literal.");

const REPLACE_WITH_LITERAL_AND_FLAGS: Message = Message.new(
  "replaceWithLiteralAndFlags",
  "Replace with an equivalent regular expression literal with flags '{{ flags }}'.",
);

const REPLACE_WITH_INTENDED_LITERAL_AND_FLAGS: Message = Message.new(
  "replaceWithIntendedLiteralAndFlags",
  "Replace with a regular expression literal with flags '{{ flags }}'.",
);

const UNEXPECTED_REDUNDANT_REGEXP: Message = Message.new(
  "unexpectedRedundantRegExp",
  "Regular expression literal is unnecessarily wrapped within a 'RegExp' constructor.",
);

const UNEXPECTED_REDUNDANT_REGEXP_WITH_FLAGS: Message = Message.new(
  "unexpectedRedundantRegExpWithFlags",
  "Use regular expression literal with flags instead of the 'RegExp' constructor.",
);

const TRACE_MAP: TraceMap = TraceMap.new([["RegExp", TRACE_MAP_EMPTY_Unit.withCall(true).withConstruct(true)]]);

/** ESLint's `validPrecedingTokens` */
function isValidPrecedingToken(token: Bytes): boolean {
  if (
    (token.length === 1 && token[0] === ch("(")) ||
    (token.length === 1 && token[0] === ch(";")) ||
    (token.length === 1 && token[0] === ch("[")) ||
    (token.length === 1 && token[0] === ch(",")) ||
    (token.length === 1 && token[0] === ch("=")) ||
    (token.length === 1 && token[0] === ch("+")) ||
    (token.length === 1 && token[0] === ch("*")) ||
    (token.length === 1 && token[0] === ch("-")) ||
    (token.length === 1 && token[0] === ch("?")) ||
    (token.length === 1 && token[0] === ch("~")) ||
    (token.length === 1 && token[0] === ch("%")) ||
    isText(token, "**") ||
    (token.length === 1 && token[0] === ch("!")) ||
    isText(token, "typeof") ||
    isText(token, "instanceof") ||
    isText(token, "&&") ||
    isText(token, "||") ||
    isText(token, "??") ||
    isText(token, "return") ||
    isText(token, "...") ||
    isText(token, "delete") ||
    isText(token, "void") ||
    isText(token, "in") ||
    (token.length === 1 && token[0] === ch("<")) ||
    (token.length === 1 && token[0] === ch(">")) ||
    isText(token, "<=") ||
    isText(token, ">=") ||
    isText(token, "==") ||
    isText(token, "===") ||
    isText(token, "!=") ||
    isText(token, "!==") ||
    isText(token, "<<") ||
    isText(token, ">>") ||
    isText(token, ">>>") ||
    (token.length === 1 && token[0] === ch("&")) ||
    (token.length === 1 && token[0] === ch("|")) ||
    (token.length === 1 && token[0] === ch("^")) ||
    (token.length === 1 && token[0] === ch(":")) ||
    (token.length === 1 && token[0] === ch("{")) ||
    isText(token, "=>") ||
    isText(token, "*=") ||
    isText(token, "<<=") ||
    isText(token, ">>=") ||
    isText(token, ">>>=") ||
    isText(token, "^=") ||
    isText(token, "|=") ||
    isText(token, "&=") ||
    isText(token, "??=") ||
    isText(token, "||=") ||
    isText(token, "&&=") ||
    isText(token, "**=") ||
    isText(token, "+=") ||
    isText(token, "-=") ||
    isText(token, "/=") ||
    isText(token, "%=") ||
    (token.length === 1 && token[0] === ch("/")) ||
    isText(token, "do") ||
    isText(token, "break") ||
    isText(token, "continue") ||
    isText(token, "debugger") ||
    isText(token, "case") ||
    isText(token, "throw")
  )
    return true;
  return false;
}

/** Returns the `value.raw` of a `TemplateElement`, where every line break is normalized to a line feed. */
function templateRawValue(sourceText: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (!containsChar(sourceText, 13)) return { kind: CowKind.Borrowed, value: sourceText };
  const raw = pinned(new Buf(sourceText.length));
  let previous: u8 = 0;
  for (const byte of sourceText) {
    if (byte === 13) raw.push(10);
    else if (!(byte === 10 && previous === 13)) raw.push(byte);
    previous = byte;
  }
  return { kind: CowKind.Owned, value: raw };
}

/**
 * ESLint's `getStringValue`. Returns `Some` if `isStaticString` is true: for a string literal, a template without
 * substitutions, and such a template tagged with `String.raw`.
 */
function getStringValue(e: Expr): Cow<Bytes, Pinned<Buf>> | null {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.String:
      return { kind: CowKind.Borrowed, value: kind.value.bytes() };
    case ExprKindTag.Template: {
      const template = kind.value;
      const templateStatic = template.asStatic();
      if (templateStatic === null) return null;
      return { kind: CowKind.Borrowed, value: templateStatic.bytes() };
    }
    case ExprKindTag.TaggedTemplate: {
      const tagged = kind.value;
      const tag = tagged.callee();
      const template = tagged.template();
      if (template === null) return null;
      const template2 = template.asTemplate();
      if (template2 === null) return null;
      const isStringRaw =
        template2.getExprs().isEmpty(Expr) &&
        isSpecificMemberAccess(tag, "String", "raw") &&
        isSomeAnd(memberObject(tag), memberObject2 => isGlobalReference(memberObject2));
      return isStringRaw ? templateRawValue(template2.raw(0)) : null;
    }
    default:
      return null;
  }
}

function regexppOptions(file: File): Options {
  "use inline";
  return Options.getEcmaVersion(Math.min(Math.max(file.language.ecmaVersion, 5), REGEXPP_LATEST_ECMA_VERSION));
}

/** ESLint's `resolveEscapes` */
function resolveEscapes(character: Bytes): Bytes | null {
  if ((character.length === 1 && character[0] === 10) || isText(character, "\\\n")) return letters("\\n");
  if ((character.length === 1 && character[0] === 13) || isText(character, "\\\r")) return letters("\\r");
  if ((character.length === 1 && character[0] === 9) || isText(character, "\\\t")) return letters("\\t");
  if ((character.length === 1 && character[0] === 11) || isText(character, "\\\u000b")) return letters("\\v");
  if ((character.length === 1 && character[0] === 12) || isText(character, "\\\f")) return letters("\\f");
  if (character.length === 1 && character[0] === ch("/")) return letters("\\/");
  return null;
}

/** ESLint's `isValidRegexForEcmaVersion` */
function isValidRegexForEcmaVersion(file: File, pattern: Bytes, flags: Bytes): boolean {
  const options = regexppOptions(file);
  const result = failureOf(
    () => validatePattern(pattern, Mode.fromFlags(flags), options, new ValidatorIgnoreAsHandler()),
    ThrownValidatorSyntaxError,
  );
  if (result instanceof ThrownValidatorSyntaxError) return false;
  const holds =
    flags.length === 0 ||
    holdsFor(
      failureOf(() => validateFlags(flags, options, new ValidatorIgnoreAsHandler()), ThrownValidatorSyntaxError),
      result => !(result instanceof ThrownValidatorSyntaxError),
    );
  return holds;
}

/** ESLint's `areFlagsEqual` */
function areFlagsEqual(a: Bytes, b: Bytes): boolean {
  "use inline";
  const flags = pinned(Buf.of(a));
  sortSliceUnstable_U8(flags.bytes());
  const flags2 = pinned(Buf.of(b));
  sortSliceUnstable_U8(flags2.bytes());
  return isSame(flags.bytes(), flags2.bytes());
}

/** ESLint's `mergeRegexFlags` */
function mergeRegexFlags(a: Bytes, b: Bytes): Buf {
  const merged = pinned(new Buf(a.length + b.length));
  for (const flag of a) if (!containsChar(merged.bytes(), flag)) merged.push(flag);
  for (const flag of b) if (!containsChar(merged.bytes(), flag)) merged.push(flag);
  return merged.moved();
}

/** ESLint's `canFixTo` */
function canFixTo(node: Expr, pattern: Bytes, flags: Bytes): boolean {
  const file = node.file;
  let comments = commentsIn(file, node).next() === null;
  if (comments) {
    const before = tokenBefore(file, node);
    comments = before === null || isValidPrecedingToken(before.text());
  }
  return comments && isValidRegexForEcmaVersion(file, pattern, flags);
}

/** ESLint's `getSafeOutput` */
function getSafeOutput(node: Expr, newRegexpValue: Bytes): Buf {
  const file = node.file;
  const span = node.span();
  const before = tokenBefore(file, node);
  const needsSpaceBefore =
    before !== null &&
    before.raw.end === span.start &&
    !canTokensBeAdjacent2({ kind: TokenOrTextKind.Token, first: before.raw.kind, second: before.text() }, newRegexpValue);
  const after = tokenAfter(file, node);
  const needsSpaceAfter =
    after !== null &&
    span.end === after.raw.start &&
    !canTokensBeAdjacent3(newRegexpValue, { kind: TokenOrTextKind.Token, first: after.raw.kind, second: after.text() });
  const output = pinned(new Buf(newRegexpValue.length + 2));
  if (needsSpaceBefore) output.push(ch(" "));
  output.add(newRegexpValue);
  if (needsSpaceAfter) output.push(ch(" "));
  return output.moved();
}

/** Replaces `node` with `/pattern/flags`, if possible. */
function replaceWithLiteral(fixer: File, node: Expr, pattern: Bytes, flags: Bytes): Pinned<Fix> | null {
  if (!canFixTo(node, pattern, flags)) return null;
  const literal = pinned(concat(letters("/"), pattern, letters("/"), flags));
  return fixerReplace<Expr, Pinned<Buf>>(fixer, node, getSafeOutput(node, literal.bytes()));
}

/** Replaces `node` with the literal for `new RegExp(content, flags)`, if possible. */
function replaceWithEquivalentLiteral(fixer: File, node: Expr, content: Bytes, flags: Bytes): Pinned<Fix> | null {
  // Printable ASCII characters and whitespace.
  const isSimple = content.every(x => (x >= 32 && x <= 126) || (x >= 9 && x <= 13));
  if (!isSimple || !canFixTo(node, content, flags)) return null;
  const literal = pinned(new Buf(content.length + flags.length + 8));
  literal.push(ch("/"));
  if (content.length === 0) {
    literal.addShort(0x293a3f28n, 4);
  } else {
    const ast: Pinned<Ast> | null = orNull(
      () => parsePattern(content, Mode.fromFlags(flags), regexppOptions(fixer)),
      ThrownValidatorSyntaxError,
    );
    if (ast === null) return null;
    let copied: usize = 0;
    const iterator = pinned(ast.getRoot().descendants());
    for (let character = iterator.next(); character !== null; character = iterator.next()) {
      if (character.ty() !== NodeType.Character) continue;
      const escaped = resolveEscapes(character.raw());
      if (escaped !== null) {
        const to = character.start();
        if (!(copied <= to && to <= content.length)) return null;
        literal.add(cut(content, copied, to));
        literal.add(escaped);
        copied = character.end();
      }
    }
    if (copied > content.length) return null;
    literal.add(cut(content, copied));
  }
  literal.push(ch("/"));
  literal.add(flags);
  return fixerReplace<Expr, Pinned<Buf>>(fixer, node, getSafeOutput(node, literal.bytes()));
}
