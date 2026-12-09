"use dough";
"use on demand";
// What is done to a graph once it is complete.
import { K, Type } from "./cases.ts";
import { At, CASES, disturbs, fits, g, Heap, isSpread, N, Outlook, quickForm, Recipe, Rep, SETTLED, STAYS, writes } from "./graph.ts";
import { MOST_SLOTS } from "./plan.ts";
import { BITS_OF_PAGE, Why } from "./notes.ts";

function isOutside(n: i32, head: i32): boolean {
  return n <= 0 || g.block[n] < head;
}

/** Than to fetch it from the frame */
const isDear = (op: int): boolean => op === K.SourceOf || op === K.WalkerOf || op === K.ReaderOf;

/** A variable that keeps its value, or what is found in it */
const isOfLasting = (n: i32): boolean => g.op[n] === K.GetVar || (g.exit[n] !== 0 && g.op[g.input[4 * n + 1]] === K.GetVar);

const MOST_GUESSED = 64;
const MOST_KEPT_ON_A_GUESS = 24;
const OF_SHAPES = (1 << Heap.Shapes) | (1 << Heap.Slots) | (15 << Heap.Left);

/** A field that changes is read in each round. That there is room for it is shown once. `shown`: by object. */
function showRoomAhead(n: i32, head: i32, shown: Map<i32, i32>): void {
  const o = g.input[4 * n + 1];
  if (g.isConstant(o) || !isOutside(o, head) || g.guard[n] === 0 || !isOutside(g.guard[n], head) || (g.changes[head] & OF_SHAPES) !== 0) return;
  if (!shown.has(o)) {
    const it = g.make(K.RoomWithin, Rep.None, Type.Raw, o);
    [g.heap[it], g.guard[it]] = [Heap.Shapes + 2, g.guard[n]];
    g.insert(g.from[head][0], it);
    shown.set(o, it);
  }
  const it = shown.get(o)!;
  g.unit[8 * it + 5] = Math.max(g.unit[8 * it + 5], g.unit[8 * n + 5], g.unit[8 * n + 7] - 1);
  g.guard[it] = Math.max(g.guard[it], g.guard[n]);
}

/** `held`: what is tested by what stays. */
function canRise(n: i32, head: i32, isCertain: boolean, held: i32[]): boolean {
  const heap = g.heap[n] - 2;
  if (g.heap[n] === 0 || g.heap[n] === STAYS || (heap >= 0 && ((g.changes[head] >> heap) & 1) !== 0)) return false;
  if (heap === Heap.Shapes && ((g.changes[head] >> Heap.Left) & 15) !== 0) return false;
  if (g.op[n] >= K.ValueInField && g.op[n] < K.PutCellInField && g.rep[n] !== Rep.None && (g.changes[head] & ((15 << Heap.Left) | (1 << Heap.Shapes))) !== 0) return false;
  if ((g.op[n] === K.GetAt || g.op[n] === K.GetAtOrNothing || g.op[n] === K.GetFromEitherEnd || g.op[n] === K.GetDouble) && heap !== Heap.Tables && ((g.changes[head] >> Heap.Lengths) & 1) !== 0) return false;
  for (let k = 4 * n; k < 4 * n + 4; k++) if (!isOutside(g.input[k], head) || held.includes(g.input[k])) return false;
  if (!isOutside(g.guard[n], head) || !isCertain) return false;
  return !g.calls[head] || isOfLasting(n) || (g.exit[n] !== 0 && (g.rep[n] === Rep.None || isDear(g.op[n])));
}

const showsType = (n: i32): boolean => g.op[n] < N.Constant && g.rep[n] === Rep.None && writes[g.op[n]] !== 0;

function contradict(a: i32, b: i32): boolean {
  return g.input[4 * a + 1] === g.input[4 * b + 1] && !fits(writes[g.op[a]], writes[g.op[b]]) && !fits(writes[g.op[b]], writes[g.op[a]]);
}

function typesShownIn(head: i32): i32[] {
  const all: i32[] = [];
  for (let b = head; b <= g.end[head]; b++) for (let n = g.first[b]; n !== 0; n = g.next[n]) if (showsType(n)) all.push(n);
  return all;
}

/** The blocks from which it goes round: what the others change is not noted for the loop. All, if it is written out. */
function varies(n: i32, head: i32, depth: int): boolean {
  if (isOutside(n, head)) return false;
  if (g.op[n] === N.Phi || depth > (g.loop[head] === head ? 5 : 0) || (g.heap[n] >= 2 && g.heap[n] !== STAYS && ((g.changes[head] >> (g.heap[n] - 2)) & 1) !== 0)) return true;
  for (let k = 4 * n; k < 4 * n + 4; k++) if (varies(g.input[k], head, depth + 1)) return true;
  return false;
}

/** The test that leads there, if any, comes out the same in each round, and seems to lead there. */
function isMetAsEver(b: i32, head: i32): boolean {
  const [from, n] = [g.from[b][0], g.last[g.from[b][0]]];
  if (g.isAside[b] || g.from[b].length > 1) return false;
  return g.op[n] === N.Goto || (g.loop[b] === head && g.op[n] >= K.JLt && g.op[n] <= K.JNeReal && g.unit[8 * n] === (g.ways[from][0] === b ? Outlook.Holds : Outlook.Fails) && !varies(n, head, 0));
}

const testAbove = (b: i32): i32 => g.last[g.op[g.last[b]] === N.Goto && g.from[b].length === 1 ? g.from[b][0] : b];

/** The test that leads there is the one by which the loop that follows goes round. */
function isWayIn(b: i32): boolean {
  const goesOn = (it: i32): boolean => g.op[g.last[it]] === N.Goto && g.ways[it][0] > it;
  let at = b;
  while (goesOn(at) && g.from[g.ways[at][0]].length === 1) at = g.ways[at][0];
  if (g.isAside[b] || g.from[b].length !== 1 || !goesOn(at)) return false;
  const [to, n] = [g.ways[at][0], g.last[g.from[b][0]]], isIt = (it: i32): boolean => g.pc[it] === g.pc[n] && g.code[it] === g.code[n];
  return g.loop[to] === to && g.from[to].slice(1).some(back => isIt(testAbove(back)));
}

/** The test that leads there need not come out the same in each round. */
function isMetAtTimes(b: i32, head: i32): boolean {
  return !g.isAside[b] && (g.from[b].length > 1 || varies(g.last[g.above[b]], head, 0));
}

const risen = new Uint16Array(g.MOST);
let lastRisen = 0;

/** The upper half of its position, and what it was when it rose. */
export const blamedFor = (n: i32): int => (g.pc[n] >>> 16) | (((g.op[n] === K.AsInt || g.op[n] === K.NarrowExactly ? g.op[n] : risen[n]) & 1023) << BITS_OF_PAGE);

