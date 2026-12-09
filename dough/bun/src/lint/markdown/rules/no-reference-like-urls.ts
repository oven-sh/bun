"use on demand";
"use among threads";
import { concat, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { meta } from "../../../ahead.ts";
import { indexOf, indexOfAny } from "../../../bun-core/string/immutable.ts";
import { OfBytes4 } from "../../../common/manuals.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import { identifierOf } from "../../../format/markdown/index.ts";
import type { Cx } from "../../context.ts";
import { Document, type Node, type ThrownOutOfRange } from "../document.ts";
import { type Context, Listener, kindsOf, walk2 } from "../listen.ts";
import { Regex } from "../../regex/index.ts";
import { Fixable, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { LazyLock } from "../../../model/std/sync/lazy-lock.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow URLs that match defined reference identifiers */
export class NoReferenceLikeUrls implements Value {
  static get LISTENERS(): Lasting<Listener[]> {
    return NO_REFERENCE_LIKE_URLS_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("no-reference-like-urls").recommended().withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): NoReferenceLikeUrls {
    return new NoReferenceLikeUrls();
  }

  on(listener: usize, node: Node, state: Pinned<Seen>, cx: Pinned<Context>): true | ThrownOutOfRange {
    if (listener === 0) {
      state.definitionIdentifiers.insert(node.identifier());
    } else if (listener === 1) {
      state.relevantNodes.push(node);
    } else if (state.definitionIdentifiers.all.length !== 0) {
      for (const node of state.relevantNodes.all()) {
        const destination = plainDestination(node.text());
        done4: {
          if (destination !== undefined && destination !== null) {
            const url = pinned(identifierOf(destination));
            if (state.definitionIdentifiers.has(url.bytes())) break done4;
          }
          if (!(destination !== undefined && destination === null)) continue;
        }
        const found = LINK_OR_IMAGE.deref().execAt(node.text(), 0);
        if (found === null) continue;
        const label = found.bytes(1);
        const foundDestination = found.bytes(2);
        const url = pinned(identifierOf(foundDestination));
        if (state.definitionIdentifiers.find(url.bytes()) === null) continue;
        const prefix = node.kind() === Kind.Image ? letters("!") : NOTHING;
        const data: [[string, Bytes], [string, Bytes]] = [
          ["type", bytesNear(node.typeName())],
          ["prefix", prefix],
        ];
        const report = cx.reportNode(node, REFERENCE_LIKE_URL, [data[0], data[1]]);
        const title = node.title();
        if (title === null || title.length === 0) {
          const reference = pinned(concat(prefix, letters("["), label, letters("]["), foundDestination, letters("]")));
          report.withFixBuf(node.span(), reference);
        }
      }
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoReferenceLikeUrls, Pinned<Document>>>): void {
    "use inline";
    walk2(this, cx, NoReferenceLikeUrls, Seen.default);
  }
}

const REFERENCE_LIKE_URL: Message = Message.new(
  "referenceLikeUrl",
  "Unexpected resource {{type}} ('{{prefix}}[text](url)') with URL that matches a definition identifier. Use '[text][id]' syntax instead.",
);

const LINK_OR_IMAGE: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () =>
  pinned(
    Regex.literal(
      "/\\[(?<label>(?:\\\\.|[^()\\\\]|\\([\\s\\S]*\\))*?)\\]\\((?<destination>[ \\t]*\\r?\\n?(?<![ \\t])[ \\t]*(?:<[^>]*>|[^ \\t()]+))(?:[ \\t]*\\r?\\n?(?<![ \\t])[ \\t]*(?:\"[^\"]*\"|'[^']*'|\\([^)]*\\)))?[ \\t]*\\r?\\n?(?<![ \\t])[ \\t]*\\)$/u",
    ),
  ),
);

/**
 * A cheap check before `LINK_OR_IMAGE` runs. Returns the only `destination` that the regex could capture if that's
 * obvious from the text, `Ok(None)` if it isn't, and `Err` if the regex can't match.
 */
function plainDestination(text: Bytes): Bytes | null | undefined {
  const open = indexOf(text, letters("]("));
  if (open === null) return undefined;
  const rest = cut(text, open + 2);
  const destination = stripSuffix(rest, ")");
  if (destination === null) return undefined;
  const isPlain2 = indexOfAny(destination, letters(" \t\r\n()<\"'")) === null;
  return isPlain2 ? destination : null;
}

class Seen implements Value {
  constructor(
    readonly definitionIdentifiers: Inline<Pinned<HashSet<Bytes, typeof OfBytes4>>>,
    readonly relevantNodes: Inline<Pinned<Vec<Node>>>,
  ) {}

  static default(): Pinned<Seen> {
    return Seen.default2();
  }

  static default2(): Seen {
    "use inline";
    return new Seen(HashSet.default2(OfBytes4), new Vec<Node>());
  }
}

const NO_REFERENCE_LIKE_URLS_LISTENERS: Lasting<Listener[]> = [
  Listener.new("definition", kindsOf([Kind.Definition])),
  Listener.new("image, link", kindsOf([Kind.Image, Kind.Link])),
  Listener.new("root:exit", kindsOf([Kind.Root])),
];
