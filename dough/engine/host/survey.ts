"use dough";
// What is in the heap: `heapStats()` and the like
import { atom, contact, EMPTY, fixed, isSameWord, placeOf, stageOf, Survey, survey, surveyFrom } from "dough";
import { Credentials, TlsContext } from "../../bun/crypto/tls-context.ts";
import { ProxyObject } from "../builtins/proxy.ts";
import * as E from "../index.ts";
import { Closure, JSObject, Kind, Loose, O, P, Shape } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { CommonModule } from "./commonjs.ts";
import { isNative, NAMED_CONSTRUCTORS } from "./inspect-names.ts";
import { Parts } from "./net/blob.ts";
import { Feeding } from "./net/incoming.ts";
import { Named } from "./printable.ts";
import { eachInReserve } from "./reserve.ts";
import { Buffered } from "./streams/direct.ts";
import { Supply } from "./streams/readable.ts";

export const enum Sort {
  /** A part of what refers to it */
  Part,
  Internal,
  Object,
  Function,
  String,
  Symbol,
  BigInt,
  Shape,
  Scope,
  Code,
  Accessor,
  Realm,
  Supply,
  /** See reserve.ts. */
  Spare,
}

const NAMES = ",Internal,,,string,symbol,BigInt,Structure,JSLexicalEnvironment,FunctionExecutable,GetterSetter,Realm,,Internal".split(",");
const OF_FUNCTIONS = ["Function", "GeneratorFunction", "AsyncFunction", "AsyncGeneratorFunction"];
const MOST_PARTS = 1 << 16;

function own(o: JSObject, key: Key): JS {
  const slot = (o.flags & O.Declared) === 0 ? o.shape.find(key) : -1;
  return slot < 0 || (o.shape.flagsAt(slot) & P.Accessor) !== 0 ? undefined : o.slot(slot);
}

export function nameOfFunction(f: JS): string {
  if (!(f instanceof E.JSFunction)) return "";
  const name = own(f, "name");
  return typeof name === "string" ? name : f instanceof Closure || f instanceof E.NativeFunction ? f.name : "";
}

function isPlain(o: JSObject): boolean {
  return o instanceof E.PlainObject || !(o instanceof Loose);
}

function isInstance(o: JSObject): boolean {
  return (o.flags & O.IsProto) === 0 && !(o instanceof E.GlobalObject);
}

function inheritedName(o: JSObject, from: JSObject | null): string {
  for (let p = from; p !== null && !(p instanceof ProxyObject); p = p.shape.proto) {
    const c = own(p, "constructor");
    const tag = own(p, E.symToStringTag);
    if (isNative(c) && (c instanceof Closure || p === o || !isPlain(o))) return nameOfFunction(c) || "Object";
    if (c === undefined && typeof tag === "string" && !isPlain(o)) return tag;
  }
  return "Object";
}

const capitalized = (name: string): string => (name === "process" ? "Process" : name);

export function getReady(isThorough: boolean = true): void {
  contact();
  if (isThorough) E.forgetWhatIsCached();
  nameTypedArrays();
}

/** It lets go of everything afterwards: it may be a while until it is collected itself. */
export function withHeap<T>(use: (heap: Heap) => T, part: Survey | null = null): T {
  const look = (all: Survey): T => {
    const heap = new Heap(all, part === null);
    try {
      return use(heap);
    } finally {
      for (let i = 0; i < heap.count; i++) heap.all.values[i] = undefined;
    }
  };
  if (part !== null) return look(part);
  getReady();
  return survey<T>(() => {}, look);
}

function mayBeKept(v: unknown): boolean {
  if (v instanceof JSObject) return isInstance(v) && !(v instanceof E.JSFunction);
  const isOfCode = v instanceof Shape || v instanceof E.Scope || v instanceof E.Code || v instanceof E.Accessor || v instanceof E.Source;
  return !isOfCode && !(v instanceof E.Realm || v instanceof Supply || v instanceof TlsContext || v instanceof Credentials);
}

