"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes } from "../../../../rust/bytes.ts";
import { Vec } from "../../../../rust/vec.ts";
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
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unused definitions */
export class NoUnusedDefinitions implements Value {
  constructor(
    readonly allowDefinitions: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
    readonly allowFootnoteDefinitions: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
    readonly checkFootnoteDefinitions: boolean,
  ) {}

  static get LISTENERS(): Lasting<Listener[]> {
    return NO_UNUSED_DEFINITIONS_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("no-unused-definitions").recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoUnusedDefinitions {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoUnusedDefinitions(
      identifiers(options2, "allowDefinitions", ["//"]),
      identifiers(options2, "allowFootnoteDefinitions", []),
      objectBoolOr(options2, "checkFootnoteDefinitions", true),
    );
  }

  on(listener: usize, node: Node, state: Pinned<Seen>, cx: Pinned<Context>): true | ThrownOutOfRange {
    const identifier = node.identifier();
    switch (listener) {
      case 0:
      case 1:
        state.usedIdentifiers.insert(identifier);
        break;
      case 2:
        state.usedFootnoteIdentifiers.insert(identifier);
        break;
      case 3: {
        if (!this.allowDefinitions.hasBytes(identifier)) state.definitions.push(node);
        break;
      }
      case 4:
        if (this.checkFootnoteDefinitions) {
          if (!this.allowFootnoteDefinitions.hasBytes(identifier)) state.footnoteDefinitions.push(node);
        }
        break;
      default:
        for (const definition of state.definitions.all()) {
          const identifier = definition.identifier();
          if (!state.usedIdentifiers.has(identifier)) {
            const label = trimJsWhitespace(definition.label());
            const data: [[string, Bytes], [string, Bytes]] = [
              ["identifier", identifier],
              ["label", label],
            ];
            cx.reportNode(definition, UNUSED_DEFINITION, [data[0], data[1]]);
          }
        }
        for (const definition of state.footnoteDefinitions.all()) {
          const identifier = definition.identifier();
          if (!state.usedFootnoteIdentifiers.has(identifier)) {
            const data: [[string, Bytes], [string, Bytes]] = [
              ["identifier", identifier],
              ["label", definition.label()],
            ];
            cx.reportNode(definition, UNUSED_FOOTNOTE_DEFINITION, [data[0], data[1]]);
          }
        }
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoUnusedDefinitions, Pinned<Document>>>): void {
    "use inline";
    walk2(this, cx, NoUnusedDefinitions, Seen.default);
  }
}

const UNUSED_DEFINITION: Message = Message.new(
  "unusedDefinition",
  "Unexpected unused definition `{{ identifier }}` (label: `{{ label }}`) found.",
);

const UNUSED_FOOTNOTE_DEFINITION: Message = Message.new(
  "unusedFootnoteDefinition",
  "Unexpected unused footnote definition `{{ identifier }}` (label: `{{ label }}`) found.",
);

class Seen implements Value {
  constructor(
    readonly usedIdentifiers: Inline<Pinned<HashSet<Bytes, typeof OfBytes4>>>,
    readonly usedFootnoteIdentifiers: Inline<Pinned<HashSet<Bytes, typeof OfBytes4>>>,
    readonly definitions: Inline<Pinned<Vec<Node>>>,
    readonly footnoteDefinitions: Inline<Pinned<Vec<Node>>>,
  ) {}

  static default(): Pinned<Seen> {
    return Seen.default2();
  }

  static default2(): Seen {
    "use inline";
    return new Seen(
      /* usedIdentifiers */ HashSet.default2(OfBytes4),
      /* usedFootnoteIdentifiers */ HashSet.default2(OfBytes4),
      /* definitions */ new Vec<Node>(),
      /* footnoteDefinitions */ new Vec<Node>(),
    );
  }
}

const NO_UNUSED_DEFINITIONS_LISTENERS: Lasting<Listener[]> = [
  Listener.new("imageReference", kindsOf([Kind.ImageReference])),
  Listener.new("linkReference", kindsOf([Kind.LinkReference])),
  Listener.new("footnoteReference", kindsOf([Kind.FootnoteReference])),
  Listener.new("definition", kindsOf([Kind.Definition])),
  Listener.new("footnoteDefinition", kindsOf([Kind.FootnoteDefinition])),
  Listener.new("root:exit", kindsOf([Kind.Root])),
];
