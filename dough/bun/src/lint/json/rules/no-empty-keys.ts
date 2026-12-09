"use on demand";
"use among threads";
import { Vec } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { isAllJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import type { Cx } from "../../context.ts";
import { LANGUAGES } from "../index.ts";
import { Document, Member, type Node, NodeKind } from "../tree.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow empty keys in JSON objects */
export class NoEmptyKeys implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Json, "no-empty-keys", Kind.Problem).recommended().withLanguages(LANGUAGES);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoEmptyKeys {
    return new NoEmptyKeys();
  }

  start(file: File): Document | null {
    "use inline";
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoEmptyKeys, Document>>): void {
    const end = cx.state.tree.nodes.length;
    for (let part = 0; part < end; part++) {
      const node = cx.state.node(part);
      if (node === null) continue;
      const isObject = node.entry.kind === NodeKind.Object;
      const node2 = node.document.node((node.index + 1) >>> 0);
      const first = node2 !== null && isObject ? node2 : null;
      const iterator: Pinned<Successors<Node>> = new Successors<Node>(first, it => it.document.node(it.entry.next));
      const all: Pinned<Vec<Node>> = new Vec<Node>();
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (next.index >= node.entry.next) break;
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
      for (let member = next(); member !== null; member = next()) {
        if (isAllJsWhitespace(member.key())) cx.report(member.name, EMPTY_KEY).listenedOn(member).drop();
      }
    }
  }
}

const EMPTY_KEY: Message = Message.new("emptyKey", "Empty key found.");
