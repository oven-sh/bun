"use dough";
"use on demand";
// A graph and its plan as plain numbers, so that another thread can get from the one to the other.
import { Goods } from "../index.ts";
import type { Letter } from "../index.ts";
import { g, Pool } from "./graph.ts";

/** What planning has to know besides the graph. */
export const enum Term {
  Id,
  Gate,
  OwnGate,
  IsDeep,
  IsCalled,
  /** One more than the constant that is the realm, if there are several. */
  Realm,
  AdmitsOwner,
  Deepest,
  /** How many arguments have to be there, if that is to be tested. */
  Enough,
  /** Three more than `Takes`, if that is to be tested */
  Takes,
  DropsDoubts,
  KeepsRows,
  KeepsApart,
  Tallies,
  /** The counter of its calls, or 0 */
  CalledAt,
  /** How many constants there are. */
  Sewn,
  /** By code. */
  Registers,
}
export const terms = new Pool();

const HEAD = 4;
const blocks = new Pool();

function putList(list: i32[]): void {
  const at = blocks.take(list.length + 1), all = blocks.all;
  all[at] = list.length | 0;
  for (let i = 0; i < list.length; i++) all[at + 1 + i] = list[i];
}

function eachOfNodes(visit: (list: Int32Array) => void): void {
  visit(g.exit), visit(g.rescue), visit(g.guard), visit(g.block), visit(g.next), visit(g.low), visit(g.pc);
}

function eachOfBlocks(visit: (list: Int32Array) => void): void {
  visit(g.first), visit(g.last), visit(g.above), visit(g.level), visit(g.loop), visit(g.end), visit(g.changes), visit(g.exitAhead);
}

function eachOfBytes(visit: (list: Uint8Array, i: int) => void): void {
  visit(g.rep, 0), visit(g.type, 1), visit(g.why, 2), visit(g.heap, 3);
}

export function pack(): Letter {
  const n = g.count;
  blocks.size = 0;
  for (let b = 0; b < g.blocks; b++) {
    blocks.push((g.isAside[b] ? 1 : 0) | (g.calls[b] ? 2 : 0) | ((g.wild[b] << 2) | 0));
    putList(g.ways[b]);
    putList(g.from[b]);
    putList(g.phis[b]);
    putList(g.given[b]);
  }
  const words = new Int32Array(HEAD + terms.size + 11 * n + 8 * g.blocks + g.exits.size + blocks.size);
  const halves = new Uint16Array(10 * n), bytes = new Uint8Array(4 * n);
  words.set([n, g.blocks, terms.size, g.exits.size]);
  words.set(terms.all.subarray(0, terms.size), HEAD);
  let at = HEAD + terms.size;
  const put = (list: Int32Array, count: int): void => {
    words.set(list.subarray(0, count), at);
    at += count;
  };
  eachOfNodes(it => put(it, n));
  eachOfBlocks(it => put(it, g.blocks));
  put(g.input, 4 * n);
  put(g.exits.all, g.exits.size);
  put(blocks.all, blocks.size);
  halves.set(g.op.subarray(0, n));
  halves.set(g.code.subarray(0, n), n);
  halves.set(g.unit.subarray(0, 8 * n), 2 * n);
  eachOfBytes((it, i) => bytes.set(it.subarray(0, n), i * n));
  return { what: Goods.Plait, ticket: 0, words, halves, bytes };
}

export function unpack(draft: Letter): void {
  const { words, halves, bytes } = draft;
  const [n, count, exits] = [words[0], words[1], words[3]];
  g.begin();
  g.hasNodes(n);
  terms.size = g.exits.size = 0;
  terms.take(words[2]);
  terms.all.set(words.subarray(HEAD, HEAD + terms.size));
  let at = HEAD + terms.size;
  const take = (list: Int32Array, size: int): void => list.set(words.subarray(at, (at += size)));
  eachOfNodes(it => take(it, n));
  eachOfBlocks(it => take(it, count));
  take(g.input, 4 * n);
  g.exits.take(exits);
  take(g.exits.all, exits);
  g.op.set(halves.subarray(0, n));
  g.code.set(halves.subarray(n, 2 * n));
  g.unit.set(halves.subarray(2 * n));
  eachOfBytes((it, i) => it.set(bytes.subarray(i * n, (i + 1) * n)));
  const into = (list: Gc<i32[]>): Gc<i32[]> => {
    for (let left = words[at++]; left > 0; left--) list.push(words[at++]);
    return list;
  };
  while (g.blocks < count) {
    const b = g.addBlock();
    g.isAside[b] = (words[at] & 1) !== 0;
    g.wild[b] = words[at] >> 2;
    g.calls[b] = (words[at++] & 2) !== 0;
    into(g.ways[b]);
    into(g.from[b]);
    g.phis[b] = into([]);
    g.given[b] = into([]);
  }
}
