"use dough";
import { EMPTY } from "dough";
import { callSites, siteText } from "./builtins/call-site.ts";
import { About, attempt, call2, concat, dataDesc, Desc, headline, isCallable, JSArray, JSObject, listFrom, Location, Loose } from "./index.ts";
import { lineAndColumn, MAX_STRING_LENGTH, O, P, placeOf, Prop, realm, Shape, stackOf, stackText, toInt32, toStr, Trace } from "./index.ts";
import type { JS, Key } from "./index.ts";

export class Conventions {
  /** `stack` is a property of each error, as in Bun, and not an accessor that they inherit. */
  errorsOwnStacks = false;
  /** Attributes of imports that mean nothing are left alone. */
  ignoresAttributes = false;
  makesTailCalls = true;
  /** An object that is not extensible takes private names. */
  addsPrivateToAll = false;
  /** The object of a `with` is not asked again whether it has a name that is read. */
  readsNamesAtOnce = false;
  /** The built-in objects have and do what those of Bun have and do, where that is not what is written down for the language. */
  goesByBun = false;
  /** See orders.ts. */
  orders = "";
}
export const conventions = new Conventions();

export function tellsPlace(key: Key): boolean {
  return key === "stack" || key === "line" || key === "column" || key === "sourceURL" || key === "originalLine" || key === "originalColumn";
}

let isPreparing = false;

function nameOf(o: JSObject): string {
  const name = o.getProp("name");
  return name === undefined ? "Error" : toStr(name);
}

function messageOf(o: JSObject): string {
  const message = o.getProp("message");
  return message === undefined ? "" : toStr(message);
}

function described(thrown: JS): string {
  if (!(thrown instanceof JSObject)) return "<error>";
  return attempt<string>(
    () => concat(concat("<error: ", headline(nameOf(thrown), messageOf(thrown))), ">"),
    () => "<error>",
  );
}

/** As `Error.prepareStackTrace` puts it by default */
export function stackOfSites(o: JSObject, sites: JSArray, describesThrow: boolean): string {
  let hasThrown = false;
  const name = !describesThrow ? nameOf(o) : attempt<string>(() => nameOf(o), thrown => ((hasThrown = true), described(thrown)));
  const message = hasThrown ? "" : messageOf(o);
  let frames = "";
  let isTooLong = false;
  for (const site of listFrom(sites)) {
    const text = siteText(site);
    isTooLong ||= frames.length + text.length + 8 > MAX_STRING_LENGTH;
    if (!isTooLong) frames = concat(concat(frames, "\n    at "), text);
  }
  return stackOf(name, message, isTooLong ? "" : frames);
}

function preparer(trace: Trace | null): JS {
  const prepare = isPreparing || trace?.isFinal === true ? undefined : realm.errorConstructor.getProp("prepareStackTrace");
  return isCallable(prepare) && prepare !== realm.prepareStackTrace ? prepare : undefined;
}

/** The value of `stack` */
export function prepared(o: JSObject, trace: Trace | null, prepare: JS = preparer(trace)): JS {
  if (prepare === undefined) return stackText(o, trace);
  isPreparing = true;
  try {
    const sites = callSites(trace);
    if (conventions.errorsOwnStacks) o.defineOrThrow("stack", dataDesc(stackOfSites(o, sites, true), P.Hidden));
    return call2(prepare, realm.errorConstructor, o, sites) ?? undefined;
  } finally {
    isPreparing = false;
  }
}

/** What comes with `stack` if it is given to any object */
export function tellOrigin(o: JSObject, trace: Trace): void {
  const source = trace.source;
  if (source === null || trace.columnInBun > 0 || preparer(trace) !== undefined) return;
  const run = lineAndColumn(source, trace.position).split(":");
  giveHidden(o, "originalLine", Number(run[0]));
  giveHidden(o, "originalColumn", Number(run[1]));
}

export function giveHidden(o: JSObject, key: Atom, value: JS): void {
  if (!o.define(key, dataDesc(value, P.Hidden))) o.impose(key, value, P.Hidden);
}

const NOWHERE = new Location("", 0, 0);

/** It is `Virtual` until the properties that tell where it comes from are made. */
export class ErrorObject extends Loose {
  /** Null until it is known where it comes from. */
  trace: Trace | null = null;
  /** What `stack` has given. */
  stack: JS | Empty = EMPTY;
  about: About = About.Nothing;
  culprit = "";
  /** `stack` begins with the line from which it was thrown. */
  showsLine = false;
  /** The host has rejected a promise with it. */
  isFromHost = false;
  /** Of a syntax error: what could not be parsed, as far as that is told */
  unparsed: Location | null = null;
  /** How many properties come before `stack`, if it is not the last */
  beforeStack = -1;