/** `found`: by text and form. */
function findUnitsAhead(n: i32, head: i32, found: Map<number, i32>): void {
  const [s, how] = [g.input[4 * n + 1], g.unit[8 * n + 7]];
  if (how === 0 || g.calls[head] || !isOutside(s, head) || !isOutside(g.guard[n], head)) return;
  const once = (op: int, rep: Rep, units: i32): i32 => {
    if (found.has(s * 1024 + op)) return found.get(s * 1024 + op)!;
    const it = g.make(op, rep, writes[op], 0, s, units);
    [g.heap[it], g.guard[it], g.code[it], g.pc[it]] = [Heap.Nothing + 2, g.guard[n], g.code[n], g.pc[n]];
    [g.exit[it], g.why[it], risen[it]] = [g.exitAhead[head], Why.Early, op];
    g.insert(g.from[head][0], it);
    found.set(s * 1024 + op, it);
    return it;
  };
  const isPart = how === K.UnitsOf || found.has(s * 1024 + K.UnitsOf), units = once(isPart ? K.UnitsOf : K.WholeUnits, Rep.Value, 0);
  if (isPart) g.input[4 * n + 3] = once(K.PartIn, Rep.Long, units);
  [g.op[n], g.input[4 * n + 1], g.unit[8 * n + 7]] = [isPart ? K.UnitInPart : K.UnitIn, units, 0];
}

/** What is the same in each round is done ahead of the loop. */
export function hoist(keepsRows: boolean, keepsApart: boolean): void {
  risen.fill(0, 0, lastRisen);
  lastRisen = g.MOST;
  const keeping = new Set<i32>();
  hoistFrom(keeping);
  if (keepsApart && keepApart()) hoistFrom(keeping);
  for (let head = 1; head < g.blocks; head++) if (g.loop[head] === head && g.from[head].length > 1) askAhead(head);
  for (let n = 1; n < g.count; n++) if (g.op[n] === K.IsBelow) g.unit[8 * n + 7] = 0;
  for (let n = 1; n < g.count; n++) if (isRead(g.op[n], true) || isWrite(g.op[n], true) || isRead(g.op[n], false) || isWrite(g.op[n], false)) g.unit[8 * n + 6] = 0;
  lastRisen = g.count;
  for (let b = keepsRows ? g.blocks : 0; b < g.blocks; b++) {
    if (keeping.has(b)) b = g.end[b];
    else for (let n = g.first[b]; n !== 0; n = g.next[n]) if (g.op[n] === K.IsBareAt) [g.op[n], g.exit[n]] = [N.Gone, 0];
  }
}

/** What a test has shown `v` to be below on the way from `top` to that block, or 0 */
function limitOn(b: i32, v: i32, top: i32): i32 {
  for (let at = b, left = 8; left > 0 && at > top; at = g.above[at], left--) {
    const n = g.last[g.above[at]], op = g.op[n];
    if (g.from[at].length !== 1 || op < K.JLt || op > K.JGt) continue;
    const holds = K.JLt + ((op - K.JLt) ^ (g.ways[g.above[at]][0] === at ? 0 : 1));
    if (holds === K.JLt ? g.input[4 * n] === v : holds === K.JGt && g.input[4 * n + 1] === v) return g.input[4 * n + (holds === K.JLt ? 1 : 0)];
  }
  return 0;
}

const stepIn = (n: i32): int => ((g.op[n] === K.Add || g.op[n] === K.AddWrap) && g.isConstant(g.input[4 * n + 2]) ? g.low[g.input[4 * n + 2]] : 0);

/** A place that counts up to a limit is below all that the limit does not exceed. The last unit of the check says that it is not negative. */
function askAhead(head: i32): void {
  const [phis, ways, asked] = [g.phis[head], g.from[head], new Set<number>()];
  for (let b = head; b <= g.end[head]; b++) {
    for (let n = g.loop[b] === head ? g.first[b] : 0; n !== 0; n = g.next[n]) {
      if (g.op[n] !== K.IsBelow || g.unit[8 * n + 7] === 0) continue;
      const place = g.input[4 * n], size = g.input[4 * n + 1], step = limitOn(b, place, head) === 0 ? stepIn(place) : 0, counter = step === 0 ? place : g.input[4 * place + 1], k = phis.indexOf(counter);
      const given = ways.map<i32>((_, way) => (k < 0 ? 0 : g.given[head][way * phis.length + k])), limits = given.map<i32>((v, way) => limitOn(ways[way], v, way === 0 ? 0 : head));
      const limit = limitOn(b, counter, head) || (k >= 0 && limits.every(it => it === limits[0]) && isOutside(limits[0], head) ? limits[0] : 0);
      if (limit === 0 || step > 0xff || step < -0xff) continue;
      const isLength = limit === size || (g.op[limit] === K.LengthOfTyped && g.op[size] === K.SizeOfPart && g.unit[8 * size + 5] === 0 && g.input[4 * limit + 1] === g.input[4 * size + 1]);
      if (!isLength || step > 0) {
        const goesByOne = k >= 0 && given.slice(1).every(v => stepIn(v) === 1 && g.input[4 * v + 1] === counter) && ways.slice(1).every(back => g.commonlyAbove(b, back) === b);
        if (isLength || !goesByOne || g.heap[n] === STAYS || g.exitAhead[head] === 0 || ![limit, size, g.guard[n]].every(it => isOutside(it, head))) continue;
        const key = (limit * 0x10000 + size) * 0x100 + Math.max(step, 0);
        if (!asked.has(key)) {
          const it = g.make(K.IsAtMost, Rep.None, Type.Raw, limit, size);
          [g.unit[8 * it + 5], g.code[it], g.pc[it], g.exit[it], g.why[it], risen[it]] = [Math.max(step, 0), g.code[n], g.pc[n], g.exitAhead[head], Why.Early, K.IsBelow];
          g.insert(ways[0], it);
        }
        asked.add(key);
      }
      [g.op[n], g.exit[n]] = [N.Gone, 0];
    }
  }
}

function doTheSame(a: i32, b: i32): boolean {
  if (g.op[a] !== g.op[b] || g.rep[a] !== g.rep[b] || g.type[a] !== g.type[b] || g.heap[a] !== g.heap[b] || g.rescue[a] + g.rescue[b] !== 0) return false;
  for (let k = 0; k < 4; k++) if (g.input[4 * a + k] !== g.input[4 * b + k]) return false;
  for (let k = 0; k < 8; k++) if (g.unit[8 * a + k] !== g.unit[8 * b + k]) return false;
  return true;
}

/** By node: the one that takes its place */
const twins = new Int32Array(g.MOST);

function twinOf(n: i32): i32 {
  let it = n;
  while (it > 0 && twins[it] !== 0) it = twins[it];
  return it;
}

