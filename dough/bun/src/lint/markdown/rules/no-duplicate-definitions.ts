"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { meta } from "../../../ahead.ts";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { type OfBuf, OfBytes4 } from "../../../common/manuals.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, type Node, type ThrownOutOfRange } from "../document.ts";
import { type Context, Listener, kindsOf, walk2 } from "../listen.ts";
import { identifiers } from "../util.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow duplicate definitions */
export class NoDuplicateDefinitions implements Value {
  constructor(
    readonly allowDefinitions: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
    readonly allowFootnoteDefinitions: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
    readonly checkFootnoteDefinitions: boolean,
  ) {}

  static get LISTENERS(): Lasting<Listener[]> {
    return NO_DUPLICATE_DEFINITIONS_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("no-duplicate-definitions").recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoDuplicateDefinitions {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoDuplicateDefinitions(
      identifiers(options2, "allowDefinitions", ["//"]),
      identifiers(options2, "allowFootnoteDefinitions", []),
      objectBoolOr(options2, "checkFootnoteDefinitions", true),
    );
  }

  on(listener: usize, node: Node, state: Pinned<Seen>, cx: Pinned<Context>): true | ThrownOutOfRange {
    const identifier = node.identifier();
    const isFootnote = listener === 1;
    let allowed: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>;
    let seen: Pinned<HashMap<Bytes, Node, typeof OfBytes4>>;
    let message: Message;
    if (!isFootnote) {
      allowed = this.allowDefinitions;
      seen = state.definitions;
      message = DUPLICATE_DEFINITION;
    } else {
      if (isFootnote && !this.checkFootnoteDefinitions) return true;
      allowed = this.allowFootnoteDefinitions;
      seen = state.footnoteDefinitions;
      message = DUPLICATE_FOOTNOTE_DEFINITION;
    }
    const allowed2 = allowed;
    if (allowed2.hasBytes(identifier)) return true;
    const first = seen.getOrInsert(identifier, node);
    if (first.eq(node)) return true;
    const firstLine = String(first.start().line);
    const data: [[string, Bytes], [string, Bytes], [string, Bytes], [string, Bytes]] = [
      ["identifier", identifier],
      ["label", isFootnote ? node.label() : trimJsWhitespace(node.label())],
      ["firstLine", bytesNear(firstLine)],
      ["firstLabel", isFootnote ? first.label() : trimJsWhitespace(first.label())],
    ];
    cx.reportNode(node, message, [data[0], data[1], data[2], data[3]]);
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoDuplicateDefinitions, Pinned<Document>>>): void {
    "use inline";
    walk2(this, cx, NoDuplicateDefinitions, Seen.default);
  }
}

const DUPLICATE_DEFINITION: Message = Message.new(
  "duplicateDefinition",
  "Unexpected duplicate definition `{{ identifier }}` (label: `{{ label }}`) found. First defined at line {{ firstLine }} (label: `{{ firstLabel }}`).",
);

const DUPLICATE_FOOTNOTE_DEFINITION: Message = Message.new(
  "duplicateFootnoteDefinition",
  "Unexpected duplicate footnote definition `{{ identifier }}` (label: `{{ label }}`) found. First defined at line {{ firstLine }} (label: `{{ firstLabel }}`).",
);

/** The first definition with each identifier. */
class Seen implements Value {
  constructor(
    readonly definitions: Inline<Pinned<HashMap<Bytes, Node, typeof OfBytes4>>>,
    readonly footnoteDefinitions: Inline<Pinned<HashMap<Bytes, Node, typeof OfBytes4>>>,
  ) {}

  static default(): Pinned<Seen> {
    return Seen.default2();
  }

  static default2(): Seen {
    "use inline";
    return new Seen(HashMap.default2(OfBytes4), HashMap.default2(OfBytes4));
  }
}

const NO_DUPLICATE_DEFINITIONS_LISTENERS: Lasting<Listener[]> = [
  Listener.new("definition", kindsOf([Kind.Definition])),
  Listener.new("footnoteDefinition", kindsOf([Kind.FootnoteDefinition])),
];
