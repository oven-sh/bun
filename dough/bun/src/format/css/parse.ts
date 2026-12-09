"use on demand";
"use among threads";
import { Buf, concat, oneByte, stripPrefix, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiBlank, isText, lower, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, holdsFor, unreachable } from "../../../rust/core.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Ptr, boxed } from "../../../rust/pointers.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, containsChar, indexOfAny, indexOfCharPos, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import type { OfU32 } from "../../common/manuals.ts";
import { Parser } from "./index.ts";
import { type MediaNode, parse } from "./media-query.ts";
import { lineCommentAtEnd, nextLineComment } from "./misc.ts";
import { Kind, type Node, Range, type Tree, parseCustomPropertySet, textOfRange } from "./postcss.ts";
import { ThrownMediaQueryParseError, ThrownValueParserParseError } from "./records.ts";
import { Selectors } from "./selector-parser.ts";
import { Values } from "./value-parser.ts";
import { ThrownRejected } from "../records.ts";
import type { Stack } from "../stack.ts";
import { Message, type SyntaxError, ThrownSyntaxErrorSyntaxError, rejectionNote } from "../syntax-error.ts";
import { indexOfFrom, leadingWhiteSpaceLen, startsWithWhiteSpace } from "../text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import "../../model/rustc-hash.ts";
import type { HashMap } from "../../model/std/collections/hash/map.ts";

export class ToRejectionOfContext extends Ptr<SyntaxError> {
  constructor(private readonly it: Pinned<Context>) {
    super();
  }

  get(): SyntaxError {
    return this.it.rejection;
  }

  set(x: SyntaxError): void {
    this.it.rejection = x;
  }
}

/** `node.value` */
export const enum ValueKind {
  None,
  Text,
  Parsed,
  /** `--a: { .. }`: `{ type: "css-rule", nodes }`. The nodes are the children of the tree's only node, a rule. */
  Rule,
}
export type ParseValue =
  | { readonly kind: ValueKind.None }
  | { readonly kind: ValueKind.Text; readonly value: Cow<Bytes, Pinned<Buf>> }
  | { readonly kind: ValueKind.Parsed; readonly value: u32 }
  | { readonly kind: ValueKind.Rule; readonly value: Gc<Ref<Tree>> };

/** `node.params` */
export const enum ParamsKind {
  None,
  Text,
  Media,
  Value,
  /** `media-unknown` and `selector-unknown`, which are printed the same way here. */
  Unknown,
}
export type Params =
  | { readonly kind: ParamsKind.None }
  | { readonly kind: ParamsKind.Text; readonly value: Cow<Bytes, Pinned<Buf>> }
  | { readonly kind: ParamsKind.Media; readonly value: MediaNode }
  | { readonly kind: ParamsKind.Value; readonly value: u32 }
  | { readonly kind: ParamsKind.Unknown; readonly value: Cow<Bytes, Pinned<Buf>> };

/** One node's selectors and values. Converting the next node overwrites them. */
export class Parsed implements Value {
  constructor(
    readonly selectors: Inline<Pinned<Selectors>>,
    readonly values: Inline<Pinned<Values>>,
  ) {}

  static default(): Parsed {
    "use inline";
    return new Parsed(Selectors.default(), Values.default());
  }
}

/** A node, without its block's contents. */
export class CssNode implements Value {
  constructor(
    readonly kind: Kind,
    /** `locStart(node)` and `locEnd(node)` */
    public start: usize,
    public end: usize,
    /** True if it has `nodes`. */
    readonly hasBlock: boolean,
    /** `raws.before`, `raws.between`, `raws.after`, `raws.afterName` */
    readonly before: Bytes,
    public between: Cow<Bytes, Pinned<Buf>>,
    readonly after: Bytes,
    public afterName: Bytes,
    /** `raws.semicolon` */
    readonly semicolon: boolean,
    public selector: u32 | null,
    /** `raws.selector` */
    public rawSelector: Cow<Bytes, Pinned<Buf>>,
    public isScssNestedProperty: boolean,
    /** `isNested`: an SCSS declaration with a block. */
    readonly isNested: boolean,
    public prop: Cow<Bytes, Pinned<Buf>>,
    public value: ParseValue,
    readonly important: boolean,
    readonly rawImportant: Bytes | null,
    public scssDefault: boolean,
    public rawScssDefault: Bytes | null,
    public scssGlobal: boolean,
    public rawScssGlobal: Bytes | null,
    public name: Bytes,
    public params: Params,
    /** `raws.params` */
    public rawParams: Cow<Bytes, Pinned<Buf>>,
    public customSelector: Cow<Bytes, Pinned<Buf>> | null,
    /**
     * A trailing `//` comment split off the end of the params or the value. It's printed after the `;`, or before the
     * `{`, which then moves to the next line.
     */
    public lineComment: Bytes,
    /** Flags that `postcss-less` and Prettier set on a Less node. */
    public extend: boolean,
    readonly mixin: boolean,
    readonly function_: boolean,
    public variable: boolean,
  ) {}
}

/** Result of `Context.splitLineComment`. */
class BeforeLineComment implements Value {
  constructor(
    readonly head: Bytes,
    readonly comment: Bytes,
  ) {}
}

export class Context implements Value {
  constructor(
    /** The text that's parsed. */
    readonly text: Bytes,
    /** `options.originalText` */
    readonly originalText: Bytes,
    /** True if `text` and `originalText` are the same. */
    readonly isOriginalText: boolean,
    /** `Tree.extra` */
    readonly extra: Bytes,
    readonly syntax: Parser,
    readonly isOxfmt: boolean,
    /** Why a node couldn't be converted. */
    public rejection: SyntaxError,
    readonly stack: Inline<Pinned<Stack>>,
    /**
     * Caches whether a custom property set's contents [can be converted](Context::can_be_converted), keyed by the
     * set's start offset. Otherwise a set nested in `n` others would be converted once for each of them.
     */
    readonly convertibleSets: Inline<Pinned<HashMap<u32, boolean, typeof OfU32>>>,
  ) {}

  moved(): Context {
    return new Context(
      this.text,
      this.originalText,
      this.isOriginalText,
      this.extra,
      this.syntax,
      this.isOxfmt,
      this.rejection,
      this.stack.moved(),
      this.convertibleSets.moved(),
    );
  }

