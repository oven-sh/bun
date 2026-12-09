"use on demand";
"use among threads";
import { Buf, stripPrefix, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isAsciiDigit, isSame, isText, startsWithText, storeWtf8 } from "../../../../rust/bytes.ts";
import { caught, holdsFor } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { fromU32 } from "../../../../rust/integers.ts";
import { Vec, mappedList, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { ch, latin1, letters } from "dough";
import { wtf8ByteSequenceLength } from "../../../bun-core/index.ts";
import { containsChar, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { type Key, KeyKindTag, type Member, type Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { backslashes, slice } from "../../ast/index.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { type TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertBefore, fixerRemove, fixerReplace } from "../../fix.ts";
import type { Literal } from "../../literal.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { type Ast, type Node as RegexAstNode, NodeType, RegexAstKindKind } from "../../regex/ast.ts";
import { parsePattern } from "../../regex/parser.ts";
import { Mode, Options, ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { isDirective as astUtilsIsDirective } from "../../utils/ast-utils.ts";
import { ExprTag, FLAGS_COMPUTED_NAME, FLAGS_STRING_NAME } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unnecessary escape characters. */
export class NoUselessEscape implements Value {
  constructor(readonly allowRegexCharacters: Pinned<Vec<Pinned<Buf>>>) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-useless-escape", Kind.Suggestion).getHasSuggestions().recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new()
      .stringLiterals()
      .withExprs([ExprTag.Template])
      .withExprs([ExprTag.Regex])
      .withTypes([TypeTag.StringLit, TypeTag.Template])
      .props()
      .getMembers()
      .withPats([PatTag.Object]);
  }

  checkTemplate(e: Expr, cx: Pinned<Cx<NoUselessEscape, Pinned<Backslashes>>>): void {
    if (!hasBackslash(e.span(), cx)) return;
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Template) return;
    const template = kind.value;
    // The tag function can see the backslashes.
    const parent = e.parent();
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.TaggedTemplate) {
        const call = kind.value;
        if (call.template()?.eq2(e) === true) return;
      }
    }
    const end = template.quasiCount();
    for (let i = 0; i < end; i++) validateString(template.quasiSpan(i), Quoted.Template, cx);
  }

  /** ESLint's `validateRegExp` */
  checkRegex(e: Expr, cx: Pinned<Cx<NoUselessEscape, Pinned<Backslashes>>>): void {
    if (!hasBackslash(e.span(), cx)) return;
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Regex) return;
    const literal = kind.value;
    const pattern = literal.pattern();
    if (!mayHaveUselessEscape(pattern)) return;
    const mode = Mode.fromFlags(literal.flags());
    const ast = caught((): Pinned<Ast> => parsePattern(pattern, mode, Options.default()), ThrownValidatorSyntaxError);
    if (!!(ast instanceof ThrownValidatorSyntaxError)) return;
    const iterator = pinned(ast.getRoot().descendants());
    for (let character = iterator.next(); character !== null; character = iterator.next()) {
      const uselessEscape = this.uselessEscape(character, mode.unicodeSets);
      if (uselessEscape === null) continue;
      const [escaped, isInSetOperation] = uselessEscape;
      const start = character.start();
      const from = start + 1;
      const to = start + 1 + escaped;
      const text = from <= to && to <= pattern.length ? cut(pattern, from, to) : NOTHING;
      const isWhole = text.length > 0 && wtf8ByteSequenceLength(text[0]) === text.length;
      noUselessEscapeReport(
        (((e.span().start + 1) >>> 0) + character.start()) >>> 0,
        isWhole ? text : letters("\xef\xbf\xbd"),
        false,
        !isInSetOperation,
        cx,
      );
    }
  }

  /**
   * If `node` is a character with an unnecessary `\`, returns the character's length, and true if it's an operand of
   * `&&` or `--`.
   */
  uselessEscape(node: RegexAstNode, unicodeSets: boolean): [usize, boolean] | null {
    const value = node.character();
    if (value === null) return null;
    const escaped = stripPrefix(node.raw(), "\\");
    if (escaped === null) return null;
    const value2 = fromU32(value);
    let escapesItself: boolean;
    if (value2 !== null) {
      const room = zeros(4);
      const length = storeWtf8(room, value2);
      escapesItself = isText(escaped, latin1(room.subarray(0, length)));
    } else {
      // Without the `u` and `v` flags, the first half of a character outside the BMP. Not `\ud83d`.
      escapesItself = escaped.length === 2;
    }
    if (!escapesItself || this.allowRegexCharacters.all().some(x => isSame(x.bytes(), escaped))) return null;
    const iterator = pinned(node.ancestors());
    let class_: RegexAstNode | null = null;
    for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
      const ty = it.ty();
      if (ty === NodeType.CharacterClass || ty === NodeType.ExpressionCharacterClass) {
        class_ = it;
        break;
      }
    }
    // Only ASCII characters are special.
    const byte = escaped.length > 0 && escaped.length === 1 ? escaped[0] : 128;
    const alsoAllowed =
      class_ !== null && unicodeSets ? REGEX_CLASSSET_CHARACTER_ESCAPES : class_ !== null ? NOTHING : REGEX_NON_CHARCLASS_ESCAPES;
    if (containsChar(REGEX_GENERAL_ESCAPES, byte) || containsChar(alsoAllowed, byte)) return null;
    if (class_ === null) return [escaped.length, false];
    const isFirst = (class_.start() + 1) >>> 0 === node.start();
    if (byte === ch("^") && isFirst) return null;
    if (!unicodeSets) {
      const isLast = (node.end() + 1) >>> 0 === class_.end();
      return byte !== ch("-") || isFirst || isLast ? [escaped.length, false] : null;
    }
    if (containsChar(REGEX_CLASS_SET_RESERVED_DOUBLE_PUNCTUATOR, byte)) {
      const pattern = node.ast.source;
      const at = node.end();
      if (at < pattern.length && pattern[at] === byte) return null;
      const start = node.start();
      let before: u8 | null;
      if (start >= 1) {
        const at = start - 1;
        before = at < pattern.length ? pattern[at] : null;
      } else {
        before = null;
      }
      if (before === byte) {
        const kind = class_.kind();
        const isNegated =
          (kind.kind === RegexAstKindKind.CharacterClass && kind.negate) ||
          (kind.kind === RegexAstKindKind.ExpressionCharacterClass && kind.negate);
        // Unless the character before it is the `^` that negates the class.
        if (byte !== ch("^") || !isNegated || (class_.start() + 2) >>> 0 < node.start()) return null;
      }
    }
    const it = node.parent();
    const isInSetOperation = it !== null && holdsFor(it.ty(), ty => ty === NodeType.ClassIntersection || ty === NodeType.ClassSubtraction);
    return [escaped.length, isInSetOperation];
  }

  static new(options: Lasting<Json[]>): NoUselessEscape {
    const allowed = pinned(objectStrings(optionsObject(options, 0), "allowRegexCharacters"));
    return new NoUselessEscape(mappedList<string, Pinned<Buf>>(allowed.all(), item => Buf.ofText(item)));
  }

  narrow(file: File): On {
    if (backslashes(file).length === 0) return On.new();
    const on = pinned(On.new().stringLiterals().withExprs([ExprTag.Template]).withExprs([ExprTag.Regex]));
    if (!containsChar(file.hir.text, ch("`"))) return on.copy();
    // oxlint skips template literal types with substitutions.
    const on2 = file.language.isOxlint
      ? pinned(on.withTypes([TypeTag.StringLit]))
      : pinned(on.withTypes([TypeTag.StringLit, TypeTag.Template]));
    return on2.props().getMembers().withPats([PatTag.Object]);
  }

  start(file: File): Pinned<Backslashes> | null {
    return new Backslashes(backslashes(file), 0);
  }

  onStringLiteral(literal: Literal, cx: Pinned<Cx<NoUselessEscape, Pinned<Backslashes>>>): void {
    if (!hasBackslash(literal.span, cx)) return;
    const owner = literal.owner;
    let quoted: Quoted;
    if (owner.kind === NodeKind.Expr) {
      const e = owner.value;
      const parent = e.parent();
      if (parent.kind === NodeKind.Prop) {
        const prop = parent.value;
        if (prop.isJsxAttribute() && e.jsxContainerSpan() === null) return;
      }
      if (parent.kind === NodeKind.Stmt && astUtilsIsDirective(parent.value)) {
        quoted = Quoted.Directive;
      } else {
        quoted = Quoted.String;
      }
    } else {
      quoted = Quoted.String;
    }
    validateString(literal.span, quoted, cx);
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUselessEscape, Pinned<Backslashes>>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Template) {
      this.checkTemplate(e, cx);
      return;
    }
    if (tag === ExprTag.Regex) {
      this.checkRegex(e, cx);
    }
  }

  /** Checks template literal types. */
  onTy(ty: TypeNode, cx: Pinned<Cx<NoUselessEscape, Pinned<Backslashes>>>): void {
    if (!hasBackslash(ty.span(), cx)) return;
    const template = ty.asTemplate();
    if (template !== null) {
      const end = template.quasiCount();
      for (let i = 0; i < end; i++) {
        validateString(template.quasiSpan(i), Quoted.Template, cx);
      }
      return;
    }
    if (startsWithText(ty.text(), "`")) validateString(ty.span(), Quoted.Template, cx);
  }

  onProp(prop: Prop, cx: Pinned<Cx<NoUselessEscape, Pinned<Backslashes>>>): void {
    if (prop.hasComputedKey()) checkTemplateKey(prop.span(), () => prop.key(), cx);
  }

  onMember(member: Member, cx: Pinned<Cx<NoUselessEscape, Pinned<Backslashes>>>): void {
    const other = FLAGS_COMPUTED_NAME | FLAGS_STRING_NAME;
    if ((member.flags() & other) >>> 0 === other) checkTemplateKey(member.span(), () => member.key(), cx);
  }

  onPat(pat: Pat, cx: Pinned<Cx<NoUselessEscape, Pinned<Backslashes>>>): void {
    if (hasBackslash(pat.span(), cx)) {
      const kind = pat.kind();
      if (kind.kind === PatKindTag.Object) {
        const props = kind.value;
        for (const prop of props.each(PatProp)) checkTemplateKey(pat.span(), () => prop.key(), cx);
      }
    }
  }
}

