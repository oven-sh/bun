"use dough";
import { unlessTooLong } from "./index.ts";
import { ahead, Reservation, reserveNow, goesBy, Groundwork, hasLaid, indexOfKey, isVirtualKey } from "./index.ts";
import { forgetAnswers, forgetKey, keyText, stageBegins } from "./index.ts";
import { atom, copyFixed, EMPTY, fixed, fixedOf, generation, getenv, identityHash, weak } from "dough";
import { expectReturn, Fitted, isBroken, isBrokenForGood, mayReturn, resumePromises, suspendPromise } from "./index.ts";
import { breakPromise, Broken, digestOf, noteUnknown, observing, epochs, knownClosures, knownNatives, FIRST_DECLARED, knownStages, knownValues, setPromise } from "./index.ts";
import { Born, Deferred, dropPlaits, firstRealm, isOfFirstRealm, JSFunction, LegacyAccessor, Loose } from "./index.ts";
import { Fields, Accessor, Closure, Code, countHandover, countOfLines, digest, Embedded, lineOf, numbersFor, generations, isReady, isTiered, JSObject, JSSymbol, keyOfString, NativeFunction, NO_SHAPE, noteHandover, noteSetback, numberOf, O, Other, Op, opAt, P, realm, rootShape, sameValue, Shape } from "./index.ts";
import type { JS, Key } from "./index.ts";

/** What an access to a property comes down to. */
export const enum Way {
  Own,
  Method,
  Native,
  Getter,
  Absent,
  Add,
  /** Inherited, and not a function. */
  Value,
  Setter,
  NativeGetter,
  Other,
  /** Only in profiles */
  OwnAccessor,
  Facet,
  Older,
}

/** A case in `Cache.plan`. */
export const enum Plan {
  Low,
  High,
  Way,
  /** The slot or field, or the place in one of the lists of the family. */
  At,
  /** The number of slots, of the function, or of the layout that comes next. */
  What,
  /** The place of that layout in the family. For a fitted object: the bits that it takes to count on what is inherited. */
  Next,
  Size,
}

/** What stands for the number of a function if it is none. */
export const enum Nothing {
  No,
  Undefined,
  Null,
}

export function unitOf(v: JS): Nothing {
  return v === undefined ? Nothing.Undefined : v === null ? Nothing.Null : Nothing.No;
}

export const LISTED = 128;

export const enum Usage {
  /** It only tells the family from others. */
  None,
  Listed,
  /** Its copy is called. */
  Direct,
}

/** The shapes that grow from one root, and what they inherit. A shape gets one at most. */
export class Family {
  /** The shapes that go by the twin of a layout, and by path the steps that have one. */
  readonly watched: Shape[] = [];
  twins: Map<string, int> | null = null;
  readonly sizesOfTwins = new Set<int>();

  constructor(
    readonly closures: Fixed<Closure>,
    readonly natives: Fixed<NativeFunction>,
    readonly values: Fixed<JS>,
    readonly shapes: Fixed<Shape>,
    readonly layout: u32,
    readonly expected: Expected,
  ) {}

  /** -1 if there is none. */
  stepWithTwin(path: string): int {
    const e = this.expected;
    return (this.twins ??= new Map<string, int>(e.steps.map<[string, int]>((step, i) => [step.twin === 0 ? "\n" : e.pathTo(i), step.twin === 0 ? -1 : i]))).get(path) ?? -1;
  }

  has(closures: Closure[], natives: NativeFunction[], values: JS[]): boolean {
    return closures.every((f, i) => i >= this.closures.length || f === this.closures[i]) && natives.every((f, i) => i >= this.natives.length || f === this.natives[i]) && values.every((v, i) => i >= this.values.length || sameValue(v, this.values[i]));
  }

  size(): int {
    return this.closures.length + this.natives.length + this.values.length + this.shapes.length;
  }
}

export function familyOf(shape: Shape): Family | null {
  "use inline";
  const g = generation(generations.current);
  return g <= 1 ? shape.family1 : g === 2 ? shape.family2 : g === 3 ? shape.family3 : shape.family4;
}

function join(shape: Shape, family: Family): void {
  const g = generations.current;
  if (g <= 1) shape.family1 = family;
  else if (g === 2) shape.family2 = family;
  else if (g === 3) shape.family3 = family;
  else shape.family4 = family;
}

export function textOfKey(key: Key): string {
  return typeof key === "string" ? key : key instanceof JSSymbol ? key.tag : "";
}

const tagged = new Map<string, JSSymbol>();

/** It can be part of a line in a profile. */
export function fitsLine(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) <= 10 && ((0x451 >> text.charCodeAt(i)) & 1) !== 0) return false;
  return text.isWellFormed();
}

export function setTag(name: JSSymbol, tag: string): void {
  if (tagged.has(tag) || !fitsLine(tag)) return;
  tagged.set(tag, name);
  name.tag = tag;
}

export function isTag(text: string): boolean {
  return text.startsWith("\x01");
}

export function namesSymbol(text: string): boolean {
  return text.length > 0 && (text.charCodeAt(0) === 1 || text.charCodeAt(0) === 2);
}

export function keyOfText(text: string): Key | null {
  if (!namesSymbol(text)) return keyOfString(text);
  return tagged.get(text) ?? (isTag(text) ? null : tagSymbol(new JSSymbol(text.slice(text.indexOf(" ") + 1)), text));
}

/** Private names that a layout has named before their class has been evaluated */
const reserved = new Set<string>();

function keyOfStep(text: string): Key {
  const key = keyOfText(text);
  if (key !== null) return key;
  const name = new JSSymbol(text.slice(1, text.indexOf("@")));
  name.isPrivate = true;
  setTag(name, text);
  reserved.add(text);
  return name;
}

class Naming extends Reservation {
  constructor(private readonly tag: string) {
    super();
  }

  isFree(): boolean {
    return reserved.has(this.tag);
  }

  take(): void {
    reserved.delete(this.tag);
  }

  release(): void {
    reserved.add(this.tag);
  }
}

