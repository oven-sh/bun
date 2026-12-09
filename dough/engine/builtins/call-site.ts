"use dough";
import { identityHash } from "dough";
import * as E from "../index.ts";
import { JSObject, Loose, P, realm, Site } from "../index.ts";
import type { JS } from "../index.ts";

class CallSite extends Loose {
  /** As it is now. Looking at the function may change it. */
  readonly name: string;

  constructor(
    shape: E.Shape,
    readonly place: Site,
    /** A strict function is not given away, and neither are its callers. */
    readonly isHidden: boolean,
  ) {
    super(shape);
    this.name = place.name;
  }

  get isNative(): boolean {
    return this.place.fn.code.source.isNative;
  }

  get isGivenAway(): boolean {
    const { code, isStandIn } = this.place.fn;
    return !this.isHidden && !this.isNative && !isStandIn && (code.isPlain || this.place.isImplied) && !code.isProgram && !code.runsOnce && !code.isResumable;
  }

  get where(): E.Location {
    const source = this.place.fn.code.source;
    const parts = source.isPlace ? source.path.split(":") : [];
    if (parts.length === 3) return new E.Location("[unknown]", Number(parts[1]) | 0, Number(parts[2]) | 0);
    if (this.isNative) return new E.Location(source.path === E.WASM ? E.WASM : "[native code]", 1, 1);
    return this.place.isImplied ? new E.Location("[source:" + this.scriptId + "]", 1, this.place.columnInBun(23)) : E.placeOf(source, this.place.start);
  }

  get scriptId(): int {
    return identityHash(this.place.fn.code.source) & 0xffffff;
  }

  get file(): string {
    const source = this.place.fn.code.source;
    return source.isCompiled ? source.path : this.where.path;
  }

  toString(): string {
    const { fn, isConstruction } = this.place, name = this.name;
    const { path, line, column } = this.where;
    const place = this.isNative ? "native" : path + ":" + line + ":" + column;
    return fn.code.isProgram || (this.isNative && name === "") ? place : (isConstruction && !this.isNative ? "new " : "") + (name || "<anonymous>") + " (" + place + ")";
  }
}

function makePrototype(): JSObject {
  "use cold";
  const proto = E.newProto(realm.objectProto);
  const tell = (name: Atom, what: Own<(site: CallSite) => JS>): void => {
    const f = E.newNative(name, 0, self => (self instanceof CallSite ? what(self) : E.throwType("CallSite operation called on non-CallSite object")));
    proto.append(name, f, name === "toJSON" ? P.All : P.Hidden);
  };
  tell("getThis", () => undefined);
  tell("getTypeName", () => "undefined");
  tell("getFunction", site => (site.isGivenAway ? site.place.fn : undefined));
  tell("getFunctionName", site => site.name);
  tell("getMethodName", site => site.name);
  tell("getFileName", site => site.file);
  tell("getLineNumber", site => site.where.line);
  tell("getColumnNumber", site => site.where.column);
  tell("getScriptId", site => site.scriptId);
  tell("getEvalOrigin", () => undefined);
  tell("getScriptNameOrSourceURL", site => site.file);
  tell("isToplevel", site => site.isHidden || site.place.fn.code.isProgram || site.place.fn.code.isEval || (site.isNative && site.where.path !== "[unknown]"));
  tell("isEval", site => site.place.fn.code.isEval);
  tell("isNative", site => site.isNative);
  tell("isConstructor", site => site.place.isConstruction && !site.isNative);
  tell("isAsync", site => site.place.isAsync);
  tell("isPromiseAll", () => false);
  tell("getPromiseIndex", () => null);
  tell("toString", site => site.toString());
  tell("toJSON", site => {
    const o = E.objectWith("sourceURL", site.where.path);
    const isNowhere = site.where.path === "[native code]";
    o.append("lineNumber", isNowhere ? 0 : site.where.line, P.All);
    o.append("columnNumber", isNowhere ? 0 : site.where.column, P.All);
    o.append("functionName", site.name, P.All);
    return o;
  });
  E.tag(proto, "CallSite");
  realm.intrinsics.set("CallSite.prototype", proto);
  return proto;
}

export function siteText(site: JS): string {
  return site instanceof CallSite ? site.toString() : E.toStr(site);
}

export function callSites(trace: E.Trace | null): E.JSArray {
  const shape = E.rootShape(realm.intrinsics.get("CallSite.prototype") ?? makePrototype());
  const sites = E.newArray([]);
  let isHidden = false;
  for (let i = 0; trace !== null && i < trace.length; i++) {
    const place = trace.at(i);
    if (E.ahead.now !== null && place.isAsync) break;
    if (E.ahead.now !== null) for (const key of ["displayName", "name"] as Atom[]) E.reads(place.fn, key);
    isHidden ||= place.fn.code.isStrict && !place.fn.code.source.isNative && !place.isImplied;
    sites.push(new CallSite(shape, place, isHidden));
  }
  if (E.ahead.now !== null) E.ahead.tainted.add(sites);
  return sites;
}