  of(this: Pinned<Context>, range: Range): Bytes {
    return textOfRange(range, this.text, this.extra);
  }

  /**
   * Returns the text of `range` as it is in the original file, trimmed. The copy of a Less file that gets parsed
   * has a space instead of every `*`, `"` and `'` between a `//` and the end of its line, whether or not the `//`
   * starts a comment. `range` excludes those spaces at either end of a value, so it's widened over them first.
   */
  originalTextOf(this: Pinned<Context>, range: Range): Bytes {
    const before = range.start <= this.text.length ? cut(this.text, 0, range.start) : NOTHING;
    let count = 0;
    for (let i = before.length - 1; i >= 0; i--) {
      if (before[i] !== ch(" ")) break;
      count++;
    }
    return this.originalTextFrom(Range.new((range.start - (count >>> 0)) >>> 0, range.end));
  }

  /**
   * Like `originalTextOf`, but only widens the end of `range`. Use it when `range` already starts
   * at the right byte, like a `//` comment's range.
   */
  originalTextFrom(this: Pinned<Context>, range: Range): Bytes {
    const textAfter = range.end <= this.text.length ? cut(this.text, range.end) : null;
    if (!(textAfter !== null && !this.isOriginalText)) return trimJsWhitespace(this.of(range));
    let count = 0;
    for (const item of textAfter) {
      if (item !== ch(" ")) break;
      count++;
    }
    const to = range.end + count;
    const original = range.start <= to && to <= this.originalText.length ? cut(this.originalText, range.start, to) : null;
    return trimJsWhitespace(original ?? NOTHING);
  }

  concat(this: Pinned<Context>, ranges: Lasting<Range[]>): Cow<Bytes, Pinned<Buf>> {
    let all = Range.default();
    for (let index = 0; index < ranges.length; index++) {
      const range = ranges[index];
      if (all.isEmpty()) {
        all = range;
      } else if (!range.isEmpty()) {
        if (all.end === range.start) {
          all = all.withEnd(range.end);
        } else {
          const text = pinned(Buf.of(this.of(all)));
          for (let i = index; i < ranges.length; i++) {
            const range = ranges[i];
            text.add(this.of(range));
          }
          return { kind: CowKind.Owned, value: text };
        }
      }
    }
    return { kind: CowKind.Borrowed, value: this.of(all) };
  }

  /**
   * Splits `text` at the `//` comment it ends with. Returns the text before the comment, and the comment as it is
   * in the original file. `start` is the offset of `text` in the file. `textAfter` is everything between `text` and
   * the `{` or the `;`. Returns `null` unless `textAfter` has a line break.
   */
  splitLineComment(this: Pinned<Context>, text: Bytes, start: u32, textAfter: Bytes): BeforeLineComment | null {
    if (this.syntax === Parser.Css || !contains(text, letters("//")) || indexOfAny(textAfter, letters("\n\r")) === null) return null;
    const at = lineCommentAtEnd(text);
    if (at === null) return null;
    const comment = this.originalTextFrom(Range.new((start + (at >>> 0)) >>> 0, (start + (text.length >>> 0)) >>> 0));
    const head = cut(text, 0, at);
    return startsWithText(comment, "//") ? new BeforeLineComment(head, comment) : null;
  }

  /**
   * True if `value`, a custom property's value, has a `//` comment that would swallow a `;` printed after it. CSS
   * doesn't have `//` comments. Less only recognizes one after whitespace. `postcss-scss` treats every `//` as one.
   */
  hasLineComment(this: Pinned<Context>, value: Bytes): boolean {
    let at: usize = 0;
    while (this.syntax !== Parser.Css) {
      const start = nextLineComment(value, at);
      if (start === null) break;
      if ((this.syntax as Parser) === Parser.Scss || !(start > 0 && !isAsciiBlank(value[start - 1]))) return true;
      at = start + 2;
    }
    return false;
  }