/** What several rounds of a loop that is written out do, or several ways through a long one */
function repeatedFrom(head: i32): Set<i32> {
  const [like, all, kinds] = [new Map<i32, i32>(), new Set<i32>(), new Map<number, Gc<i32[]>>()];
  const of = (n: i32, k: int): i32 => like.get(g.input[4 * n + k]) ?? g.input[4 * n + k];
  const possible = g.onTheWay(head);
  for (let b = head; b <= g.end[head]; b++) {
    for (let n = g.isAside[b] || !possible.has(b) ? 0 : g.first[b]; n !== 0; n = g.next[n]) {
      if (g.heap[n] === 0 || g.heap[n] === STAYS) continue;
      const key = (g.op[n] * 0x10000 + of(n, 0) + of(n, 1)) * 0x10000 + g.unit[8 * n + 5], some = kinds.get(key) ?? [];
      const it = some.find(other => [0, 1, 2, 3].every(k => of(other, k) === of(n, k)));
      if (it === undefined) kinds.set(key, [...some, n]);
      else like.set(n, it), all.add(n).add(it);
    }
  }
  return all;
}

/** But for what has to do with a value about which the loop asks */
function commonIn(head: i32): Set<i32> {
  const [all, asked] = [repeatedFrom(head), new Set<i32>()];
  for (let b = head; b <= g.end[head]; b++) asked.add(g.input[4 * g.last[b]]);
  for (const n of [...all]) if (g.input[4 * n + 1] > 0 && asked.has(g.input[4 * n + 1])) all.delete(n);
  return all;
}

/** Constants in the frame */
const MOST_LAID = 16;

/** In the frame, beside what the ways out of that loop say is needed */
function roomBeside(head: i32): int {
  let most = 0;
  for (let b = head; b <= g.end[head]; b++) for (let n = g.first[b]; n !== 0; n = g.next[n]) if (g.exit[n] > 0) most = Math.max(most, g.exits.all[g.exit[n] + At.Count]);
  return MOST_SLOTS - MOST_LAID - most;
}

/** `keeping` gets the loops from which a row has risen. */
function hoistFrom(keeping: Set<i32>): void {
  let hasTwins = false;
  for (let head = g.blocks - 1; head > 0; head--) {
    const isLoop = g.loop[head] === head;
    if (isLoop ? g.from[head].length < 2 : g.exitAhead[head] === 0) continue;
    const [certain, repeated] = [new Set<i32>(), isLoop ? null : repeatedFrom(head)];
    for (let b = g.from[head].slice(1).reduce<i32>((a, c) => g.commonlyAbove(a, c), g.from[head].at(1) ?? head); b >= head; b = g.above[b]) certain.add(b);
    const [ahead, shown, held, showing] = [g.from[head][0], new Map<i32, i32>(), [] as i32[], typesShownIn(head)];
    const [likely, possible, found, up] = [new Set<i32>(), g.onTheWay(head), new Map<number, i32>(), [] as i32[]];
    const common = isLoop && !g.calls[head] && g.end[head] - head > MOST_GUESSED ? commonIn(head) : null;
    const until = isLoop ? g.MOST : 0 - g.input[4 * g.last[ahead] + 2];
    const isSimple = !isLoop || (!g.calls[head] && g.end[head] - head <= MOST_GUESSED);
    let [guessed, room] = [0, roomBeside(head)];
    for (let b = head; b <= g.end[head]; b++) {
      const isHere = g.loop[b] === head;
      if (certain.has(b) || (possible.has(b) && likely.has(g.above[b]) && ((isSimple && isMetAtTimes(b, head)) || isMetAsEver(b, head) || isWayIn(b)))) likely.add(b);
      let before = 0;
      for (let n = g.first[b], next = 0; n !== 0; n = next) {
        next = g.next[n];
        for (let k = 4 * n; hasTwins && k < 4 * n + 4; k++) g.input[k] = twinOf(g.input[k]);
        if (hasTwins) g.guard[n] = twinOf(g.guard[n]);
        if (showsType(n) && isOutside(g.input[4 * n + 1], head) && showing.some(it => contradict(it, n))) g.heap[n] = STAYS;
        if (n >= until || (room <= 0 && g.rep[n] !== Rep.None && g.rep[n] !== Rep.Part) || !canRise(n, head, ((likely.has(b) && repeated?.has(n) !== false) || (possible.has(b) && common?.has(n) === true)) && (guessed < MOST_KEPT_ON_A_GUESS || certain.has(b)), held)) {
          if (g.op[n] === K.GetWithin && isHere && certain.has(b)) showRoomAhead(n, head, shown);
          if (g.op[n] === K.CharCodeAt && isHere && !g.isAside[b] && possible.has(b)) findUnitsAhead(n, head, found);
          if (g.heap[n] === STAYS && likely.has(b)) for (let k = 4 * n; k < 4 * n + 4; k++) if (g.input[k] > 0 && !g.isConstant(g.input[k])) held.push(g.input[k]);
          before = n;
          continue;
        }
        if (before === 0) g.first[b] = next;
        else g.next[before] = next;
        twins[n] = up.find(it => doTheSame(it, n)) ?? 0;
        hasTwins ||= twins[n] !== 0;
        if (twins[n] !== 0) continue;
        up.push(n);
        if (g.rep[n] !== Rep.None && !certain.has(b)) guessed++;
        if (g.rep[n] !== Rep.None) room--;
        g.insert(ahead, n);
        if (g.heap[n] === Heap.Rows + 2) keeping.add(head);
        if (g.exit[n] === 0) continue;
        g.exit[n] = g.exitAhead[head];
        if (g.why[n] !== Why.Early) risen[n] = g.op[n];
        g.why[n] = Why.Early;
      }
    }
  }
  if (hasTwins) takeTwins();
}

function takeTwins(): void {
  for (let n = 1; n < g.count; n++) [twins[n], g.guard[n]] = [twins[n] === 0 ? 0 : twinOf(n), twinOf(g.guard[n])];
  g.rename(twins);
  twins.fill(0, 0, g.count);
}

const isRead = (op: int, ofLists: boolean): boolean => (ofLists ? op === K.GetAt || op === K.GetDouble : op >= K.GetInt8 && op <= K.GetFloat64);
export const isWrite = (op: int, ofLists: boolean): boolean => (ofLists ? (op >= K.SetAt && op <= K.SetAtFraction) || op === K.SetDouble : op >= K.Set8 && op <= K.SetFloat64);
const OF_LISTS = (1 << Heap.Elements) | (1 << Heap.OwnElements);
/** Of what has to be compared ahead of a loop, and of one that has no other in it */
const [MOST_APART, FEW_APART] = [16, 3];

function isSamePlace(a: i32, b: i32): boolean {
  const isSum = (n: i32): boolean => (g.op[n] === K.Add || g.op[n] === K.AddWrap) && g.isConstant(g.input[4 * n + 2]);
  if (a === b || !isSum(a) || !isSum(b)) return a === b;
  return g.input[4 * a + 1] === g.input[4 * b + 1] && g.input[4 * a + 2] === g.input[4 * b + 2] && (g.op[a] === g.op[b] || g.low[g.input[4 * a + 2]] >= 0);
}

