"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isAsciiBlank, isSame, isText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch } from "dough";
import { trimJsWhitespaceEnd } from "../../bun-core/string/immutable/whitespace.ts";
import { type Call, HandlebarsAstKindKind, type Tree } from "./ast.ts";
import { Ends, type Tailwind } from "../tailwind.ts";
import { startsWithWhiteSpace } from "../text.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";

/** A node's surroundings within an attribute value. */
class Context implements Value {
  constructor(
    /** It's a part of a `ConcatStatement` and has a part before it, or after it. */
    readonly hasPrevious: boolean,
    readonly hasNext: boolean,
    /** It's inside a `(concat ..)`. */
    readonly isInConcat: boolean,
    /**
     * `[start, end]`: true if a string's rendered value comes directly after, or directly before, something that
     * isn't, or might not be, whitespace. The plugin doesn't check this: it turns `class="a{{if b "p-4 flex"}}"` into
     * `"flex p-4"`, and `{{concat "p-4 " c}}` into `"p-4"`.
     */
    readonly touches: [boolean, boolean],
  ) {}
}

/** True if `id` is a text or a string that starts, or with `isStart: false` ends, with whitespace. */
function hasWhitespaceAt(tree: Pinned<Tree>, source: Bytes, id: u32, isStart: boolean): boolean {
  const kind = tree.kind(id);
  if (!(kind.kind === HandlebarsAstKindKind.Text || kind.kind === HandlebarsAstKindKind.String)) return false;
  const text =
    kind.kind === HandlebarsAstKindKind.Text ? kind.chars : kind.kind === HandlebarsAstKindKind.String ? kind.value : unreachable();
  const treeText = tree.text(source, text);
  const end = isStart ? (treeText.length > 0 ? treeText[0] : null) : treeText.length > 0 ? treeText[treeText.length - 1] : null;
  return end !== null && isAsciiBlank(end);
}

/**
 * Returns `touches` for `nodes[index]`. `nodes` are the consecutive parts of a container whose own `touches` is
 * `outer`.
 */
function touchesOf(tree: Pinned<Tree>, source: Bytes, nodes: Lasting<u32[]>, index: usize, outer: [boolean, boolean]): [boolean, boolean] {
  let before: u32 | null;
  if (index >= 1) {
    const at = index - 1;
    before = at < nodes.length ? nodes[at] : null;
  } else {
    before = null;
  }
  const at = index + 1;
  return [
    before !== null ? !hasWhitespaceAt(tree, source, before, false) : outer[0],
    at < nodes.length ? !hasWhitespaceAt(tree, source, nodes[at], true) : outer[1],
  ];
}

function isConcat(tree: Pinned<Tree>, source: Bytes, call: Call): boolean {
  const kind = tree.kind(call.path);
  if (kind.kind === HandlebarsAstKindKind.Path) {
    const name = kind.name;
    if (kind.tail.isEmpty() && isText(tree.text(source, name), "concat")) return true;
  }
  return false;
}