  /** The Less-only part of `parseNestedCSS` for an at-rule. Returns true if the node needs no further conversion. */
  convertLessAtRule(this: Pinned<Context>, raw: Pinned<Node>, node: Pinned<CssNode>, parsed: Pinned<Parsed>): boolean | ThrownRejected {
    // `node.params`
    const clean = raw.cleanParams;
    const cleanParams: Cow<Bytes, Pinned<Buf>> = clean !== null
      ? { kind: CowKind.Owned, value: pinned(Buf.of(clean)) }
      : { kind: CowKind.Borrowed, value: this.of(raw.params) };
    // `postcss-less` marks it as a variable, and `node.value` is a string.
    if (raw.variable) {
      // Prettier parses `node.params`, where `postcss` has already stripped most comments. It then reads the text
      // of the remaining comments at offsets that assume nothing was stripped: `@a: b /* c */ d/* e */f` becomes
      // `@a: b d  c */ d f`.
      let cow: Cow<Bytes, Pinned<Buf>>;
      if (raw.valueSkips === 0) {
        const colonAndWhitespaceLen = afterNamePrefixLen(node.afterName) >>> 0;
        cow = this.concat([Range.new((raw.afterName.start + colonAndWhitespaceLen) >>> 0, raw.afterName.end), raw.params]);
      } else {
        const skips = raw.valueSkips;
        if (cleanParams.kind === CowKind.Borrowed) {
          const text = cleanParams.value;
          cow = { kind: CowKind.Borrowed, value: skips <= text.length ? cut(text, skips) : NOTHING };
        } else {
          const text = cleanParams.value;
          cow = { kind: CowKind.Owned, value: pinned(Buf.of(skips <= text.length ? cut(text.room, skips, text.length) : NOTHING)) };
        }
      }
      let value = cow;
      if (trimJsWhitespace(cowDeref_U8s(value)).length !== 0) {
        const all: Lasting<Bytes[]> = [letters("!default"), letters("!global")];
        for (const directive of all) {
          const at = findDirective(cowDeref_U8s(value), directive);
          if (at !== null) {
            const x = value;
            if (x.kind === CowKind.Borrowed) {
              let value2 = x.value;
              value2 = cut(value2, 0, at);
              value = { kind: CowKind.Borrowed, value: value2 } as Cow<Bytes, Pinned<Buf>>;
            } else {
              x.value.truncate(at);
            }
          }
        }
        const rootOffset = valueRootOffset(node);
        const { selectors, values } = parsed;
        let result: ParseValue;
        try {
          result = { kind: ValueKind.Parsed, value: values.parse(cowDeref_U8s(value), this.syntax, rootOffset, selectors, this.stack) };
        } catch (e) {
          if (!(e instanceof ThrownValueParserParseError)) throw e;
          rejectionNote(new ToRejectionOfContext(this), Message.UnreadableAtRule, raw.start);
          return new ThrownRejected(true);
        }
        node.value = result as ParseValue;
      }
    }
    if (raw.mixin) {
      // Prettier turns `.a() // b⏎;` into `.a() // b;`.
      let params = cowDeref_U8s(node.rawParams);
      const rawParams = node.rawParams;
      if (rawParams.kind === CowKind.Borrowed) {
        const text = rawParams.value;
        const splitLineComment = this.splitLineComment(text, valueRootOffset(node), this.of(raw.between));
        if (splitLineComment !== null) {
          const head = splitLineComment.head;
          const comment = splitLineComment.comment;
          params = trimJsWhitespaceEnd(head);
          node.lineComment = comment;
        }
      }
      // `raws.identifier + name + raws.afterName + raws.params`
      const source = pinned(concat(this.of(raw.identifier), node.name, node.afterName, params));
      node.selector = parsed.selectors.parse(source.bytes(), this.stack);
      return true;
    }
    if (raw.function_) {
      node.params = { kind: ParamsKind.Text, value: cleanParams } as Params;
      return true;
    }
    // `@color:blue;`
    const colon = indexOfCharUsize(node.name, ch(":"));
    if (colon !== null) {
      node.variable = true;
      const rest = cut(node.name, colon + 1);
      node.name = cut(node.name, 0, colon);
      // Prettier joins `rest` and the params without `raws.afterName`, so `@a:1px solid` becomes `@a: 1pxsolid`.
      // To compute the value's offset in the file it also counts `raws.afterName` instead of the colon. Comment
      // text is read from that offset, so `@a:b(c)/* d */e` becomes `@a: b(c) )/* d * e`.
      const afterColon = (((raw.name.start + (colon >>> 0)) >>> 0) + 1) >>> 0;
      const value: Bytes = cowDeref_U8s(cleanParams).length === 0 ? rest : this.of(Range.new(afterColon, raw.params.end));
      const text: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value };
      const { selectors, values } = parsed;
      let result: ParseValue;
      try {
        result = { kind: ValueKind.Parsed, value: values.parse(cowDeref_U8s(text), this.syntax, afterColon, selectors, this.stack) };
      } catch (e) {
        if (!(e instanceof ThrownValueParserParseError)) throw e;
        rejectionNote(new ToRejectionOfContext(this), Message.UnreadableAtRule, raw.start);
        return new ThrownRejected(true);
      }
      node.value = result as ParseValue;
    }
    // `@color :blue;`
    const name = node.name;
    if (!(isText(name, "page") || isText(name, "nest") || isText(name, "keyframes")) && startsWithText(cowDeref_U8s(cleanParams), ":")) {
      node.variable = true;
      const isEmpty = raw.afterName.isEmpty();
      node.afterName = isEmpty
        ? this.of(Range.new(raw.params.start, (raw.params.start + 1) >>> 0))
        : this.of(Range.new(raw.afterName.start, (raw.afterName.end + 1) >>> 0));
      if (cowDeref_U8s(cleanParams).length > 1) {
        const value = this.of(Range.new((raw.params.start + 1) >>> 0, raw.params.end));
        const text: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value };
        const rootOffset = (raw.params.start + 1) >>> 0;
        const { selectors, values } = parsed;
        let result: ParseValue;
        try {
          result = { kind: ValueKind.Parsed, value: values.parse(cowDeref_U8s(text), this.syntax, rootOffset, selectors, this.stack) };
        } catch (e) {
          if (!(e instanceof ThrownValueParserParseError)) throw e;
          rejectionNote(new ToRejectionOfContext(this), Message.UnreadableAtRule, raw.start);
          return new ThrownRejected(true);
        }
        node.value = result as ParseValue;
      }
    }
    return node.variable;
  }

  /** True if `id` and all its descendants can be converted. */
  canBeConverted(this: Pinned<Context>, tree: Tree, id: u32, parsed: Pinned<Parsed>): boolean {
    if (!(this.stack.hasRoom() && !(this.convert(tree, id, parsed) instanceof ThrownRejected))) return false;
    const iterator: Pinned<Successors<u32>> = new Successors<u32>(
      tree.nodes.room[id].firstChild,
      given => tree.nodes.room[given].nextSibling,
    );
    let found: boolean = true;
    for (let child: u32 | null = iterator.iteratorNext(); child !== null; child = iterator.iteratorNext()) {
      if (child === 0) break;
      if (!this.canBeConverted(tree, child, parsed)) {
        found = false;
        break;
      }
    }
    return found;
  }

  /**
   * True if `only` can be converted. It's the only rule in `tree`, which has the contents of the custom property set
   * that starts at `start`.
   */
  isConvertibleSet(this: Pinned<Context>, start: u32, tree: Tree, only: u32, parsed: Pinned<Parsed>): boolean {
    const known = this.convertibleSets.lookUp(start);
    if (known !== undefined) {
      return known;
    }
    const canBeConverted = this.canBeConverted(tree, only, parsed);
    this.convertibleSets.insert(start, canBeConverted);
    return canBeConverted;
  }

  /** `locEnd(node)` */
  endOf(this: Pinned<Context>, tree: Tree, id: u32, parsed: Pinned<Parsed>): usize {
    const raw = tree.nodes.room[id];
    const end = raw.end;
    if (end !== null && !raw.inline) return Math.min(end, this.originalText.length);
    if (!this.stack.hasRoom()) return 0;
    const result = this.convert(tree, id, parsed);
    return !(result instanceof ThrownRejected) ? result.end : 0;
  }

  /** Returns the at-rule's name as Prettier sees it. */
  nameOfAtRule(this: Pinned<Context>, raw: Pinned<Node>): Bytes {
    const name = this.of(raw.name);
    // `@color:blue;`
    const colon = indexOfCharUsize(name, ch(":"));
    if (colon !== null && this.syntax === Parser.Less && !raw.mixin && !raw.function_) return cut(name, 0, colon);
    return name;
  }

  /** `parseNestedCSS`, plus `calculateLoc` for the node. Overwrites `parsed`. */
  convert(this: Pinned<Context>, tree: Tree, id: u32, parsed: Pinned<Parsed>): Pinned<CssNode> | ThrownRejected {
    parsed.selectors.clear();
    parsed.values.clear();
    const raw = tree.nodes.room[id];
    const rawImportant = raw.rawImportant;
    const node = pinned(
      new CssNode(
        raw.kind,
        raw.start,
        /* end */ 0,
        raw.hasBlock,
        this.of(raw.before),
        { kind: CowKind.Borrowed, value: this.of(raw.between) },
        this.of(raw.after),
        this.of(raw.afterName),
        raw.semicolon,
        /* selector */ null,
        /* rawSelector */ { kind: CowKind.Borrowed, value: NOTHING },
        /* isScssNestedProperty */ false,
        raw.isNested,
        { kind: CowKind.Borrowed, value: this.of(raw.prop) },
        { kind: ValueKind.None },
        raw.important,
        rawImportant !== null ? this.of(rawImportant) : null,
        /* scssDefault */ false,
        /* rawScssDefault */ null,
        /* scssGlobal */ false,
        /* rawScssGlobal */ null,
        this.of(raw.name),
        { kind: ParamsKind.None },
        /* rawParams */ { kind: CowKind.Borrowed, value: NOTHING },
        /* customSelector */ null,
        /* lineComment */ NOTHING,
        raw.extend,
        raw.mixin,
        raw.function_,
        raw.variable,
      ),
    );
    switch (raw.kind) {
      case Kind.Root:
      case Kind.Comment:
        break;
      case Kind.Rule: {
        node.rawSelector =
          trimJsWhitespace(cowDeref_U8s(node.between)).length === 0
            ? { kind: CowKind.Borrowed, value: this.of(raw.selector) }
            : this.concat([raw.selector, raw.between]);
        if (this.isOxfmt && this.syntax === Parser.Scss && contains(cowDeref_U8s(node.rawSelector), letters("#{"))) {
          node.rawSelector = { kind: CowKind.Owned, value: trimInterpolationWhitespace(cowDeref_U8s(node.rawSelector)) } as Cow<
            Bytes,
            Pinned<Buf>
          >;
        }
        // Prettier can't print a selector that's still a string.
        if (
          trimJsWhitespace(cowDeref_U8s(node.rawSelector)).length === 0 ||
          (startsWithText(cowDeref_U8s(node.rawSelector), "@") && endsWithText(cowDeref_U8s(node.rawSelector), ":"))
        ) {
          rejectionNote(new ToRejectionOfContext(this), Message.RuleWithoutSelector, raw.start);
          return new ThrownRejected(true);
        }
        const clean = raw.cleanSelector ?? this.of(raw.selector);
        node.isScssNestedProperty = this.syntax === Parser.Scss && isScssNestedProperty(clean);
        node.selector = parsed.selectors.parse(cowDeref_U8s(node.rawSelector), this.stack);
        break;
      }
      case Kind.Decl: {
        const result = this.convertDeclaration(raw, node, parsed);
        if (result instanceof ThrownRejected) return result;
        break;
      }
      default: {
        const result = this.convertAtRule(raw, node, parsed);
        if (result instanceof ThrownRejected) return result;
        break;
      }
    }
    // `calculateLocEnd`
    const textLen = this.originalText.length;
    node.start = Math.min(node.start, textLen);
    const end = raw.end;
    let x: usize;
    if (raw.inline) {
      // `skipEverythingButNewLine`
      const rest = cut(this.originalText, node.start);
      x = node.start + (indexOfAny(rest, letters("\n\r")) ?? rest.length);
    } else if (end !== null) {
      x = end;
    } else {
      // `endOf` overwrites `parsed`. That's fine for the root, which prints nothing from it. Other nodes pass a
      // scratch one.
      const kind = raw.kind;
      if (kind === Kind.AtRule && raw.lastChild === 0) {
        x = node.start + 1 + node.name.length + node.afterName.length + cowDeref_U8s(node.rawParams).length;
      } else if (raw.lastChild === 0) {
        x = textLen;
      } else if (kind === Kind.Root) {
        const last = raw.lastChild;
        x = this.endOf(tree, last, parsed);
      } else {
        const last = raw.lastChild;
        x = this.endOf(tree, last, pinned(Parsed.default()));
      }
    }
    node.end = Math.min(x, textLen);
    return node;
  }

  convertDeclaration(this: Pinned<Context>, raw: Pinned<Node>, node: Pinned<CssNode>, parsed: Pinned<Parsed>): true | ThrownRejected {
    const value = this.of(raw.value);
    // `getValueRootOffset`
    const rootOffset = (((raw.start + (cowDeref_U8s(node.prop).length >>> 0)) >>> 0) + (cowDeref_U8s(node.between).length >>> 0)) >>> 0;
    const isCustomProperty = startsWithText(cowDeref_U8s(node.prop), "--");
    // A custom property set looks like a declaration.
    if (isCustomProperty) {
      const rest = stripPrefix(value, "{");
      if (rest !== null) {
        // `--a: {"b":1}` is JSON for a script. Prettier parses it as a set anyway and adds a `;` before the `}`.
        const all = trimJsWhitespaceStart(rest);
        if (all.length > 0 && (all[0] === 34 || all[0] === 39)) {
          node.value = { kind: ValueKind.Text, value: { kind: CowKind.Borrowed, value: this.originalTextOf(raw.value) } } as ParseValue;
          return true;
        }
        let rules: Gc<Ref<Tree>> | null = null;
        // Text in `tree.extra` wouldn't live long enough.
        if (endsWithText(trimJsWhitespaceEnd(raw.cleanValue ?? value), "}")) {
          const end = raw.end;
          if (end !== null) {
            const tree = parseCustomPropertySet(end <= this.text.length ? cut(this.text, 0, end) : this.text, this.syntax, raw.start);
            if (!(tree instanceof ThrownSyntaxErrorSyntaxError)) {
              const only = tree.nodes.room[0].firstChild;
              if (
                only !== 0 &&
                only === tree.nodes.room[0].lastChild &&
                tree.nodes.room[only].kind === Kind.Rule &&
                tree.extra.length === 0 &&
                this.isConvertibleSet(raw.start, tree, only, parsed)
              )
                rules = boxed(tree);
            }
          }
        }
        parsed.values.clear();
        let value2: ParseValue;
        if (rules !== null) {
          value2 = { kind: ValueKind.Rule, value: rules };
        } else {
          if (rules === null && raw.cleanValue === null) {
            // Prettier reads `raws.value.raw`, which only exists if the value has comments.
            rejectionNote(new ToRejectionOfContext(this), Message.UnreadableValue, rootOffset);
            return new ThrownRejected(true);
          }
          value2 = { kind: ValueKind.Parsed, value: parsed.values.unknown(value, rootOffset) };
        }
        node.value = value2 as ParseValue;
        return true;
      }
    }
    let text = value;
    if (trimJsWhitespace(text).length === 0) {
      const clean = raw.cleanValue;
      node.value = {
        kind: ValueKind.Text,
        value: clean !== null ? { kind: CowKind.Owned, value: pinned(Buf.of(clean)) } : { kind: CowKind.Borrowed, value: text },
      } as ParseValue;
    } else {
      // Prettier reads `b//` in `a: b// c⏎;` as a word and prints `a: b// c;`.
      const trimmed = trimJsWhitespaceEnd(text);
      if (!raw.hasBlock && !isCustomProperty) {
        const splitLineComment = this.splitLineComment(trimmed, rootOffset, cut(text, trimmed.length));
        if (splitLineComment !== null) {
          const head = splitLineComment.head;
          const comment = splitLineComment.comment;
          if (head.length > 0 && !isAsciiBlank(head[head.length - 1])) {
            text = head;
            node.lineComment = comment;
          }
        }
      }
      const hasBang = containsChar(text, ch("!"));
      if (hasBang) {
        const at = findDirective(text, letters("!default"));
        if (at !== null) {
          node.scssDefault = true;
          node.rawScssDefault = !isText(trimJsWhitespace(cut(text, at)), "!default") ? cut(text, at) : null;
          text = cut(text, 0, at);
        }
      }
      if (hasBang) {
        const at = findDirective(text, letters("!global"));
        if (at !== null) {
          node.scssGlobal = true;
          node.rawScssGlobal = !isText(trimJsWhitespace(cut(text, at)), "!global") ? cut(text, at) : null;
          text = cut(text, 0, at);
        }
      }
      if (startsWithText(text, "progid:")) {
        // Keep the string from `postcss`.
        const clean = raw.cleanValue;
        node.value = {
          kind: ValueKind.Text,
          value:
            clean !== null ? { kind: CowKind.Owned, value: pinned(Buf.of(clean)) } : { kind: CowKind.Borrowed, value: this.of(raw.value) },
        } as ParseValue;
        return true;
      }
      let root: u32;
      try {
        root = parsed.values.parse(text, this.syntax, rootOffset, parsed.selectors, this.stack);
      } catch (e) {
        if (!(e instanceof ThrownValueParserParseError)) throw e;
        rejectionNote(new ToRejectionOfContext(this), Message.UnreadableValue, rootOffset);
        return new ThrownRejected(true);
      }
      // Prettier treats every `//` as the start of a comment: `--a: https://b` becomes `--a: https: ; //b`.
      const isVerbatim =
        isCustomProperty && contains(text, letters("//")) && nextLineComment(text, 0) !== null && !this.hasLineComment(text);
      const end = (raw.value.start + (text.length >>> 0)) >>> 0;
      node.value = isVerbatim
        ? { kind: ValueKind.Text, value: { kind: CowKind.Borrowed, value: this.originalTextOf(Range.new(raw.value.start, end)) } }
        : { kind: ValueKind.Parsed, value: root };
    }
    if (this.syntax === Parser.Less) {
      // `a +: b`, a merge: `/^\s*\+\s*:/`
      const spaces = leadingWhiteSpaceLen(cowDeref_U8s(node.between));
      const rest = stripPrefix(cut(cowDeref_U8s(node.between), spaces), "+");
      if (rest !== null && startsWithText(trimJsWhitespaceStart(rest), ":")) {
        const prop = node.prop;
        if (prop.kind === CowKind.Borrowed) {
          node.prop = { kind: CowKind.Owned, value: pinned(Buf.of(prop.value)) } as Cow<Bytes, Pinned<Buf>>;
        }
        const x = node.prop;
        if (x.kind === CowKind.Borrowed) unreachable();
        x.value.push(ch("+"));
        const between = node.between;
        if (between.kind === CowKind.Borrowed) {
          node.between = { kind: CowKind.Owned, value: pinned(Buf.of(between.value)) } as Cow<Bytes, Pinned<Buf>>;
        }
        const nodeX = node.between;
        if (nodeX.kind === CowKind.Borrowed) unreachable();
        nodeX.value.remove(spaces);
      }
      // `&:extend(.a)`
      if (startsWithText(text, "extend(")) {
        node.extend = node.extend || isText(cowDeref_U8s(node.between), ":");
        if (node.extend) {
          node.value = { kind: ValueKind.None } as ParseValue;
          const to = text.length - 1;
          const selector: Bytes = 7 <= to && to <= text.length ? cut(text, 7, to) : NOTHING;
          node.selector = parsed.selectors.parse(selector, this.stack);
        }
      }
    }
    return true;
  }

  convertAtRule(this: Pinned<Context>, raw: Pinned<Node>, node: Pinned<CssNode>, parsed: Pinned<Parsed>): true | ThrownRejected {
    const params = trim(
      this.concat([
        trimJsWhitespace(this.of(raw.afterName)).length !== 0 ? raw.afterName : Range.default(),
        raw.params,
        trimJsWhitespace(this.of(raw.between)).length !== 0 ? raw.between : Range.default(),
      ]),
    );
    const cow: Cow<Bytes, Pinned<Buf>> = params.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: params.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(params.value.bytes())) };
    node.rawParams = cow;
    if (this.syntax === Parser.Less) {
      const result = this.convertLessAtRule(raw, node, parsed);
      if (result instanceof ThrownRejected) return result;
      if (result) return true;
    }
    const name = node.name;
    // Offset of `params` in the file. Prettier computes it from the name. If the params are only comments, they're
    // in `raws.between` and Prettier doesn't count the whitespace before them: `@else /* a */ {` becomes
    // `@else  /* a * {`.
    const rootOffset =
      raw.params.isEmpty() && raw.afterName.isEmpty()
        ? (raw.between.start + (leadingWhiteSpaceLen(this.of(raw.between)) >>> 0)) >>> 0
        : valueRootOffset(node);
    const { selectors, values } = parsed;
    if (this.syntax === Parser.Css && isText(name, "custom-selector")) {
      // `node.params.match(/:--\S+\s+/)[0].trim()`
      const rawClean = raw.cleanParams;
      const clean: Cow<Bytes, Pinned<Buf>> = rawClean !== null
        ? { kind: CowKind.Owned, value: pinned(Buf.of(rawClean)) }
        : { kind: CowKind.Borrowed, value: this.of(raw.params) };
      const start: usize | null = indexOfFrom(cowDeref_U8s(clean), letters(":--"), 0);
      if (start === null) {
        rejectionNote(new ToRejectionOfContext(this), Message.UnreadableAtRule, raw.start);
        return new ThrownRejected(true);
      }
      const all = cowDeref_U8s(clean);
      const nameLen: usize | null = positionFrom(start, all.length, i => startsWithWhiteSpace(oneByte(all[i])));
      if (nameLen === null) {
        rejectionNote(new ToRejectionOfContext(this), Message.UnreadableAtRule, raw.start);
        return new ThrownRejected(true);
      }
      if (nameLen <= 3) {
        rejectionNote(new ToRejectionOfContext(this), Message.UnreadableAtRule, raw.start);
        return new ThrownRejected(true);
      }
      node.customSelector = slice(clean, start, start + nameLen);
      node.selector = selectors.parse(cowDeref_U8s(trim(slice(clean, nameLen, cowDeref_U8s(clean).length))), this.stack);
      return true;
    }
    // When the `{` or the `;` is on the line after the comment, Prettier prints `@media (a) // b {`,
    // `@if $a// b {`, `@else  { // ` and `@extend .a // b;`. It gets two cases right: a comment it finds while
    // parsing a value, which needs whitespace before it, and a comment before the `{` of an at-rule whose params it
    // doesn't parse.
    let params2 = params;
    const cow2 = params2;
    if (cow2.kind === CowKind.Borrowed) {
      const text = cow2.value;
      const splitLineComment = this.splitLineComment(text, rootOffset, this.of(raw.between));
      if (splitLineComment !== null) {
        const head = splitLineComment.head;
        const comment = splitLineComment.comment;
        const buffer = pinned(mappedBytes(name, lower));
        if (
          isText(buffer.bytes(), "media") ||
          isText(buffer.bytes(), "custom-media") ||
          (isText(buffer.bytes(), "import") || isText(buffer.bytes(), "use") || isText(buffer.bytes(), "forward")
            ? !(head.length > 0 && isAsciiBlank(head[head.length - 1]))
            : parsesParamsAsValue(name)
              ? !(head.length > 0 && isAsciiBlank(head[head.length - 1]))
              : !raw.hasBlock)
        ) {
          params2 = { kind: CowKind.Borrowed, value: trimJsWhitespaceEnd(head) } as Cow<Bytes, Pinned<Buf>>;
          node.lineComment = comment;
        }
      }
    }
    if (cowDeref_U8s(params2).length === 0) return true;
    if (isText(name, "warn") || isText(name, "error")) {
      // oxfmt formats their message like any other expression.
      let parsed: u32 | ThrownRejected | null;
      if (this.isOxfmt) {
        let e: ThrownRejected;
        tried: {
          failed: {
            const text = cowDeref_U8s(params2);
            try {
              parsed = values.parse(text, this.syntax, rootOffset, selectors, this.stack);
            } catch (e2) {
              if (!(e2 instanceof ThrownValueParserParseError)) throw e2;
              rejectionNote(new ToRejectionOfContext(this), Message.UnreadableAtRule, raw.start);
              e = new ThrownRejected(true);
              break failed;
            }
            break tried;
          }
          parsed = e;
        }
      } else {
        parsed = null;
      }
      if (parsed !== null && !(parsed instanceof ThrownRejected)) {
        node.value = { kind: ValueKind.Parsed, value: parsed } as ParseValue;
      } else {
        const cow2: Cow<Bytes, Pinned<Buf>> = params2.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: params2.value }
          : { kind: CowKind.Owned, value: pinned(Buf.of(params2.value.bytes())) };
        node.params = { kind: ParamsKind.Unknown, value: cow2 } as Params;
      }
    } else if (isText(name, "extend") || isText(name, "nest")) {
      node.selector = selectors.parse(cowDeref_U8s(params2), this.stack);
    } else if (isText(name, "at-root")) {
      // `/^\(\s*(?:without|with)\s*:.+\)$/s`
      const rest = stripPrefix(cowDeref_U8s(params2), "(");
      const inner = rest !== null ? stripSuffix(rest, ")") : null;
      let isQuery: boolean;
      if (inner !== null) {
        const inner2 = trimJsWhitespaceStart(inner);
        const rest = stripPrefix(inner2, "without") ?? stripPrefix(inner2, "with");
        const bytes = rest !== null ? stripPrefix(trimJsWhitespaceStart(rest), ":") : null;
        isQuery = bytes !== null && bytes.length !== 0;
      } else {
        isQuery = false;
      }
      if (isQuery) {
        const text = cowDeref_U8s(params2);
        let result: u32;
        try {
          result = values.parse(text, this.syntax, rootOffset, selectors, this.stack);
        } catch (e) {
          if (!(e instanceof ThrownValueParserParseError)) throw e;
          rejectionNote(new ToRejectionOfContext(this), Message.UnreadableAtRule, raw.start);
          return new ThrownRejected(true);
        }
        node.params = { kind: ParamsKind.Value, value: result } as Params;
      } else {
        node.selector = selectors.parse(cowDeref_U8s(params2), this.stack);
      }
    } else {
      const buffer = pinned(mappedBytes(name, lower));
      if (isText(buffer.bytes(), "import") || isText(buffer.bytes(), "use") || isText(buffer.bytes(), "forward")) {
        const text = cowDeref_U8s(params2);
        let result: u32;
        try {
          result = values.parse(text, this.syntax, rootOffset, selectors, this.stack);
        } catch (e) {
          if (!(e instanceof ThrownValueParserParseError)) throw e;
          rejectionNote(new ToRejectionOfContext(this), Message.UnreadableAtRule, raw.start);
          return new ThrownRejected(true);
        }
        node.params = { kind: ParamsKind.Value, value: result } as Params;
      } else if (parsesParamsAsValue(name)) {
        const cow2: Cow<Bytes, Pinned<Buf>> = params2.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: params2.value }
          : { kind: CowKind.Owned, value: pinned(Buf.of(params2.value.bytes())) };
        let text: Cow<Bytes, Pinned<Buf>> = cow2;
        const moved = moveSpaceAfterDots(cowDeref_U8s(text));
        if (moved !== null) text = { kind: CowKind.Owned, value: moved } as Cow<Bytes, Pinned<Buf>>;
        const moved2 = moveSpaceAfterParenthesis(cowDeref_U8s(text));
        if (moved2 !== null) text = { kind: CowKind.Owned, value: moved2 } as Cow<Bytes, Pinned<Buf>>;
        const text2 = cowDeref_U8s(text);
        let result: u32;
        try {
          result = values.parse(text2, this.syntax, rootOffset, selectors, this.stack);
        } catch (e) {
          if (!(e instanceof ThrownValueParserParseError)) throw e;
          rejectionNote(new ToRejectionOfContext(this), Message.UnreadableAtRule, raw.start);
          return new ThrownRejected(true);
        }
        node.value = { kind: ValueKind.Parsed, value: result } as ParseValue;
      } else {
        const buffer = pinned(mappedBytes(name, lower));
        if (isText(buffer.bytes(), "media") || isText(buffer.bytes(), "custom-media")) {
          let params: Params;
          if (contains(cowDeref_U8s(params2), letters("#{"))) {
            // Prettier's result for this case is discarded, so the string from `postcss` stays.
            const clean = raw.cleanParams;
            params = {
              kind: ParamsKind.Text,
              value:
                clean !== null
                  ? { kind: CowKind.Owned, value: pinned(Buf.of(clean)) }
                  : { kind: CowKind.Borrowed, value: this.of(raw.params) },
            };
          } else if (
            this.syntax !== Parser.Css &&
            contains(cowDeref_U8s(params2), letters("//")) &&
            nextLineComment(cowDeref_U8s(params2), 0) !== null
          ) {
            // Prettier joins a query onto one line: `@media a // b⏎ and (c)` becomes `@media a // b and (c)`. Keep
            // the original text instead.
            const to = rootOffset + cowDeref_U8s(params2).length;
            let cow: Cow<Bytes, Pinned<Buf>>;
            if (rootOffset <= to && to <= this.originalText.length) {
              const text = cut(this.originalText, rootOffset, to);
              cow = { kind: CowKind.Borrowed, value: text };
            } else {
              const cow3: Cow<Bytes, Pinned<Buf>> = params2.kind === CowKind.Borrowed
                ? { kind: CowKind.Borrowed, value: params2.value }
                : { kind: CowKind.Owned, value: pinned(Buf.of(params2.value.bytes())) };
              cow = cow3;
            }
            params = { kind: ParamsKind.Text, value: cow };
          } else {
            const cow = params2;
            if (cow.kind === CowKind.Borrowed) {
              const text = cow.value;
              const result = caught(() => parse(text), ThrownMediaQueryParseError);
              if (!(result instanceof ThrownMediaQueryParseError)) {
                params = { kind: ParamsKind.Media, value: result };
              } else {
                const cow2: Cow<Bytes, Pinned<Buf>> = params2.kind === CowKind.Borrowed
                  ? { kind: CowKind.Borrowed, value: params2.value }
                  : { kind: CowKind.Owned, value: pinned(Buf.of(params2.value.bytes())) };
                params = { kind: ParamsKind.Unknown, value: cow2 };
              }
            } else {
              const cow2: Cow<Bytes, Pinned<Buf>> = params2.kind === CowKind.Borrowed
                ? { kind: CowKind.Borrowed, value: params2.value }
                : { kind: CowKind.Owned, value: pinned(Buf.of(params2.value.bytes())) };
              params = { kind: ParamsKind.Unknown, value: cow2 };
            }
          }
          node.params = params as Params;
        } else {
          const cow2: Cow<Bytes, Pinned<Buf>> = params2.kind === CowKind.Borrowed
            ? { kind: CowKind.Borrowed, value: params2.value }
            : { kind: CowKind.Owned, value: pinned(Buf.of(params2.value.bytes())) };
          node.params = { kind: ParamsKind.Text, value: cow2 } as Params;
        }
      }
    }
    return true;
  }
}

