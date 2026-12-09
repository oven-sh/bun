"use on demand";
"use among threads";
import { type Bytes, isSame } from "../../../../rust/bytes.ts";
import { Vec, pinned, roomy } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { OfBytes4 } from "../../../common/manuals.ts";
import type { Cx } from "../../context.ts";
import { LANGUAGES } from "../index.ts";
import { Document, Member, type Node, NodeKind } from "../tree.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow duplicate keys in JSON objects */
export class NoDuplicateKeys implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Json, "no-duplicate-keys", Kind.Problem).recommended().withLanguages(LANGUAGES);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoDuplicateKeys {
    return new NoDuplicateKeys();
  }

  start(file: File): Document | null {
    "use inline";
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoDuplicateKeys, Document>>): void {
    const first = pinned(roomy<Bytes>(LINEAR_SEARCH_MAX));
    const end = cx.state.tree.nodes.length;
    for (let object = 0; object < end; object++) {
      const object2 = cx.state.node(object);
      if (object2 === null) continue;
      if (object2.entry.kind !== NodeKind.Object) continue;
      first.length = 0;
      const all = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
      const isObject = (object2.entry.kind as NodeKind) === NodeKind.Object;
      const node = object2.document.node((object2.index + 1) >>> 0);
      const first2 = node !== null && isObject ? node : null;
      const iterator: Pinned<Successors<Node>> = new Successors<Node>(first2, it => it.document.node(it.entry.next));
      const vec = pinned(new Vec<Node>());
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (next.index >= object2.entry.next) break;
        vec.push(next);
      }
      let children = vec.all();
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
        const key = member.key();
        if (first.length === LINEAR_SEARCH_MAX && all.all.length === 0) all.extendVec(first);
        const isNew = first.length < LINEAR_SEARCH_MAX ? !first.all().some(other => isSame(other, key)) : all.insert(key);
        if (!isNew) cx.report(member.name, DUPLICATE_KEY).data("key", member.rawKey()).listenedOn(member).drop();
        else if (first.length < LINEAR_SEARCH_MAX) first.push(key);
      }
    }
  }
}

const DUPLICATE_KEY: Message = Message.new("duplicateKey", 'Duplicate key "{{key}}" found.');

/** An object with at most this many members gets a linear search instead of a hash set. */
const LINEAR_SEARCH_MAX: usize = 16;
