"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, startsWithText } from "../../../../rust/bytes.ts";
import { bitOf, letters, wrapI64 } from "dough";
import { meta } from "../../../ahead.ts";
import { indexOfAny } from "../../../bun-core/string/immutable.ts";
import { trimJsWhitespaceEnd } from "../../../bun-core/string/immutable/whitespace.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, Loc, type Node, type ThrownOutOfRange, indexOf, lastIndexOf, length as markdownDocumentLength } from "../document.ts";
import { type Context, Listener, kindsOf, walk } from "../listen.ts";
import { optionsStr } from "../../options.ts";
import { Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Require or disallow metadata for fenced code blocks */
export class FencedCodeMeta implements Value {
  constructor(readonly isNever: boolean) {}

  static get LISTENERS(): Lasting<Listener[]> {
    return FENCED_CODE_META_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("fenced-code-meta");
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): FencedCodeMeta {
    "use inline";
    return new FencedCodeMeta(optionsStr(options, 0) === "never");
  }

  on(given: usize, node: Node, given2: true, cx: Pinned<Context>): true | ThrownOutOfRange {
    const start = node.start();
    const from = node.span().start;
    const fromFence = from <= cx.document.text.length ? cut(cx.document.text, from) : NOTHING;
    const nodeMeta = node.meta();
    const meta = nodeMeta !== null && nodeMeta.length !== 0 ? nodeMeta : null;
    if (!this.isNever) {
      const lang = node.lang();
      if (lang !== null && lang.length !== 0 && meta === null) {
        let rest: Bytes | null = fromFence;
        const next = (): Bytes | null => {
          const text = rest;
          if (text === null) return null;
          const at = indexOfAny(text, letters("\r\n"));
          if (at === null) {
            rest = null;
            return text;
          }
          const len = 1 + bitOf(startsWithText(cut(text, at), "\r\n"));
          rest = cut(text, at + len);
          return cut(text, 0, at);
        };
        let rest2: Bytes | null = fromFence;
        const next2 = (): Bytes | null => {
          const text = rest2;
          if (text === null) return null;
          const at = indexOfAny(text, letters("\r\n"));
          if (at === null) {
            rest2 = null;
            return text;
          }
          const len = 1 + bitOf(startsWithText(cut(text, at), "\r\n"));
          rest2 = cut(text, at + len);
          return cut(text, 0, at);
        };
        let found: Bytes | null = null;
        for (let item = next2(); item !== null; item = next2()) {
          found = item;
          break;
        }
        const length = wrapI64(indexOf(found ?? NOTHING, lang) + markdownDocumentLength(lang));
        const end = new Loc(start.line, wrapI64(start.column + length));
        cx.report([start, end], MISSING_METADATA, []);
      }
      return true;
    }
    if (meta !== null) {
      let rest: Bytes | null = fromFence;
      const next = (): Bytes | null => {
        const text = rest;
        if (text === null) return null;
        const at = indexOfAny(text, letters("\r\n"));
        if (at === null) {
          rest = null;
          return text;
        }
        const len = 1 + bitOf(startsWithText(cut(text, at), "\r\n"));
        rest = cut(text, at + len);
        return cut(text, 0, at);
      };
      let rest2: Bytes | null = fromFence;
      const next2 = (): Bytes | null => {
        const text = rest2;
        if (text === null) return null;
        const at = indexOfAny(text, letters("\r\n"));
        if (at === null) {
          rest2 = null;
          return text;
        }
        const len = 1 + bitOf(startsWithText(cut(text, at), "\r\n"));
        rest2 = cut(text, at + len);
        return cut(text, 0, at);
      };
      let found: Bytes | null = null;
      for (let item = next2(); item !== null; item = next2()) {
        found = item;
        break;
      }
      const index = lastIndexOf(found ?? NOTHING, meta);
      const length = wrapI64(index + markdownDocumentLength(trimJsWhitespaceEnd(meta)));
      const end = new Loc(start.line, wrapI64(start.column + length));
      cx.report([new Loc(start.line, wrapI64(start.column + index)), end], DISALLOWED_METADATA, []);
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<FencedCodeMeta, Pinned<Document>>>): void {
    walk(this, cx, FencedCodeMeta);
  }
}

const MISSING_METADATA: Message = Message.new("missingMetadata", "Missing code block metadata.");
const DISALLOWED_METADATA: Message = Message.new("disallowedMetadata", "Code block metadata is not allowed.");
const FENCED_CODE_META_LISTENERS: Lasting<Listener[]> = [Listener.new("code", kindsOf([Kind.Code]))];