/** `text[start..end]`, or nothing if that's out of range. */
function slice(text: Cow<Bytes, Pinned<Buf>>, start: usize, end: usize): Cow<Bytes, Pinned<Buf>> {
  if (text.kind === CowKind.Borrowed) {
    const text2 = text.value;
    return { kind: CowKind.Borrowed, value: start <= end && end <= text2.length ? cut(text2, start, end) : NOTHING };
  }
  const text2 = text.value;
  return { kind: CowKind.Owned, value: pinned(Buf.of(start <= end && end <= text2.length ? cut(text2.room, start, end) : NOTHING)) };
}

/** `text.trim()` */
function trim(text: Cow<Bytes, Pinned<Buf>>): Cow<Bytes, Pinned<Buf>> {
  const start = cowDeref_U8s(text).length - trimJsWhitespaceStart(cowDeref_U8s(text)).length;
  return slice(text, start, start + trimJsWhitespace(cowDeref_U8s(text)).length);
}

/** Matches `/(\s*)(!default).*$/`, or the same with `!global`, and returns the match's start. */
function findDirective(value: Bytes, directive: Bytes): usize | null {
  let from: usize = 0;
  for (;;) {
    const at = indexOfFrom(value, directive, from);
    if (at === null) break;
    if (indexOfAny(cut(value, at), letters("\n\r")) === null && !contains(cut(value, at), letters("\xe2\x80\xa8")))
      return trimJsWhitespaceEnd(cut(value, 0, at)).length;
    from = at + 1;
  }
  return null;
}