/** One of `others` that has been there before it, or 0 */
function readBefore(n: i32, others: i32[]): i32 {
  const isIt = (it: i32): boolean => g.op[it] === g.op[n] && g.rep[it] === g.rep[n] && isSamePlace(g.input[4 * it + 2], g.input[4 * n + 2]) && g.commonlyAbove(g.block[it], g.block[n]) === g.block[it];
  return others.find(isIt) ?? 0;
}

function isNewIn(block: i32, head: i32): boolean {
  const o = g.input[4 * block + 1];
  return g.op[block] >= K.WholeInt8 && g.op[block] <= K.WholeFloat64 && g.op[o] === K.NewTyped && !isOutside(o, head);
}

/** -1 if one of its loops may do. */
function keepApartIn(head: i32, ofLists: boolean): int {
  const [written, reads, parts] = [new Map<i32, int>(), new Map<i32, Gc<i32[]>>(), ofLists ? OF_LISTS : 1 << Heap.Bytes];
  let hasInner = false;
  for (let b = head; b <= g.end[head]; b++) {
    hasInner ||= b > head && g.loop[b] === b;
    for (let n = g.first[b]; n !== 0; n = g.next[n]) {
      const from = g.input[4 * n + 1];
      if (isWrite(g.op[n], ofLists) && !isNewIn(g.input[4 * n], head)) written.set(g.input[4 * n], g.unit[8 * n + 6]);
      else if (isRead(g.op[n], ofLists) && g.heap[n] >= 2 && ((parts >> (g.heap[n] - 2)) & 1) !== 0 && g.heap[n] !== STAYS && isOutside(from, head)) reads.set(from, [...(reads.get(from) ?? []), n]);
    }
  }
  if (![...written].every(([it, mark]) => isOutside(it, head) && mark !== 0)) return -1;
  const isBrief = !hasInner && (g.wild[head] & g.MAY_BE_BRIEF) !== 0;
  let [kept, room] = [0, hasInner ? MOST_APART : FEW_APART];
  for (const [from, all] of reads) {
    const [mark, asked] = [g.unit[8 * all[0] + 6], [...written.keys()].filter(it => !g.isConstant(it) || !g.isConstant(from))];
    if (mark === 0 || asked.length > room || written.has(from) || [...written.values()].includes(mark)) continue;
    const before = all.map<i32>((n, k) => readBefore(n, all.slice(0, k)));
    const isSaved = (n: i32, k: int): boolean => !g.isAside[g.block[n]] && (before[k] !== 0 || (!isBrief && isOutside(g.input[4 * n + 2], g.loop[g.block[n]])));
    if (all.filter(isSaved).length * (isBrief ? 1 : hasInner ? 8 : 2) <= asked.length) continue;
    let last = g.make(N.Pin, Rep.None, Type.Raw);
    g.insert(g.from[head][0], last);
    for (const other of asked) {
      last = g.make(ofLists ? K.AreTwo : K.AreApart, Rep.None, Type.Raw, from, other);
      [g.code[last], g.pc[last], g.exit[last], g.why[last], risen[last]] = [g.code[all[0]], g.pc[all[0]], g.exitAhead[head], Why.Early, g.op[last]];
      g.insert(g.from[head][0], last);
    }
    for (const [k, n] of all.entries()) twins[n] = before[k];
    for (const n of all) if (isOutside(g.guard[n], head)) [g.heap[n], g.guard[n]] = [Heap.Nothing + 2, last];
    room -= asked.length;
    kept++;
  }
  return kept;
}

/** What a loop reads from a block or a list stays as it is if that is none of those to which it writes. Whether there are any. */
function keepApart(): boolean {
  let kept = 0;
  for (const ofLists of [false, true]) {
    const [parts, others] = ofLists ? [OF_LISTS, OF_LISTS | (1 << Heap.Lengths)] : [1 << Heap.Bytes, 1 << Heap.Bytes];
    for (let head = 1; head < g.blocks; head++) {
      if (g.loop[head] !== head || g.from[head].length < 2 || g.calls[head] || (g.wild[head] & others) !== 0 || (g.changes[head] & parts) === 0) continue;
      const more = keepApartIn(head, ofLists);
      if (more >= 0) [kept, head] = [kept + more, g.end[head]];
    }
  }
  if (kept === 0) return false;
  for (let b = 1; b < g.blocks; b++) {
    for (let before = 0, n = g.first[b]; n !== 0; n = g.next[n]) {
      if (twins[n] === 0) before = n;
      else if (before === 0) g.first[b] = g.next[n];
      else g.next[before] = g.next[n];
    }
  }
  takeTwins();
  return true;
}

const uses = new Int32Array(g.MOST);

export const usesOf = (n: i32): int => uses[n];
export const isUsedOnce = (n: i32): boolean => n < uses.length && uses[n] === 1;
export const isField = (n: i32): boolean => g.op[n] === K.GetWithin || g.op[n] === K.GetSlot;
const isOnlyMade = (op: int): boolean => op === K.KeyAt || op === K.ValueIn || op === K.NewEmpty || op === K.CopyOf || op === K.BindThis || op === K.BindOne || op === K.BindNative || op === K.NewWalker || op === K.NewTextWalker;
const isIdle = (n: i32): boolean => isField(n) || isOnlyMade(g.op[n]) || ((g.heap[n] !== 0 || isPlainSum(g.op[n])) && g.exit[n] === 0 && g.rep[n] !== Rep.None);
const isPlainSum = (op: int): boolean => op >= K.AddWrap && op <= K.FloorAsInt;

/** What nobody needs is left out. */
export function prune(dropsDoubts: boolean): void {
  uses.fill(0, 0, g.count);
  const work: i32[] = [];
  const use = (n: i32): void => void (n > 0 && uses[n]++ === 0 && work.push(n));
  const follow = (n: i32): void => {
    for (let k = 4 * n; k < 4 * n + 4; k++) use(g.input[k]);
    g.eachInExits(n, use);
  };
  g.lookAnew();
  for (let b = 0; b < g.blocks; b++) {
    for (let n = g.first[b]; n !== 0; n = g.next[n]) {
      if (g.op[n] === K.Doubt && dropsDoubts) [g.op[n], g.exit[n]] = [N.Gone, 0];
      if (!isIdle(n)) follow(n);
    }
  }
  while (work.length > 0) {
    const n = work.pop()!;
    if (isIdle(n)) follow(n);
    if (g.op[n] !== N.Phi) continue;
    const [phis, given] = [g.phis[g.block[n]], g.given[g.block[n]]];
    for (let k = phis.indexOf(n); k < given.length; k += phis.length) use(given[k]);
  }
  for (let b = 0; b < g.blocks; b++) {
    let before = 0;
    for (let n = g.first[b]; n !== 0; n = g.next[n]) {
      const isLeftOut = g.op[n] === N.Gone || g.op[n] === N.Pin || (isIdle(n) && uses[n] === 0);
      if (!isLeftOut) before = n;
      else if (before === 0) g.first[b] = g.next[n];
      else g.next[before] = g.next[n];
    }
    const [phis, given] = [g.phis[b], g.given[b]];
    if (phis.every(phi => uses[phi] > 0)) continue;
    g.given[b] = given.filter((_, k) => uses[phis[k % phis.length]] > 0);
    g.phis[b] = phis.filter(phi => uses[phi] > 0);
  }
}

