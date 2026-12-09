import { $catchUp, $hurry, $putOff } from "./heap.ts";
import { GUARDED, takeLonely } from "./heap-mark.ts";
import { $hasRoomFor } from "./room.ts";
import * as P from "./primitives.ts";

export function load16(bytes: Uint8Array, at: int): u16 {
  requires(at >= 0 && at + 2 <= bytes.length);
  return P.$load16(bytes, at);
}

export function load32(bytes: Uint8Array, at: int): u32 {
  requires(at >= 0 && at + 4 <= bytes.length);
  return P.$load32(bytes, at);
}

export function load64(bytes: Uint8Array, at: int): u64 {
  requires(at >= 0 && at + 8 <= bytes.length);
  return P.$load64(bytes, at);
}

export function store16(bytes: Uint8Array, at: int, v: u16): void {
  requires(at >= 0 && at + 2 <= bytes.length);
  P.$store16(bytes, at, v);
}

export function store32(bytes: Uint8Array, at: int, v: u32): void {
  requires(at >= 0 && at + 4 <= bytes.length);
  P.$store32(bytes, at, v);
}

export function store64(bytes: Uint8Array, at: int, v: u64): void {
  requires(at >= 0 && at + 8 <= bytes.length);
  P.$store64(bytes, at, v);
}

export function bitsOf(x: raw64): u64 {
  return P.$bitsOf(x);
}

export function floatOf(x: u64): number {
  return P.$floatOf(x);
}

export function rawOf(x: u64): raw64 {
  return P.$rawOf(x);
}

export function rawOf32(x: u32): raw32 {
  return P.$rawOf32(x);
}

export function numberOf(x: raw64): number {
  return P.$floatOf(P.$bitsOf(x));
}

export function rawEquals(a: raw64, b: raw64): boolean {
  return a <= b && a >= b;
}

declare function $sqrt(x: raw64): raw64;

/** The least there is if it does not fit. */
export function truncated(x: raw64): i64 {
  return P.$truncated(x);
}

export function rawSqrt(x: raw64): raw64 {
  return $sqrt(x);
}

export function bitsOf32(x: raw32): u32 {
  return P.$bitsOf32(x);
}

export function floatOf32(x: u32): f32 {
  return P.$floatOf32(x);
}

export function mulHigh(a: u64, b: u64): u64 {
  return P.$mulHigh(a, b);
}

export function clz64(x: u64): Int<0, 64> {
  return P.$clz64(x);
}

export function ctz64(x: u64): Int<0, 64> {
  return P.$ctz64(x);
}

export function partOf(bytes: Uint8Array, from: int, count: int): View<Uint8Array> {
  "use inline";
  return P.$typedSub<u8, Uint8Array>(bytes, from, count);
}

export function willWrite(bytes: Uint8Array): void {
  "use inline";
  P.$typedCopy<u8, Uint8Array>(bytes, 0, P.$typedSub<u8, Uint8Array>(bytes, 0, 0));
}

export function copyFixed<T extends Copy>(to: Fixed<T>, at: int, from: Fixed<T>, start: int, count: int): void {
  P.$fixedCopy(to, at, from, start, count);
}

export function weak<T>(length: u32): Weak<T> {
  return P.$weakNew<T>(length);
}

/** The same, but it takes a full collection to clear an element. */
export function soft<T>(length: u32): Weak<T> {
  const table = P.$weakNew<T>(length);
  P.$watch<T>(table, GUARDED);
  return table;
}

/** `gone` returns `tag`, which is not 0, for each element that the collector clears. With the highest bit, that is not put off for what an image has brought. */
export function watch<T>(table: Weak<T>, tag: u32): void {
  P.$watch<T>(table, tag);
}

/** 0 if there is no more. */
export function gone(): u32 {
  return $takeGone();
}

/** From now on it keeps its elements. `lonely` returns `tag`, which is not 0, each time that one but the first would else have been cleared. */
export function guard<T>(table: Weak<T>, tag: Int<1, 1073741823>): void {
  P.$watch<T>(table, (tag | GUARDED) >>> 0);
}

