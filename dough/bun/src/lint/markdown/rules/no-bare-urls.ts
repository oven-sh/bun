"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../../rust/buf.ts";
import { NOTHING, isSame } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { metaForGfm } from "../../../ahead.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, type Node, type ThrownOutOfRange } from "../document.ts";
import { type Context, Listener, Within, kindsOf, walk2 } from "../listen.ts";
import { Regex } from "../../regex/index.ts";
import { Fixable, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { toLowerCase } from "../../utils/text.ts";
import { CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { LazyLock } from "../../../model/std/sync/lazy-lock.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow bare URLs */
export class NoBareUrls implements Value {
  static get LISTENERS(): Lasting<Listener[]> {
    return NO_BARE_URLS_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return metaForGfm("no-bare-urls").withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoBareUrls {
    return new NoBareUrls();
  }

  on(listener: usize, node: Node, state: Pinned<Seen>, cx: Pinned<Context>): true | ThrownOutOfRange {
    switch (listener) {
      case 0: {
        const tag = HTML_TAG_NAME.deref().execAt(node.value() ?? NOTHING, 0);
        if (tag === null) return true;
        const name = toLowerCase(tag.bytes(1));
        const closed = stripPrefix(cowDeref_U8s(name), "/");
        const last = state.lastTagName;
        if (closed === null && last === null) {
          const lastTagName: Pinned<Buf> = name.kind === CowKind.Borrowed ? Buf.of(name.value) : name.value;
          state.lastTagName = lastTagName;
        } else if (closed !== null && last !== null && isSame(closed, last.bytes())) {
          state.tempLinkNodes.length = 0;
          state.lastTagName = null as Pinned<Buf> | null;
        }
        break;
      }
      case 1:
        if (state.lastTagName !== null) state.tempLinkNodes.push(node);
        else state.linkNodes.push(node);
        break;
      case 2:
      case 3:
      case 4:
        state.linkNodes.add(state.tempLinkNodes.all());
        state.tempLinkNodes.length = 0;
        state.lastTagName = null;
        break;
      default:
        for (const link of state.linkNodes.all()) {
          const text = link.text();
          const url = link.url();
          const isBare =
            isSame(url, text) ||
            isSomeAnd(stripPrefix(url, "http://"), stripPrefix2 => isSame(stripPrefix2, text)) ||
            isSomeAnd(stripPrefix(url, "mailto:"), stripPrefix2 => isSame(stripPrefix2, text));
          if (isBare) cx.reportNode(link, BARE_URL, []).withFixBuf(link.span(), concat(letters("<"), text, letters(">")));
        }
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoBareUrls, Pinned<Document>>>): void {
    "use inline";
    walk2(this, cx, NoBareUrls, Seen.default);
  }
}

const BARE_URL: Message = Message.new("bareUrl", "Unexpected bare URL. Use autolink (<URL>) or link ([text](URL)) instead.");

const HTML_TAG_NAME: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () => pinned(Regex.literal("/^<(?<tagName>[^!>][^/\\s>]*)/u")));

class Seen implements Value {
  constructor(
    readonly linkNodes: Inline<Pinned<Vec<Node>>>,
    /** The links after an opening tag that hasn't been closed yet. */
    readonly tempLinkNodes: Inline<Pinned<Vec<Node>>>,
    public lastTagName: Pinned<Buf> | null,
  ) {}

  static default(): Pinned<Seen> {
    return Seen.default2();
  }

  static default2(): Seen {
    "use inline";
    return new Seen(new Vec<Node>(), new Vec<Node>(), null);
  }
}

const NO_BARE_URLS_LISTENERS: Lasting<Listener[]> = [
  Listener.new(":matches(heading, paragraph, tableCell) html", kindsOf([Kind.Html])).within2(Within.NodeWithText),
  Listener.new(":matches(heading, paragraph, tableCell) link", kindsOf([Kind.Link])).within2(Within.NodeWithText),
  Listener.new("heading:exit", kindsOf([Kind.Heading])),
  Listener.new("paragraph:exit", kindsOf([Kind.Paragraph])),
  Listener.new("tableCell:exit", kindsOf([Kind.TableCell])),
  Listener.new("root:exit", kindsOf([Kind.Root])),
];