export function privateNameFrom(tag: string, text: string): JSSymbol {
  const name = reserved.delete(tag) ? tagged.get(tag)! : new JSSymbol(text);
  setTag(name, tag);
  if (name.tag === tag) reserveNow(new Naming(tag));
  return name;
}

export function markOf(tag: string): u32 {
  let h = 0x811c9dc5 | 0;
  for (let i = 0; i < tag.length; i++) h = Math.imul(h ^ tag.charCodeAt(i), 16777619);
  return (h >>> 2) + 1;
}

const byMark = new Map<u32, JSSymbol>();

/** A mark that two tags have in common stands for neither. */
export function tagSymbol(s: JSSymbol, tag: string): JSSymbol {
  setTag(s, tag);
  const other = byMark.get(markOf(tag));
  if (other === undefined) byMark.set((s.mark = markOf(tag)), s);
  else if (other !== s) other.mark = 0;
  return s;
}

const given = new Set<string>();
let attempts: u32 = 65536;

class Giving extends Reservation {
  constructor(private readonly tag: string) {
    super();
  }

  isFree(): boolean {
    return !given.has(this.tag);
  }

  take(): void {
    given.add(this.tag);
  }

  release(): void {
    given.delete(this.tag);
  }
}

/** The first few with the same description from the same place have a tag. They are there already if a layout has named them. */
export function symbolFrom(place: string, text: string): JSSymbol {
  if (attempts === 0 || text.length > 64 || !fitsLine(text)) return new JSSymbol(text);
  attempts--;
  for (let i = 0; i < 4; i++) {
    const tag = "\x02" + i + place + " " + text;
    if (given.has(tag)) continue;
    given.add(tag);
    if (place !== "for") reserveNow(new Giving(tag));
    return keyOfText(tag) as JSSymbol;
  }
  return new JSSymbol(text);
}

export function isKeyed(op: Op): boolean {
  return op >= Op.GetKeyed && op <= Op.InitKeyed;
}

/** What it comes to once the key is known */
export function withName(op: Op): Op {
  return op === Op.GetKeyed || op === Op.GetLength ? Op.GetProp : op === Op.SetKeyed ? Op.SetProp : op === Op.InitKeyed ? Op.InitProp : op;
}

/** The operand that has the constructor, or 0. */
export function makerOf(op: Op): int {
  return op === Op.InstanceOf ? 3 : op === Op.New || op === Op.JInstanceOf || op === Op.JNotInstanceOf ? 2 : 0;
}

export function isRead(op: Op): boolean {
  return op === Op.GetProp || op === Op.GetSuperProp || op === Op.GetPrivate || op === Op.PrivateIn || op === Op.GetKeyed || op === Op.GetLength;
}

export function defines(op: Op): boolean {
  return op === Op.InitProp || op === Op.DefineProp;
}

/** Of the property that the instruction adds. */
export function flagsAddedAt(code: Code, pc: int): u8 {
  return opAt(code, pc) === Op.DefineProp ? code.ops[pc + 4] & 255 : P.All;
}

export function isWrite(op: Op): boolean {
  return op === Op.SetProp || defines(op) || op === Op.SetPrivate || op === Op.AddPrivate || op === Op.SetKeyed || op === Op.InitKeyed;
}

export function stepTo(shape: Shape, i: int): string {
  return "\0" + String.fromCharCode(65 + (shape.flagsAt(i) & ~P.Watched)) + textOfKey(shape.table.keys[i] as Key);
}

export function pathOf(shape: Shape): string {
  let path = shape.isSpecial ? "!" : "";
  for (let i = 0; i < shape.count; i++) path += stepTo(shape, i);
  return path;
}

/** Null if it did not get its properties one by one. */
export function rootOf(shape: Shape): Shape | null {
  let root = shape;
  for (let up = root.above; up !== null; up = root.above) root = up;
  const plain = shape.isDict || root.count > 0 ? null : rootShape(root.proto);
  return plain !== null && (root === plain || root === plain.twin()) ? root : null;
}

export function inheritedFrom(shape: Shape, key: Key): JSObject | null {
  for (let o = shape.proto; o !== null; o = o.shape.proto) if (o.shape.find(key) >= 0) return o;
  return null;
}

/** A prototype can have it, though its shape does not say so. */
function mayBeUnlisted(shape: Shape, key: Key): boolean {
  if (isVirtualKey(key)) for (let o = shape.proto; o !== null && o.shape.find(key) < 0; o = o.shape.proto) if ((o.flags & O.Virtual) !== 0) return true;
  return false;
}

export function hasPlainChain(shape: Shape): boolean {
  for (let o = shape.proto; o !== null; o = o.shape.proto) if ((o.flags & (O.Exotic | O.Lazy)) !== 0) return false;
  return true;
}

export function isNative(way: Way): boolean {
  return way === Way.Native || way === Way.NativeGetter;
}

/** What `key` is to an object that does not have it itself. */
export function wayOf(shape: Shape, key: Key): Way {
  if (mayBeUnlisted(shape, key)) return Way.Other;
  const holder = inheritedFrom(shape, key);
  if (holder === null) return Way.Absent;
  const v = holder.slot(holder.shape.find(key));
  if (v instanceof LegacyAccessor || v instanceof Deferred) return Way.Other;
  if (v instanceof Accessor) return v.getter instanceof Closure ? Way.Getter : v.getter instanceof NativeFunction ? Way.NativeGetter : Way.Other;
  return v instanceof Closure ? Way.Method : v instanceof NativeFunction ? Way.Native : Way.Value;
}

export function functionOf(shape: Shape, key: Key): JS {
  const holder = inheritedFrom(shape, key)!;
  const v = holder.slot(holder.shape.find(key));
  return v instanceof Accessor ? v.getter : v;
}

export function setterOf(shape: Shape, key: Key): Closure | null {
  const holder = mayBeUnlisted(shape, key) ? null : inheritedFrom(shape, key);
  const v = holder === null ? undefined : holder.slot(holder.shape.find(key));
  return v instanceof Accessor && v.setter instanceof Closure ? v.setter : null;
}

