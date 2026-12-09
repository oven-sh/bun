"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, isText } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { type Aim, ToRef, aim, aimed, boxed, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import type { Writer } from "../html/writer.ts";
import type { Stack } from "../stack.ts";
import { isIdentifierName } from "../../lint/utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";

function cloneCode(code: Code): Code {
  switch (code.kind) {
    case CodeKind.Js:
      return { kind: CodeKind.Js, value: code.value.clone() };
    case CodeKind.Body:
      return { kind: CodeKind.Body, content: code.content, parser: code.parser, start: code.start };
  }
}

export function cloneDoc(doc: Doc): Doc {
  switch (doc.kind) {
    case DocKind.Text: {
      const cow = doc.value;
      const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: cow.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
      return { kind: DocKind.Text, value: cow2 };
    }
    case DocKind.Token:
      return { kind: DocKind.Token, value: doc.value };
    case DocKind.List:
      return { kind: DocKind.List, value: pinned(vecOf(doc.value.all().map(x => cloneDoc(x)))) };
    case DocKind.Group:
      return { kind: DocKind.Group, value: boxed<Doc>(cloneDoc(doc.value.value)) };
    case DocKind.Indent:
      return { kind: DocKind.Indent, value: boxed<Doc>(cloneDoc(doc.value.value)) };
    case DocKind.Dedent:
      return { kind: DocKind.Dedent, value: boxed<Doc>(cloneDoc(doc.value.value)) };
    case DocKind.LineSuffix:
      return { kind: DocKind.LineSuffix, value: boxed<Doc>(cloneDoc(doc.value.value)) };
    case DocKind.Fill:
      return { kind: DocKind.Fill, value: pinned(vecOf(doc.value.all().map(x => cloneDoc(x)))) };
    case DocKind.Line:
      return { kind: DocKind.Line };
    case DocKind.Softline:
      return { kind: DocKind.Softline };
    case DocKind.Hardline:
      return { kind: DocKind.Hardline };
    case DocKind.Literalline:
      return { kind: DocKind.Literalline };
    case DocKind.BreakParent:
      return { kind: DocKind.BreakParent };
    case DocKind.Code:
      return { kind: DocKind.Code, value: boxed<Code>(cloneCode(doc.value.value)) };
  }
}

/** Code in another language. It's formatted when the doc is written. */
export const enum CodeKind {
  /** `embed`'s result for a node with `isJS`. */
  Js,
  /** `textToDoc(content, { parser })`, minus trailing line breaks. `start` is its offset in the component. */
  Body,
}
export type Code =
  | { readonly kind: CodeKind.Js; readonly value: Js }
  | { readonly kind: CodeKind.Body; readonly content: Bytes; readonly parser: Parser; readonly start: u32 };

/** The parsers for `<script>` and `<style>` content. */
export const enum Parser {
  TypeScript,
  BabelTs,
  Json,
  Css,
  Scss,
  Less,
}

export const enum JsKind {
  /** `forceIntoExpression` */
  Expression,
  /** `asStatement` */
  Statement,
  /** `asFunction`: a name and parameters. */
  Function,
}

/** The `{` of a tag. */
export const enum Brace {
  InMarkup,
  /** In the value of an attribute, or in a `<textarea>`. */
  InValue,
}

export class Js implements Value {
  constructor(
    /** `getText(node, options, true)` */
    readonly text: Cow<Bytes, Pinned<Buf>>,
    readonly kind: JsKind,
    /** `forceSingleQuote` */
    readonly hasSingleQuotes: boolean,
    /** `forceSingleLine` */
    readonly isOnOneLine: boolean,
    /** `removeParentheses` */
    readonly removeParentheses: boolean,
    /** Svelte resumes parsing right where the code ends and doesn't allow a comment there: `{#each a}`. */
    readonly forbidsTrailingComment: boolean,
    /** Set if the code comes right after a `{`. */
    readonly follows: Brace | null,
  ) {}

  clone(): Js {
    const text = this.text;
    const cow: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: text.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(text.value.bytes())) };
    return new Js(
      /* text */ cow,
      this.kind,
      this.hasSingleQuotes,
      this.isOnOneLine,
      this.removeParentheses,
      this.forbidsTrailingComment,
      this.follows,
    );
  }
}