/** 0 if there is no more. */
export function lonely(): u32 {
  return takeLonely();
}

/** A key, then a value that lives for as long as the key does. Both become null. */
export function weakPairs(length: u32): WeakPairs {
  return P.$pairsNew<unknown>(length);
}

export function identityHash<T>(x: T): u32 {
  return $hash(x);
}

export function placeOf<T>(x: T): u32 {
  return P.$addressHash(x);
}

export function wasThere<T>(x: T): boolean {
  return $wasThere(P.$addressHash(x));
}

export function isInherited<T>(x: T): boolean {
  return $isHandedDown(P.$addressHash(x));
}

function apart<R>(run: () => R): R {
  "use noinline";
  return run();
}

export function inOneGo<R>(bytes: u32, run: () => R, must: boolean = false): R {
  const since = $putOff(bytes, must);
  try {
    return apart(run);
  } finally {
    P.$clearStack();
    $catchUp(bytes, since, 0);
  }
}

export function beginOneGo(bytes: u32): i32 {
  return $putOff(bytes, false) | 0;
}

export function endOneGo(bytes: u32, since: i32): void {
  P.$clearStack();
  $catchUp(bytes, since, 4 << 20);
}

export function inAHurry<R>(isSure: boolean, run: () => R): R {
  $hurry(1, isSure);
  try {
    return run();
  } finally {
    $hurry(-1, false);
  }
}

export function wipeNativeStack(): void {
  P.$clearStack();
}

export function hashOfPlace(bytes: Uint8Array): u32 {
  return Math.imul(int((P.$addressAsName(bytes) >> 4n) & 0x7fffffffn), 0x1e3779b1) >>> 4;
}

/** Only what it is equal to, and how far it is from that of another part of the same bytes, means something. */
export function addressOfBytes(bytes: Lasting<Uint8Array> | null): usize {
  return bytes === null ? 0 : int(P.$addressAsName(bytes));
}

export function hasRoomFor(bytes: number): boolean {
  return $hasRoomFor(bytes);
}

/** What lies beyond the part that is in use may become undefined at any time. */
export function stack(length: u32): Stack {
  return P.$stackNew<unknown>(length);
}

declare function $sameWord(a: unknown | Empty, b: unknown | Empty): boolean;

/** What has never been written becomes undefined. To use it before that is a trap. */
export function stackReady(stack: Stack, from: u32, to: u32): void {
  for (let i = from; i < to; i++) if ($sameWord(stack[i], EMPTY)) stack[i] = undefined;
}

export function stackInUse(stack: Stack, count: u32): void {
  "use inline";
  P.$stackInUse(stack, count);
}

/** Of what the last collection has taken to be in use, how much has not been cleared since. */
export function stackSeen(): u32 {
  return P.$seen();
}

/** Nothing from `from` on is needed any more. */
export function stackClear(s: Stack, base: u32, from: u32, to: u32): void {
  "use cold";
  for (let i = Math.min(Math.max(P.$seen(), to), s.length) - 1; i >= from; i--) s[i] = undefined;
  P.$setSeen(base);
}

export function stackUsed(stack: Stack): u32 {
  "use inline";
  return P.$stackUsed(stack);
}

export function windowAt(a: Stack, at: u32): Window<unknown> {
  "use inline";
  return P.$windowAt<unknown>(a, at);
}

declare function $windowAt<T>(a: Fixed<T>, at: u32): Window<T>;

/** Only of numbers, since the collector is not told of what is stored through a window. */
export function windowOf(a: Fixed<u64>, at: u32): Window<u64> {
  "use inline";
  return $windowAt<u64>(a, at);
}

export function isSpecialized(): boolean {
  "use inline";
  return P.$isSpecialized();
}

export function isInlined(): boolean {
  "use inline";
  return P.$isInlined();
}

export function isProfiled(): boolean {
  "use inline";
  return P.$isProfiled();
}

export function expose<T>(registers: Window<T>, first: u16, count: u32): void {
  "use inline";
  P.$expose(registers, first, count);
}

export function exposeFor<T>(registers: Window<T>, pc: u32, into: u16): void {
  "use inline";
  P.$exposeFor(registers, pc, into);
}