const UNNECESSARY_ESCAPE: Message = Message.new("unnecessaryEscape", "Unnecessary escape character: \\{{character}}.");
const REMOVE_ESCAPE: Message = Message.new("removeEscape", "Remove the `\\`. This maintains the current functionality.");

const REMOVE_ESCAPE_DO_NOT_KEEP_SEMANTICS: Message = Message.new(
  "removeEscapeDoNotKeepSemantics",
  "Remove the `\\` if it was inserted by mistake.",
);

const ESCAPE_BACKSLASH: Message = Message.new("escapeBackslash", "Replace the `\\` with `\\\\` to include the actual backslash character.");
const REGEX_GENERAL_ESCAPES: Bytes = bytesOf("\\bcdDfnpPrsStvwWxu0123456789]");

/** In addition to `REGEX_GENERAL_ESCAPES`. */
const REGEX_NON_CHARCLASS_ESCAPES: Bytes = bytesOf("^/.$*+?[{}|()Bk");

/** In addition to `REGEX_GENERAL_ESCAPES`. */
const REGEX_CLASSSET_CHARACTER_ESCAPES: Bytes = bytesOf("q/[{}|()-");

const REGEX_CLASS_SET_RESERVED_DOUBLE_PUNCTUATOR: Bytes = bytesOf("!#$%&*+,.:;<=>?@^`~");