export const enum DocKind {
  /** A string. Prettier doesn't look inside it. */
  Text,
  Token,
  List,
  Group,
  Indent,
  Dedent,
  LineSuffix,
  Fill,
  Line,
  Softline,
  Hardline,
  Literalline,
  BreakParent,
  Code,
}
export type Doc =
  | { readonly kind: DocKind.Text; readonly value: Cow<Bytes, Pinned<Buf>> }
  | { readonly kind: DocKind.Token; readonly value: string }
  | { readonly kind: DocKind.List; readonly value: Pinned<Vec<Doc>> }
  | { readonly kind: DocKind.Group; readonly value: Gc<Ref<Doc>> }
  | { readonly kind: DocKind.Indent; readonly value: Gc<Ref<Doc>> }
  | { readonly kind: DocKind.Dedent; readonly value: Gc<Ref<Doc>> }
  | { readonly kind: DocKind.LineSuffix; readonly value: Gc<Ref<Doc>> }
  | { readonly kind: DocKind.Fill; readonly value: Pinned<Vec<Doc>> }
  | { readonly kind: DocKind.Line }
  | { readonly kind: DocKind.Softline }
  | { readonly kind: DocKind.Hardline }
  | { readonly kind: DocKind.Literalline }
  | { readonly kind: DocKind.BreakParent }
  | { readonly kind: DocKind.Code; readonly value: Gc<Ref<Code>> };

export function DOC_EMPTY(): Doc {
  return { kind: DocKind.Token, value: "" };
}

export function docText(text: Bytes): Doc {
  "use inline";
  return { kind: DocKind.Text, value: { kind: CowKind.Borrowed, value: text } };
}

export function owned(text: Pinned<Buf>): Doc {
  "use inline";
  return { kind: DocKind.Text, value: { kind: CowKind.Owned, value: text } };
}

export function group(contents: Pinned<Vec<Doc>>): Doc {
  "use inline";
  return { kind: DocKind.Group, value: boxed<Doc>({ kind: DocKind.List, value: contents }) };
}

export function indent(contents: Pinned<Vec<Doc>>): Doc {
  "use inline";
  return { kind: DocKind.Indent, value: boxed<Doc>({ kind: DocKind.List, value: contents }) };
}

export function dedent(contents: Doc): Doc {
  return { kind: DocKind.Dedent, value: boxed<Doc>(contents) };
}

/** Moves the doc out and leaves `EMPTY` in its place. */
function docTake(self: Ref<Doc>): Doc {
  "use inline";
  const old = self.value;
  self.value = DOC_EMPTY();
  return old;
}

/** True if `is` returns true for this doc and for every doc that `is` pushes onto the list. */
function docAll(self: Doc, is: (a: Doc, b: Pinned<Vec<Doc>>) => boolean): boolean {
  const rest = pinned(new Vec<Doc>(192));
  rest.push(self);
  while (rest.length > 0) {
    const doc = rest.pop();
    if (!is(doc, rest)) return false;
  }
  return true;
}

/** Its string, if it's `Text` or `Token`. */
function docAsString(self: Doc): Bytes | null {
  if (self.kind === DocKind.Text) {
    const text = self.value;
    return cowDeref_U8s(text);
  }
  if (self.kind === DocKind.Token) {
    const text = self.value;
    return bytesNear(text);
  }
  return null;
}

/** `isLine` */
export function docIsLine(self: Doc): boolean {
  return docAll(self, (doc, rest) => {
    if (doc.kind === DocKind.Line || doc.kind === DocKind.Softline || doc.kind === DocKind.Hardline) return true;
    if (doc.kind === DocKind.List) {
      const parts = doc.value;
      rest.add(parts.all());
      return true;
    }
    return false;
  });
}

/** `isEmptyDoc` */
export function docIsEmpty(self: Doc): boolean {
  return docAll(self, (doc, rest) => {
    let contents: Gc<Ref<Doc>>;
    switch (doc.kind) {
      case DocKind.Text: {
        const text = doc.value;
        return cowDeref_U8s(text).length === 0;
      }
      case DocKind.Token: {
        const text = doc.value;
        return text === "";
      }
      case DocKind.Line:
      case DocKind.Softline:
        return true;
      case DocKind.List: {
        const parts = doc.value;
        return parts.length === 0;
      }
      case DocKind.Group:
        contents = doc.value;
        break;
      case DocKind.Indent:
        contents = doc.value;
        break;
      case DocKind.Dedent:
        contents = doc.value;
        break;
      case DocKind.LineSuffix:
        contents = doc.value;
        break;
      case DocKind.Fill: {
        const parts = doc.value;
        rest.add(parts.all());
        return true;
      }
      case DocKind.Hardline:
      case DocKind.Literalline:
      case DocKind.BreakParent:
      case DocKind.Code:
        return false;
    }
    rest.push(contents.value);
    return true;
  });
}

