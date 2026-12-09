"use on demand";
import { Vec } from "../../../../rust/vec.ts";
import type { Cow } from "../../alloc/borrow.ts";
import type { DocumentEnd } from "../rewritable-units/document-end.ts";
import type { Element } from "../rewritable-units/element.ts";
import type { Comment } from "../rewritable-units/tokens/comment.ts";
import type { Doctype } from "../rewritable-units/tokens/doctype.ts";
import type { TextChunk } from "../rewritable-units/tokens/text-chunk.ts";
import type { Compound } from "../selectors-vm/parser.ts";

export class ElementContentHandlers implements Value {
  constructor(
    public element: ((a: Pinned<Element>) => void) | null,
    public comments: ((a: Pinned<Comment>) => void) | null,
    public text: ((a: Pinned<TextChunk>) => void) | null,
  ) {}
}

export class DocumentContentHandlers implements Value {
  constructor(
    public doctype: ((a: Pinned<Doctype>) => void) | null,
    public comments: ((a: Pinned<Comment>) => void) | null,
    public text: ((a: Pinned<TextChunk>) => void) | null,
    public end: ((a: Pinned<DocumentEnd>) => void) | null,
  ) {}
}

export class Settings implements Value {
  constructor(
    readonly elementContentHandlers: Pinned<
      Vec<[Cow<Pinned<Vec<Pinned<Vec<Compound>>>>, Pinned<Vec<Pinned<Vec<Compound>>>>>, Pinned<ElementContentHandlers>]>
    >,
    readonly documentContentHandlers: Pinned<Vec<Pinned<DocumentContentHandlers>>>,
  ) {}
}