export function mayBeNumber(x: unknown | Empty): boolean {
  "use inline";
  return P.$mayBeNumber(x);
}

/** Without a branch on how it is held. It has to be a number. */
export function evenly(x: unknown | Empty): number {
  "use inline";
  return P.$evenly(x);
}

/** As `truncated` makes it, likewise. What is no number does not fit. */
export function cutEvenly(x: unknown): i64 {
  "use inline";
  return P.$cutEvenly(x);
}

export function rarely(): void {
  "use inline";
  P.$rarely();
}

export function oneOf(i: u16, count: u16): u16 {
  "use inline";
  return P.$oneOf(i, count);
}

export function isGiven(): boolean {
  "use inline";
  return P.$isGiven();
}

export function isGeneral(): boolean {
  "use inline";
  return P.$isGeneral();
}

export function isNew(): boolean {
  "use inline";
  return P.$isNew();
}

export function isCool(): boolean {
  "use inline";
  return P.$isCool();
}

export function isUneventful(): boolean {
  "use inline";
  return P.$isUneventful();
}

export function isCodeKnown(f: unknown): boolean {
  "use inline";
  return P.$isCodeKnown(f);
}

export function astray(): void {
  "use inline";
  P.$astray();
}

export function isAstray(): boolean {
  "use inline";
  return P.$isAstray();
}

export function giveWay(pc: u32): void {
  "use inline";
  P.$giveWay(pc);
}

export function isWrapper(): boolean {
  "use inline";
  return P.$isWrapper();
}

export function atLeast<T>(a: Fixed<T>, count: u32): Fixed<T> {
  "use inline";
  return P.$atLeast(a, count);
}

export function isMarked(x: unknown, mark: u32, low: u32, high: u32): boolean {
  "use inline";
  return P.$isMarked(x, mark, low, high);
}

export function promiseMark(x: unknown, mark: u32): void {
  "use inline";
  P.$promiseMark(x, mark);
}

export function promiseCode(f: unknown, id: int): void {
  "use inline";
  P.$promiseCode(f, id);
}

export function promiseKind(x: unknown, kind: int, whole: unknown): void {
  "use inline";
  P.$promiseKind(x, kind, whole);
}

export function lasts(value: unknown, scope: unknown, index: int, isOwnFunction: boolean): void {
  "use inline";
  P.$lasts(value, scope, index, isOwnFunction);
}

export function staysPut(owner: unknown): void {
  "use inline";
  P.$staysPut(owner);
}

export function bitOf(x: boolean): Int<0, 1> {
  "use inline";
  return P.$bitOf(x);
}

export function planFor<T>(name: unknown, writes: boolean, blank: T): T {
  "use inline";
  return P.$planFor(name, writes, blank);
}

export function forLater(x: u32): u32 {
  "use inline";
  return P.$forLater(x);
}

export function meetsParts(x: unknown): boolean {
  "use inline";
  return P.$meetsParts(x);
}

export function unexpected(): void {
  "use inline";
  P.$unexpected();
}

export function isClear(word: u32, bits: u32): boolean {
  "use inline";
  return P.$isClear(word, bits);
}

export function isMarkKnown(x: unknown): boolean {
  "use inline";
  return P.$isMarkKnown(x);
}

export function guessCode(f: unknown, code: unknown, name: string = ""): void {
  "use inline";
  P.$guessCode(f, code, name);
}

export function isUsual(x: unknown | Empty): boolean {
  "use inline";
  return P.$isAsSeen(x);
}

export function ignoresSign(register: u16): boolean {
  "use inline";
  return P.$ignoresSign(register);
}

/** The same number in all programs that have the class, or 0. */
export function originOfClass(x: unknown): u32 {
  return P.$originOfClass(x);
}

export function originOf<T extends Function>(f: T): u32 {
  return P.$originOf(f);
}

export function unusual(): void {
  "use inline";
  P.$unusual();
}

export function saveFor<T>(registers: Window<T>, to: Fixed<T>, pc: u32, into: u16): void {
  "use inline";
  P.$saveFor(registers, to, pc, into);
}