const enum Quoted {
  /** A `Literal`. */
  String,
  /** The `Literal` of a directive. */
  Directive,
  /** A `TemplateElement`, with its delimiters. */
  Template,
}

/** `backslash` is the backslash's offset. `character` is the character it escapes. */
function noUselessEscapeReport(
  backslash: u32,
  character: Bytes,
  isDirective: boolean,
  suggestsEscapingBackslash: boolean,
  cx: Pinned<Cx<NoUselessEscape, Pinned<Backslashes>>>,
): void {
  const range = Span.new(backslash, (backslash + 1) >>> 0);
  const remove = isDirective ? REMOVE_ESCAPE_DO_NOT_KEEP_SEMANTICS : REMOVE_ESCAPE;
  // ESLint's suggestion is a fix in oxlint, which also includes the character in the reported span.
  if (cx.base.file.language.isOxlint) {
    // Escaped the way Rust escapes a `char`.
    const shownCharacter = isText(character, "'") ? letters("\\'") : character;
    // The fix covers the character too, so with two adjacent escapes one pass only applies the first fix.
    const location = Span.new(backslash, (range.end + (character.length >>> 0)) >>> 0);
    const gone = pinned(
      cx
        .report(location, UNNECESSARY_ESCAPE)
        .data("character", shownCharacter)
        .fix((fixer: File): Pinned<Fix> => fixerReplace(fixer, location, character)),
    );
    gone.drop();
    return;
  }
  const report = pinned(
    cx
      .report(range, UNNECESSARY_ESCAPE)
      .data("character", character)
      .hintWith(() => {
        return suggestsEscapingBackslash
          ? `"\\${asUtf8(character)}" is the same as "${asUtf8(character)}". Remove the backslash, or write \\\\ for a real one.`
          : `"\\${asUtf8(character)}" is the same as "${asUtf8(character)}" here. Remove the backslash.`;
      }),
  );
  const report2 = pinned(report.suggest(remove, fixer => pinned(fixerRemove(fixer, range))));
  let report2Lives = true;
  try {
    if (suggestsEscapingBackslash) {
      report2Lives = false;
      report2.suggest(ESCAPE_BACKSLASH, fixer => pinned(fixerInsertBefore(fixer, range, "\\"))).drop();
      return;
    }
    return;
  } finally {
    if (report2Lives) report2.drop();
  }
}