export function canAdd(shape: Shape, key: Key): boolean {
  const holder = inheritedFrom(shape, key);
  return !mayBeUnlisted(shape, key) && (holder === null || (holder.shape.flagsAt(holder.shape.find(key)) & P.Writable) !== 0);
}

export function nameOfPlace(path: string, start: int): string {
  return start + "@" + identityHash(atom(path));
}

export function nameOfCode(code: Code): string {
  const isMadeUp = code.source.head >= 0 || code.source.site !== "";
  return isMadeUp ? code.start + "@" + digestOf(code.source) : nameOfPlace(code.source.path, code.start);
}

/** `term` gets what each name adds, and then the empty name with what stands for a prototype to which none adds anything. */
function describeAncestry(root: Shape, fickle: Set<string>, isBare: () => boolean, term: (key: string, text: string) => void): void {
  const seen = new Set<string>();
  for (let o = root.proto; o !== null; o = o.shape.proto) {
    for (let i = 0; i < o.shape.count; i++) {
      const key = o.shape.table.keys[i];
      if (typeof key !== "string" || fickle.has(key) || seen.size === seen.add(key).size) continue;
      const own = o.slot(i), v = own instanceof Accessor ? own.getter : own;
      const f = v ?? setterOf(root, key);
      if (f instanceof Closure) term("." + key, " " + nameOfCode(f.code));
      else if (f instanceof NativeFunction && key === "constructor") term("." + key, " " + f.serial + f.name);
      else if (!(f instanceof NativeFunction) || o.shape.find("constructor") < 0) term("." + key, " " + key + String(unitOf(v)));
    }
    if (isBare()) term("", " {" + o.shape.names().slice(0, 4).map(keyText).join());
  }
}

/** Tells the roots apart, also from one run to the next: where the functions that they inherit come from, and what else there is. */
export function ancestryOf(root: Shape, fickle: Set<string>): string {
  const parts: string[] = [];
  let before = 0;
  const isBare = (): boolean => before === (before = parts.length);
  describeAncestry(root, fickle, isBare, (key, more) => {
    parts.push(more);
    if (key === "") before = parts.length;
  });
  const text = parts.join("");
  return fitsLine(text) ? text : " " + digest(text);
}

/** For `ancestryFrom`, as other runs may have found more names to be fickle. Empty if it cannot be written. */
export function spellAncestry(root: Shape, fickle: Set<string>): string {
  const parts: string[] = [];
  describeAncestry(root, fickle, () => true, (key, more) => void parts.push(key, more));
  const text = parts.join("\x05");
  return fitsLine(text) && parts.every(part => !part.includes("\x05")) ? text : "";
}

export function ancestryFrom(spelled: string, fickle: Set<string>): string {
  const parts = spelled.split("\x05");
  let text = "";
  let before = 0;
  for (let i = 0; i + 1 < parts.length; i += 2) {
    if (parts[i] === "" ? text.length === before : !fickle.has(parts[i].slice(1))) text += parts[i + 1];
    if (parts[i] === "") before = text.length;
  }
  return text;
}

class Claim {
  constructor(
    readonly text: string,
    readonly way: Way,
    /** Of the code, or of the built-in function. */
    readonly id: u32,
    readonly use: Usage,
    /** In one of the tables of known values, or 0. */
    readonly place: u32,
    /** That it holds for fitted objects. */
    readonly promise: u32,
  ) {}

  isDoubted = false;
  looks: u32 = 0;

  private known: Key | null = null;

  get key(): Key {
    return (this.known ??= keyOfText(this.text))!;
  }

  /** Copies do not ask whether an object has something else by that name. */
  isAboutCode(): boolean {
    return this.way !== Way.Add && (namesSymbol(this.text) || (this.way !== Way.Absent && this.way !== Way.Value));
  }

  found(root: Shape): JS {
    return this.way === Way.Setter ? setterOf(root, this.key) : functionOf(root, this.key);
  }

  holdsFor(root: Shape): boolean {
    if (this.way === Way.Add) return canAdd(root, this.key);
    if (this.way === Way.Setter ? setterOf(root, this.key) === null : wayOf(root, this.key) !== this.way) return false;
    const f = this.way === Way.Absent ? undefined : this.found(root);
    if (this.way === Way.Value) return this.id === Nothing.No || unitOf(f) === this.id;
    if (f instanceof NativeFunction) return f.ownRealm() === firstRealm && f.serial === this.id;
    return !(f instanceof Closure) || (isOfFirstRealm(f) && numberOf(f.code) === this.id && (this.use !== Usage.Direct || isReady(f)));
  }
}

class Step {
  private known: Key | null = null;

  constructor(
    readonly layout: u32,
    readonly parent: u32,
    readonly flags: u8,
    readonly key: string,
    /** The layout of the objects that are like it, or 0, and what copies assign to in these, whether it is watched or not. */
    readonly twin: u32,
    readonly stored: string,
    readonly stage: u16,
    readonly field: u16,
    /** That objects keep to their stages. */
    readonly promise: u32,
    /** That copies are to make more that end here. */
    readonly wanted: u32,
  ) {}

  name(): Key {
    return (this.known ??= keyOfStep(this.key));
  }
}

export class Expected {
  readonly claims: Claim[] = [];
  /** The first is the root. */
  readonly steps: Step[] = [];
  /** As far as they have been asked for. */
  private readonly paths: string[] = [];

  final: u16 = 0;
  root: Shape | null = null;
  readonly generation: u8 = generations.current;
  private claimed: Set<string> | null = null;

  constructor(readonly ancestry: string) {}

  pathTo(i: int): string {
    for (let k = this.paths.length; k <= i; k++) this.paths.push(this.paths[this.steps[k].parent] + "\0" + String.fromCharCode(65 + this.steps[k].flags) + this.steps[k].key);
    return this.paths[i];
  }

  /** How many steps there were. */
  startOver(root: string): int {
    const count = this.steps.length;
    if (this.root !== null) withdraw(this);
    this.claims.length = this.steps.length = this.paths.length = 0;
    this.paths.push(root);
    this.claimed = null;
    return count;
  }

