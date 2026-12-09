"use dough";
// For js/snapshots.js
import { EMPTY, heapMade, isAtom, isInParts, placeOf, sizeWithParts, TextBuilder } from "dough";
import { seedRandomNumbers } from "../builtins/math.ts";
import * as E from "../index.ts";
import { JSObject, P, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { statistics } from "./census.ts";
import { sizeOfHistogram } from "./histogram.ts";
import { allocatorDump, allocatorStatistics, freeOfCharge } from "./allocator.ts";
import { Shown } from "./shown.ts";
import { Heap, Sort, surroundingsOf, withHeap } from "./survey.ts";
import { Named } from "./printable.ts";
import { expose } from "./system.ts";
import { sizeOfCoder } from "./zlib.ts";

const LONGEST_TEXT = 1024;

class Texts {
  private readonly all: (JS | Empty)[] = [];
  private readonly numbers = new Map<string, int>();

  numberOf(text: string): int {
    const known = this.numbers.get(text);
    if (known !== undefined) return known;
    this.numbers.set(text, this.all.length);
    return this.all.push(text) - 1;
  }

  list(): JS {
    return E.newArray(this.all.slice());
  }
}

function graph(heap: Heap): JS {
  const classes = new Texts();
  const labels = new Texts();
  const keys = new Texts();
  const nodes: (JS | Empty)[] = [0, 0, classes.numberOf("<root>"), Sort.Part, labels.numberOf(""), 0];
  const edges: (JS | Empty)[] = [];
  const shown = new Shown(heap);
  const addEdges = (from: int, number: int): int =>
    shown.eachEdge(from, (to, kind, key) => void edges.push(number, to + 1, kind, typeof key === "number" ? 0 + key : keys.numberOf(key)));
  addEdges(heap.count, 0);
  shown.each(i => {
    const name = classes.numberOf(heap.shownNameAt(i));
    nodes.push(i + 1, addEdges(i, i + 1), name, heap.sorts[i], labels.numberOf(heap.labelAt(i)), placeOf(heap.all.values[i]));
  });
  return E.newArray([E.newArray(nodes), E.newArray(edges), classes.list(), keys.list(), labels.list(), heap.numberOf(realm.global) + 1]);
}

const FIELDS = 7;
const NODE_TYPES = [9, 0, 3, 5, 2, 12, 13, 14, 3, 4, 4, 0, 0, 0];
const EDGE_TYPES = [3, 2, 1, 0];

function nameForV8(heap: Heap, i: int): string {
  const v = heap.all.values[i];
  if (typeof v === "string") return v.length < 1 << 20 ? v.slice(0, LONGEST_TEXT) : "";
  if (heap.sorts[i] === Sort.Symbol) return "Symbol(" + ((v as E.JSSymbol).description ?? "") + ")";
  if (heap.sorts[i] === Sort.Scope) return "system / JSLexicalEnvironment";
  return (heap.sorts[i] === Sort.Function ? heap.labelAt(i) : "") || heap.shownNameAt(i);
}

function addAfterComma(out: TextBuilder, n: int): void {
  out.addCode(44);
  if (n <= 2147483647) out.addInt(n | 0);
  else out.addNumber(0 + n);
}

/** The numbers of nodes and edges as texts, how many there are of each, and the strings */
function graphForV8(heap: Heap): JS {
  const texts = new Texts();
  const nodes = new TextBuilder();
  const edges = new TextBuilder();
  const shown = new Shown(heap);
  let count = 1, edgeCount = 2;
  const add = (from: int, type: int, name: string, id: int): void => {
    const before = edgeCount;
    const size = shown.eachEdge(from, (to, kind, key) => {
      addAfterComma(edges, EDGE_TYPES[kind]);
      addAfterComma(edges, typeof key === "number" ? key : texts.numberOf(key));
      addAfterComma(edges, FIELDS * (shown.placeOf(to) + 2));
      edgeCount++;
    });
    addAfterComma(nodes, type);
    addAfterComma(nodes, texts.numberOf(name));
    addAfterComma(nodes, id);
    addAfterComma(nodes, size);
    addAfterComma(nodes, edgeCount - before);
    nodes.add(",0,0");
    count++;
  };
  nodes.add("9," + texts.numberOf("") + ",1,0,2,0,0");
  edges.add("1,0," + FIELDS + ",5,0," + FIELDS * (shown.placeOf(Math.max(heap.numberOf(realm.global), 0)) + 2));
  add(heap.count, NODE_TYPES[Sort.Part], "(GC roots)", 2);
  shown.each(i => {
    const sort = heap.sorts[i], name = nameForV8(heap, i);
    add(i, sort === Sort.Object && name === "RegExp" ? 6 : NODE_TYPES[sort], name, i + 3);
  });
  return E.newArray([nodes.finish(), edges.finish(), count, edgeCount, texts.list()]);
}

/** The host keeps nothing in it. */
function isOfScripts(o: JSObject): boolean {
  if (o instanceof E.JSFunction || o instanceof E.JSArray) return true;
  return (o instanceof E.PlainObject || !(o instanceof E.Loose)) && (o.shape.proto === realm.objectProto || o.shape.proto === null);
}

function sizeOf(v: JS): int {
  if (!(v instanceof JSObject || typeof v === "string" || v instanceof E.JSSymbol || v instanceof E.JSBigInt)) return 0;
  const fixed = Math.max(sizeOfHistogram(v), sizeOfCoder(v));
  if (fixed >= 0) return fixed;
  if (!(v instanceof JSObject) || isOfScripts(v)) return sizeWithParts(v) || (typeof v === "string" ? 16 + v.length : 16);
  const part = surroundingsOf(v);
  if (part !== null) return withHeap(heap => heap.sizeAt(0), part);
  return withHeap(heap => (heap.numberOf(v) >= 0 ? heap.sizeAt(heap.numberOf(v)) : 16));
}

/** What the host keeps for its own scripts counts on being called by them. */
function protectedObjects(heap: Heap): JS {
  const all: (JS | Empty)[] = [realm.global];
  for (const i of heap.protectedOnes()) {
    const o = heap.objectAt(i), source = o instanceof E.Closure ? o.code.source : null;
    if (source !== null && !source.isInternal && !source.isTwin) all.push(o);
  }
  return E.newArray(all);
}

/** The name of its class, its prototype, the names of what it keeps in slots, and where its shape is */
function layoutOf(o: JSObject): JS {
  const names: JS[] = [];
  for (const key of o.shape.table.keys.slice(0, o.shape.count)) {
    if (key === EMPTY || (key instanceof E.JSSymbol && key.isPrivate)) continue;
    if (!(o.slot(o.shape.find(key as E.Key)) instanceof E.Deferred)) names.push(E.keyText(key as E.Key));
  }
  return E.arrayOf([o instanceof Named ? o.nativeName() : o instanceof E.JSFunction ? "Function" : o.className(), o.shape.proto, E.arrayOf(names), placeOf(o.shape)]);
}

export function exposeSnapshots(b: JSObject): void {
  expose(b, "heapStatistics", 1, (self, args) => {
    const made = heapMade(), sample = args.at(0);
    if (!(sample instanceof E.Closure)) return E.throwType("Expected a function");
    let allocator: JS = null;
    const all = freeOfCharge(() => statistics(sample, () => void (allocator = allocatorStatistics(made))));
    all.append("mimalloc", allocator, P.All);
    return all;
  });
  expose(b, "heapDump", 2, (self, args) => allocatorDump(E.toNumber(args.at(0)), args.at(1) === true));
  expose(b, "heapGraph", 0, () => withHeap(graph));
  expose(b, "heapGraphForV8", 0, () => withHeap(graphForV8));
  expose(b, "sizeInHeap", 1, (self, args) => sizeOf(args.at(0)));
  expose(b, "protectedObjects", 0, () => withHeap(protectedObjects));
  expose(b, "placeInHeap", 1, (self, args) => placeOf(args.at(0)));
  expose(b, "layoutOf", 1, (self, args) => layoutOf(E.toObject(args.at(0))));
  expose(b, "isRope", 1, (self, args) => typeof args.at(0) === "string" && isInParts(args.at(0) as string));
  expose(b, "isAtom", 1, (self, args) => typeof args.at(0) === "string" && isAtom(args.at(0) as string));
  expose(b, "seedRandomNumbers", 1, (self, args) => void seedRandomNumbers(E.toNumber(args.at(0)) >>> 0));
}