/**
 * oxlint 1.87 skips a backslash that follows a backslash in a string, even the third one of `\\\"`, and in a template
 * a `\$` before a substitution or the end.
 */
function oxlintSkips(raw: Bytes, index: usize, quoted: Quoted): boolean {
  if (quoted === Quoted.Template) {
    const from = index + 1;
    if (from <= raw.length && (isText(cut(raw, from), "$${") || isText(cut(raw, from), "$`"))) return true;
    return false;
  }
  if (!(index > 0)) return false;
  const at = index - 1;
  return at < raw.length && raw[at] === ch("\\");
}

/** ESLint's `validateString`, for each `/\\\D/gu` in the text of `span`. */
function validateString(span: Span, quoted: Quoted, cx: Pinned<Cx<NoUselessEscape, Pinned<Backslashes>>>): void {
  "use noinline";
  const raw = slice(cx.base.file, span);
  let at: usize = 0;
  while (at <= raw.length) {
    const rest = cut(raw, at);
    const restIndexOfCharUsize = indexOfCharUsize(rest, ch("\\"));
    if (restIndexOfCharUsize === null) break;
    const index = at + restIndexOfCharUsize;
    const at2 = index + 1;
    if (at2 >= raw.length) return;
    const escaped = raw[at2];
    if (isAsciiDigit(escaped)) {
      at = index + 1;
      continue;
    }
    at = index + 1 + wtf8ByteSequenceLength(escaped);
    const from = index + 1;
    const character = from <= at && at <= raw.length ? cut(raw, from, at) : NOTHING;
    let isValid: boolean;
    matched: {
      switch (escaped) {
        case ch("\\"):
        case ch("n"):
        case ch("r"):
        case ch("v"):
        case ch("t"):
        case ch("b"):
        case ch("f"):
        case ch("u"):
        case ch("x"):
        case 10:
        case 13:
          isValid = true;
          break matched;
        case ch("`"):
          isValid = quoted === Quoted.Template;
          break matched;
        case ch("$"):
          if (quoted === Quoted.Template) {
            const at = index + 2;
            isValid = at < raw.length && raw[at] === ch("{");
            break matched;
          }
          break;
        case ch("{"):
          if (quoted === Quoted.Template) {
            isValid = index > 0;
            if (isValid) {
              const at = index - 1;
              isValid = at < raw.length && raw[at] === ch("$");
            }
            break matched;
          }
          break;
        case ch('"'):
        case ch("'"):
          isValid = quoted !== Quoted.Template && raw.length > 0 && raw[0] === escaped;
          break matched;
      }
      if (isText(character, "\xe2\x80\xa8") || isText(character, "\xe2\x80\xa9")) {
        isValid = true;
      } else {
        isValid = false;
      }
    }
    if (!isValid && !(cx.base.file.language.isOxlint && oxlintSkips(raw, index, quoted)))
      noUselessEscapeReport((span.start + (index >>> 0)) >>> 0, character, quoted === Quoted.Directive, true, cx);
  }
}

