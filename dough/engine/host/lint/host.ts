"use dough";
// From jsc/bindings/LintHost.cpp and LintAsk.cpp. lint/js_plugin/wire.rs says what can be asked for.
import { atom, EMPTY, latin1, load32, withUnits } from "dough";
import * as E from "../../index.ts";
import { Args, Cache, JSArray, JSObject, O, P, PlainObject, realm, Shape } from "../../index.ts";
import type { JS } from "../../index.ts";
import { copyOf, newUint8Array, utf8 } from "../net/shared.ts";
import { bytesOf, expose } from "../system.ts";

export type Words = Lasting<Uint32Array>;
export type Bytes = Lasting<Uint8Array>;
export const NO_WORDS: Words = new Uint32Array(0);
export const NO_BYTES: Bytes = new Uint8Array(0);
export const NONE = 0xffffffff;

export const enum Ask {
  Tokens = 7,
  Comments,
  Scopes,
  CodePaths = 11,
  Reports,
  ConfigComments,
  Listen,
  Layouts,
  LibVariables,
  LibName,
  LibVariable,
}

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

export function decode(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

export function nameIn(bytes: Uint8Array): Atom {
  return atom(latin1(bytes));
}

export function wordsIn(bytes: Uint8Array): Words {
  const words = new Uint32Array(bytes.length >>> 2);
  for (let i = 0; i < words.length; i++) words[i] = load32(bytes, i * 4);
  return words;
}

export function newUint32Array(bytes: Uint8Array): JSObject {
  const made = E.newTypedArray(E.Elem.U32, realm.typedShapes[E.Elem.U32], bytes.length >>> 2);
  made.bytes().set(bytes.subarray(0, bytes.length & ~3));
  return made;
}

export function whole(n: number): JS {
  return (n | 0) === n ? n | 0 : n;
}

export function shapeOf(proto: JSObject, keys: string): Shape {
  let shape = E.rootShape(proto);
  for (const key of keys.split(" ")) shape = shape.with(atom(key), P.All);
  return shape;
}

export function two(shape: Shape, first: JS, second: JS): PlainObject {
  const o = new PlainObject(shape, 2);
  o.slots[0] = first;
  o.slots[1] = second;
  return o;
}

export function get(v: JS, c: Cache): JS {
  return E.getProp(v, c);
}

export function at(v: JS, i: Int<0, 2147483647>): JS {
  const found = v instanceof JSArray && i < v.elems.length ? v.elems[i] : EMPTY;
  return found === EMPTY ? E.getV(v, i) : found;
}

export function lengthOf(v: JS): number {
  return v instanceof JSArray ? v.length : E.toNumber(E.getV(v, "length"));
}

export function push(list: JSArray, v: JS): void {
  E.checkRoom(list.elems.length + 1);
  list.elems.push(v);
}

export function newClass(name: string, arity: u8, proto: JSObject, flags: u8, body: Own<E.Native>): E.NativeFunction {
  const made = E.newNative(name, arity, body);
  made.flags |= O.Constructor;
  made.materialize();
  made.append("prototype", proto, flags);
  proto.append("constructor", made, P.Hidden);
  return made;
}

export function illegal(): never {
  E.throwType("Illegal constructor");
}

/** Of a parser, for `constructor.name` and `instanceof` */
export function protoOfClass(name: string, arity: u8): JSObject {
  const proto = E.newObject();
  newClass(name, arity, proto, P.Writable, () => illegal());
  return proto;
}

export function needsNew(name: string): never {
  E.throwType("Cannot call a class constructor " + name + " without |new|");
}

export const enum Loc {
  EspreeToken,
  EspreeOther,
  TypeScript,
  Oxlint,
}

class LocShape {
  constructor(
    readonly loc: Shape,
    readonly position: Shape,
    /** 1: `end` before `start`, and `column` before `line`. */
    readonly first: Int<0, 1>,
  ) {}
}

export class Position implements Value {
  constructor(
    readonly line: u32,
    readonly column: number,
  ) {}
}

function findLines<U extends Uint8Array | Uint16Array>(units: U, starts: u32[]): void {
  for (let i = 0; i < units.length; i++) {
    const c = units[i];
    if (c > 13 ? (c | 1) !== 0x2029 : c !== 10 && c !== 13) continue;
    if (c === 13 && i + 1 < units.length && units[i + 1] === 10) i++;
    starts.push(i + 1);
  }
}

/** The file that is being linted. What a plugin calls never looks at `this`, and is always about that file. */
export class Host {
  text = "";
  isLinting = false;
  private flags: u32 = 0;
  private starts: Gc<u32[]> = [];
  private lastLine: u32 = 1;
  private asked: JS = undefined;
  private readonly kept = new Map<u32, Bytes>();
  private readonly locs: LocShape[] = [];
  readonly forgets: (() => void)[] = [];
  readonly range = new Cache("range");
  readonly loc = new Cache("loc");
  readonly parent = new Cache("parent");
  readonly type = new Cache("type");
  readonly start = new Cache("start");
  readonly end = new Cache("end");
  readonly line = new Cache("line");
  readonly column = new Cache("column");
  /** By their numbers. */
  nodes: Gc<JSObject[]> | null = null;
  nodeStarts: Words = NO_WORDS;
  nodeEnds: Words = NO_WORDS;
  nodeParents: Words = NO_WORDS;

  constructor(private readonly rust: JSObject) {
    const plain = realm.objectProto, ofAcorn = E.newObject(), position = shapeOf(ofAcorn, "line column");
    newClass("Position", 2, ofAcorn, P.Writable, (self, args, newTarget) => (newTarget === undefined ? illegal() : two(position, args.at(0), args.at(1))));
    expose(ofAcorn, "offset", 1, (self, args) => {
      const line = E.getV(self, "line"), column = E.toNumber(E.getV(self, "column"));
      return two(position, line, whole(column + E.toNumber(args.at(0))));
    });
    this.locs.push(new LocShape(shapeOf(protoOfClass("SourceLocation", 3), "start end"), position, 0));
    this.locs.push(new LocShape(shapeOf(plain, "start end"), position, 0));
    this.locs.push(new LocShape(shapeOf(plain, "end start"), shapeOf(plain, "column line"), 1));
    this.locs.push(new LocShape(shapeOf(plain, "start end"), shapeOf(plain, "line column"), 0));
  }

  get wantsFixes(): boolean {
    return (this.flags & 1) !== 0;
  }
  get hasBOM(): boolean {
    return (this.flags & 2) !== 0;
  }
  get isEspree(): boolean {
    return (this.flags & 4) !== 0;
  }
  get isOxlint(): boolean {
    return (this.flags & 16) !== 0;
  }
  get shortensNodes(): boolean {
    return (this.flags & 256) !== 0;
  }
  get hasStartEnd(): boolean {
    return (this.flags & 512) !== 0;
  }

  begin(text: string, flags: u32, isLinting: boolean): void {
    this.text = text;
    this.flags = flags;
    this.isLinting = isLinting;
    this.starts = [];
    this.nodes = null;
    this.nodeStarts = this.nodeEnds = this.nodeParents = NO_WORDS;
    for (const forget of this.forgets) forget();
  }

  /** Null if nothing is being handled. Each call of Rust comes with another `ask`. */
  ask(kind: u32, details: Uint8Array = NO_BYTES): Bytes | null {
    const isPlain = details.length === 0, given = isPlain ? undefined : newUint8Array(copyOf(details));
    const ask = this.rust.getProp("ask");
    if (ask !== this.asked) this.kept.clear();
    this.asked = ask;
    const known = isPlain ? this.kept.get(kind) : undefined;
    if (known !== undefined || ask === undefined) return known ?? null;
    const bytes: Bytes = copyOf(bytesOf(E.call2(ask, undefined, kind, given), "answer"));
    if (isPlain) this.kept.set(kind, bytes);
    return bytes;
  }

  askForProgram(args: Args): Bytes {
    const kind = args.at(0), details = args.at(1);
    if (typeof kind !== "number" || (typeof details !== "string" && details !== undefined)) E.throwType("Expected a number and a string");
    return this.ask(kind >>> 0, utf8(details ?? "")) ?? E.throwType("Nothing is being handled");
  }

  lineStarts(): Gc<u32[]> {
    const starts = this.starts;
    if (starts.length > 0) return starts;
    this.lastLine = 1;
    starts.push(0);
    withUnits(this.text, bytes => findLines(bytes, starts), units => findLines(units, starts));
    return starts;
  }

  /** One past the end of the text is in the last line, and so is NaN. What is negative is in line 0. */
  positionOf(index: number): Position {
    const starts = this.lineStarts();
    let line = this.lastLine;
    if (!(starts[line - 1] <= index && (line === starts.length || index < starts[line]))) {
      line = 0;
      for (let end = starts.length; line < end; ) {
        const middle = (line + end) >>> 1;
        if (index < starts[middle]) end = middle;
        else line = middle + 1;
      }
      if (line === 0) return new Position(0, NaN);
      this.lastLine = line;
    }
    return new Position(line, index - starts[line - 1]);
  }

  private positionAs(form: LocShape, index: number): JSObject {
    const found = this.positionOf(index), made = new PlainObject(form.position, 2);
    made.slots[form.first] = found.line;
    made.slots[1 - form.first] = whole(found.column);
    return made;
  }

  newPosition(index: number): JSObject {
    return this.positionAs(this.locs[Loc.Oxlint], index);
  }

  newLoc(kind: Loc, start: number, end: number): JSObject {
    const form = this.locs[kind], made = new PlainObject(form.loc, 2);
    made.slots[form.first] = this.positionAs(form, start);
    made.slots[1 - form.first] = this.positionAs(form, end);
    return made;
  }

  slice(start: int, end: int): string {
    return this.text.slice(Math.min(start, end), end);
  }
}
