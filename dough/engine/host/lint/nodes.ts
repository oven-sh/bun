"use dough";
// From jsc/bindings/LintNodes.cpp: the nodes that lint/js_plugin/ast.rs writes, and the code paths of lint/code_path/estree.rs
import { copyFixed, floatOf, load32, load64, makeRoom } from "dough";
import * as E from "../../index.ts";
import { Args, JSArray, JSObject, P, PlainObject, realm, Shape } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Ask, decode, Host, newUint32Array, NO_BYTES, shapeOf, two, wordsIn } from "./host.ts";
import type { Bytes, Words } from "./host.ts";
import { Dialect, Layouts, What } from "./layouts.ts";
import { Lazy } from "./lazy.ts";

function outOfStep(): never {
  E.throwType("The tree is not as expected");
}

export function isList(lists: Words, at: int): boolean {
  return at < lists.length && lists[at] < lists.length - at;
}

export function listAt(lists: Words, at: int): Words {
  return lists.subarray(at + 1, at + 1 + lists[at]);
}

export function textOfUnits(units: Words): string {
  let text = "";
  for (const unit of units) text += String.fromCharCode(unit & 0xffff);
  return text;
}

export function picked(items: Words, from: JS[]): JSArray {
  const list = E.newArray([]);
  makeRoom(list.elems, items.length);
  for (const item of items) list.elems.push(from[item]);
  return list;
}

class Tree {
  readonly nodes: Gc<JSObject[]>;
  readonly numbers: Bytes;
  readonly starts: Words;
  readonly ends: Words;
  readonly parents: Words;
  readonly fields: Words;
  readonly lists: Words;
  readonly strings: Words;
  /** The nodes whose properties are in the other order, ascending */
  readonly alternates: Words;
  readonly types: Bytes;
  private readonly extra: Bytes;
  private extraText: string | null = null;
  private readonly absent: JS;
  private readonly isTypeScript: boolean;

  constructor(
    private readonly host: Host,
    private readonly layouts: Layouts,
    bytes: Bytes,
  ) {
    const words = wordsIn(bytes);
    if (words.length < 8) outOfStep();
    const count = words[0];
    let at = 8 + words[4] * 2;
    const end = at + count * 3 + words[1] + words[2] + words[3] + words[6];
    if (end * 4 + count + words[5] > bytes.length) outOfStep();
    const part = (length: u32): Words => words.subarray(at, (at += length));
    this.numbers = bytes.subarray(32, at * 4);
    this.starts = part(count);
    this.ends = part(count);
    this.parents = part(count);
    this.fields = part(words[1]);
    this.lists = part(words[2]);
    this.strings = part(words[3]);
    this.alternates = part(words[6]);
    this.types = bytes.subarray(end * 4, end * 4 + count);
    this.extra = bytes.subarray(end * 4 + count, end * 4 + count + words[5]);
    this.nodes = new Array<JSObject>(count).fill(E.NOBODY);
    this.absent = host.isOxlint ? null : undefined;
    this.isTypeScript = layouts.family(layouts.dialect) === Dialect.TypeScript;
  }

  /** What is in a node has a higher number, and is made before it. */
  private node(id: u32): JS {
    const node = id < this.nodes.length ? this.nodes[id] : outOfStep();
    return node === E.NOBODY ? undefined : node;
  }

  private list(at: u32): JSArray {
    const lists = this.lists, list = E.newArray([]);
    if (!isList(lists, at)) outOfStep();
    makeRoom(list.elems, lists[at]);
    for (let i = at + 1; i <= at + lists[at]; i++) list.elems.push(lists[i] === 0 ? null : this.node(lists[i]));
    return list;
  }

  private text(number: u32): string {
    if (number * 2 + 1 >= this.strings.length) outOfStep();
    const from = this.strings[number * 2], to = this.strings[number * 2 + 1];
    return from < 0x80000000 ? this.host.slice(from, to) : (this.extraText ??= decode(this.extra)).slice(from - 0x80000000, to);
  }

  private part(at: int, start: u32, end: u32): JS {
    return at >= this.lists.length || (this.lists[at] & 15) > 7 ? outOfStep() : this.value(this.lists[at], start, end);
  }

