"use on demand";
"use among threads";
import { type Bytes, cut } from "../../../rust/bytes.ts";
import { Vec, pinned, reversePart } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { Kind, type Tree } from "./parser.ts";
import { Span } from "../../lint/span.ts";

const enum Edge {
  Start,
  End,
}

/** Prettier's `graphqlSourceElements` */
function isSourceElement(kind: Kind): boolean {
  switch (kind) {
    case Kind.OperationDefinition:
    case Kind.FragmentDefinition:
    case Kind.VariableDefinition:
    case Kind.ObjectTypeDefinition:
    case Kind.FieldDefinition:
    case Kind.DirectiveDefinition:
    case Kind.EnumTypeDefinition:
    case Kind.EnumValueDefinition:
    case Kind.InputValueDefinition:
    case Kind.InputObjectTypeDefinition:
    case Kind.SchemaDefinition:
    case Kind.OperationTypeDefinition:
    case Kind.InterfaceTypeDefinition:
    case Kind.UnionTypeDefinition:
    case Kind.ScalarTypeDefinition:
      return true;
    default:
      return false;
  }
}

/**
 * Prettier's `findNodeAtOffset`. Returns true if `root` has a source element at `offset`. `path` is then the path to
 * it, outermost first.
 */
function findNodeAtOffset(tree: Pinned<Tree>, root: u32, offset: u32, edge: Edge, path: Pinned<Vec<u32>>): boolean {
  // For each node in `path`, the children that haven't been visited yet.
  const rest = pinned(new Vec<Lasting<u32[]>>());
  const span = tree.span(root);
  if (!(
    offset > span.end ||
    offset < span.start ||
    (edge === Edge.End && offset === span.start) ||
    (edge === Edge.Start && offset === span.end)
  )) {
    path.push(root);
    rest.push(tree.withChildren(root));
  }
  for (;;) {
    const last = rest.length - 1;
    if (!(rest.length > 0 && path.length > 0)) break;
    const node = path.room[path.length - 1];
    const all = rest.room[last];
    if (all.length > 0) {
      const child = all[0];
      const others = subarray(all, 1);
      rest.room[last] = others;
      const span = tree.span(child);
      if (!(
        offset > span.end ||
        offset < span.start ||
        (edge === Edge.End && offset === span.start) ||
        (edge === Edge.Start && offset === span.end)
      )) {
        path.push(child);
        rest.push(tree.withChildren(child));
      }
    } else {
      if (isSourceElement(tree.kind(node))) return true;
      if (path.length > 0) path.pop();
      if (rest.length > 0) rest.pop();
    }
  }
  return false;
}

/** Prettier's `findSiblingAncestors`. The paths are innermost first. */
function findSiblingAncestors(tree: Pinned<Tree>, startPath: Lasting<u32[]>, endPath: Lasting<u32[]>): [u32, u32] | null {
  if (startPath.length === 0) return null;
  if (endPath.length === 0) return null;
  let startNode: u32 = startPath[0];
  const startAncestors = subarray(startPath, 1);
  let endNode: u32 = endPath[0];
  const endAncestors = subarray(endPath, 1);
  if (startNode === endNode) return [startNode, endNode];
  const start = tree.span(startNode).start;
  for (const ancestor of endAncestors) {
    if (!(tree.span(ancestor).start >= start)) break;
    endNode = ancestor;
  }
  const end = tree.span(endNode).end;
  for (const ancestor of startAncestors) {
    if (!(tree.span(ancestor).end <= end)) break;
    startNode = ancestor;
    if (startNode === endNode) break;
  }
  return [startNode, endNode];
}

/** Returns the part of `text` to format for the range from `start` to `end`. */
export function calculateRange(text: Bytes, tree: Pinned<Tree>, start: usize, end: usize): Span | null {
  // Trim whitespace from both ends of the range.
  if (!(start <= end && end <= text.length)) return null;
  const range = cut(text, start, end);
  const trimmed = trimJsWhitespaceStart(range);
  const isBlank = trimmed.length === 0;
  if (!isBlank) {
    start += range.length - trimmed.length;
    end = start + trimJsWhitespaceEnd(trimmed).length;
  }
  const path = pinned(new Vec<u32>(64));
  if (!findNodeAtOffset(tree, tree.root(), start >>> 0, Edge.Start, path)) return null;
  reversePart(path.room, 0, path.length);
  if (path === null) return null;
  const startPath = path;
  let endPath: Pinned<Vec<u32>>;
  if (isBlank) {
    endPath = startPath.clone();
  } else {
    const path = pinned(new Vec<u32>(64));
    if (!findNodeAtOffset(tree, tree.root(), end >>> 0, Edge.End, path)) return null;
    reversePart(path.room, 0, path.length);
    if (path === null) return null;
    endPath = path;
  }
  const siblingAncestors = findSiblingAncestors(tree, startPath.all(), endPath.all());
  if (siblingAncestors === null) return null;
  const [startNode, endNode] = siblingAncestors;
  const startSpan = tree.span(startNode);
  const endSpan = tree.span(endNode);
  return Span.new(Math.min(startSpan.start, endSpan.start), Math.max(startSpan.end, endSpan.end));
}