/** Sorts the classes in the attributes of `tree`, which was built from `source`. */
export function sortClasses(tree: Pinned<Tree>, source: Bytes, tailwind: Pinned<Tailwind>): void {
  const stack = pinned(new Vec<[u32, Context]>());
  const end = tree.nodes.length;
  for (let id = 0; id < end; id++) {
    const kind = tree.kind(id);
    if (kind.kind === HandlebarsAstKindKind.Attr) {
      const { name, value } = kind;
      const treeName = tree.text(source, name);
      if (isText(treeName, "class") || tailwind.attributes.has(treeName)) {
        const context: Context = new Context(
          /* hasPrevious */ false,
          /* hasNext */ false,
          /* isInConcat */ false,
          /* touches */ [false, false],
        );
        stack.push([value, context]);
      }
    }
  }
  while (stack.length > 0) {
    const [id, context] = stack.pop();
    const kind = tree.kind(id);
    let old: Bytes;
    let ends: Ends;
    switch (kind.kind) {
      case HandlebarsAstKindKind.Concat: {
        const parts = tree.list(kind.parts);
        for (let i = 0; i < parts.length; i++) {
          const context2: Context = new Context(
            /* hasPrevious */ i > 0,
            /* hasNext */ i + 1 < parts.length,
            context.isInConcat,
            touchesOf(tree, source, parts, i, context.touches),
          );
          stack.push([parts[i], context2]);
        }
        continue;
      }
      case HandlebarsAstKindKind.Mustache: {
        const call = kind.call;
        const all: Lasting<u32[]> = [call.path];
        const list = tree.list(call.pairs);
        for (const item of all) stack.push([item, context]);
        for (const item of list) stack.push([item, context]);
        const params = tree.list(call.params);
        const concat = isConcat(tree, source, call);
        for (let i = 0; i < params.length; i++) {
          const param = params[i];
          const touches = concat ? touchesOf(tree, source, params, i, context.touches) : context.touches;
          stack.push([param, new Context(context.hasPrevious, context.hasNext, context.isInConcat, touches)]);
        }
        continue;
      }
      case HandlebarsAstKindKind.SubExpression: {
        const call = kind.call;
        const context2: Context = new Context(
          context.hasPrevious,
          context.hasNext,
          context.isInConcat || isConcat(tree, source, call),
          context.touches,
        );
        const all: Lasting<u32[]> = [call.path];
        const list = tree.list(call.pairs);
        for (const item of all) stack.push([item, context2]);
        for (const item of list) stack.push([item, context2]);
        const params = tree.list(call.params);
        const concat = isConcat(tree, source, call);
        for (let i = 0; i < params.length; i++) {
          const param = params[i];
          const touches = concat ? touchesOf(tree, source, params, i, context2.touches) : context2.touches;
          stack.push([param, new Context(context2.hasPrevious, context2.hasNext, context2.isInConcat, touches)]);
        }
        continue;
      }
      case HandlebarsAstKindKind.HashPair:
        stack.push([kind.value, context]);
        continue;
      case HandlebarsAstKindKind.Text: {
        const oldText = tree.text(source, kind.chars);
        const ends2: Ends = new Ends(
          /* ignoresFirst */ context.hasPrevious && !startsWithWhiteSpace(oldText),
          /* ignoresLast */ context.hasNext && trimJsWhitespaceEnd(oldText).length === oldText.length,
          /* collapsesStart */ !context.hasPrevious,
          /* collapsesEnd */ !context.hasNext,
        );
        old = oldText;
        ends = ends2;
        break;
      }
      case HandlebarsAstKindKind.String: {
        const oldText = tree.text(source, kind.value);
        const endsWithHorizontalWhitespace =
          oldText.length >= 1 &&
          (oldText[oldText.length - 1] === ch(" ") ||
            oldText[oldText.length - 1] === 9 ||
            oldText[oldText.length - 1] === 11 ||
            oldText[oldText.length - 1] === 12);
        // `/[^\S\r\n]$/`
        const [touchesStart, touchesEnd] = context.touches;
        const ends2: Ends = new Ends(
          /* ignoresFirst */ touchesStart && !(oldText.length > 0 && isAsciiBlank(oldText[0])),
          /* ignoresLast */ (context.isInConcat || touchesEnd) && !endsWithHorizontalWhitespace,
          /* collapsesStart */ false,
          /* collapsesEnd */ !context.isInConcat && !touchesEnd,
        );
        old = oldText;
        ends = ends2;
        break;
      }
      default:
        continue;
    }
    const sorted = tailwind.sortedBetween(old, ends);
    if (isSame(cowDeref_U8s(sorted), old)) continue;
    const sorted2: Pinned<Buf> = sorted.kind === CowKind.Borrowed ? Buf.of(sorted.value) : sorted.value;
    const start = tree.startText();
    tree.write(sorted2.bytes());
    const new_ = tree.endText(start);
    const x = id < tree.nodes.length ? tree.nodes.room[id].kind : null;
    if (x !== null && x.kind === HandlebarsAstKindKind.Text) {
      let chars = x.chars;
      chars = new_;
      tree.nodes.room[id] = tree.nodes.room[id].withKind({ kind: HandlebarsAstKindKind.Text, chars });
    } else if (x !== null && x.kind === HandlebarsAstKindKind.String) {
      let value = x.value;
      value = new_;
      tree.nodes.room[id] = tree.nodes.room[id].withKind({ kind: HandlebarsAstKindKind.String, value });
    }
  }
}
