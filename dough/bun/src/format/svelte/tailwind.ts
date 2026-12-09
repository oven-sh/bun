"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, cut, isText } from "../../../rust/bytes.ts";
import { Vec, pinned, vecCopied } from "../../../rust/vec.ts";
import { letters } from "dough";
import { trimJsWhitespaceEnd } from "../../bun-core/string/immutable/whitespace.ts";
import { EXPRESSION_JSX, EXPRESSION_TS, type Parse, parseCall, sortedInSvelte } from "../html/js.ts";
import { Span as SvelteAstSpan, type SvelteAstKind, SvelteAstKindKind, type Tree, valueParts } from "./ast.ts";
import { Ends, type Tailwind, Tidies } from "../tailwind.ts";
import { startsWithWhiteSpace } from "../text.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";

/** The parts of each class attribute's value. */
function tailwindValues(tree: Pinned<Tree>, tailwind: Pinned<Tailwind>): Vec<Pinned<Vec<u32>>> {
  const values = pinned(new Vec<Pinned<Vec<u32>>>());
  const all = tree.nodes.all();
  for (let id = 0; id < all.length; id++) {
    const node = all[id];
    const kind = node.kind;
    if (kind.kind !== SvelteAstKindKind.Element) continue;
    const element = kind.value;
    // `<svelte:options>` isn't in the fragment anymore.
    if (tree.options === id >>> 0) continue;
    for (const attribute of element.attributes.all()) {
      const kind = tree.nodes.room[attribute].kind;
      if (kind.kind === SvelteAstKindKind.Attribute) {
        const { name, value } = kind;
        if (isText(name, "class") || tailwind.attributes.has(name)) values.push(vecCopied<u32>(valueParts(value)));
      }
    }
  }
  return values.moved();
}

/**
 * Sorts the text nodes in `tree`. Also returns `text` with the classes in strings and templates sorted, if that
 * changes anything. Offsets stay valid, because whitespace and duplicates are kept there.
 */
export function sort(tree: Pinned<Tree>, text: Bytes, tailwind: Pinned<Tailwind>, given: [Parse, boolean]): Pinned<Buf> | null {
  const [parse, isTypescript] = given;
  const changes = pinned(new Vec<[SvelteAstSpan, Pinned<Buf>]>());
  for (const parts of tailwindValues(tree, tailwind).all()) {
    const all = parts.all();
    for (let index = 0; index < all.length; index++) {
      const part = all[index];
      const kind = tree.nodes.room[part].kind;
      if (kind.kind === SvelteAstKindKind.Text) {
        const raw = kind.raw;
        const ends: Ends = new Ends(
          /* ignoresFirst */ index > 0 && !startsWithWhiteSpace(cowDeref_U8s(raw)),
          /* ignoresLast */ index + 1 < parts.length && trimJsWhitespaceEnd(cowDeref_U8s(raw)).length === cowDeref_U8s(raw).length,
          /* collapsesStart */ false,
          /* collapsesEnd */ false,
        );
        const base = tailwind.tidies();
        const tidies: Tidies = new Tidies(false, base.removesDuplicates);
        const sortedWith = tailwind.sortedWith(cowDeref_U8s(raw), ends, tidies);
        const sorted: Pinned<Buf> = sortedWith.kind === CowKind.Borrowed ? Buf.of(sortedWith.value) : sortedWith.value;
        tree.nodes.room[part].kind = { kind: SvelteAstKindKind.Text, raw: { kind: CowKind.Owned, value: sorted } } as SvelteAstKind;
      } else if (kind.kind === SvelteAstKindKind.ExpressionTag) {
        const expression = kind.value;
        let span: SvelteAstSpan;
        let path: Bytes;
        if (isTypescript) {
          span = expression.span;
          path = EXPRESSION_TS;
        } else {
          span = expression.span;
          path = EXPRESSION_JSX;
        }
        const span2 = span;
        // Parenthesized so that an object literal isn't parsed as a block.
        const wrapped = pinned(concat(letters("("), span2.of(text), letters("\n)")));
        parseCall(parse, path, wrapped.bytes(), false, file => {
          const sorted = sortedInSvelte(file, tailwind).all();
          for (const [at, sorted2] of sorted) {
            const at2: SvelteAstSpan = new SvelteAstSpan(
              (((span2.start + at.start) >>> 0) - 1) >>> 0,
              (((span2.start + at.end) >>> 0) - 1) >>> 0,
            );
            changes.push([at2, sorted2]);
          }
        });
      }
    }
  }
  if (changes.length === 0) return null;
  const sorted = pinned(Buf.of(text));
  const spans = changes.all();
  for (const [at, classes] of spans) {
    if (at.start <= at.end && at.end <= sorted.length) {
      const slot = cut(sorted.room, at.start, at.end);
      if (slot.length === classes.length) slot.set(classes.bytes());
    }
  }
  return sorted;
}
