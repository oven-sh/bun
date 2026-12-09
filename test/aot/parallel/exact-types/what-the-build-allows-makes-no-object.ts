// No read of a Value that the build allows makes an object of it, nor does JSON.stringify. The one that is made is the last line's.
// COUNTER: EmbeddedValuesMadeObjects = 1
import type { Exact, Value, int32 } from "bun";

type Position = Value<{ line: int32; column: int32 }>;
type Located = Exact<{ loc?: Value<{ start: Position; end: Position }>; range?: Value<[int32, int32]> }>;
interface Name extends Located { type: "Name"; text: string }
interface Sum extends Located { type: "Sum"; left: Node; right: Node; isShort?: boolean }
type Node = Name | Sum;

function finish<T extends Node>(line: int32, node: T): T {
  node.loc = { start: { line, column: 1 }, end: { line, column: 5 } };
  node.range = [line, 9];
  return node;
}
function parse(depth: int32): Node {
  if (!depth) return finish(depth, { type: "Name", text: "a" });
  return finish(depth, { type: "Sum", left: parse((depth - 1) | 0), right: parse((depth - 1) | 0), ...(depth > 2 ? null : { isShort: true }) });
}
const show = (at: Position) => `${at.line}:${at.column}`;
function visit(node: Node, out: unknown[]) {
  if (!node.loc || node.range === undefined) return out;
  const { line, column } = node.loc.start;
  out.push(line, column, show({ ...node.loc.end }), node.loc.end.column - node.loc.start.column, node.range[1], "loc" in node, Object.keys(node).length);
  node.loc = { start: { line: node.loc.end.line, column: node.loc.end.column }, end: { line, column } };
  node.range = [node.range[1], node.range[0]];
  if (node.type === "Sum") visit(node.right, visit(node.left, out));
  return out;
}
function widen(node: Node, from: Position) {
  node.range ??= [0, 0];
  const { start: { column }, end: { line } } = node.loc!, [first] = node.range;
  node.loc = line ? { start: { ...from }, end: { ...node.loc!.end, column } } : undefined;
  return [first, node.range.length, typeof node.loc, Math.min(...node.range)];
}
type Mark = Exact<{ at: Position }>;
const mark = { at: { line: 1, column: 2 } } satisfies Mark, marks: Mark[] = [{ at: { ...JSON.parse('{"line":3,"column":4}') } }];
(globalThis as any).kept = [mark, marks];
console.log(widen(parse(1), { line: 7, column: 8 }), mark.at.column, marks.map(({ at: { line } }) => line));
type Cell = Exact<{ name: string; at: Value<{ kind: 0 | 1 | 2 }> }>;
const following = (cell: Cell): int32 => cell.at.kind + 1;
const cell: Cell = { name: "a", at: { kind: 1 } };
const { at: { kind }, ...rest } = cell, { at: { line: lineOfMark } } = mark;
console.log(following(cell), kind, rest, lineOfMark);

const tree = parse(3);
console.log(visit(tree, []).join(), tree.loc?.start.column);
Bun.gc(true);
console.log(JSON.stringify(tree), JSON.stringify([tree, "日本語"], null, 1), JSON.stringify([new Date(0), /a/, { toJSON: () => tree }]));
console.log((tree as any).loc);