export function restoreFrom<T>(registers: Window<T>, from: Fixed<T>, sent: T, mode: u8): void {
  "use inline";
  P.$restoreFrom(registers, from, sent, mode);
}

export function hashIfKnown(s: string): u32 {
  return s.hash;
}

export function $letters(literal: string): Lasting<Uint8Array> {
  "use inline";
  return P.$letters(literal);
}

export function takesAdditions(): boolean {
  return P.$takesAdditions();
}

export function hasTools(): boolean {
  return P.$hasTools();
}

export function isArm64(): boolean {
  return P.$isArm64();
}

/** An image may be started where it is another number. */
export function bytesInPage(): u32 {
  return P.$bytesInPage();
}

export function generation(current: u8): u8 {
  return P.$generation(current);
}

export function stageOf(x: unknown): u16 {
  "use inline";
  return P.$stageOf(x);
}

export function takenBy(entry: u32): u32 {
  return P.$takenBy(entry, 0);
}

export function classesTakenBy(entry: u32): u32 {
  return P.$takenBy(entry, 1);
}

export function classOfCell(x: unknown): u32 {
  "use inline";
  return P.$classOfCell(x);
}

export function takesAll(entry: u32): boolean {
  return P.$takenBy(entry, 0) === 31 && P.$takenBy(entry, 1) === 0xffff0000;
}

export function isTakenBy(entry: u32, cell: unknown): boolean {
  const classes = P.$takenBy(entry, 1), its = P.$classOfCell(cell);
  return its !== 0 && its >= (classes & 0xffff) && its <= classes >>> 16;
}

export function entryInOrder(stage: u32, i: u32): u32 {
  return P.$entryInOrder(stage, i);
}

export function fieldInOrder(x: unknown, i: int): unknown {
  "use inline";
  return P.$fieldInOrder(x, i);
}

export function finalOf(x: unknown): u16 {
  "use inline";
  return P.$finalOf(x);
}

export function leaveStage(x: unknown): void {
  "use inline";
  P.$leaveStage(x);
}

export function isAtStage(x: unknown, low: u32, high: u32): boolean {
  "use inline";
  return P.$isAtStage(x, low, high);
}

export function fieldAt(x: unknown, field: u32): unknown {
  "use inline";
  return P.$fieldAt(x, field);
}

export function staged(first: u32, final: u32): unknown {
  "use inline";
  return P.$staged(first, final);
}

export function fitsField(field: u32, value: unknown): boolean {
  "use inline";
  return P.$fitsField(field, value);
}

export function setField(x: unknown, field: u32, value: unknown): void {
  "use inline";
  P.$setField(x, field, value);
}

export function canAdvance(x: unknown, stage: u32): boolean {
  "use inline";
  return P.$canAdvance(x, stage);
}

export function advance(x: unknown, stage: u32): void {
  "use inline";
  P.$advance(x, stage);
}

export function promiseNumber(x: unknown, n: int): void {
  "use inline";
  P.$promiseNumber(x, n);
}

export function numberKnown(x: unknown): u32 {
  "use inline";
  return P.$numberKnown(x);
}

export class WindowMethods<T> {
  get(i: u16): T {
    "use inline";
    return this[i];
  }

  set(i: u16, v: T): void {
    "use inline";
    this[i] = v;
  }
}

let atoms: Weak<string> | null = null;
/** For each place: 0 if it has never been used. They save looking at most of what is in the way. */
let signs: Fixed<u8> | null = null;
let slotsUsed = 0;
/** What an image has brought is only read, so that its pages remain those of the file. */
let elders: Weak<string> | null = null;
let signsOfElders: Fixed<u8> | null = null;

function signOf(hash: u32): u8 {
  "use inline";
  return ((hash >>> 24) & 127) | 128;
}

function enter(table: Weak<string>, s: string): void {
  const used = signs!;
  let i = s.hash & (table.length - 1);
  while (used[i] !== 0) i = (i + 1) & (table.length - 1);
  used[i] = signOf(s.hash);
  table[i] = s;
  slotsUsed++;
}