function countReaders(): void {
  uses.fill(0, 0, g.count);
  for (let b = 0; b < g.blocks; b++) {
    for (const n of g.given[b]) if (n > 0) uses[n]++;
    for (let n = g.first[b]; n !== 0; n = g.next[n]) for (let k = 4 * n; k < 4 * n + 4; k++) if (g.input[k] > 0) uses[g.input[k]]++;
  }
}

const isExact = (n: i32): boolean => g.op[n] >= K.AddLong && g.op[n] <= K.MulLong;
const termsOf = (n: i32): int => (isExact(n) ? termsOf(g.input[4 * n + 1]) + termsOf(g.input[4 * n + 2]) : 1);
const MOST_TERMS = 8;
/** `shorten` may make it one with the sum that it goes into. */
function isScaled(n: i32, b: i32): boolean {
  const v = g.input[4 * n + 1], isCarried = g.op[v] === N.Phi && (g.rep[v] === Rep.Int || g.rep[v] === Rep.Uint);
  return (g.op[n] === K.MulWrap || g.op[n] === K.Shl) && g.block[n] === b && g.rep[n] === Rep.Int && g.isConstant(g.input[4 * n + 2]) && isCarried;
}

function narrowed(n: i32): i32 {
  const v = g.input[4 * n + 1];
  return (g.op[n] === K.IntToLong && g.rep[v] === Rep.Int) || (g.op[n] === K.UintToLong && g.rep[v] === Rep.Uint) ? v : n;
}

function nextOf(op: K, v: i32, from: i32, isNear: boolean): i32 {
  let n = g.next[from];
  while (n !== 0 && (g.op[n] !== op || g.input[4 * n] !== v) && (!isNear || narrowed(n) !== n || (isPlainSum(g.op[n]) && g.exit[n] === 0))) n = g.next[n];
  return n !== 0 && g.op[n] === op && g.input[4 * n] === v ? n : 0;
}

const isWidened = (n: i32): boolean => g.op[n] === K.IntToLong && narrowed(n) !== n;

/** One test of `a * b + c` does for all. Returns the product, which a way out has to work out for itself, or 0. */
function testOnce(sum: i32): i32 {
  const [x, y, test] = [g.input[4 * sum + 1], g.input[4 * sum + 2], nextOf(K.IsExact, sum, sum, true)];
  const sign = test === 0 ? 0 : nextOf(K.IsPositiveLong, sum, test, false);
  if (sign === 0) return 0;
  [g.op[test], g.op[sign], g.exit[sign]] = [K.IsModest, N.Gone, 0];
  const [product, other] = g.op[x] === K.MulLong ? [x, y] : [y, x];
  if (g.op[sum] !== K.AddLong || g.op[product] !== K.MulLong || uses[product] !== 2 || g.block[product] !== g.block[sum] || !isWidened(other)) return 0;
  const first = nextOf(K.IsExact, product, product, true);
  if (first === 0 || nextOf(K.IsModest, sum, first, true) !== test || !isWidened(g.input[4 * product + 1]) || !isWidened(g.input[4 * product + 2])) return 0;
  [g.op[first], g.exit[first]] = [N.Gone, 0];
  return product;
}

/** What `longly` has put behind it for the lower 32 bits is not needed where it is there anyway. */
function cutOff(n: i32, lows: Map<i32, i32>): void {
  const low = g.next[n], isLowOf = (k: int): boolean => g.input[4 * low + k] === (lows.get(g.input[4 * n + k]) ?? narrowed(g.input[4 * n + k]));
  if (low === 0 || g.op[low] !== g.op[n] + K.AddWrap - K.AddLong || !isLowOf(1) || !isLowOf(2)) return;
  lows.set(n, low);
  [g.op[low], g.input[4 * low + 1], g.input[4 * low + 2]] = [K.LongToBits, n, 0];
}

/** Ways out do the sums that only they want to know exactly. What is left over is to be pruned. */
export function leaveSums(): boolean {
  const [sums, scaled, left, seen] = [[] as i32[], [] as i32[], new Set<i32>(), new Set<i32>()];
  for (let b = 0; b < g.blocks; b++) {
    for (let n = g.first[b]; n !== 0; n = g.next[n]) {
      if (isExact(n)) sums.push(n);
      else if (g.loop[b] >= 0 && (g.op[n] === K.AddWrap || g.op[n] === K.SubWrap) && isScaled(g.input[4 * n + 1], b)) scaled.push(g.input[4 * n + 1]);
    }
  }
  if (sums.length + scaled.length === 0) return false;
  countReaders();
  for (const n of sums.reverse()) {
    if (uses[n] !== 0 || termsOf(n) > MOST_TERMS) continue;
    left.add(n);
    for (const v of [g.input[4 * n + 1], g.input[4 * n + 2]]) if (--uses[v] === 0 && narrowed(v) !== v) uses[narrowed(v)]--;
    g.unit[8 * n + 6] = g.op[n] - K.AddLong;
  }
  const lows = new Map<i32, i32>();
  for (const n of sums.reverse()) {
    const product = left.has(n) ? 0 : testOnce(n);
    if (product !== 0) left.add(product), (g.unit[8 * product + 6] = 2);
  }
  for (const n of sums) if (uses[n] !== 0) cutOff(n, lows);
  for (const n of scaled) if (uses[n] === 1 && g.op[n] !== K.LongToBits) left.add(n), (g.unit[8 * n + 6] = g.op[n] === K.MulWrap ? 3 : 4);
  const order = (way: i32, n: i32): void => {
    if (!left.has(n) || g.recipeFor(way, n) !== 0) return;
    const [at, a, b] = [g.exits.take(Recipe.Size + 2), narrowed(g.input[4 * n + 1]), narrowed(g.input[4 * n + 2])];
    g.exits.all.set([g.exits.all[way + At.Recipes], n, g.low[n] ^ 1, 0, 2, a, b], at);
    g.exits.all[way + At.Recipes] = at;
    order(way, a), order(way, b);
  };
  const look = (way: i32): void => {
    if (way <= 0 || seen.has(way)) return;
    const found: i32[] = [];
    seen.add(way);
    g.lookAnew();
    g.eachInExit(way, n => void (left.has(n) && found.push(n)));
    for (const n of found) order(way, n);
  };
  for (let b = 0; left.size > 0 && b < g.blocks; b++) {
    for (let n = g.first[b]; n !== 0; n = g.next[n]) look(g.exit[n]), look(g.rescue[n]);
    look(g.exitAhead[b]);
  }
  return true;
}