  constructor(shape: Shape) {
    super(shape.ofErrors());
    if (conventions.errorsOwnStacks) this.flags |= O.Virtual;
  }

  isAboutSyntax(): void {
    this.unparsed = NOWHERE;
  }

  className(): string {
    return "Error";
  }

  /** The name or the message, if it is not kept as a property. */
  internal(key: Atom): string | null {
    return null;
  }

  stackValue(): JS {
    const known = this.stack;
    if (known !== EMPTY) return known;
    this.stack = stackText(this, this.trace);
    return (this.stack = prepared(this, this.trace));
  }

  private addPlace(): void {
    if ((this.flags & O.Virtual) === 0) return;
    this.flags &= ~O.Virtual;
    if (this.trace?.isDisabled !== true) this.tellPlace(this.trace);
  }

  tellPlace(trace: Trace | null): void {
    const unparsed = this.unparsed;
    if (trace?.isOfLoop === true && this.stack === EMPTY && (unparsed?.path ?? "") === "") return;
    trace?.toString();
    const source = trace?.source ?? null;
    if (this.beforeStack >= 0) this.insertStack(this.beforeStack);
    const prepare = this.stack === EMPTY ? preparer(trace) : undefined;
    if (prepare !== undefined) {
      if (this.shape.find("stack") < 0) this.append("stack", undefined, P.Hidden);
      this.append("line", 0, P.Hidden);
      this.append("column", 0, P.Hidden);
    } else if (unparsed !== null && unparsed.path !== "") {
      this.appendPlace(unparsed.line, 0, unparsed);
    } else if (trace !== null && trace.columnInBun > 0) {
      this.append("line", 1, P.Hidden);
      this.append("column", 0 + trace.columnInBun, P.Hidden);
    } else if (source !== null) {
      const run = lineAndColumn(source, trace!.position).split(":");
      this.appendPlace(Number(run[0]), Number(run[1]), placeOf(source, trace!.position));
    } else if (trace !== null && trace.length > 0) {
      this.append("line", 0, P.Hidden);
      this.append("column", 0, P.Hidden);
    }
    const line = this.shape.find("line");
    if (this.shape.find("stack") < 0) this.append("stack", undefined, P.Hidden);
    if (trace !== null) this.trace = trace.withoutSites();
    const stack = this.stack === EMPTY ? prepared(this, trace, prepare) : this.stack;
    this.define("stack", dataDesc(stack, P.Hidden));
    if (unparsed !== null && line >= 0) this.unparsed = new Location("", toInt32(this.slot(line)), 0);
  }

  private insertStack(at: int): void {
    const [keys, flags, values] = [[] as Key[], [] as u8[], [] as JS[]];
    for (let i = this.shape.count - 1; i >= at; i = Math.min(i, this.shape.count) - 1) {
      const key = this.shape.table.keys[i];
      if (key === EMPTY) continue;
      keys.push(key as Key), flags.push((this.shape.flagsAt(i) & ~P.Watched) as u8), values.push(this.slot(i));
      this.remove(i);
    }
    this.append("stack", undefined, P.Hidden);
    for (let i = keys.length - 1; i >= 0; i--) this.append(keys[i], values[i], flags[i]);
  }

  private appendPlace(line: number, column: number, place: Location): void {
    this.append("originalLine", line, P.Hidden);
    this.append("originalColumn", column, P.Hidden);
    this.append("line", place.line, P.Hidden);
    this.append("column", place.column, P.Hidden);
    this.append("sourceURL", place.path, P.Hidden);
  }

  getOwn(key: Key): Prop {
    if (tellsPlace(key)) this.addPlace();
    return super.getOwn(key);
  }

  define(key: Key, desc: Desc): boolean {
    if (tellsPlace(key)) this.addPlace();
    return super.define(key, desc);
  }

  delete(key: Key): boolean {
    if (tellsPlace(key)) this.addPlace();
    return super.delete(key);
  }

  ownKeys(): Key[] {
    this.addPlace();
    return super.ownKeys();
  }

  /** Without making those that tell where it comes from */
  plainKeys(): Key[] {
    return super.ownKeys();
  }

  preventExtensions(): boolean {
    this.addPlace();
    return super.preventExtensions();
  }
}