function rebuilt(old: Weak<string> | null, expected: int = 0, least: int = elders === null ? 8192 : 1024): Weak<string> {
  "use alone";
  let live = 0;
  if (old !== null) for (const s of old) if (s != null) live++;
  let size = least;
  while (size < live * 3 || size < (live + expected) * 2) size *= 2;
  const table = weak<string>(size);
  slotsUsed = 0;
  signs = fixed<u8>(size, 0);
  atoms = table;
  if (old !== null) for (const s of old) if (s != null) enter(table, s);
  return table;
}

/** The compiler has made the table for these. */
function literalWith(hash: u32, isIt: (known: string) => boolean): string | null {
  "use noinline";
  for (let i = hash; P.$literalAt(i) !== 0; i = (i + 1) >>> 0) {
    const entry = P.$literalAt(i), known = entry >>> 24 === hash >>> 24 ? P.$literal(((entry & 0xffffff) - 1) >>> 0) : undefined;
    if (known === undefined || (known.hash & 0x7fffffff) !== hash || !isIt(known)) continue;
    if (!P.$isTask() && !P.$isOut() && late.count === 0) remember(known);
    return known;
  }
  return null;
}

function remember(literal: string): void {
  "use alone";
  enter(slotsUsed * 2 > atoms!.length ? rebuilt(atoms) : atoms!, literal);
}

function atomIn(table: Weak<string>, used: Fixed<u8>, hash: u32, isIt: (known: string) => boolean): string | null {
  "use inline";
  const sign = signOf(hash);
  for (let i = hash & (table.length - 1); used[i] !== 0; i = (i + 1) & (table.length - 1)) {
    const known = used[i] === sign ? table[i] : null;
    if (known != null && (known.hash & 0x7fffffff) === hash && isIt(known)) return known;
  }
  return null;
}

function elderWith(hash: u32, isIt: (known: string) => boolean): string | null {
  "use noinline";
  const known = elders === null ? null : atomIn(elders, signsOfElders!, hash, isIt);
  if (known === null) return literalWith(hash, isIt);
  if (!P.$isTask() && !P.$isOut() && late.count === 0) remember(known);
  return known;
}

function atomWith(table: Weak<string>, hash: u32, isIt: (known: string) => boolean): string | null {
  "use inline";
  return atomIn(table, signs!, hash, isIt) ?? elderWith(hash, isIt);
}

export function $atomsBeforeImage(): void {
  "use alone";
  const all = atomsInUse();
  if (elders !== null || all.length * 8 < (atoms?.length ?? 0)) {
    const table = rebuilt(null, all.length * 2);
    for (const s of all) enter(table, s);
  }
  elders = atoms;
  signsOfElders = signs;
  rebuilt(null);
}

/** Literals are found again. */
export function $atomsBeforePattern(): void {
  "use alone";
  const all = atomsInUse().filter(s => !isLiteral(s)), table = rebuilt(null, all.length * 2, 1024);
  for (const s of all) enter(table, s);
}

/** Those that have been asked for, and are still in use */
export function atomsInUse(): string[] {
  const all: string[] = [];
  if (elders !== null) for (const s of elders) if (s != null) all.push(s);
  if (atoms !== null) for (const s of atoms) if (s != null && (elders === null || atomIn(elders, signsOfElders!, s.hash & 0x7fffffff, known => known === s) === null)) all.push(s);
  return all;
}

export function isLiteral(s: string): boolean {
  return literalWith($hashOfText($flat(s)), known => known === s) !== null;
}

function intern(s: string): Atom {
  "use noinline";
  const table = atoms ?? rebuilt(null);
  const given = $flat(s);
  const hash = $hashOfText(given);
  const found = atomWith(table, hash, known => known === s);
  if (found !== null) return P.$asAtom(found);
  const flat = $narrowest(given);
  if (P.$isTask() || P.$isOut() || late.count > 0) return P.$asAtom(admitLate(flat, hash));
  return P.$asAtom(admit(table, P.$isMine(flat) ? flat : $copyOf(flat, 0, flat.length), hash));
}