/** A unit that is only wanted as a text is read as one. */
export function spell(): void {
  let to: Gc<Int32Array> | null = null;
  for (let b = 0; b < g.blocks; b++) {
    for (let n = g.first[b], before = 0; n !== 0; n = g.next[n]) {
      const v = g.input[4 * n + 1];
      if (g.op[n] !== K.FromCharCode || uses[v] !== 1 || g.block[v] !== b || (g.op[v] !== K.CharCodeAt && g.op[v] !== K.WideCodeAt)) {
        before = n;
        continue;
      }
      [g.op[v], g.rep[v], g.type[v]] = [g.op[v] === K.CharCodeAt ? K.CharAt : K.WideCharAt, g.rep[n], g.type[n]];
      g.next[before] = g.next[n];
      (to ??= new Int32Array(g.count))[n] = v;
    }
  }
  if (to !== null) g.rename(to);
}

function mayBeUnboxed(v: i32, by: i32): boolean {
  if (uses[v] !== 1 || g.block[v] !== g.block[by] || (g.why[by] !== Why.Kind && g.why[by] !== Why.Met)) return false;
  if (isField(v)) return g.exit[v] !== 0 && g.why[v] === Why.Unboxed && (g.op[by] === K.AsFraction || g.op[by] === K.AsMixed);
  return g.op[v] === K.GetAt && g.why[v] === Why.Bounds && g.unit[8 * v + 7] > Number(g.op[by] === K.AsInt);
}

/** What a test seldom leads to gets out of the way, unless there is a loop in it. */
export function setAside(): void {
  for (let b = 0; b < g.blocks; b++) {
    const [n, head] = [g.last[b], g.loop[b]];
    if (head < 0 || g.op[n] < K.JLt || g.op[n] > K.JNeReal || g.unit[8 * n] < Outlook.MostlyHolds) continue;
    const way = g.unit[8 * n] === Outlook.MostlyHolds ? 1 : 0, to = g.ways[b][way];
    let can = to > b && g.from[to].length === 1 && g.loop[to] === head && !g.isAside[g.ways[b][1 - way]];
    for (let inner = to + 1; can && inner <= g.end[head]; inner++) can = g.loop[inner] !== inner || g.commonlyAbove(inner, to) !== to;
    g.isAside[to] ||= can;
  }
}

/** An element or a field that is only wanted as a number is read as one. */
export function unbox(): void {
  countReaders();
  let to: Gc<Int32Array> | null = null;
  for (let b = 0; b < g.blocks; b++) {
    for (let n = g.first[b], before = 0; n !== 0; n = g.next[n]) {
      const [op, v] = [g.op[n], g.input[4 * n + 1]];
      if ((op !== K.AsInt && op !== K.AsNumber && op !== K.AsFraction && op !== K.AsMixed) || !mayBeUnboxed(v, n)) {
        before = n;
        continue;
      }
      if (op === K.AsMixed) g.op[v] = g.op[v] === K.GetSlot ? K.GetSlotMixed : g.op[v] === K.GetWithin ? K.GetWithinMixed : K.GetAtMixed;
      else if (isField(v)) g.op[v] = g.op[v] === K.GetSlot ? K.GetSlotFraction : K.GetWithinFraction;
      else g.op[v] = op === K.AsInt ? K.GetAtInt : op === K.AsNumber ? K.GetAtNumber : K.GetAtFraction;
      [g.rep[v], g.type[v], g.why[v], g.unit[8 * v + 4]] = [g.rep[n], g.type[n], Why.Unboxed, g.unit[8 * n + 4]];
      g.next[before] = g.next[n];
      (to ??= new Int32Array(g.count))[n] = v;
    }
  }
  for (let n = 1; n < g.count; n++) if (isField(n)) g.exit[n] = 0;
  if (to !== null) g.rename(to);
}

/** By case: the one for what is spread, and by how much the index is shifted. */
const inSpread = new Uint16Array(CASES);
const shifts = new Uint8Array(CASES);
for (const [usual, within, shift] of [
  [K.GetInt8, K.GetInt8In, 0], [K.GetUint8, K.GetUint8In, 0], [K.GetInt16, K.GetInt16In, 1], [K.GetUint16, K.GetUint16In, 1], [K.GetInt32, K.GetInt32In, 2],
  [K.GetFloat32, K.GetFloat32In, 2], [K.GetFloat64, K.GetFloat64In, 3], [K.Set8, K.Set8In, 0], [K.SetClamped, K.SetClampedIn, 0], [K.Set16, K.Set16In, 1],
  [K.Set32, K.Set32In, 2], [K.SetFloat32, K.SetFloat32In, 2], [K.SetFloat64, K.SetFloat64In, 3], [K.GetAt, K.GetIn, 3], [K.GetAtInt, K.GetIntIn, 3],
  [K.GetAtNumber, K.GetNumberIn, 3], [K.GetAtFraction, K.GetFractionIn, 3], [K.GetAtMixed, K.GetMixedIn, 3],
  [K.GetDouble, K.GetDoubleIn, 3], [K.SetDouble, K.SetDoubleIn, 3],
  [K.SetAt, K.SetIn, 3], [K.SetAtInt, K.SetIntIn, 3], [K.SetAtReal, K.SetRealIn, 3], [K.SetAtFraction, K.SetFractionIn, 3], [K.SetAtTrue, K.SetTrueIn, 3], [K.SetAtFalse, K.SetFalseIn, 3],
  [K.IsBareAt, K.IsBareIn, 3], [K.GetSingle, K.GetSingleIn, 2], [K.SetSingle, K.SetSingleIn, 2],
]) [inSpread[usual], shifts[usual]] = [quickForm(within, 0, false) === 0 ? 0 : within, shift];
const MOST_SPREAD = 8;
const IN_A_ROW = 3;

const holderAt = (n: i32): int => 4 * n + (g.rep[n] === Rep.None ? 0 : 1);
const canBeSpread = (n: i32): boolean => g.op[n] < inSpread.length && inSpread[g.op[n]] !== 0;

/** All arrays stay where they are, and as long. */
const isDisturbing = (n: i32): boolean => g.op[n] < N.Constant && disturbs[g.op[n]] !== 0;