  /** By a change of that property of `o`, or of any. */
  isAffected(root: Shape, o: JSObject | null, key: Key | null): boolean {
    if (key !== null && !this.isClaimed(textOfKey(key))) return false;
    let above = root.proto;
    while (above !== o && above !== null) above = above.shape.proto;
    return above === o || o === null;
  }

  isClaimed(text: string): boolean {
    return (this.claimed ??= new Set<string>(this.claims.map(c => c.text))).has(text);
  }

  isFor(root: Shape): boolean {
    return this.claims.every(c => c.holdsFor(root));
  }
}

/** The names of methods that are replaced while they are in use, as far as the addition knows. */
export const knownFickle = new Set<string>();

function digestOfAncestry(root: Shape): string {
  recallFickle();
  return digest(ancestryOf(root, knownFickle));
}

export function numberOfDigest(text: string): i32 {
  return (identityHash(atom(text)) & 0x3fffffff) + 1;
}

/** Prototypes are often replaced before they are used. */
export function isFinished(root: Shape, ancestry: int): boolean {
  return root.stage !== 0 || root.layout !== 0 || numberOfDigest(digestOfAncestry(root)) === ancestry;
}

/** What the addition calls the ancestry of fitted objects. */
export function nameOfFitted(root: Shape): string {
  return root.stage === 0 ? "" : (byStage[root.stage]?.ancestry ?? "");
}

/** The ancestry, the claims, an empty entry, the steps. */
function readFamily(line: string, isListed: boolean): Expected {
  const fields = new Fields(line), ancestry = fields.text(), path = fields.text();
  const e = (isListed ? undefined : familiesAt(path, ancestry).at(0)) ?? new Expected(ancestry);
  const known = e.startOver(path);
  const n = (): u32 => fields.number() >>> 0;
  while (!fields.isEmpty()) {
    const way = n() as Way, id = n(), use = n() as Usage;
    e.claims.push(new Claim(fields.text(), way, id, use, n(), n()));
  }
  e.steps.push(new Step(n(), 0, 0, "", 0, "", n() & 0xffff, 0, n(), n()));
  e.final = n() & 0xffff;
  while (!fields.isOver()) e.steps.push(new Step(n(), n(), n() & 255, fields.text(), n(), fields.text(), n() & 0xffff, n() & 0xffff, n(), n()));
  e.root = e.steps[0].stage === 0 ? null : knownStages[e.steps[0].stage];
  for (const step of e.steps) if (step.stage !== 0) [byStage[step.stage], stepsByStage[step.stage]] = [e, step];
  if (e.root !== null && known > 0) enterStages(e, e.root);
  if (e.root !== null) begin(e);
  for (let i = known; !isListed && i < e.steps.length; i++) {
    if (!byPath.has(e.pathTo(i))) byPath.set(e.pathTo(i), []);
    byPath.get(e.pathTo(i))!.push(e);
  }
  return e;
}

/** By line: those of the addition that have been read. The fickle names come first. */
const listed = new Map<int, Expected>();
/** What has come later. */
const byPath = new Map<string, Gc<Expected[]>>();
let knowsFickle = false;
let hasStages = false;

function familyIn(line: int): Expected {
  if (!listed.has(line)) listed.set(line, readFamily(lineOf(Embedded.Layouts, line), true));
  return listed.get(line)!;
}

function familiesAt(path: string, ancestry: string): Expected[] {
  return [...numbersFor(Embedded.Paths, path + "\n" + ancestry).map(familyIn), ...(byPath.get(path)?.filter(e => e.ancestry === ancestry) ?? [])];
}

function isExpected(path: string): boolean {
  return byPath.has(path) || numbersFor(Embedded.Paths, path).length > 0;
}

export function nameOfStage(stage: int): string {
  return "\n\n" + stage;
}

function recallFickle(): void {
  if (!knowsFickle && countOfLines(Embedded.Layouts) > 0) learnFickle(lineOf(Embedded.Layouts, 0));
  knowsFickle = true;
}

export function learnFickle(names: string): void {
  for (const key of names.split("\0")) knownFickle.add(key);
}

/** More is expected of these families, or they are new. `prepare` tells the functions that are not ready. */
export function expectMore(lines: string[], prepare: () => Set<int>): void {
  recallFickle();
  const wasChecking = isChecking;
  isChecking = true;
  const changed = new Set<Expected>(lines.map(line => readFamily(line, false)));
  isChecking = wasChecking;
  const unready = prepare();
  const isShaken = (c: Claim): boolean => c.use === Usage.Direct && unready.has(c.id);
  disbanded++;
  for (const f of takeApart(each => changed.has(each.expected) || each.expected.claims.some(isShaken))) {
    foundAgain(f.expected, f.shapes[0]);
    if (f.shapes[0].layout !== 0) for (const shape of f.watched.splice(0)) if (!shape.isDict) adoptTwin(shape, f.shapes[0]);
  }
  for (const e of begun.slice()) for (const c of e.claims) if (isShaken(c)) doubt(e, c);
  for (const d of doubts) d.claim.looks = 0;
  checkClaims();
}

/** What the compiler calls the ancestry, if there are layouts for it. */
export function nameOfFounded(root: Shape): string {
  return root.layout === 0 ? "" : (familyOf(root)?.expected.ancestry ?? "");
}

let founded = weak<Family>(64);
let foundedCount = 0;
let disbanded: u32 = 0;

function takeApart(isDue: (f: Family) => boolean): Family[] {
  const apart: Family[] = [];
  let left = 0;
  for (let i = 0; i < foundedCount; i++) {
    const f = founded[i];
    if (f == null) continue;
    if (!isDue(f)) {
      founded[left++] = f;
      continue;
    }
    for (const shape of f.shapes) shape.layout = 0;
    for (const shape of f.watched) shape.layout = 0;
    apart.push(f);
  }
  foundedCount = left;
  return apart;
}

