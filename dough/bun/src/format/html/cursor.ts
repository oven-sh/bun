"use on demand";
"use among threads";
import { pinned, vecOf } from "../../../rust/vec.ts";
import { type Region, RegionKind } from "../cursor.ts";
import { Kind } from "./ast.ts";
import type { Span as HtmlLexerSpan } from "./lexer.ts";
import type { Tree } from "./utilities.ts";
import { Span as LintSpanSpan } from "../../lint/span.ts";

export function equalsTarget(target: Target, target2: Target): boolean {
  switch (target.kind) {
    case TargetKind.Node:
      return target2.kind === TargetKind.Node && target.value === target2.value;
    case TargetKind.InStartTag:
      return target2.kind === TargetKind.InStartTag && target.value.equals(target2.value);
    case TargetKind.LetInitializer:
      return target2.kind === TargetKind.LetInitializer && target.value === target2.value;
  }
}

/** A node in Prettier's sense. */
export const enum TargetKind {
  Node,
  /** An attribute or a comment in a start tag. */
  InStartTag,
  /** The `init` of an `@let` declaration. */
  LetInitializer,
}
export type Target =
  | { readonly kind: TargetKind.Node; readonly value: u32 }
  | { readonly kind: TargetKind.InStartTag; readonly value: HtmlLexerSpan }
  | { readonly kind: TargetKind.LetInitializer; readonly value: u32 };

/** The cursor's position. */
export const enum CursorKind {
  /** There's no cursor. */
  Nowhere,
  /** In a node without children. */
  In,
  /** `null` means the start or the end of the text. */
  Between,
}
export type Cursor =
  | { readonly kind: CursorKind.Nowhere }
  | { readonly kind: CursorKind.In; readonly value: Target }
  | { readonly kind: CursorKind.Between; readonly before: Target | null; readonly after: Target | null };

function spanOf(tree: Pinned<Tree>, target: Target): HtmlLexerSpan {
  switch (target.kind) {
    case TargetKind.Node: {
      const id = target.value;
      return tree.nodes.room[id].span;
    }
    case TargetKind.InStartTag:
      return target.value;
    case TargetKind.LetInitializer: {
      const id = target.value;
      return tree.nodes.room[id].nameSpan;
    }
  }
}

/** `getChildren`, in the order of the visitor keys. */
function forEachChild(tree: Pinned<Tree>, target: Target, visit: (a: Target) => void): void {
  if (target.kind !== TargetKind.Node) return;
  const id = target.value;
  const kind = tree.nodes.room[id].kind;
  if (kind === Kind.Element) {
    for (const item of tree.withAttrs(id)) visit({ kind: TargetKind.InStartTag, value: item.span });
    for (const item of tree.withStartTagComments(id)) visit({ kind: TargetKind.InStartTag, value: item.span });
  } else if (kind === Kind.AngularLetDeclaration) {
    visit({ kind: TargetKind.LetInitializer, value: id });
  }
  const iterator = pinned(tree.children(id));
  for (let child: u32 | null = iterator.iteratorNext(); child !== null; child = iterator.iteratorNext()) {
    visit({ kind: TargetKind.Node, value: child });
  }
  const parameters = tree.parameters(id);
  const all: Lasting<u32[]> = parameters !== null ? [parameters] : [];
  for (const item of all) visit({ kind: TargetKind.Node, value: item });
}

/** `getCursorLocation`. `tree` must be as parsed, before preprocessing. */
export function locate(tree: Pinned<Tree>, offset: u32): Cursor {
  const containing = pinned(vecOf<Target>([{ kind: TargetKind.Node, value: tree.root }]));
  // The nodes that contain the cursor, each after its parent.
  let index: usize = 0;
  for (;;) {
    if (index >= containing.length) break;
    const node = containing.room[index];
    forEachChild(tree, node, child => {
      const span = spanOf(tree, child);
      if (span.start <= offset && offset <= span.end) {
        containing.push(child);
        return;
      }
    });
    index++;
  }
  if (containing.length > 0) {
    const innermost = containing.room[containing.length - 1];
    let isLeaf: boolean = true;
    forEachChild(tree, innermost, given => {
      isLeaf = false;
    });
    if (isLeaf) return { kind: CursorKind.In, value: innermost };
  }
  let before: Target | null = null as Target | null;
  let after: Target | null = null as Target | null;
  for (;;) {
    const node = containing.length > 0 ? containing.pop() : null;
    if (!(node !== null && (before === null || after === null))) break;
    const hasBefore = before !== null;
    const hasAfter = after !== null;
    forEachChild(tree, node, child => {
      const span = spanOf(tree, child);
      if (!hasBefore && span.end <= offset) {
        const target = before;
        if (target === null || span.end > spanOf(tree, target).end) before = child;
      }
      if (!hasAfter && span.start >= offset) {
        const target = after;
        if (target === null || span.start < spanOf(tree, target).start) {
          after = child;
          return;
        }
      }
    });
  }
  return { kind: CursorKind.Between, before, after };
}

/**
 * Returns the part of the text that the marks enclose. `tree` must be as printed, because that's when Prettier
 * reads the nodes' spans.
 */
export function cursorRegion(self: Cursor, tree: Pinned<Tree>): Region | null {
  switch (self.kind) {
    case CursorKind.Nowhere:
      return null;
    case CursorKind.In: {
      const node = self.value;
      const span = spanOf(tree, node);
      return { kind: RegionKind.Node, value: LintSpanSpan.new(span.start, span.end) };
    }
    case CursorKind.Between: {
      const { before, after } = self;
      let span: LintSpanSpan | null;
      if (before !== null) {
        const span2 = spanOf(tree, before);
        span = LintSpanSpan.new(span2.start, span2.end);
      } else {
        span = null;
      }
      let span2: LintSpanSpan | null;
      if (after !== null) {
        const span = spanOf(tree, after);
        span2 = LintSpanSpan.new(span.start, span.end);
      } else {
        span2 = null;
      }
      return { kind: RegionKind.Between, before: span, after: span2 };
    }
  }
}