/** The blocks up to which nothing has been, or null if that may be so for the first */
function undisturbedIn(head: i32): Set<i32> | null {
  const [round, all, upset] = [g.onTheWay(head), new Set<i32>(), new Set<i32>()];
  for (let b = head; b <= g.end[head]; b++) {
    if (round.has(b) || g.from[b].every(it => all.has(it) && !upset.has(it))) all.add(b);
    for (let n = g.first[b]; n !== 0; n = g.next[n]) if (isDisturbing(n)) upset.add(b);
    if (round.has(b) && upset.has(b)) return null;
  }
  return all;
}

function isShownAhead(v: i32, isReal: boolean, head: i32): boolean {
  if (g.type[v] === Type.Block || fits(g.type[v], isReal ? Type.Doubles : Type.Array)) return true;
  for (let b = g.from[head][0]; b >= Math.max(g.block[v], 0); b = b === 0 ? -1 : g.above[b]) {
    for (let n = g.first[b]; n !== 0; n = g.next[n]) if ((g.op[n] === K.AsDoubles || (g.op[n] === K.AsArray && !isReal)) && g.input[4 * n + 1] === v) return true;
  }
  return false;
}

/** The arrays and blocks with which it gains most. */
function worthSpreading(head: i32): i32[] {
  const [gains, known] = [new Map<i32, int>(), new Set<i32>()];
  for (let b = head; b <= g.end[head]; b++) {
    for (let n = g.isAside[b] ? 0 : g.first[b]; n !== 0; n = g.next[n]) {
      for (let k = 4 * n; k < 4 * n + 4; k++) {
        const v = g.input[k], isHolder = canBeSpread(n) && k === holderAt(n);
        if (v <= 0 || g.isFloat(v) || g.rep[v] === Rep.Int || !isOutside(v, head)) continue;
        gains.set(v, (gains.get(v) ?? 0) + (isHolder ? 2 : -1));
        if (isHolder) known.add(v);
      }
    }
  }
  return [...known].filter(v => gains.get(v)! > 0).sort((a, b) => gains.get(b)! - gains.get(a)!).slice(0, MOST_SPREAD);
}

/** Where the bytes of some blocks begin, and how many they are, is sewn in. */
export function settleDown(): void {
  const made = new Map<i32, i32>();
  for (let b = 0; b < g.blocks; b++) {
    for (let n = g.first[b]; n !== 0; n = g.next[n]) {
      const v = canBeSpread(n) ? g.input[holderAt(n)] : 0;
      if (!g.isConstant(v) || g.type[v] !== Type.Block || g.unit[8 * v + 5] === 0) continue;
      if (!made.has(v)) {
        const begin = g.make(N.Constant, Rep.Part, Type.Bits);
        [g.unit[8 * begin + 5], g.unit[8 * begin + 6], g.unit[8 * begin + 7]] = [g.unit[8 * v + 5] - 1, g.unit[8 * v + 6], g.unit[8 * v + 7]];
        made.set(v, begin);
      }
      const count = (g.unit[8 * v + 6] | (g.unit[8 * v + 7] << 16)) >>> shifts[g.op[n]];
      [g.input[holderAt(n)], g.unit[8 * n + 4], g.unit[8 * n + 5]] = [made.get(v)!, count & 0xffff, count >>> 16];
      g.op[n] = inSpread[g.op[n]];
    }
  }
}

/** In loops that leave arrays alone, where the elements begin and how many they are is fetched ahead. */
export function spreadOut(): void {
  let [number, most, until] = [0, 0, 0];
  for (let head = 1; head < g.blocks; head++) {
    if (g.loop[head] !== head || g.from[head].length < 2) continue;
    if (head > until) number = 0;
    const some = worthSpreading(head), quiet = some.length === 0 ? null : undisturbedIn(head);
    if (quiet === null || number >= SETTLED - 4 * MOST_SPREAD) continue;
    until = Math.max(until, g.end[head]);
    const made = new Map<int, i32>();
    for (const b of quiet) {
      for (let n = g.first[b]; n !== 0 && !isDisturbing(n); n = g.next[n]) {
        const v = g.input[holderAt(n)];
        if (!canBeSpread(n) || !some.includes(v) || !(made.has(keyFor(n)) || isShownAhead(v, isOfDoubles(n), head))) continue;
        spread(n, made, made.has(keyFor(n)) ? 0 : ++number, it => g.insert(g.from[head][0], it));
      }
    }
    most = Math.max(most, number);
  }
  for (let b = 0; b < g.blocks; b++) if (!g.isAside[b]) spreadWithin(b, most);
}

const isOfDoubles = (n: i32): boolean => g.op[n] === K.GetDouble || g.op[n] === K.SetDouble;
const keyFor = (n: i32): int => g.input[holderAt(n)] * 16 + (isOfDoubles(n) ? 8 : 0);

/** `number`: for what has to be fetched first, or 0. */
function spread(n: i32, made: Map<int, i32>, number: int, place: (it: i32) => void): void {
  const [op, v, key, isReal] = [g.op[n], g.input[holderAt(n)], keyFor(n), isOfDoubles(n)], isBlock = g.type[v] === Type.Block;
  const ahead = (key: int, op: int, type: Type, b: i32, c: i32, it: int): i32 => {
    const n = g.make(op, Rep.Part, type, 0, b, c);
    g.unit[8 * n + 5] = it;
    place(n);
    made.set(key, n);
    return n;
  };
  const first = isBlock ? 0 : 3;
  if (number !== 0) {
    ahead(key, isBlock ? K.Spread : isReal ? K.SpreadDoubles : K.SpreadValues, isBlock ? Type.Bits : isReal ? Type.Reals : Type.Values, 0, v, number);
    ahead(key + 1 + first, N.Beside, Type.Count + first, 0, 0, number);
  }
  const begin = made.get(key)!, shift = shifts[op];
  const count = made.get(key + 1 + shift) ?? ahead(key + 1 + shift, K.By2 + shift - 1, Type.Count + shift, made.get(key + 1)!, 0, g.unit[8 * begin + 5]);
  [g.op[n], g.input[holderAt(n)], g.input[4 * n + 3]] = [inSpread[op], begin, count];
}

/** So it is for what is used several times in a row. */
function spreadWithin(b: i32, given: int): void {
  for (let from = g.first[b], before = 0; from !== 0; ) {
    const [uses, made] = [new Map<int, int>(), new Map<int, i32>()];
    let [end, number] = [from, given];
    for (; end !== 0 && (g.op[end] >= N.Constant || disturbs[g.op[end]] === 0); end = g.next[end]) if (canBeSpread(end)) uses.set(keyFor(end), (uses.get(keyFor(end)) ?? 0) + 1);
    for (let n = from; n !== end; before = n, n = g.next[n]) {
      if (!canBeSpread(n) || uses.get(keyFor(n))! < IN_A_ROW || (!made.has(keyFor(n)) && number === SETTLED - 1)) continue;
      const here = n;
      spread(n, made, made.has(keyFor(n)) ? 0 : ++number, it => {
        [g.block[it], g.next[it], g.code[it], g.pc[it]] = [b, here, g.code[here], g.pc[here]];
        if (before === 0) g.first[b] = it;
        else g.next[before] = it;
        before = it;
      });
    }
    [before, from] = [end, g.next[end]];
  }
}