/** Returns the length of the `/^\s*:?\s* /` match. */
function afterNamePrefixLen(afterName: Bytes): usize {
  const rest = trimJsWhitespaceStart(afterName);
  const rest2 = trimJsWhitespaceStart(stripPrefix(rest, ":") ?? rest);
  return afterName.length - rest2.length;
}

/** `params.replace(/^(?!if)([^"'\s(]+)(\s+)\(/, "$1($2")` */
function moveSpaceAfterParenthesis(params: Bytes): Pinned<Buf> | null {
  if (startsWithText(params, "if")) return null;
  const x = positionFrom(0, params.length, i => {
    const b = params[i];
    return b === 34 || b === 39 || b === 40 || startsWithWhiteSpace(oneByte(b));
  });
  if (!(x !== null && x > 0)) return null;
  const rest = cut(params, x);
  const spaces = leadingWhiteSpaceLen(rest);
  if (spaces === 0 || !(spaces < rest.length && rest[spaces] === ch("("))) return null;
  const out = pinned(new Buf(params.length));
  out.add(cut(params, 0, x));
  out.push(ch("("));
  out.add(cut(rest, 0, spaces));
  out.add(cut(rest, spaces + 1));
  return out;
}

/** `params.replace(/(\$\S+?)(\s+)?\.{3}/, "$1...$2")` */
function moveSpaceAfterDots(params: Bytes): Pinned<Buf> | null {
  let from: usize = 0;
  for (;;) {
    const dollar = indexOfCharPos(params, ch("$"), from);
    if (dollar === null) break;
    // `\S+?` is lazy and doesn't match whitespace.
    let at: usize = dollar + 1;
    for (;;) {
      if (!(at < params.length && !startsWithWhiteSpace(oneByte(params[at])))) break;
      at++;
      const spaces = leadingWhiteSpaceLen(cut(params, at));
      if (startsWithText(cut(params, at + spaces), "...")) {
        if (spaces === 0) return null;
        const out = pinned(new Buf(params.length));
        out.add(cut(params, 0, at));
        out.addShort(0x2e2e2en, 3);
        out.add(cut(params, at, at + spaces));
        out.add(cut(params, at + spaces + 3));
        return out;
      }
    }
    // A later `$` before the whitespace would scan the same bytes and fail too, so skip past them.
    from = at;
  }
  return null;
}

