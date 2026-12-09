"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, startsWithText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { slice } from "../../../ahead.ts";
import { orderUtf16 } from "../../../bun-core/string/immutable.ts";
import { isAllJsWhitespace, trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace2 } from "../../fix.ts";
import { LANGUAGES } from "../index.ts";
import { Document, Member, type Node, NodeKind } from "../tree.ts";
import { objectBoolOr, objectUsize, optionsObject, optionsStr } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf, lineText } from "../../source.ts";
import type { Span } from "../../span.ts";
import { naturalCompare, toLowerCase } from "../../utils/text.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import type { Json } from "../../../sema/json.ts";

/** Require JSON object keys to be sorted */
export class SortKeys implements Value {
  constructor(
    readonly isDescending: boolean,
    readonly isInsensitive: boolean,
    readonly isNatural: boolean,
    readonly minKeys: usize,
    readonly allowsLineSeparatedGroups: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Json, "sort-keys", Kind.Suggestion).withFixable(Fixable.Code).withLanguages(LANGUAGES);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  /** `isValidOrder(a, b)` */
  isValidOrder(a: Bytes, b: Bytes): boolean {
    let a2: Bytes;
    let b2: Bytes;
    if (this.isDescending) {
      a2 = b;
      b2 = a;
    } else {
      a2 = a;
      b2 = b;
    }
    const compare = this.isNatural ? naturalCompare : orderUtf16;
    const order = this.isInsensitive ? compare(cowDeref_U8s(toLowerCase(a2)), cowDeref_U8s(toLowerCase(b2))) : compare(a2, b2);
    return order !== 1;
  }

  static new(options: Lasting<Json[]>): SortKeys {
    const object = optionsObject(options, 1);
    return new SortKeys(
      /* isDescending */ optionsStr(options, 0) === "desc",
      /* isInsensitive */ !objectBoolOr(object, "caseSensitive", true),
      /* isNatural */ objectBoolOr(object, "natural", false),
      /* minKeys */ objectUsize(object, "minKeys") ?? 2,
      /* allowsLineSeparatedGroups */ objectBoolOr(object, "allowLineSeparatedGroups", false),
    );
  }

  start(file: File): Document | null {
    "use inline";
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<SortKeys, Document>>): void {
    const file = cx.base.file;
    const document = cx.state;
    const end = document.tree.nodes.length;
    for (let object = 0; object < end; object++) {
      const documentObject = document.node(object);
      if (documentObject === null) continue;
      if (documentObject.entry.kind !== NodeKind.Object) continue;
      if (this.minKeys > 2) {
        const isObject = (documentObject.entry.kind as NodeKind) === NodeKind.Object;
        const node = documentObject.document.node((documentObject.index + 1) >>> 0);
        const first = node !== null && isObject ? node : null;
        const iterator: Pinned<Successors<Node>> = new Successors<Node>(first, (it: Node): Node | null => it.document.node(it.entry.next));
        const all = pinned(new Vec<Node>());
        for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
          if (next.index >= documentObject.entry.next) break;
          all.push(next);
        }
        let children = all.all();
        const next = (): Pinned<Member> | null => {
          const left = children;
          if (left.length > 0) children = subarray(left, 1);
          if (left.length === 0) return null;
          const name = left[0];
          const left2 = children;
          if (left2.length > 0) children = subarray(left2, 1);
          if (left2.length === 0) return null;
          return new Member(name, left2[0]);
        };
        let count = 0;
        while (next() !== null) count++;
        if (count < this.minKeys) continue;
      }
      const isObject = (documentObject.entry.kind as NodeKind) === NodeKind.Object;
      const node = documentObject.document.node((documentObject.index + 1) >>> 0);
      const first = node !== null && isObject ? node : null;
      const iterator: Pinned<Successors<Node>> = new Successors<Node>(first, (it: Node): Node | null => it.document.node(it.entry.next));
      const all = pinned(new Vec<Node>());
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (next.index >= documentObject.entry.next) break;
        all.push(next);
      }
      let children = all.all();
      const next = (): Pinned<Member> | null => {
        const left = children;
        if (left.length > 0) children = subarray(left, 1);
        if (left.length === 0) return null;
        const name = left[0];
        const left2 = children;
        if (left2.length > 0) children = subarray(left2, 1);
        if (left2.length === 0) return null;
        return new Member(name, left2[0]);
      };
      const vec = pinned(new Vec<Pinned<Member>>());
      for (let item = next(); item !== null; item = next()) vec.push(item);
      let members = vec.all();
      const left = members;
      if (left.length > 0) members = subarray(left, 1);
      if (left.length === 0) continue;
      let previous = left[0];
      for (const member of members) {
        const before = previous;
        previous = member;
        if (
          this.isValidOrder(before.key(), member.key()) ||
          (this.allowsLineSeparatedGroups && isLineSeparated(file, document, before.span().between(member.span())))
        )
          continue;
        const gone = pinned(
          cx
            .report(member.name, SORT_KEYS)
            .data("thisName", member.rawKey())
            .data("prevName", before.rawKey())
            .data("direction", this.isDescending ? "descending" : "ascending")
            .data("sensitivity", this.isInsensitive ? "insensitive" : "sensitive")
            .data("sortName", this.isNatural ? "natural" : "alphanumeric")
            .listenedOn(documentObject)
            .fix((fixer: File): [Pinned<Fix>, Pinned<Fix>] | null => {
              if (hasAdjacentComment(document, member) || hasAdjacentComment(document, before)) return null;
              return [fixerReplace2(fixer, member, slice(file, before.span())), fixerReplace2(fixer, before, slice(file, member.span()))];
            }),
        );
        gone.drop();
      }
    }
  }
}