function admit(table: Weak<string>, flat: string, hash: u32): string {
  "use alone";
  flat.hash = hash + 0x80000000;
  enter(slotsUsed * 2 > table.length ? rebuilt(table) : table, flat);
  return flat;
}

/** The atoms that tasks have made. They take turns at it. */
class Late {
  table: Fixed<string | null> = fixed<string | null>(0, null);
  count: u32 = 0;
}
const late = new Late();
const turn = new Uint8Array(8);
/** What others rely on is kept by the thread that has made it. */
class Kept {
  constructor(
    readonly text: string,
    readonly table: Fixed<string | null>,
    readonly next: Kept | null,
  ) {}
}
let kept: Cache<Kept | null> = null;

function slotFor(table: Fixed<string | null>, s: string, hash: u32): u32 {
  let i = hash & (table.length - 1);
  for (let known = table[i]; known !== null && known !== s; known = table[i]) i = (i + 1) & (table.length - 1);
  return i;
}

function admitLate(flat: string, hash: u32): string {
  "use shared";
  for (P.$hold(); P.$compareExchange(turn, 0, 2, 0n, 1n) !== 0n; P.$hold()) P.$letBe();
  if (late.count * 2 >= late.table.length) {
    const larger = fixed<string | null>(Math.max(late.table.length * 2, 1024), null);
    for (const s of late.table) if (s !== null) larger[slotFor(larger, s, s.hash & 0x7fffffff)] = s;
    late.table = larger;
    kept = new Kept(flat, larger, kept);
  }
  const i = slotFor(late.table, flat, hash);
  let found = late.table[i];
  if (found === null) {
    found = P.$isMine(flat) ? flat : $copyOf(flat as Str8 | Str16, 0, flat.length);
    found.hash = hash + 0x80000000;
    kept = new Kept(found, late.table, kept);
    late.table[i] = found;
    late.count++;
  }
  P.$compareExchange(turn, 0, 2, 1n, 0n);
  P.$letBe();
  return found;
}

export function $beforeTasks(): void {
  if (!P.$isTask() && atoms === null) rebuilt(null);
}

export function $afterTasks(): void {
  if (P.$isTask()) return;
  $forgetCopies();
  if (late.count > 0) admitAll();
}

function admitAll(): void {
  "use alone";
  for (const s of late.table) if (s !== null) admit(atoms!, s, s.hash & 0x7fffffff);
  late.table = fixed<string | null>(0, null);
  late.count = 0;
}

const added: Atom[] = [];
/** A program has more names than its copies mention. */
const NAMES_FOR_EACH = 4;

/** Only the first isolate can. The others take what lies outside of the heap for an atom of theirs, so the literals are copied. What has no hash is a text. */
export function loadAddition(path: string): boolean {
  const count = path.includes("\0") ? -1 : P.$load($terminated(path));
  const found: string[] = [];
  const table = atoms ?? rebuilt(null);
  if ((slotsUsed + NAMES_FOR_EACH * count) * 2 > table.length) rebuilt(table, NAMES_FOR_EACH * count);
  for (let i = 0; i < count; i++) {
    const literal = P.$added(i);
    if (literal.hash === 0) {
      found.push(literal);
      continue;
    }
    const known = atomLike(literal);
    added.push(known);
    P.$useInstead(i, known);
  }
  if (found.length > 0) firstText = texts.push(...found) - found.length;
  if (count >= 0) P.$install();
  return count >= 0;
}

/** Any isolate can, if it brings nothing but code and texts. The result is the number by which it is taken up, or -1. */
export function loadForAll(path: string): Int<-1, 4095> {
  "use alone";
  return path.includes("\0") ? -1 : P.$loadForAll($terminated(path));
}

/** The result is its last text, or null if this isolate lacks something that it names. */
export function takeUpAddition(i: u32): string | null {
  "use all gates";
  const text = P.$takeUp(i);
  return text === null ? null : $copyOf(text as Str8 | Str16, 0, text.length);
}

function atomLike(literal: string): Atom {
  const found = atomWith(atoms ?? rebuilt(null), literal.hash & 0x7fffffff, known => known.length === literal.length && isSameText(known, literal));
  return found !== null ? P.$asAtom(found) : intern($copyOf(literal as Str8 | Str16, 0, literal.length));
}