  /** Of the one or two words at `at` in the lists */
  private made(tag: u32, at: u32, start: u32, end: u32): JS {
    const first = this.part(at, start, end), second = tag > 10 ? "" : this.part(at + 1, start, end), plain = realm.objectProto;
    if (tag === 9) return this.isTypeScript ? two(shapeOf(plain, "flags pattern"), second, first) : two(shapeOf(plain, "pattern flags"), first, second);
    if (tag === 10) return this.isTypeScript ? two(shapeOf(plain, "cooked raw"), first, second) : two(shapeOf(plain, "raw cooked"), second, first);
    if (typeof first !== "string" || typeof second !== "string") outOfStep();
    if (tag > 10) return E.bigFromString(first) ?? outOfStep();
    return E.attempt<JS>(() => E.newRegExp(E.patternOf(first, second)), () => null);
  }

  value(word: u32, start: u32, end: u32): JS {
    const number = word >>> 4;
    switch (word & 15) {
      case 0:
        if (number < 2) return number === 0 ? this.absent : null;
        if (number < 4) return number === 3;
        return number === 4 ? this.host.slice(start, end) : this.host.slice(start + 1, Math.max(end - 1, 0));
      case 1:
        return this.node(number);
      case 2:
        return this.list(number);
      case 3:
        return this.text(number);
      case 4:
        return number < this.layouts.strings.length ? this.layouts.strings[number] : outOfStep();
      case 5:
        return number;
      case 6:
        return number * 8 + 8 > this.numbers.length ? outOfStep() : floatOf(load64(this.numbers, number * 8));
      case 7:
        return isList(this.lists, number) ? textOfUnits(listAt(this.lists, number)) : outOfStep();
      default:
        return this.made(word & 15, number, start, end);
    }
  }
}

function makeNodes(host: Host, layouts: Layouts, bytes: Bytes): Gc<JSObject[]> {
  if (!layouts.isLoaded) outOfStep();
  const tree = new Tree(host, layouts, bytes), dialect = layouts.dialect, { nodes, types, fields, parents, alternates } = tree;
  let at = 0;
  for (let id = 0; id < types.length; id++) {
    if (types[id] >= layouts.types.length || parents[id] >= types.length) outOfStep();
    at += layouts.layout(dialect, types[id]).fieldCount;
  }
  if (at > fields.length) outOfStep();
  const parentSlots = new Uint8Array(types.length);
  let alternatesLeft = alternates.length;
  for (let id = types.length - 1; id >= 0; id--) {
    const layout = layouts.layout(dialect, types[id]), start = tree.starts[id], end = tree.ends[id];
    at -= layout.fieldCount;
    let which = 0;
    for (let i = 0, bit = 0; layout.leftOut !== 0 && i < layout.fieldCount; i++) {
      if (((layout.leftOut >>> i) & 1) !== 0) which |= (fields[at + i] !== 0 ? 1 : 0) << bit++;
    }
    const isAlternate = alternatesLeft > 0 && alternates[alternatesLeft - 1] === id;
    if (isAlternate) alternatesLeft--;
    const template = layouts.templateFor(layout, dialect, types[id], which & 15, isAlternate && layout.alternate.length > 0), own = template.own;
    const node = new Lazy(template.shape, template.slots.length), slots = node.slots;
    copyFixed(slots, 0, template.slots, 0, template.slots.length);
    parentSlots[id] = template.parent;
    for (let i = 0; i < own.length; i += 2) {
      const what = own[i + 1];
      slots[own[i]] = what < What.Type ? tree.value(fields[at + what], start, end) : what === What.Start ? start : what === What.End ? end : E.newPair(start, end);
    }
    nodes[id] = node;
  }
  for (let id = 1; id < types.length; id++) nodes[id].setSlot(parentSlots[id], nodes[parents[id]]);
  host.nodes = nodes;
  host.nodeStarts = tree.starts;
  host.nodeEnds = tree.ends;
  host.nodeParents = parents;
  return nodes;
}

/** `listen(words, length)` gives `[calls, nodes]`. See lint/js_plugin/calls.rs. */
export function listen(host: Host, layouts: Layouts, args: Args): JS {
  const refuse = (): never => E.throwType("The calls are not as expected"), words = args.at(0), length = args.at(1);
  if (!(words instanceof E.TypedArray) || words.kind !== E.Elem.U32 || typeof length !== "number" || !host.isLinting) return refuse();
  const bytes = host.ask(Ask.Listen, words.bytes().subarray(0, (length >>> 0) * 4)) ?? NO_BYTES;
  if (bytes.length < 8) return refuse();
  const tree = 8 + load32(bytes, 0) * 4;
  if (tree % 8 !== 0 || tree + load32(bytes, 4) !== bytes.length) return refuse();
  const calls = newUint32Array(bytes.subarray(8, tree));
  if (tree === bytes.length) return E.newPair(calls, undefined);
  const copy = E.newArray([]);
  for (const node of makeNodes(host, layouts, bytes.subarray(tree))) copy.elems.push(node);
  return E.newPair(calls, copy);
}