/** True for the at-rules whose params Prettier parses into `node.value`. */
function parsesParamsAsValue(name: Bytes): boolean {
  if (
    isText(name, "namespace") ||
    isText(name, "supports") ||
    isText(name, "if") ||
    isText(name, "else") ||
    isText(name, "for") ||
    isText(name, "each") ||
    isText(name, "while") ||
    isText(name, "debug") ||
    isText(name, "mixin") ||
    isText(name, "include") ||
    isText(name, "function") ||
    isText(name, "return") ||
    isText(name, "define-mixin") ||
    isText(name, "add-mixin")
  )
    return true;
  return false;
}

/** `getValueRootOffset` and `getAtRuleParamsRootOffset` for an at-rule. */
function valueRootOffset(node: Pinned<CssNode>): u32 {
  "use inline";
  return (node.start + 1 + node.name.length + afterNamePrefixLen(node.afterName)) >>> 0;
}

/** oxfmt prints `.a-#{ $b }` as `.a-#{$b}` in selectors as well as in values. Prettier leaves selectors alone. */
function trimInterpolationWhitespace(selector: Bytes): Buf {
  const result = pinned(new Buf(selector.length));
  // The number of open `{` in the interpolation, or 0 outside of one.
  let depth: u32 = 0;
  let quote: u8 = 0;
  let at: usize = 0;
  for (;;) {
    const at2 = at;
    if (at2 >= selector.length) break;
    const byte = selector[at2];
    at++;
    if (quote !== 0 || (depth === 0 && (byte === 34 || byte === 39))) {
      quote = quote === 0 ? byte : byte === quote ? 0 : quote;
      result.push(byte);
    } else {
      if (depth === 0 && byte === ch("#") && holdsFor(at, at2 => at2 < selector.length && selector[at2] === ch("{"))) {
        result.addShort(0x7b23n, 2);
        depth = 1;
        at += 1 + leadingWhiteSpaceLen(cut(selector, at + 1));
      } else if (depth > 0 && byte === ch("{")) {
        depth = (depth + 1) >>> 0;
        result.push(byte);
      } else if (depth > 0 && byte === ch("}")) {
        depth = (depth - 1) >>> 0;
        if (depth === 0) result.truncate(trimJsWhitespaceEnd(result.bytes()).length);
        result.push(byte);
      } else {
        result.push(byte);
      }
    }
  }
  return result.moved();
}