/** Of those that inherit from `o` and count on that property. Null: whichever. */
export function disband(o: JSObject | null, key: Key | null): void {
  const count = takeApart(f => f.expected.isAffected(f.shapes[0], o, key)).length;
  if (count > 0) noteSetback(() => "layouts are disbanded");
  disbanded += count;
  for (const e of begun) if (e.isAffected(e.root!, o, key)) for (const c of e.claims) if (key === null || c.text === textOfKey(key)) doubt(e, c);
}

class Doubt {
  constructor(
    readonly about: Expected,
    readonly claim: Claim,
  ) {}
}

const byStage = fixed<Expected | null>(knownStages.length, null);
const stepsByStage = fixed<Step | null>(knownStages.length, null);
const begun: Expected[] = [];
let doubts: Doubt[] = [];
let looksSinceDoubt: u32 = 0;
let isChecking = false;

function doubt(e: Expected, c: Claim): void {
  c.looks = looksSinceDoubt = 0;
  if (c.isDoubted || c.promise === 0) return;
  c.isDoubted = true;
  doubts.push(new Doubt(e, c));
  setPromise(c.promise, Broken.ForNow);
}

/** By root: the names that fitted objects have got without a field. */
const beside = new Map<Shape, Set<string>>();
export const keysBeside = new Set<string | JSSymbol>();

function giveUpClaims(e: Expected, names: Set<string>): void {
  for (const c of e.claims) if (c.isAboutCode() && names.has(c.text) && setPromise(c.promise, Broken.ForGood)) noteSetback(() => "an object gets its own " + c.text);
}

export function mayBeBeside(own: Shape, key: Key): boolean {
  const e = byStage[own.stage]!;
  const text = textOfKey(key);
  if (text === "" || isTag(text) || isVirtualKey(key) || indexOfKey(key) >= 0) return false;
  if (e.root === firstRealm.objectShape && (own.count === 0 || e.claims.some(c => c.isAboutCode() && c.text === text))) return false;
  if (typeof key !== "number" && !keysBeside.has(key)) keysBeside.add(key), forgetKey(key);
  if (!beside.has(e.root!)) beside.set(e.root!, new Set<string>());
  giveUpClaims(e, beside.get(e.root!)!.add(text));
  return true;
}

function withdraw(e: Expected): void {
  begun.splice(begun.indexOf(e), 1);
  doubts = doubts.filter(d => d.about !== e);
}

function begin(e: Expected): void {
  begun.push(e);
  if (beside.has(e.root!)) giveUpClaims(e, beside.get(e.root!)!);
  for (let o = e.root!.proto; o !== null; o = o.shape.proto) o.flags |= O.Relied;
  for (const c of e.claims) if (c.promise !== 0 && (isChecking || !holdsNow(e, c))) doubt(e, c);
}

/** There is a new addition. */
export function expectAgain(): void {
  recallFickle();
  for (let line = 1; (hasStages || generations.current > 1) && line < countOfLines(Embedded.Layouts); line++) familyIn(line);
  for (const shape of losses.keys()) lose(shape.stage);
  tellOfGivenUp();
  checkClaims();
}

/** By the last stage, and by the one that was left. */
export const losses = new Map<Shape, int>();

const MOST_LEAVERS = 4096;
let leavers = weak<Fitted>(0);
/** By place among these: what does not hold for as long as it is there */
let heldUp: Gc<u32[]> = [];

function noteLeaver(o: Fitted, promise: u32): boolean {
  if (leavers.length === 0) leavers = weak<Fitted>(MOST_LEAVERS);
  leavers[heldUp.length] = o;
  heldUp.push(promise);
  if (heldUp.length === 1) expectReturn();
  return suspendPromise(promise);
}

/** Whether all are gone. With `isLast`, nobody waits any longer. */
export function lookForLeavers(isLast: boolean): boolean {
  const left: Gc<u32[]> = [];
  for (let i = 0; i < heldUp.length; i++) {
    const o = leavers[i];
    leavers[i] = null;
    if (o == null) continue;
    if (!isLast) leavers[left.length] = o;
    left.push(heldUp[i]);
  }
  heldUp = isLast ? [] : left;
  resumePromises(new Set<u32>(left), isLast);
  return left.length === 0;
}

function stepOf(stage: u16): Step {
  return stepsByStage[stage]!;
}

function lose(stage: u16, by: Fitted | null = null): void {
  const promise = stepOf(stage).promise;
  if (promise === 0 || isBrokenForGood(promise)) return;
  if (!(by !== null && heldUp.length < MOST_LEAVERS && mayReturn() ? noteLeaver(by, promise) : breakPromise(promise))) return;
  noteSetback(() => "an object leaves the stage " + pathOf(knownStages[stage]!).replaceAll("\0", " ").slice(0, 80));
}

const givenUp = new Set<int>();

function giveUp({ stage, promise, wanted }: Step): void {
  givenUp.add(stage);
  breakPromise(wanted);
  if (isBroken(promise)) breakPromise(promise);
}

/** Objects keep leaving it. */
export function giveUpWayTo(last: int): void {
  if (givenUp.has(last)) return;
  for (let s = knownStages[last]; s !== null && s !== firstRealm.objectShape; s = s.parent) if (s.stage !== 0) giveUp(stepOf(s.stage));
  dropPlaits("stages are given up");
}

export function countGivenUp(): int {
  return givenUp.size + (areAllGivenUp ? 1 : 0);
}

export function giveUpAllStages(): void {
  for (let stage = 1; stage < knownStages.length; stage++) if (knownStages[stage] !== null) givenUp.add(stage);
  tellOfGivenUp();
  areAllGivenUp = true;
  dropPlaits("stages are given up");
}

/** Also those that nothing has got to yet */
export let areAllGivenUp = false;

export function fitWhatIsNew(): void {
  areAllGivenUp = false;
  dropPlaits("stages are in use again");
}

function tellOfGivenUp(): void {
  const all = new Set<Expected | null>([...givenUp].map(stage => byStage[stage]));
  for (const e of all) if (e?.generation === generations.current) for (const step of e.steps) if (givenUp.has(step.stage)) giveUp(step);
}

export function isGivenUp(final: int): boolean {
  return areAllGivenUp || (givenUp.size !== 0 && givenUp.has(final));
}