/** Registers for what is computed on the way */
const ON_THE_WAY = 4;

/** The places in `g.input` with constants, if the loop has more floats to do with than there are registers */
function constantsInCrowd(head: i32): i32[] {
  const [places, kept] = [[] as i32[], new Set<i32>(g.phis[head].filter(it => g.isFloat(it)))];
  for (let b = head; b <= g.end[head]; b++) {
    for (let n = g.isAside[b] ? 0 : g.first[b]; n !== 0; n = g.next[n]) {
      for (let k = 4 * n; k < 4 * n + 4 && g.op[n] < N.Constant; k++) {
        const v = g.input[k];
        if (v <= 0 || !g.isFloat(v) || !isOutside(v, head) || (g.isConstant(v) && g.unit[8 * v] === K.ZeroReal)) continue;
        kept.add(v);
        if (g.isConstant(v) && g.op[n] >= K.AddOdd && g.op[n] <= K.DivReal) places.push(k);
      }
    }
  }
  return kept.size + ON_THE_WAY > 8 ? places : [];
}

/** There they wait in the frame. */
export function layIn(): void {
  for (let head = 1; head < g.blocks; head++) {
    if (g.loop[head] !== head || g.from[head].length < 2) continue;
    const made = new Map<i32, i32>();
    for (let inner = head; inner <= g.end[head]; inner++) {
      for (const k of g.loop[inner] === inner && g.from[inner].length > 1 ? constantsInCrowd(inner) : []) {
        const v = g.input[k];
        if (!made.has(v) && made.size === MOST_LAID) continue;
        if (!made.has(v)) made.set(v, g.make(K.Move, Rep.Real, g.type[v], 0, v)), g.insert(g.from[head][0], made.get(v)!);
        g.input[k] = made.get(v)!;
      }
    }
    head = g.end[head];
  }
}

const near = new Uint16Array(CASES);
for (const [far, close] of [
  [K.GetAt, K.GetNear], [K.GetAtInt, K.GetNearInt], [K.GetAtNumber, K.GetNearNumber], [K.GetAtFraction, K.GetNearFraction], [K.GetAtMixed, K.GetNearMixed],
  [K.SetAt, K.SetNear], [K.SetAtInt, K.SetNearInt], [K.SetAtReal, K.SetNearReal], [K.SetAtFraction, K.SetNearFraction],
  [K.GetInt8, K.GetInt8Near], [K.GetUint8, K.GetUint8Near], [K.GetInt16, K.GetInt16Near], [K.GetUint16, K.GetUint16Near],
  [K.GetInt32, K.GetInt32Near], [K.GetFloat32, K.GetFloat32Near], [K.GetFloat64, K.GetFloat64Near], [K.Set8, K.Set8Near],
  [K.Set16, K.Set16Near], [K.Set32, K.Set32Near], [K.SetFloat32, K.SetFloat32Near], [K.SetFloat64, K.SetFloat64Near],
]) near[far] = close;
const nearWithin = new Uint16Array(CASES);
for (const [far, close] of [
  [K.GetUint8In, K.GetUint8InNear], [K.GetInt32In, K.GetInt32InNear], [K.GetFloat32In, K.GetFloat32InNear],
  [K.GetFloat64In, K.GetFloat64InNear], [K.Set8In, K.Set8InNear], [K.Set32In, K.Set32InNear],
  [K.SetFloat32In, K.SetFloat32InNear], [K.SetFloat64In, K.SetFloat64InNear], [K.GetIn, K.GetInNear],
  [K.GetIntIn, K.GetIntInNear], [K.GetNumberIn, K.GetNumberInNear], [K.GetFractionIn, K.GetFractionInNear], [K.GetMixedIn, K.GetMixedInNear],
  [K.GetDoubleIn, K.GetDoubleInNear], [K.SetDoubleIn, K.SetDoubleInNear], [K.SetIn, K.SetInNear],
  [K.SetIntIn, K.SetIntInNear], [K.SetRealIn, K.SetRealInNear], [K.SetFractionIn, K.SetFractionInNear],
]) nearWithin[far] = quickForm(close, 0, false) === 0 ? 0 : close;

/** A small index that is known takes no spool. */
export function bringNear(): void {
  for (let b = 0; b < g.blocks; b++) {
    for (let n = g.first[b]; n !== 0; n = g.next[n]) {
      const [op, at] = [g.op[n], 4 * n + (g.rep[n] === Rep.None ? 1 : 2)];
      if (op >= near.length || near[op] + nearWithin[op] === 0 || !g.isConstant(g.input[at]) || g.low[g.input[at]] >>> 16 !== 0) continue;
      if (op === K.GetNumberIn || op === K.GetFractionIn || op === K.SetFractionIn) g.unit[8 * n + 5] = g.unit[8 * n + 4];
      if (near[op] === 0) [g.op[n], g.unit[8 * n + 6], g.input[at]] = [nearWithin[op], g.low[g.input[at]], 0];
      else [g.op[n], g.unit[8 * n + 5], g.input[at], g.input[at + 1]] = [near[op], g.low[g.input[at]], g.input[at + 1], 0];
    }
  }
}

const reads = (n: i32, v: i32): boolean => g.input[4 * n] === v || g.input[4 * n + 1] === v || g.input[4 * n + 2] === v || g.input[4 * n + 3] === v;

/** On the last way back */
function isStepOf(phi: i32, n: i32): boolean {
  const [phis, given] = [g.phis[g.block[phi]], g.given[g.block[phi]]];
  return g.loop[g.block[phi]] === g.block[phi] && given[given.length - phis.length + phis.indexOf(phi)] === n;
}

/** The step of a counter waits until nobody asks for what it has been. Ways out in between take the step themselves. */
export function putOff(): void {
  for (let b = 0; b < g.blocks; b++) {
    for (let before = 0, n = g.first[b], next = 0; n !== 0; n = next) {
      next = g.next[n];
      const [v, by] = [g.input[4 * n + 1], g.input[4 * n + 2]];
      let last = 0;
      if (g.op[n] === K.AddWrap && g.rep[n] === Rep.Int && g.op[v] === N.Phi && g.rep[v] === Rep.Int && g.isConstant(by) && Math.abs(g.low[by]) < 16 && isStepOf(v, n)) {
        for (let it = next; it !== 0 && !reads(it, n); it = g.next[it]) if (reads(it, v)) last = it;
      }
      if (last === 0 || g.next[last] === 0 || g.op[last] === N.Argument || isSpread(g.type[last])) {
        before = n;
        continue;
      }
      if (before === 0) g.first[b] = next;
      else g.next[before] = next;
      [g.next[n], g.next[last]] = [g.next[last], n];
    }
  }
}