/** `isScssNestedPropertyNode`. `selector` is the selector as cleaned by `postcss`. */
function isScssNestedProperty(selector: Bytes): boolean {
  let cow: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: selector };
  // `.replace(/\/\*.*?\*\//, "")`
  let from: usize = 0;
  for (;;) {
    const start = indexOfFrom(cowDeref_U8s(cow), letters("/*"), from);
    if (start === null) break;
    const index = indexOfAny(cut(cowDeref_U8s(cow), start), letters("\n\r"));
    const lineEnd = index !== null ? start + index : cowDeref_U8s(cow).length;
    const end = indexOfFrom(cut(cowDeref_U8s(cow), 0, lineEnd), letters("*/"), start + 2);
    if (end !== null) {
      if (cow.kind === CowKind.Borrowed) cow = { kind: CowKind.Owned, value: pinned(Buf.of(cow.value)) } as Cow<Bytes, Pinned<Buf>>;
      if (cow.kind === CowKind.Borrowed) unreachable();
      cow.value.cut(start, end + 2);
      break;
    }
    from = start + 1;
  }
  // `.replace(/\/\/.*\n/, "")`
  let from2: usize = 0;
  for (;;) {
    const start = indexOfFrom(cowDeref_U8s(cow), letters("//"), from2);
    if (start === null) break;
    const at = indexOfAny(cut(cowDeref_U8s(cow), start), letters("\n\r"));
    if (at !== null && cowDeref_U8s(cow)[start + at] === 10) {
      if (cow.kind === CowKind.Borrowed) cow = { kind: CowKind.Owned, value: pinned(Buf.of(cow.value)) } as Cow<Bytes, Pinned<Buf>>;
      if (cow.kind === CowKind.Borrowed) unreachable();
      cow.value.cut(start, start + at + 1);
      break;
    }
    if (at !== null) from2 = start + at;
    else break;
  }
  return endsWithText(trimJsWhitespaceEnd(cowDeref_U8s(cow)), ":");
}