export function isStageInUse(stage: int): boolean {
  return stage !== 0 && stage < FIRST_DECLARED && !isGivenUp(stage);
}

/** The stages that objects have left lately, and at how many places plaits have met loose objects in their stead */
export const forsaken = new Set<int>();
export const mingled = new Map<int, int>();

export const MANY_LOSSES = Number(getenv("DOUGH_MANY_LOSSES") ?? 512) | 0;
/** What it has cost to keep them, in losses */
export const burdens = new Map<int, int>();

/** How often there has been no room for what is not fitted any more */
export const outlived = new Map<int, int>();

export function countBurden(stage: u16, more: int): void {
  burdens.set(stage, (burdens.get(stage) ?? 0) + more);
}

/** `by`: what there has been no room for */
export function countLoss(stage: u16, by: JS = undefined): void {
  forsaken.add(stage);
  losses.set(knownStages[stage]!, (losses.get(knownStages[stage]!) ?? 0) + 1);
  countBurden(stage, 1);
  if (by instanceof Loose && isGivenUp(by.ownShape.stage)) outlived.set(stage, (outlived.get(stage) ?? 0) + 1);
}

export function noteLoss(o: Fitted, final: u16, left: u16): void {
  for (const stage of left === final || knownStages[left]!.count === 0 ? [final] : [final, left]) {
    countLoss(stage);
    lose(stage, o);
  }
}

function isEntered(c: Claim, v: JS): boolean {
  if (c.way === Way.Value && knownValues[c.place] === EMPTY) knownValues[c.place] = v;
  if (c.way === Way.Value) return sameValue(knownValues[c.place] as JS, v);
  return isNative(c.way) ? (knownNatives[c.place] ??= v as NativeFunction) === v : (knownClosures[c.place] ??= v as Closure) === v;
}

function holds(e: Expected, c: Claim): boolean {
  const root = e.root!;
  if (!hasPlainChain(root) || keyOfText(c.text) === null || !c.holdsFor(root)) return false;
  for (let o = root.proto; o !== null; o = o.shape.proto) o.flags |= O.Relied;
  if (c.place === 0) return true;
  if (!isEntered(c, c.found(root))) return false;
  const holder = inheritedFrom(root, c.key)!;
  holder.watch(holder.shape.find(c.key));
  return true;
}

function holdsNow(e: Expected, c: Claim): boolean {
  isChecking = true;
  const does = holds(e, c);
  isChecking = false;
  return does;
}

function checkClaims(): void {
  if (isChecking) return;
  const before = doubts;
  doubts = [];
  for (const d of before) {
    const c = d.claim;
    c.isDoubted = (++c.looks & (c.looks - 1)) !== 0 || !holdsNow(d.about, c);
    if (c.isDoubted) doubts.push(d);
    else setPromise(c.promise, Broken.No);
  }
}

export function describeDoubts(): string[] {
  return doubts.map(d => "in doubt: " + d.claim.text + " (way " + d.claim.way + ", use " + d.claim.use + ") of " + d.about.pathTo(d.about.steps.length - 1).replaceAll("\0", " ").slice(0, 80));
}

function enterStages(e: Expected, root: Shape): void {
  const shapes = [root];
  hasStages = true;
  for (const step of e.steps) {
    if (step !== e.steps[0]) shapes.push(step.stage === 0 ? NO_SHAPE : shapes[step.parent].with(step.name(), step.flags));
    if (step.stage === 0 || knownStages[step.stage] !== null) continue;
    const shape = shapes[shapes.length - 1];
    shape.stage = step.stage;
    const fields = (shape.more().fields = fixed<u16>(shape.count, step.field));
    if (shape !== root) copyFixed(fields, 0, shapes[step.parent].rare.fields, 0, shape.count - 1);
    knownStages[step.stage] = shape;
    stageBegins(step.stage);
  }
  root.more().final = e.final;
}

function fit(e: Expected, root: Shape): boolean {
  if (e.root !== null || root.isSpecial || root.count > 0 || root.isDict || root.stage !== 0) return false;
  const isForLater = ahead.now !== null && !ahead.looksAgain && root !== firstRealm.objectShape && e.steps.every(step => knownStages[step.stage] === null);
  enterStages(e, root);
  e.root = root;
  if (isForLater) layForLater(e, root);
  else begin(e);
  return true;
}

class Fitting extends Groundwork {
  private readonly shapes: Shape[];
  private hasDone = true;

  constructor(
    private readonly e: Expected,
    private readonly root: Shape,
    private readonly stages: Gc<u16[]>,
  ) {
    super();
    this.shapes = stages.map(stage => knownStages[stage]!);
  }

  canBe(): boolean {
    return this.e.root === this.root ? this.stages.every((stage, i) => knownStages[stage] === this.shapes[i]) : this.e.root === null && this.shapes.every(shape => shape.stage === 0);
  }

  private set(is: boolean): void {
    for (let i = 0; i < this.stages.length; i++) {
      knownStages[this.stages[i]] = is ? this.shapes[i] : null;
      this.shapes[i].stage = is ? this.stages[i] : 0;
    }
    this.root.more().final = is ? this.e.final : 0;
    this.root.more().fitEpoch = 0;
    this.e.root = is ? this.root : null;
  }

  redo(): void {
    this.hasDone = this.e.root === null;
    if (this.hasDone) this.set(true);
  }

  undo(): void {
    if (this.hasDone) this.set(false);
  }

  finish(): void {
    if (this.hasDone) begin(this.e);
    this.hasDone = false;
  }
}

function layForLater(e: Expected, root: Shape): void {
  const made = new Fitting(e, root, e.steps.map<u16>(step => step.stage).filter(stage => stage !== 0));
  goesBy("the layout of a class", () => made.canBe());
  hasLaid(made);
}

/** The last stage for an object that starts with this shape, or 0. */
export function fitByFinal(root: Shape, final: u16): u16 {
  const e = byStage[final] ?? familyIn(numbersFor(Embedded.Paths, nameOfStage(final))[0]);
  return e.root === root || fit(e, root) ? final : 0;
}