/** As much as `sizeAt` looks at */
export function surroundingsOf(o: JSObject): Survey | null {
  return surveyFrom(o, (v, depth) => v === undefined || (depth < 9 && mayBeKept(v)));
}

const PLAIN =
  " File Blob BuildMessage ResolveMessage Crypto HTMLRewriter Request Response TextDecoder Date RegExp Archive ArrayBufferSink FetchSession " +
  "Glob Image RedisClient S3Client SourceMap Terminal Transpiler HTTPServer HTTPSServer DebugHTTPServer DebugHTTPSServer ServerWebSocket " +
  "Listener TCPSocket TLSSocket UDPSocket Timeout Immediate FileSink NetworkSink ReadableSinkController CryptoHasher MD4 MD5 SHA1 SHA224 " +
  "SHA256 SHA384 SHA512 SHA512_256 Subprocess BlockList SocketAddress BuildArtifact FileSystemRouter MatchedRoute HTMLBundle S3Stat ";

const KINDS = "Int8 Uint8 Uint8Clamped Int16 Uint16 Int32 Uint32 Float16 Float32 Float64 BigInt64 BigUint64 Typed";
let ofTypedArrays: string[] = [];

/** Before the first count, so that all counts include them */
function nameTypedArrays(): void {
  if (ofTypedArrays.length === 0) ofTypedArrays = KINDS.split(" ").map<string>(kind => atom(kind + "ArrayPrototype"));
}

function nameOfPrototype(o: JSObject): string {
  const name = inheritedName(o, o);
  if (PLAIN.includes(" " + name + " ")) return "Object";
  if (!isNative(own(o, "constructor"))) return name;
  if (name.endsWith("Error")) return "Object";
  return ofTypedArrays.find(each => each.length === name.length + 9 && each.startsWith(name)) ?? name;
}

export function sortOf(v: unknown): Sort {
  if (v === undefined) return Sort.Part;
  if (typeof v === "string") return Sort.String;
  if (v instanceof JSObject) return v instanceof E.JSFunction ? Sort.Function : Sort.Object;
  if (v instanceof Shape) return Sort.Shape;
  if (v instanceof E.Scope) return Sort.Scope;
  if (v instanceof E.Code) return Sort.Code;
  if (v instanceof E.Accessor) return Sort.Accessor;
  if (v instanceof E.JSSymbol) return Sort.Symbol;
  if (v instanceof E.JSBigInt) return Sort.BigInt;
  if (v instanceof Supply) return Sort.Supply;
  return v instanceof E.Realm || v instanceof E.Source ? Sort.Realm : Sort.Internal;
}

export function nameOfOther(v: unknown, sort: Sort): string {
  if (v instanceof Feeding) return "BytesInternalReadableStreamSource";
  if (v instanceof Supply) return v instanceof Parts ? "BlobInternalReadableStreamSource" : "FileInternalReadableStreamSource";
  return v instanceof E.Module ? "ModuleRecord" : NAMES[sort];
}

export function nameOf(o: JSObject, hasCode: boolean, names: Map<Shape, string>): string {
  if (o instanceof E.Builtin && !isNative(o) && !(o instanceof E.BoundFunction)) return inheritedName(o, o.shape.proto);
  if (o instanceof Closure && !hasCode) return OF_FUNCTIONS[Kind.Normal];
  const constructs = o instanceof Closure ? o.code.isConstructor : (o.flags & O.Constructor) !== 0;
  if (constructs && isNative(o) && NAMED_CONSTRUCTORS.has(nameOfFunction(o))) return nameOfFunction(o);
  if (o instanceof E.JSFunction) return OF_FUNCTIONS[o instanceof Closure ? o.code.kind : Kind.Normal];
  if (o instanceof E.RealmGlobal) return o.isRetired ? "Object" : "GlobalObject";
  if (o instanceof E.Namespace) return "ModuleNamespaceObject";
  if (o === E.realm.originals) return "NativeGlobals";
  if (o instanceof ProxyObject) return "ProxyObject";
  if (o instanceof Named) return o.nativeName();
  if (o instanceof CommonModule) return "Module";
  if (o instanceof Buffered) return "DirectStreamController";
  if (o.className() !== "Object") return o.className();
  if ((o.flags & O.IsProto) !== 0) return nameOfPrototype(o);
  if (!isPlain(o)) return capitalized(inheritedName(o, o));
  const known = names.get(o.shape);
  if (known !== undefined) return known;
  const name = capitalized(inheritedName(o, o.shape.proto));
  names.set(o.shape, name);
  return name;
}

