"use on demand";
"use among threads";
import { ch } from "dough";
import { meta } from "../../../ahead.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, type Node, type ThrownOutOfRange } from "../document.ts";
import { type Context, Listener, kindsOf, walk } from "../listen.ts";
import { Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow empty images */
export class NoEmptyImages implements Value {
  static get LISTENERS(): Lasting<Listener[]> {
    return NO_EMPTY_IMAGES_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("no-empty-images").recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoEmptyImages {
    return new NoEmptyImages();
  }

  on(given: usize, node: Node, given2: true, cx: Pinned<Context>): true | ThrownOutOfRange {
    const url = node.url();
    if (url.length === 0 || (url.length === 1 && url[0] === ch("#"))) cx.reportNode(node, EMPTY_IMAGE, []);
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoEmptyImages, Pinned<Document>>>): void {
    walk(this, cx, NoEmptyImages);
  }
}

const EMPTY_IMAGE: Message = Message.new("emptyImage", "Unexpected empty image found.");
const NO_EMPTY_IMAGES_LISTENERS: Lasting<Listener[]> = [Listener.new("image", kindsOf([Kind.Image]))];