export function fitByAncestry(root: Shape): u16 {
  if (root.stage !== 0 || root.rare.fitEpoch === epochs.protos + disbanded + 1) return root.rare.final;
  root.more().fitEpoch = (epochs.protos + disbanded + 1) >>> 0;
  const ancestry = nameOfFounded(root) || digestOfAncestry(root);
  const e = familiesAt("", ancestry).find(each => each.steps[0].stage !== 0);
  if (e !== undefined) fit(e, root);
  return root.rare.final;
}

/** What these two say, once that is settled */
/** Not for what guests declare. There is no table where no additions are taken. */
export function shapeAtStage(stage: int): Shape | null {
  return stage < Math.min(FIRST_DECLARED, knownStages.length) ? knownStages[stage] : null;
}

export function finalFor(root: Shape, operand: u16): u16 {
  if (root.stage === 0) return 0;
  if (operand === Born.Fits) return root.rare.final;
  return byStage[operand - Born.Fits]?.root === root ? (operand - Born.Fits) & 0xffff : 0;
}

export function forgetLayouts(): void {
  forsaken.clear();
  mingled.clear();
  heldUp = [];
  givenUp.clear();
  forgetAnswers();
  begun.length = 0;
  disband(null, null);
  doubts = [];
  listed.clear();
  byPath.clear();
  knowsFickle = false;
}

function makeRoomForFamilies(): void {
  const old = founded;
  let left = 0;
  for (let i = 0; i < old.length; i++) if (old[i] != null) left++;
  founded = weak<Family>(Math.max(64, left * 2));
  foundedCount = 0;
  for (let i = 0; i < old.length; i++) if (old[i] != null) founded[foundedCount++] = old[i];
}

function found(e: Expected, root: Shape): void {
  const closures: Closure[] = [];
  const natives: NativeFunction[] = [];
  const values: JS[] = [];
  for (const c of e.claims) {
    const holder = inheritedFrom(root, c.key);
    if (holder === null || c.way === Way.Add || c.use === Usage.None) continue;
    holder.watch(holder.shape.find(c.key));
    const f = c.found(root);
    if (c.way !== Way.Value && f instanceof Closure) closures.push(f);
    else if (f instanceof NativeFunction) natives.push(f);
    else values.push(f);
  }
  const before = familyOf(root);
  if (before !== null && (before.layout !== e.steps[0].layout || !before.has(closures, natives, values))) return;
  for (let o = root.proto; o !== null; o = o.shape.proto) o.flags |= O.Relied;
  const isEnough = before?.size() === closures.length + natives.length + values.length + e.steps.length;
  const family = isEnough ? before! : new Family(fixedOf(closures), fixedOf(natives), fixedOf<JS>(values), fixed<Shape>(e.steps.length, root), e.steps[0].layout, e);
  const shapes = family.shapes;
  for (let i = 0; i < shapes.length; i++) {
    const step = e.steps[i];
    if (i > 0) shapes[i] = shapes[step.parent].with(step.name(), step.flags);
    shapes[i].layout = step.layout;
    join(shapes[i], family);
    if (step.twin !== 0) family.sizesOfTwins.add(shapes[i].count);
  }
  family.twins = null;
  if (foundedCount === founded.length) makeRoomForFamilies();
  founded[foundedCount++] = family;
}

function rememberIn(maker: JS, e: Expected): void {
  if (maker instanceof Closure) maker.code.expected = e;
}

export function foundAgain(e: Expected, root: Shape): void {
  if (e.generation === generations.current && root.layout === 0 && !root.isSpecial && hasPlainChain(root) && e.isFor(root)) found(e, root);
}

function numberOfAny(f: JS): int {
  return f instanceof Closure ? numberOf(f.code) : 0;
}

function whyUnknown(root: Shape, path: string, ancestry: string): string {
  const e = familiesAt(path, ancestry).at(0);
  const wrong = e?.claims.find(c => !c.holdsFor(root));
  if (ancestry === "" || e === undefined) return ancestry === "" ? "branch" : "ancestry";
  if (wrong !== undefined) return "inherited " + wrong.text + " (way " + [wrong.way, wrong.use, wrong.id, numberOfAny(wrong.found(root))].join() + ")";
  return e.ancestry !== ancestry ? "namesake" : familyOf(root) !== null ? "family" : "past";
}

function adopt(shape: Shape, isWatched: boolean): void {
  const plain = isWatched ? rootShape(shape.proto) : null;
  const root = shape.layout !== 0 ? null : plain === null ? rootOf(shape) : shape.isSpecial ? plain.twin() : plain;
  if (root === null || shape.deleted > 0 || !hasPlainChain(root)) return;
  let path = pathOf(shape);
  for (let count = shape.count; root.layout === 0 && count > Math.max(shape.count - 64, 1) && !isExpected(path); count--) path = withoutLast(path, shape, count);
  if (root.layout === 0 && !isExpected(path)) return noteUnknown("properties", shape);
  const ancestry = root.layout !== 0 ? "" : digestOfAncestry(root);
  const e = root.layout !== 0 ? undefined : [ancestry, nameOfFitted(root)].flatMap(name => familiesAt(path, name)).find(each => (each.ancestry === ancestry || each.root === root) && each.isFor(root));
  if (e !== undefined) found(e, root);
  const maker = e === undefined || root.proto === null ? -1 : root.proto.shape.find("constructor");
  if (maker >= 0) rememberIn(root.proto!.slot(maker), e!);
  if (!adoptTwin(shape, root) && observing.countsDetours) noteUnknown(whyUnknown(root, path, ancestry), shape);
}

export function readAllFamilies(): void {
  recallFickle();
  for (let line = 1; line < countOfLines(Embedded.Layouts); line++) familyIn(line);
}

/** What copies would ask for when they meet it. */
export function recognize(o: JSObject): void {
  const below = (o.flags & O.IsProto) !== 0 ? rootShape(o) : null;
  if (below !== null) adopt(below, false);
  adopt(o.shape, o.shape.isDict && (o.flags & (O.Promised | O.IsProto)) === O.Promised);
}