export class Heap {
  readonly count: int;
  readonly sorts: Fixed<u8>;
  private readonly names = new Map<Shape, string>();
  private readonly seen: Fixed<u32>;
  private readonly pending: int[] = [];
  private round: u32 = 0;
  private places: Fixed<u32> | null = null;

  constructor(
    readonly all: Survey,
    private readonly isWhole: boolean,
  ) {
    "use open";
    this.count = all.values.length;
    this.sorts = fixed<u8>(this.count, Sort.Part);
    this.seen = fixed<u32>(this.count, 0);
    for (let i = 0; i < this.count; i++) this.sorts[i] = this.sortOf(i);
    if (isWhole) this.setAside();
  }

  private setAside(): void {
    eachInReserve(spare => {
      const i = this.numberOf(spare);
      if (i >= 0) this.sorts[i] = Sort.Spare;
    });
  }

  private isReady(i: int, o: JSObject): boolean {
    if (!this.isWhole) return true;
    if (!(o instanceof Loose)) return (o as E.Fitted).spill !== null || E.knownStages[stageOf(o)] !== null;
    const { starts, referents, values } = this.all;
    for (let k = starts[i]; k < starts[i + 1]; k++) if (values[referents[k]] instanceof Shape) return true;
    return false;
  }

  private sortOf(i: int): Sort {
    const v = this.all.values[i];
    return v instanceof JSObject && !this.isReady(i, v) ? Sort.Internal : sortOf(v);
  }

  objectAt(i: int): JSObject | null {
    const v = this.all.values[i];
    return (this.sorts[i] === Sort.Object || this.sorts[i] === Sort.Function) && v instanceof JSObject ? v : null;
  }

  /** Of the native class */
  nameAt(i: int): string {
    const o = this.objectAt(i);
    return o === null ? nameOfOther(this.all.values[i], this.sorts[i]) : nameOf(o, o instanceof Closure && this.isComplete(i), this.names);
  }

  private isComplete(closure: int): boolean {
    const { starts, referents } = this.all;
    for (let k = starts[closure]; k < starts[closure + 1]; k++) if (this.sorts[referents[k]] === Sort.Code) return true;
    return false;
  }

  /** What there is to say about it besides */
  labelAt(i: int): string {
    const v = this.all.values[i];
    if (this.sorts[i] === Sort.Code) return (v as E.Code).name;
    return this.sorts[i] === Sort.Function && (!(v instanceof Closure) || this.isComplete(i)) ? nameOfFunction(v) : "";
  }

  /** Of the class that a script has written */
  shownNameAt(i: int): string {
    const name = this.nameAt(i);
    if (name !== "Object") return name;
    const o = this.objectAt(i)!;
    for (let p = own(o, "constructor") === undefined ? o.shape.proto : null; p !== null; p = p.shape.proto) {
      const c = own(p, "constructor");
      if (c !== undefined) return nameOfFunction(c) || name;
    }
    return name;
  }

  /** -1 if it is not in the heap */
  numberOf(v: JS | E.Code): int {
    if (typeof v === "number" || typeof v === "boolean" || v == null) return -1;
    const places = (this.places ??= this.allPlaces());
    const mask = places.length - 1;
    for (let at = Math.imul(placeOf(v), 0x9e3779b1) & mask; places[at] !== 0; at = (at + 1) & mask) {
      if (isSameWord(this.all.values[places[at] - 1], v)) return places[at] - 1;
    }
    return -1;
  }