/** `shape(prototype, keys, first, hidden = 0)` gives an object to make others like. */
export function shape(args: Args): JS {
  const proto = args.at(0), keys = args.at(1), hidden = args.at(3);
  if (!(proto instanceof JSObject) || !(keys instanceof JSArray) || keys.length === 0 || keys.length > 64) E.throwType("Expected a prototype and keys");
  const count = keys.length, shown = count - (typeof hidden === "number" ? hidden >>> 0 : 0), made = new PlainObject(E.rootShape(proto), count);
  for (let i = 0; i < count; i++) made.defineOrThrow(E.toKey(E.getIndex(keys, i)), E.dataDesc(i === 0 ? args.at(2) : undefined, i < shown ? P.All : 0));
  return made;
}

const PATH = 7, SEGMENT = 8, REACHABLE = 1, USED = 2;

/** `codePaths(shapes, origins)` gives `[codePaths, segments, events]`. */
export function codePaths(host: Host, args: Args): JS {
  const refuse = (): never => E.throwType("The code paths are not as expected"), given = args.at(0), names = args.at(1);
  if (!(given instanceof JSArray) || !(names instanceof JSArray) || !host.isLinting) return refuse();
  const bytes = host.ask(Ask.CodePaths) ?? NO_BYTES, words = wordsIn(bytes);
  const shapes = [5, 4, 7, 2].map((size, i): Shape => {
    const like = E.getIndex(given, i);
    return like instanceof PlainObject && like.shape.count === size && !like.shape.isDict ? like.shape : refuse();
  });
  const origins = E.listFrom(names);
  if (words.length < 4) return refuse();
  const pathCount = words[1], segmentCount = words[2], pathsAt = 4 + words[0] * 4, segmentsAt = pathsAt + pathCount * PATH, listsAt = segmentsAt + segmentCount * SEGMENT;
  if (listsAt + words[3] > words.length) return refuse();
  const lists = words.subarray(listsAt, listsAt + words[3]);
  const isUsed = (segment: int): boolean => segment < segmentCount && (words[segmentsAt + segment * SEGMENT + 2] & USED) !== 0;
  const paths: JS[] = [], segments: JS[] = [];
  const listOf = (at: u32, isOfPaths: boolean): JS => {
    if (!isList(lists, at) || !listAt(lists, at).every(item => (isOfPaths ? item < pathCount : isUsed(item)))) return refuse();
    return isOfPaths ? picked(listAt(lists, at), paths) : picked(listAt(lists, at), segments);
  };
  for (let i = 0; i < pathCount; i++) paths.push(new PlainObject(shapes[0], 5));
  for (let i = 0; i < segmentCount; i++) segments.push(isUsed(i) ? new PlainObject(shapes[2], 7) : undefined);
  for (let i = 0; i < pathCount; i++) {
    const it = words.subarray(pathsAt + i * PATH), path = (paths[i] as PlainObject).slots, internal = new PlainObject(shapes[1], 4);
    if (it[0] >= origins.length || it[1] > pathCount || !isUsed(it[2])) return refuse();
    path[0] = "s" + (i + 1);
    path[1] = origins[it[0]];
    path[2] = it[1] === 0 ? null : paths[it[1] - 1];
    path[3] = listOf(it[6], true);
    path[4] = internal;
    internal.slots[0] = segments[it[2]];
    for (let k = 1; k < 4; k++) internal.slots[k] = listOf(it[k + 2], false);
  }
  for (let i = 0; i < segmentCount; i++) {
    if (!isUsed(i)) continue;
    const it = words.subarray(segmentsAt + i * SEGMENT), segment = (segments[i] as PlainObject).slots;
    if (it[0] >= pathCount) return refuse();
    segment[0] = "s" + (it[0] + 1) + "_" + it[1];
    for (let k = 1; k < 5; k++) segment[k] = listOf(it[k + 2], false);
    segment[5] = (it[2] & REACHABLE) !== 0;
    segment[6] = two(shapes[3], true, listOf(it[7], false));
  }
  return E.arrayOf([E.arrayOf(paths), E.arrayOf(segments), newUint32Array(bytes.subarray(16, pathsAt * 4))]);
}