export function checkAllClaims(): void {
  for (const d of doubts) d.claim.looks = 0;
  checkClaims();
}

let clearsUpFrom: number = 0;

/** Whether a claim holds now. It takes no more than a fiftieth of the time. */
export function clearUp(): boolean {
  const since = doubts.length === 0 || isChecking ? -1 : performance.now(), before = doubts.length;
  if (since < clearsUpFrom) return false;
  checkAllClaims();
  clearsUpFrom = since + 50 * (performance.now() - since);
  return doubts.length < before;
}

/** Whether it has a layout then. */
function adoptTwin(shape: Shape, root: Shape): boolean {
  if (shape.layout !== 0) return true;
  const family = root.layout === 0 || shape.isReplaced ? null : familyOf(root);
  const like = family === null || family.watched.length >= MOST_LIKENESSES ? null : stepLike(shape, unlessTooLong(() => pathOf(shape)), family);
  if (family === null || like === null) return false;
  shape.layout = like.twin;
  join(shape, family);
  family.watched.push(shape);
  return true;
}

const MOST_LIKENESSES = 4096;

function withoutLast(path: string, shape: Shape, count: int): string {
  return path.slice(0, path.length - 2 - textOfKey(shape.table.keys[count - 1] as Key).length);
}

/** It has the first properties of the shape, and nothing is taken for granted about the others. */
function stepLike(shape: Shape, whole: string, family: Family): Step | null {
  let path = whole;
  for (let count = shape.count; count > 0; count--) {
    const at = family.sizesOfTwins.has(count) ? family.stepWithTwin(path) : -1, step = family.expected.steps[Math.max(at, 0)];
    const like = at < 0 ? NO_SHAPE : family.shapes[at];
    let isSafe = like.count === count;
    for (let i = 0; isSafe && i < count; i++) isSafe = shape.table.keys[i] === like.table.keys[i] && ((shape.flagsAt(i) & P.Watched) === 0 || !step.stored.split("\x06").includes(textOfKey(shape.table.keys[i] as Key)));
    if (isSafe) return step;
    const key = shape.table.keys[count - 1] as Key;
    const text = textOfKey(key);
    if (typeof key !== "string" || isTag(text) || isVirtualKey(key) || family.expected.isClaimed(text)) return null;
    path = withoutLast(path, shape, count);
  }
  return null;
}

/** The shape that says what a property of `v` is. */
export function shapeOfValue(v: JS): Shape {
  return v instanceof JSObject ? v.shape : typeof v === "string" ? realm.textShape : typeof v === "number" ? realm.numberShape : NO_SHAPE;
}

/** It is an `instanceof` that a method answers. */
export function asksMethod(code: Code, op: Op, pc: u32, R: Window<JS>): boolean {
  const f = op !== Op.New && makerOf(op) !== 0 ? R.get(code.ops[pc + makerOf(op)]) : undefined;
  return f instanceof JSObject && (f.shape.other & Other.HasInstance) !== 0;
}

/** The shape that the instruction goes by. */
export function shapeAt(code: Code, op: Op, pc: u32, R: Window<JS>): Shape {
  if (op === Op.GetSuperProp) return (R.get(code.ops[pc + 2]) as Closure).superShape();
  if (isRead(op)) return shapeOfValue(R.get(code.ops[pc + 2]));
  if (isWrite(op)) return shapeOfValue(R.get(code.ops[pc + 1]));
  if (op === Op.NewObject) return realm.objectShape;
  const f = makerOf(op) !== 0 ? R.get(code.ops[pc + makerOf(op)]) : undefined;
  return f instanceof Closure && (f.code.isBase || (f.code.isDerived && f.hasPlainBase())) && f.instanceShape() === f.usualShape() ? f.usualShape() : NO_SHAPE;
}

/** A copy did not find what it expected. It may be there without having been recognized. */
export function lookAgain(fn: Closure, pc: u32, R: Window<JS>): void {
  noteHandover(fn.code, pc);
  looking.isDue = false;
  if (doubts.length > 0 && ((++looksSinceDoubt & (looksSinceDoubt - 1)) === 0 || (looksSinceDoubt & 255) === 0)) checkClaims();
  if (pc === 0 && fn.code.handed >= 4 && (fn.code.handed & (fn.code.handed - 1)) === 0) clearUp();
  const op = opAt(fn.code, pc);
  const shape = shapeAt(fn.code, op, pc, R);
  const o = isRead(op) || isWrite(op) ? R.get(fn.code.ops[pc + (isRead(op) ? 2 : 1)]) : undefined;
  lookAtShape(shape, o, fn);
  if (o instanceof JSFunction && o.shape === shape && shape.layout === 0 && shape.count > 0 && (o.flags & O.Lazy) !== 0) {
    // It may have been seen with all that it has by itself.
    o.materialize();
    lookAtShape(o.shape, o, fn);
  }
  if (isTiered) countHandover(fn.code, pc);
}

/** `isClose`: the interpreter is to go on. */
export const looking = { isDue: false, isClose: false };

/** A copy could do without recognizing it, but not as well. Now and then it hands over to have it looked at. */
export function isDueForALook(shape: Shape, isLoose: boolean): boolean {
  if (shape.layout !== 0 || (shape.stage !== 0 && !isLoose)) return false;
  const rare = shape.more();
  rare.passed = (rare.passed + 1) >>> 0;
  return (looking.isDue = rare.lookedAfter !== disbanded || (rare.passed & (rare.passed - 1)) === 0);
}

export const FIRST_LOOK = 8;

/** `fn`: what has handed over because of it. */
export function lookAtShape(shape: Shape, o: JS, fn: Closure | null): void {
  const rare = shape.more();
  const looks = rare.lookedAfter === disbanded ? rare.looks + 1 : 1;
  rare.lookedAfter = disbanded;
  rare.looks = looks >>> 0;
  if ((looks & (looks - 1)) !== 0 || (fn === null && looks < FIRST_LOOK)) return;
  adopt(shape, shape.isDict && o instanceof JSObject && (o.flags & (O.Promised | O.IsProto)) === O.Promised);
}