/** They stay where they are, and only copies get out. */
const texts: string[] = [];
let firstText = -1;

/** Of the last addition that has brought any, or -1. */
export function firstAddedText(): int {
  return firstText;
}

/** A narrow text of which only copies get out. */
export class Sealed implements Value {
  constructor(private readonly units: Str8) {}

  unit(i: int): u8 {
    "use inline";
    return this.units.unit(i);
  }

  half(i: int): u16 {
    "use inline";
    return this.units.half(i);
  }

  text(from: u32, count: u32): string {
    check(from + count <= this.units.length);
    return count === 0 ? "" : $copyOf(this.units, from, count);
  }

  atom(from: u32, count: u32): Atom {
    const table = atoms ?? rebuilt(null), hash = $hashOfBytes(this.units, from, count);
    const found = atomWith(table, hash, known => $isAllAt(this.units, from, count, known));
    if (found !== null) return P.$asAtom(found);
    const made = this.text(from, count);
    return P.$isTask() || P.$isOut() || late.count > 0 ? intern(made) : P.$asAtom(admit(table, made, hash));
  }
}

export function sealed(narrow: string): Sealed {
  return new Sealed(narrow instanceof Str8 ? narrow : ($copyOf($baseOf(narrow), $startOf(narrow), narrow.length) as Str8));
}

export function sealedAddedText(i: int): Sealed {
  return new Sealed(texts[i] as Str8);
}

export function addedText(i: int, from: int, to: int): string | null {
  if (i < 0 || i >= texts.length) return null;
  const text = texts[i], start = Math.max(from, 0), end = Math.min(to, text.length);
  return start >= end ? "" : $copyOf(text as Str8 | Str16, start, end - start);
}

/** The first of the kinds, classes, stages and bytes that the next guest gets, or -1 if this thread takes none. */
/** Where the numbers of that guest begin, or would. */
export function freeForGuests(guest: u8, what: Int<0, 3>): int {
  return P.$freeForGuests(guest, what);
}

/** Loads what has been made of the Dough modules of a program, for this host. */
export function welcome<T extends Function>(path: string): T | null {
  return doorOf<T>(path.includes("\0") ? -1 : P.$welcome($terminated(path)));
}

function doorOf<T extends Function>(guest: Int<-1, 255>): T | null {
  if (guest < 0) return null;
  for (let i = 0, text = P.$textOfGuest(guest, 0); text !== undefined; text = P.$textOfGuest(guest, ++i)) {
    const known = intern($copyOf(text as Str8 | Str16, 0, text.length));
    added.push(known);
    P.$atomForGuest(guest, i, known);
  }
  return P.$doorOfGuest<T>(guest);
}

// For the host in Bun. See nucleus/bun.h.

export function welcomeAt<T extends Function>(address: number): T | null {
  return doorOf<T>(P.$admitAt(address));
}

/** Where the cells behind some faces have a number. See `$spotOf`. */
class ToldSpot {
  constructor(private readonly word: int) {}

  isIn(behind: unknown): boolean {
    return P.$hasSpot(behind, this);
  }

  read(behind: unknown): number {
    return P.$numberAtSpot(behind, this);
  }

  write(behind: unknown, value: number): void {
    P.$putAtSpot(behind, this, value);
  }
}

export type Spot = ToldSpot;

export function spotOfGuest(word: int): Spot {
  return new ToldSpot(word);
}

export function askBun(what: i32): i32 {
  return P.$askBun(what);
}

export function bytesAt(address: number, length: usize): View<Uint8Array> {
  return P.$bytesAt(address, length);
}

export function addressOf(bytes: Uint8Array): number {
  return Number(P.$addressOf(bytes));
}

/** For code that tells the checker what may happen. It traps. */
export function arbitrary<T>(): T {
  "use inline";
  return P.$arbitrary<T>();
}

export function atom(s: string): Atom {
  return s.hash >= 0x80000000 ? P.$asAtom(s) : intern(s);
}
