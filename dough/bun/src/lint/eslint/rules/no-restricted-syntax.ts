"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, isSame, kept } from "../../../../rust/bytes.ts";
import { caught, unreachable } from "../../../../rust/core.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { int, letters } from "dough";
import { mergeSortSliceBy2 } from "../../../collections/index-sort.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import type { Node } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, NODE_TAGS_ALL, NODE_TAGS_EMPTY, On, nodeTagsBitor } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { EsNode, Selector, ThrownLintSelectorError } from "../../selector/index.ts";
import { sortAsCalled } from "../../selector/listen.ts";
import { type Json, jsonAsStr, jsonGet } from "../../../sema/json.ts";

/** Disallow specified syntax. */
export class NoRestrictedSyntax implements Value {
  constructor(
    /** In the order ESLint calls a node's listeners. */
    readonly restrictions: Pinned<Records<Restriction>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-restricted-syntax", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withNodes(NODE_TAGS_ALL).finish();
  }

  static new(options: Lasting<Json[]>): NoRestrictedSyntax {
    const restrictions = pinned(new Records<Restriction>());
    for (const option of options) {
      const source = selectorOf(option);
      if (source === null) continue;
      const json = jsonGet(option, letters("message"));
      const message2 = json !== null ? jsonAsStr(json) : null;
      let message: Bytes;
      if (message2 !== null && message2.length !== 0) {
        message = kept(message2);
      } else {
        const buffer = pinned(concat(letters("Using '"), source, letters("' is not allowed.")));
        message = buffer.bytes();
      }
      // ESLint's listeners are properties of an object keyed by selector, so a repeated selector overwrites.
      const same = restrictions.all().find(item => isSame(item.selector.source, source)) ?? null;
      if (same !== null) {
        same.message = message;
      } else {
        const selector = caught((): Pinned<Selector> => Selector.parse(source), ThrownLintSelectorError);
        if (!(selector instanceof ThrownLintSelectorError)) restrictions.push(new Restriction(selector.moved(), message));
      }
    }
    mergeSortSliceBy2(restrictions.all(), (a: Pinned<Restriction>, b: Pinned<Restriction>): int => a.selector.compare(b.selector));
    return new NoRestrictedSyntax(restrictions);
  }

  static validate(options: Lasting<Json[]>): void {
    for (const source of options) {
      const source2 = selectorOf(source);
      if (source2 === null) continue;
      let result: Pinned<Selector>;
      try {
        result = Selector.parse(source2);
      } catch (e) {
        if (!(e instanceof ThrownLintSelectorError)) throw e;
        throw new ThrownVecU8(Buf.of(e.error.message));
      }
    }
  }

  narrow(given: File): On {
    const all = this.restrictions.all();
    let nodeTags = NODE_TAGS_EMPTY;
    for (const item of all) nodeTags = nodeTagsBitor(nodeTags, item.selector.tags);
    return On.new().withNodes(nodeTags).finish();
  }

  start(given: File): Pinned<Vec<[EsNode, usize]>> | null {
    return new Vec<[EsNode, usize]>();
  }

  onNode(node: Node, cx: Pinned<Cx<NoRestrictedSyntax, Pinned<Vec<[EsNode, usize]>>>>): void {
    if (cx.hasThrownForSelector()) return;
    EsNode.forEachAt(node, it => {
      const all: Lasting<Restriction[]> = this.restrictions.all();
      for (let i = 0; i < all.length; i++) {
        const restriction = all[i];
        const caught2 = caught(() => restriction.selector.test(it), ThrownLintSelectorError);
        if (!(caught2 instanceof ThrownLintSelectorError) && caught2) {
          cx.state.push([it, i]);
        } else if (!(!(caught2 instanceof ThrownLintSelectorError) && !caught2)) {
          if (!(caught2 instanceof ThrownLintSelectorError)) unreachable();
          cx.throwForSelector(caught2.error);
        }
      }
    });
  }

  finish(cx: Pinned<Cx<NoRestrictedSyntax, Pinned<Vec<[EsNode, usize]>>>>): void {
    const found = pinned(cx.state.taken());
    if (this.restrictions.length > 1)
      sortAsCalled(found.all(), i => i < this.restrictions.length && this.restrictions.room[i].selector.isExit);
    const all = found.all();
    for (const [node, i] of all) {
      if (i < this.restrictions.length) {
        const restriction = this.restrictions.room[i];
        cx.report(node, RESTRICTED_SYNTAX).data<Pinned<Buf>>("message", Buf.of(restriction.message)).drop();
      }
    }
  }
}

class Restriction implements Value {
  constructor(
    readonly selector: Inline<Pinned<Selector>>,
    public message: Bytes,
  ) {}

  moved(): Restriction {
    return new Restriction(this.selector.moved(), this.message);
  }

  become(this: Pinned<Restriction>, other: Restriction): void {
    this.selector.become(other.selector);
    this.message = other.message;
  }
}

const RESTRICTED_SYNTAX: Message = Message.new("restrictedSyntax", "{{message}}");

function selectorOf(option: Json): Bytes | null {
  const str = jsonAsStr(option);
  if (str !== null) return str;
  const f = (): Bytes | null => {
    const json = jsonGet(option, letters("selector"));
    if (json === null) return null;
    return jsonAsStr(json);
  };
  return f();
}
