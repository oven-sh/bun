"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { i64, wrapI64 } from "dough";
import { meta } from "../../../ahead.ts";
import { OfBuf } from "../../../common/manuals.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, Loc, type Node, type ThrownOutOfRange, indexOf, length as markdownDocumentLength } from "../document.ts";
import { type Context, Listener, kindsOf, walk } from "../listen.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Json } from "../../../sema/json.ts";

/** Require languages for fenced code blocks */
export class FencedCodeLanguage implements Value {
  constructor(readonly required: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>) {}

  static get LISTENERS(): Lasting<Listener[]> {
    return FENCED_CODE_LANGUAGE_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("fenced-code-language").recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): FencedCodeLanguage {
    const required = pinned(objectStrings(optionsObject(options, 0), "required"));
    const all = required.all();
    const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (const item of all) {
      const value = pinned(Buf.ofText(item));
      set.insert(value);
    }
    return new FencedCodeLanguage(set);
  }

  on(given: usize, node: Node, given2: true, cx: Pinned<Context>): true | ThrownOutOfRange {
    const start = node.start();
    const lang = node.lang();
    if (!(lang !== null && lang.length !== 0)) {
      // Indented code has no fence, so this is 0.
      const all = node.text();
      let count = 0;
      for (const item of all) {
        if (!(item === 96 || item === 126)) break;
        count++;
      }
      if (count > 0) cx.report([start, new Loc(start.line, wrapI64(start.column + i64(count)))], MISSING_LANGUAGE, []);
      return true;
    }
    if (this.required.all.length !== 0) {
      if (!this.required.hasBytes(lang)) {
        const length = wrapI64(indexOf(node.text(), lang) + markdownDocumentLength(lang));
        const end = new Loc(start.line, wrapI64(start.column + length));
        cx.report([start, end], DISALLOWED_LANGUAGE, [["lang", lang]]);
      }
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<FencedCodeLanguage, Pinned<Document>>>): void {
    walk(this, cx, FencedCodeLanguage);
  }
}

const MISSING_LANGUAGE: Message = Message.new("missingLanguage", "Missing code block language.");

const DISALLOWED_LANGUAGE: Message = Message.new("disallowedLanguage", 'Code block language "{{lang}}" is not allowed.');

const FENCED_CODE_LANGUAGE_LISTENERS: Lasting<Listener[]> = [Listener.new("code", kindsOf([Kind.Code]))];
