"use on demand";
"use among threads";
import { type Bytes, NOTHING, bytesNear } from "../../../../rust/bytes.ts";
import { Ref, caught } from "../../../../rust/core.ts";
import { meta } from "../../../ahead.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, type Node, type ThrownOutOfRange } from "../document.ts";
import { type Context, Listener, kindsOf, walk3 } from "../listen.ts";
import { frontMatterHasTitle, frontMatterTitle } from "../util.ts";
import { optionsObject } from "../../options.ts";
import type { Regex } from "../../regex/index.ts";
import { Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce heading levels increment by one */
export class HeadingIncrement implements Value {
  constructor(readonly title: Pinned<Regex> | null | ThrownVecU8) {}

  static get LISTENERS(): Lasting<Listener[]> {
    return HEADING_INCREMENT_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return HEADING_INCREMENT_META;
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): HeadingIncrement {
    return new HeadingIncrement(
      caught((): Pinned<Regex> | null => frontMatterTitle(HEADING_INCREMENT_META, optionsObject(options, 0)), ThrownVecU8),
    );
  }

  static validate(options: Lasting<Json[]>): void {
    "use inline";
    const result = HeadingIncrement.new(options).title;
    if (result instanceof ThrownVecU8) throw result;
  }

  on(listener: usize, node: Node, lastDepth: Ref<u32>, cx: Pinned<Context>): true | ThrownOutOfRange {
    if (listener === 0) {
      const title = this.title;
      if (!(title instanceof ThrownVecU8) && frontMatterHasTitle(node.value() ?? NOTHING, title)) lastDepth.value = 1;
      return true;
    }
    const depth = node.depth();
    if (lastDepth.value > 0 && depth > (lastDepth.value + 1) >>> 0) {
      const from = String(lastDepth.value);
      const to = String(depth);
      const data: [[string, Bytes], [string, Bytes]] = [
        ["fromLevel", bytesNear(from)],
        ["toLevel", bytesNear(to)],
      ];
      cx.reportNode(node, SKIPPED_HEADING, [data[0], data[1]]);
    }
    lastDepth.value = depth;
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<HeadingIncrement, Pinned<Document>>>): void {
    walk3(this, cx, HeadingIncrement);
  }
}

const SKIPPED_HEADING: Message = Message.new("skippedHeading", "Heading level skipped from {{fromLevel}} to {{toLevel}}.");
const HEADING_INCREMENT_META: Pinned<Meta> = meta("heading-increment").recommended();

const HEADING_INCREMENT_LISTENERS: Lasting<Listener[]> = [
  Listener.new("yaml", kindsOf([Kind.FrontMatter])),
  Listener.new("heading", kindsOf([Kind.Heading])),
];