const SORT_KEYS: Message = Message.new(
  "sortKeys",
  "Expected object keys to be in {{sortName}} case-{{sensitivity}} {{direction}} order. '{{thisName}}' should be before '{{prevName}}'.",
);

/** Returns true if there's a blank line between the two members. A line inside a comment doesn't count as blank. */
function isLineSeparated(file: File, document: Document, gap: Span): boolean {
  const last = lineOf(file, gap.start);
  const first = lineOf(file, gap.end);
  if ((first - last) >>> 0 < 2) return false;
  const comments = document.comments();
  const from = partitionPoint(comments, 0, comments.length, it => it.start < gap.start);
  let comments2 = subarray(comments, from);
  const left = comments2;
  if (left.length > 0) comments2 = subarray(left, 1);
  let comment: Span | null = left.length > 0 ? left[0] : null;
  const lent: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([(last + 1) >>> 0, first]);
  const lentFrom = lent.value[0];
  const end = lent.value[1];
  let found: boolean = false;
  for (let line = lentFrom; line < end; line++) {
    for (;;) {
      if (!(comment !== null && lineOf(file, comment.end) < line)) break;
      const left = comments2;
      if (left.length > 0) comments2 = subarray(left, 1);
      comment = left.length > 0 ? left[0] : null;
    }
    if (!(comment !== null && lineOf(file, comment.start) <= line) && isAllJsWhitespace(lineText(file, line))) {
      found = true;
      break;
    }
  }
  return found;
}

/** Returns true if the token before `member`, or the one after `member` and its comma, is a comment. */
function hasAdjacentComment(document: Document, member: Pinned<Member>): boolean {
  const span = member.span();
  const comments = document.comments();
  const text = document.text;
  const before = span.start <= text.length ? cut(text, 0, span.start) : NOTHING;
  const previousEnd = trimJsWhitespaceEnd(before).length >>> 0;
  const to = partitionPoint(comments, 0, comments.length, it => it.end <= span.start);
  const previous = to > 0 ? comments[to - 1] : null;
  const after = span.end <= text.length ? cut(text, span.end) : NOTHING;
  const after2 = trimJsWhitespaceStart(after);
  const after3 = trimJsWhitespaceStart(stripPrefix(after2, ",") ?? after2);
  return (previous !== null && previous.end === previousEnd) || startsWithText(after3, "/");
}
