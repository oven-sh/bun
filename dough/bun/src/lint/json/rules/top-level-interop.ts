"use on demand";
"use among threads";
import type { Cx } from "../../context.ts";
import { LANGUAGES } from "../index.ts";
import { Document, NodeKind } from "../tree.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Require the JSON top-level value to be an array or object */
export class TopLevelInterop implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Json, "top-level-interop", Kind.Problem).withLanguages(LANGUAGES);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): TopLevelInterop {
    return new TopLevelInterop();
  }

  start(file: File): Document | null {
    "use inline";
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<TopLevelInterop, Document>>): void {
    const body = cx.state.body();
    if (body === null || (body !== null && (body.entry.kind === NodeKind.Object || body.entry.kind === NodeKind.Array))) return;
    const kind =
      body !== null && body.entry.kind === NodeKind.String
        ? "String"
        : body !== null && body.entry.kind === NodeKind.Number
          ? "Number"
          : body !== null && body.entry.kind === NodeKind.Boolean
            ? "Boolean"
            : body !== null && body.entry.kind === NodeKind.Null
              ? "Null"
              : body !== null && body.entry.kind === NodeKind.Identifier
                ? "Identifier"
                : body !== null && body.entry.kind === NodeKind.NaN
                  ? "NaN"
                  : "Infinity";
    const document = Span.new(0, cx.state.text.length >>> 0);
    // ESLint enters the document before its body, which can have the same span.
    cx.report(document, TOP_LEVEL).data("type", kind).listenedOn(Span.new(0, 0xffffffff)).drop();
  }
}

const TOP_LEVEL: Message = Message.new("topLevel", "Top level item should be array or object, got '{{type}}'.");