/** True for the docs that the plugin trims from a fragment: a line, an all-whitespace string or `breakParent`. */
export function docIsFragmentWhitespace(self: Doc): boolean {
  if (docIsLine(self) || self.kind === DocKind.BreakParent) return true;
  const it = docAsString(self);
  if (it !== null) {
    let found: boolean = true;
    for (const item of it) {
      let holds: boolean;
      switch (item) {
        case 9:
        case 10:
        case 12:
        case 13:
        case 32:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }
  return false;
}

/** True if it prints nothing at all. */
function docPrintsNothing(self: Doc): boolean {
  return docAll(self, (doc, rest) => {
    let contents: Gc<Ref<Doc>>;
    switch (doc.kind) {
      case DocKind.Text: {
        const text = doc.value;
        return cowDeref_U8s(text).length === 0;
      }
      case DocKind.Token: {
        const text = doc.value;
        return text === "";
      }
      case DocKind.List: {
        const parts = doc.value;
        rest.add(parts.all());
        return true;
      }
      case DocKind.Fill: {
        const parts = doc.value;
        rest.add(parts.all());
        return true;
      }
      case DocKind.Group:
        contents = doc.value;
        break;
      case DocKind.Indent:
        contents = doc.value;
        break;
      case DocKind.Dedent:
        contents = doc.value;
        break;
      case DocKind.LineSuffix:
        contents = doc.value;
        break;
      default:
        return false;
    }
    rest.push(contents.value);
    return true;
  });
}

/** Replaces each piece of code that's only an identifier with its text. Returns false if there's any other code. */
export function docReplaceIdentifierCodeWithText(self: Aim<Doc>): boolean {
  const rest = pinned(vecOf([self]));
  while (rest.length > 0) {
    const doc = rest.pop();
    const docAimed = aimed<Doc>(doc);
    switch (docAimed.kind) {
      case DocKind.List: {
        const parts = docAimed.value;
        const all = parts.all();
        for (let i = 0; i < all.length; i++) rest.push(oneOf(all, i));
        break;
      }
      case DocKind.Fill: {
        const parts = docAimed.value;
        const all = parts.all();
        for (let i = 0; i < all.length; i++) rest.push(oneOf(all, i));
        break;
      }
      case DocKind.Group: {
        const contents = docAimed.value;
        rest.push(new ToRef<Doc>(contents));
        break;
      }
      case DocKind.Indent: {
        const contents = docAimed.value;
        rest.push(new ToRef<Doc>(contents));
        break;
      }
      case DocKind.Dedent: {
        const contents = docAimed.value;
        rest.push(new ToRef<Doc>(contents));
        break;
      }
      case DocKind.LineSuffix: {
        const contents = docAimed.value;
        rest.push(new ToRef<Doc>(contents));
        break;
      }
      case DocKind.Code: {
        const code = docAimed.value;
        const x = code.value;
        if (x.kind === CodeKind.Js && x.value.kind === JsKind.Expression && isIdentifierName(cowDeref_U8s(x.value.text))) {
          const text = x.value.text;
          const cow: Cow<Bytes, Pinned<Buf>> = text.kind === CowKind.Borrowed
            ? { kind: CowKind.Borrowed, value: text.value }
            : { kind: CowKind.Owned, value: pinned(Buf.of(text.value.bytes())) };
          aim<Doc>(doc, { kind: DocKind.Text, value: cow });
        } else {
          return false;
        }
        break;
      }
    }
  }
  return true;
}

/** `getParts` */
function docPartsMut(self: Aim<Doc>): Pinned<Vec<Doc>> | null {
  let doc = self;
  for (;;) {
    const toAimed = aimed<Doc>(doc);
    if (toAimed.kind === DocKind.List || toAimed.kind === DocKind.Fill) return toAimed.value;
    if (toAimed.kind === DocKind.Group) {
      const contents = toAimed.value;
      doc = new ToRef<Doc>(contents);
    } else {
      return null;
    }
  }
}

/** `trimLeft` */
export function trimLeft(group: Pinned<Vec<Doc>>, isWhiteSpace: (a: Doc) => boolean): void {
  for (;;) {
    const all = group.all();
    const first =
      positionFrom(0, all.length, i => {
        const doc = all[i];
        return !docIsEmpty(doc) && !isWhiteSpace(doc);
      }) ?? group.length;
    if (first > 0) {
      if (
        !group
          .drain(0, first)
          .all()
          .every(x => docIsEmpty(x))
      ) {
        return;
      }
    } else {
      const parts = group.length > 0 ? docPartsMut(oneOf(group.room, 0)) : null;
      if (parts !== null) group = parts;
      else return;
    }
  }
}

/** `trimRight` */
export function trimRight(group: Pinned<Vec<Doc>>, isWhiteSpace: (a: Doc) => boolean): void {
  for (;;) {
    // One more than `lastNonWhitespace`.
    const all = group.all();
    const x = lastPositionFrom(0, all.length, i => {
      const doc = all[i];
      return !docIsEmpty(doc) && !isWhiteSpace(doc);
    });
    const trimmedLen = x !== null ? x + 1 : 0;
    if (trimmedLen < group.length) {
      if (!group.drainFrom(trimmedLen).every(x => docIsEmpty(x))) return;
    } else {
      const last = group.length - 1;
      const parts = group.length > 0 ? docPartsMut(oneOf<Doc>(group.room, last)) : null;
      if (parts !== null) group = parts;
      else return;
    }
  }
}

/** True if `doc` ends with a line that only breaks if its group breaks. */
function endsWithSoftLine(doc: Doc): boolean {
  for (;;) {
    let doc2: Doc;
    matched: {
      let parts: Pinned<Vec<Doc>>;
      switch (doc.kind) {
        case DocKind.Line:
        case DocKind.Softline:
          return true;
        case DocKind.List:
          parts = doc.value;
          break;
        case DocKind.Fill:
          parts = doc.value;
          break;
        case DocKind.Indent:
          doc2 = doc.value.value;
          break matched;
        case DocKind.Dedent:
          doc2 = doc.value.value;
          break matched;
        default:
          return false;
      }
      let left = parts.all();
      let last: Doc | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 0, left2.length - 1);
        const svelteDocDoc = left2[left2.length - 1];
        const svelteDocDocString = docAsString(svelteDocDoc);
        if (!!(svelteDocDocString !== null && isText(svelteDocDocString, ""))) continue;
        last = svelteDocDoc;
        break;
      }
      if (last !== null) doc2 = last;
      else return false;
    }
    doc = doc2;
  }
}

