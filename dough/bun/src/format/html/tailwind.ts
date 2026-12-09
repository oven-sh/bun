"use on demand";
"use among threads";
import { Buf, stripPrefix, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, cut, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { failsWith } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { indexOfAny } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { usizeCmp } from "../../common/answers.ts";
import { type Attribute, Kind } from "./ast.ts";
import { type Parser, ParserKind, withoutFrontMatter } from "./index.ts";
import { type Parse, withSortedClasses as htmlJsWithSortedClasses } from "./js.ts";
import { ThrownHtmlParseParseError, parse as htmlParseParse } from "./parse.ts";
import { Tree } from "./utilities.ts";
import type { Tailwind } from "../tailwind.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";

/** The plugin's `nameFromDynamicAttr` */
function nameOfBinding(name: Bytes, parser: Parser): Bytes | null {
  if (parser.kind === ParserKind.Vue) {
    return stripPrefix(name, ":") ?? stripPrefix(name, "v-bind:") ?? (startsWithText(name, "v-") ? name : null);
  }
  if (parser.kind === ParserKind.Angular) {
    const rest = stripPrefix(name, "[");
    if (rest === null) return null;
    return stripSuffix(rest, "]");
  }
  return null;
}

/** How the plugin treats an attribute's value. */
const enum TailwindValue {
  Classes,
  /** An expression with classes in its strings. */
  Expression,
  Other,
}

/**
 * Returns the name of the plain attribute that `option`, an entry of `attributes`, refers to. Returns `null` if it's a
 * directive.
 */
function plainName(option: Bytes, parser: Parser): Bytes | null {
  "use inline";
  const bound = nameOfBinding(option, parser);
  if (bound !== null) return !isSame(bound, option) ? bound : null;
  return option;
}

/** The plugin's `createMatcher`, applied to the attribute `name`. */
function valueOf(name: Bytes, parser: Parser, tailwind: Pinned<Tailwind>): TailwindValue {
  const options = tailwind.attributes.getNames();
  const bound = nameOfBinding(name, parser);
  if (
    bound === null &&
    (isText(name, "class") ||
      options.some(x => {
        const plainName2 = plainName(x.bytes(), parser);
        return plainName2 !== null && isSame(plainName2, name);
      }) ||
      tailwind.attributes.hasPatternFor(name))
  ) {
    return TailwindValue.Classes;
  }
  if (bound !== null && isText(bound, "ngClass") && parser.kind === ParserKind.Angular) return TailwindValue.Expression;
  if (
    bound !== null &&
    (isText(bound, "class") ||
      options.some(x => {
        const name = plainName(x.bytes(), parser);
        return name !== null && isSame(name, bound);
      }) ||
      tailwind.attributes.hasPatternFor(bound) ||
      options.some(x => isSame(x.bytes(), name)))
  ) {
    return TailwindValue.Expression;
  }
  return TailwindValue.Other;
}

/**
 * Returns the plugin's replacement for the value of `attr` and the value's range in `text`, or `null` if nothing
 * changes.
 */
function sortedValue(
  attr: Pinned<Attribute>,
  text: Bytes,
  parser: Parser,
  tailwind: Pinned<Tailwind>,
  parse: Parse | null,
): [usize, usize, Pinned<Buf>] | null {
  const span = attr.valueSpan;
  if (span === null) return null;
  const { start, end } = span;
  let start2: usize = start;
  let end2: usize = end;
  if (!(start2 <= end2 && end2 <= text.length)) return null;
  const x = cut(text, start2, end2);
  if (x.length >= 2 && (x[0] === ch('"') || x[0] === ch("'"))) {
    start2 += 1;
    end2 -= 1;
  }
  if (!(start2 <= end2 && end2 <= text.length)) return null;
  const slice = cut(text, start2, end2);
  // In HTML, Prettier lowercases the names of known attributes.
  const attrName = attr.nameSpan.of(text);
  const name = parser.kind === ParserKind.Html && eqIgnoreAsciiCase(attrName, letters("class")) ? letters("class") : attrName;
  const nameValueOf = valueOf(name, parser, tailwind);
  let sorted: Pinned<Buf>;
  if (nameValueOf === TailwindValue.Classes) {
    const tailwindSorted = tailwind.sorted(slice);
    const buf: Pinned<Buf> = tailwindSorted.kind === CowKind.Borrowed ? Buf.of(tailwindSorted.value) : tailwindSorted.value;
    sorted = buf;
  } else if (nameValueOf === TailwindValue.Expression && indexOfAny(slice, letters("`'\"")) !== null) {
    if (parse === null) return null;
    const sortedClasses: Pinned<Buf> | null = htmlJsWithSortedClasses(parse, slice, tailwind, parser.kind === ParserKind.Angular);
    if (sortedClasses === null) return null;
    sorted = sortedClasses;
  } else {
    return null;
  }
  return !isSame(sorted.bytes(), slice) ? [start2, end2, sorted] : null;
}

/**
 * Returns `text`, where every line break is `\n`, with its classes sorted. Returns `None` if nothing changes or it
 * doesn't parse.
 */
export function withSortedClasses(text: Bytes, parser: Parser, tailwind: Pinned<Tailwind>, parse: Parse | null): Pinned<Buf> | null {
  const [content, frontMatterLen] = withoutFrontMatter(text);
  const tree = pinned(Tree.default());
  if (failsWith(() => htmlParseParse(cowDeref_U8s(content), frontMatterLen, parser, tree), ThrownHtmlParseParseError)) return null;
  const changes = pinned(new Vec<[usize, usize, Pinned<Buf>]>());
  const nodes = pinned(vecOf<u32>([tree.root]));
  while (nodes.length > 0) {
    const id = nodes.pop();
    if (tree.nodes.room[id].kind === Kind.Element) {
      for (const item of tree.withAttrs(id)) {
        const buf = sortedValue(item, text, parser, tailwind, parse);
        if (buf === null) continue;
        changes.push(buf);
      }
    }
    // The node after `<!-- prettier-ignore -->` is printed verbatim.
    let isIgnored: boolean = false;
    const iterator = pinned(tree.children(id));
    for (let child: u32 | null = iterator.iteratorNext(); child !== null; child = iterator.iteratorNext()) {
      const node = tree.nodes.room[child];
      const kind = node.kind;
      if (kind === Kind.Comment) {
        isIgnored = startsWithText(trimJsWhitespace(cowDeref_U8s(node.value)), "prettier-ignore");
      } else if (!(kind === Kind.Text && trimJsWhitespace(cowDeref_U8s(node.value)).length === 0)) {
        const old = isIgnored;
        isIgnored = false;
        if (!old) nodes.push(child);
      }
    }
  }
  if (changes.length === 0) return null;
  sortSliceByKey<[usize, usize, Pinned<Buf>], usize>(changes.all(), it => it[0], usizeCmp);
  const sortedText = pinned(new Buf(text.length));
  let from: usize = 0;
  const all = changes.all();
  for (const [start, end, sorted] of all) {
    if (!(from <= start && start <= text.length)) return null;
    sortedText.add(cut(text, from, start));
    sortedText.add(sorted.bytes());
    from = end;
  }
  if (from > text.length) return null;
  sortedText.add(cut(text, from));
  return sortedText;
}