/** Fast check: true if some `\` in `pattern` escapes a character that doesn't need escaping everywhere. */
function mayHaveUselessEscape(pattern: Bytes): boolean {
  const hasClass = containsChar(pattern, ch("["));
  let at: usize = 0;
  while (at <= pattern.length) {
    const rest = cut(pattern, at);
    const index = indexOfCharUsize(rest, ch("\\"));
    if (index === null) break;
    at += index + 2;
    const at2 = at - 1;
    if (at2 >= pattern.length) return false;
    const escaped = pattern[at2];
    if (!containsChar(REGEX_GENERAL_ESCAPES, escaped) && (hasClass || !containsChar(REGEX_NON_CHARCLASS_ESCAPES, escaped))) return true;
  }
  return false;
}

/** The offsets of a file's backslashes. */
export class Backslashes implements Value {
  constructor(
    /** In ascending order. */
    public at: Lasting<u32[]>,
    /** How many come before the start of the last span queried. */
    public cachedCount: usize,
  ) {}

  moved(): Backslashes {
    return new Backslashes(this.at, this.cachedCount);
  }
}

/** True if there's a `\` in `span`. */
function hasBackslash(span: Span, cx: Pinned<Cx<NoUselessEscape, Pinned<Backslashes>>>): boolean {
  const all = cx.state.at;
  // Usually there's no backslash between one span and the next, so the cached count is still right.
  let next: usize = cx.state.cachedCount;
  let before: u32 | null;
  if (next >= 1) {
    const at = next - 1;
    before = at < all.length ? all[at] : null;
  } else {
    before = null;
  }
  if ((before !== null && before >= span.start) || holdsFor(next, at => at < all.length && all[at] < span.start)) {
    next = partitionPoint(all, 0, all.length, given => given < span.start);
    cx.state.cachedCount = next;
  }
  return next < all.length && all[next] < span.end;
}

/**
 * Checks `` [`a`] ``, which is a `TemplateLiteral` in ESLint but not an expression here. `owner` is the node with the
 * key.
 */
function checkTemplateKey(owner: Span, key: () => Key | null, cx: Pinned<Cx<NoUselessEscape, Pinned<Backslashes>>>): void {
  "use noinline";
  if (hasBackslash(owner, cx)) {
    const key2 = key();
    if (key2 !== null) {
      if (key2.kind.kind === KeyKindTag.ComputedString) {
        const span = key2.innerSpan(cx.base.file);
        if (startsWithText(slice(cx.base.file, span), "`")) validateString(span, Quoted.Template, cx);
      }
    }
  }
}
