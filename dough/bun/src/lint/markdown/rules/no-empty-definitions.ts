"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { ch } from "dough";
import { meta } from "../../../ahead.ts";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import type { OfBuf } from "../../../common/manuals.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, type Node, type ThrownOutOfRange } from "../document.ts";
import { type Context, Listener, kindsOf, walk } from "../listen.ts";
import { identifiers, isOnlyComments } from "../util.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import "../../../model/rustc-hash.ts";
import type { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow empty definitions */
export class NoEmptyDefinitions implements Value {
  constructor(
    readonly allowDefinitions: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
    readonly allowFootnoteDefinitions: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>,
    readonly checkFootnoteDefinitions: boolean,
  ) {}

  static get LISTENERS(): Lasting<Listener[]> {
    return NO_EMPTY_DEFINITIONS_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("no-empty-definitions").recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoEmptyDefinitions {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoEmptyDefinitions(
      identifiers(options2, "allowDefinitions", ["//"]),
      identifiers(options2, "allowFootnoteDefinitions", []),
      objectBoolOr(options2, "checkFootnoteDefinitions", true),
    );
  }

  on(listener: usize, node: Node, given: true, cx: Pinned<Context>): true | ThrownOutOfRange {
    const identifier = node.identifier();
    if (listener === 0) {
      const url = node.url();
      if (url.length === 0 || (url.length === 1 && url[0] === ch("#"))) {
        if (!this.allowDefinitions.hasBytes(identifier)) {
          const label = trimJsWhitespace(node.label());
          const data: [[string, Bytes], [string, Bytes]] = [
            ["identifier", identifier],
            ["label", label],
          ];
          cx.reportNode(node, EMPTY_DEFINITION, [data[0], data[1]]);
        }
      }
      return true;
    }
    if (this.checkFootnoteDefinitions) {
      if (!this.allowFootnoteDefinitions.hasBytes(identifier)) {
        const document = node.document;
        const iterator = pinned(document.mdast.tree.children(node.id));
        let found: boolean = true;
        for (let next: u32 | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
          const child = document.node(next);
          if (!(child.kind() === Kind.Html && isOnlyComments(child.value() ?? NOTHING))) {
            found = false;
            break;
          }
        }
        if (found) {
          const data: [[string, Bytes], [string, Bytes]] = [
            ["identifier", identifier],
            ["label", node.label()],
          ];
          cx.reportNode(node, EMPTY_FOOTNOTE_DEFINITION, [data[0], data[1]]);
        }
      }
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoEmptyDefinitions, Pinned<Document>>>): void {
    walk(this, cx, NoEmptyDefinitions);
  }
}

const EMPTY_DEFINITION: Message = Message.new(
  "emptyDefinition",
  "Unexpected empty definition `{{ identifier }}` (label: `{{ label }}`) found.",
);

const EMPTY_FOOTNOTE_DEFINITION: Message = Message.new(
  "emptyFootnoteDefinition",
  "Unexpected empty footnote definition `{{ identifier }}` (label: `{{ label }}`) found.",
);

const NO_EMPTY_DEFINITIONS_LISTENERS: Lasting<Listener[]> = [
  Listener.new("definition", kindsOf([Kind.Definition])),
  Listener.new("footnoteDefinition", kindsOf([Kind.FootnoteDefinition])),
];
