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

/** Disallow empty links */
export class NoEmptyLinks implements Value {
  static get LISTENERS(): Lasting<Listener[]> {
    return NO_EMPTY_LINKS_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("no-empty-links").recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoEmptyLinks {
    return new NoEmptyLinks();
  }

  on(given: usize, node: Node, given2: true, cx: Pinned<Context>): true | ThrownOutOfRange {
    const url = node.url();
    if (url.length === 0 || (url.length === 1 && url[0] === ch("#"))) cx.reportNode(node, EMPTY_LINK, []);
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoEmptyLinks, Pinned<Document>>>): void {
    walk(this, cx, NoEmptyLinks);
  }
}

const EMPTY_LINK: Message = Message.new("emptyLink", "Unexpected empty link found.");
const NO_EMPTY_LINKS_LISTENERS: Lasting<Listener[]> = [Listener.new("link", kindsOf([Kind.Link]))];