  private allPlaces(): Fixed<u32> {
    const places = fixed<u32>(0 + ((2 ** (33 - Math.clz32(this.count))) as int), 0);
    const mask = places.length - 1;
    for (let i = 0; i < this.count; i++) {
      if (this.sorts[i] === Sort.Part) continue;
      let at = Math.imul(placeOf(this.all.values[i]), 0x9e3779b1) & mask;
      while (places[at] !== 0) at = (at + 1) & mask;
      places[at] = i + 1;
    }
    return places;
  }

  /** Each once, and on from those for which `visit` says so. `count` stands for the variables of the engine. */
  walk(from: int, visit: (to: int, depth: int) => boolean): void {
    const { starts, referents } = this.all;
    const round = ++this.round;
    const pending = this.pending;
    pending.push(from, 0);
    if (from < this.count) this.seen[from] = round;
    while (pending.length > 0) {
      const depth = pending.pop()! + 1;
      const at = pending.pop()!;
      for (let k = starts[at]; k < starts[at + 1]; k++) {
        const to = referents[k];
        if (this.seen[to] === round) continue;
        this.seen[to] = round;
        if (visit(to, depth)) pending.push(to, depth);
      }
    }
  }

  /** With what it keeps to itself */
  sizeAt(i: int): int {
    const o = this.sorts[i] === Sort.Object ? this.objectAt(i) : null;
    const isModule = o instanceof CommonModule || o instanceof E.Namespace;
    const isOfLanguage = isModule || o instanceof E.GlobalObject || o instanceof E.Collection || o instanceof E.JSPromise;
    const keeps = o !== null && !isOfLanguage && isInstance(o) && o.className() === "Object" && this.nameAt(i) !== "Object";
    let size = this.all.sizes[i];
    let left = MOST_PARTS;
    this.walk(i, (to, depth) => {
      const sort = this.sorts[to];
      const isKept = keeps && depth < 8 && left-- > 0;
      const isOwn = sort === Sort.Part || (isKept && (sort === Sort.Internal || sort === Sort.String));
      if (!isOwn && !(isKept && depth < 6 && sort === Sort.Object && isInstance(this.objectAt(to)!))) return false;
      size += this.all.sizes[to];
      return true;
    });
    return size;
  }

  /** What the host holds on to */
  protectedOnes(): int[] {
    const found: int[] = [];
    const running = new Set<JSObject>();
    for (const f of E.frames) if (f != null) running.add(f);
    this.walk(this.count, to => {
      const o = this.objectAt(to);
      const isForScripts = o !== null && o.shape !== E.NO_SHAPE && o !== E.NOBODY && (!(o instanceof E.Closure) || this.isComplete(to));
      if (isForScripts && (o!.flags & O.IsProto) === 0 && !isNative(o!) && !running.has(o!) && o !== E.realm.global) found.push(to);
      if (this.sorts[to] === Sort.Supply) found.push(to);
      return this.all.sizes[to] > 0 && this.sorts[to] <= Sort.Internal;
    });
    return found;
  }

  /** With a name for each, or an index if it is no text */
  eachNamed(i: int, visit: (value: JS, key: string | int) => void): void {
    const v = this.all.values[i];
    if (v instanceof E.Scope && this.all.starts[i + 1] > this.all.starts[i]) {
      const names = v.info.names;
      for (let k = 0; k < v.vars.length && k < names.length; k++) visit(v.vars[k], names[k]);
    }
    const o = this.objectAt(i);
    if (o === null || (o.flags & O.Declared) !== 0) return;
    for (let slot = 0; slot < o.shape.count && (!(o instanceof Loose) || slot < o.slots.length); slot++) {
      const key = o.shape.table.keys[slot];
      if (key === EMPTY || (key instanceof E.JSSymbol && key.isPrivate)) continue;
      visit(o.slot(slot), key instanceof E.JSSymbol ? (key.description ?? "") : (key as string | int));
    }
    if (o instanceof CommonModule) visit(o.childrenShown, "children"), visit(o.compile === EMPTY ? undefined : o.compile, "_compile");
    const list = o instanceof E.JSArray ? o : E.seriesOf(o);
    for (let k = 0; list !== null && k < list.elems.length; k++) if (list.elems[k] !== EMPTY) visit(list.elems[k] as JS, k);
  }
}
