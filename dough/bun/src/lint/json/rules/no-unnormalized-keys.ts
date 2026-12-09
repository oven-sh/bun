"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { replaceOwned } from "../../../bun-core/index.ts";
import { NormalizationForm, normalize } from "../../../bun-core/string/immutable/icu-normalize.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { LANGUAGES } from "../index.ts";
import { Document, Member, type Node, NodeKind } from "../tree.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { CowKind } from "../../../model/alloc/borrow.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow JSON keys that are not normalized */
export class NoUnnormalizedKeys implements Value {
  constructor(readonly form: NormalizationForm) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Json, "no-unnormalized-keys", Kind.Problem)
      .withFixable(Fixable.Code)
      .recommended()
      .withLanguages(LANGUAGES);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoUnnormalizedKeys {
    const str2 = objectStr(optionsObject(options, 0), "form");
    return new NoUnnormalizedKeys(
      str2 !== null && str2 === "NFD"
        ? NormalizationForm.Nfd
        : str2 !== null && str2 === "NFKC"
          ? NormalizationForm.Nfkc
          : str2 !== null && str2 === "NFKD"
            ? NormalizationForm.Nfkd
            : NormalizationForm.Nfc,
    );
  }

  start(file: File): Document | null {
    "use inline";
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoUnnormalizedKeys, Document>>): void {
    const end = cx.state.tree.nodes.length;
    for (let part = 0; part < end; part++) {
      const node = cx.state.node(part);
      if (node === null) continue;
      const isObject = node.entry.kind === NodeKind.Object;
      const node2 = node.document.node((node.index + 1) >>> 0);
      const first = node2 !== null && isObject ? node2 : null;
      const iterator: Pinned<Successors<Node>> = new Successors<Node>(first, (it: Node): Node | null => it.document.node(it.entry.next));
      const all = pinned(new Vec<Node>());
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
      for (;;) {
        const member = next();
        if (member === null) break;
        const key = member.key();
        const rawKey = member.rawKey();
        const cow = normalize(key, this.form);
        if (cow.kind !== CowKind.Owned) continue;
        const normalized = cow.value;
        const gone = pinned(
          cx
            .report(member.name, UNNORMALIZED_KEY)
            .data("key", rawKey)
            .listenedOn(member)
            .fix((fixer: File): Pinned<Fix> | null => {
              // No fix for a key that's written with escape sequences.
              if (!isSame(key, rawKey)) return null;
              const name = member.name.span();
              if (member.name.entry.kind !== NodeKind.String) return fixerReplace<Span, Pinned<Buf>>(fixer, name, normalized);
              const text = member.name.text();
              const quote: Bytes = 1 <= text.length ? cut(text, 0, 1) : NOTHING;
              const escaped = pinned(replaceOwned(normalized.bytes(), letters("\\"), letters("\\\\")));
              const escaped2 = pinned(replaceOwned(escaped.bytes(), quote, concat(letters("\\"), quote).bytes()));
              return fixerReplace<Span, Pinned<Buf>>(fixer, name.shrink(1, 1), escaped2);
            }),
        );
        gone.drop();
      }
    }
  }
}

const UNNORMALIZED_KEY: Message = Message.new("unnormalizedKey", "Unnormalized key '{{key}}' found.");