/** Context for `write`. */
export class Write implements Value {
  constructor(
    /** Writes embedded code. */
    readonly code: (a: Code, b: Pinned<Writer>) => void,
    public stack: Pinned<Stack>,
  ) {}
}

/** Writes `doc` and frees each part as soon as it's written, because the written form takes as much memory again. */
export function write(doc: Doc, out: Pinned<Writer>, context: Pinned<Write>): void {
  if (!context.stack.hasRoom()) return;
  switch (doc.kind) {
    case DocKind.Text: {
      const text = doc.value;
      out.string(cowDeref_U8s(text));
      return;
    }
    case DocKind.Token: {
      const text = doc.value;
      if (text !== "") {
        out.token(text);
        return;
      }
      return;
    }
    case DocKind.List: {
      const parts = doc.value;
      for (const part of parts.taken().all()) write(part, out, context);
      // The writer counts any start/end pair as content, even an empty one.
      return;
    }
    case DocKind.Group: {
      const contents = doc.value;
      if (docPrintsNothing(contents.value)) return;
      const docContents = doc.value;
      const id = endsWithSoftLine(docContents.value) ? out.newGroupId() : null;
      out.startGroupWith(false, id);
      write(docTake(docContents), out, context);
      out.endGroup();
      if (id !== null) {
        out.noteLineAtEndOfGroup(id);
        return;
      }
      return;
    }
    case DocKind.Indent: {
      const contents = doc.value;
      out.startIndent();
      write(docTake(contents), out, context);
      out.endIndent();
      return;
    }
    case DocKind.Dedent: {
      const contents = doc.value;
      out.startDedent();
      write(docTake(contents), out, context);
      out.endDedent();
      return;
    }
    case DocKind.LineSuffix: {
      const contents = doc.value;
      out.startLineSuffix();
      write(docTake(contents), out, context);
      out.endLineSuffix();
      return;
    }
    case DocKind.Fill: {
      const parts = doc.value;
      out.startFill();
      for (const part of parts.taken().all()) {
        out.startItem();
        write(part, out, context);
        out.endItem();
      }
      out.endFill();
      return;
    }
    case DocKind.Line:
      out.lineOrLiteralSpace();
      return;
    case DocKind.Softline:
      out.softline();
      return;
    case DocKind.Hardline:
      out.hardline();
      return;
    case DocKind.Literalline:
      out.text(letters("\n"));
      return;
    case DocKind.BreakParent:
      out.breakParent();
      return;
    case DocKind.Code: {
      const code = doc.value;
      context.code(code.value, out);
      // A comment in the code that's deferred to the end of the line must not move past the `}`:
      // `{a[0 // b\n]}`.
      if (code.value.kind === CodeKind.Js) {
        out.lineSuffixBoundary();
        return;
      }
      return;
    }
  }
}
