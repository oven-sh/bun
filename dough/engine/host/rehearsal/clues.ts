"use dough";
// What a server may want to be asked, going by its text and by what it holds
import { EMPTY, sum3 } from "dough";
import { lowered } from "../../../bun/net/ascii.ts";
import * as E from "../../index.ts";
import { JSObject } from "../../index.ts";
import type { JS } from "../../index.ts";

const VERBS = ["get", "post", "put", "patch", "delete", "head", "options"];
const MOUNTS = ["use", "route", "group", "basePath", "mount", "prefix", "startsWith"];
const HOLDERS = ["body", "query", "data", "payload", "input", "json", "form", "formData", "params", "message", "msg", "args", "variables"];
const OF_THE_SYSTEM = [
  "/usr",
  "/proc",
  "/dev",
  "/tmp",
  "/etc",
  "/bin",
  "/sys",
  "/var",
  "/home",
  "/root",
  "/opt",
  "/lib",
  "//",
  "/*!",
  "/**",
];
const FRAMING = ["content-length", "transfer-encoding", "host", "connection", "upgrade", "expect", "content-type", "get", "has"];
const TYPES = ["string", "number", "integer", "int", "boolean", "array", "object"];
const SEEN = ["number", "boolean", "array", "object", "date", "encoded", "function"];
const MOST_TEXT = 1 << 21;
const MOST_OBJECTS = 150000;
const MOST_NAMES = 200;

function isWordUnit(c: int): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 36;
}

export function isWord(text: string): boolean {
  return (
    text.length > 0 && text.length <= 40 && isWordUnit(text.charCodeAt(0)) && [...text].every(c => isWordUnit(c.charCodeAt(0)) || c === "-")
  );
}

/** It can be put between quotes in JSON. */
function isPlain(text: string): boolean {
  return [...text].every(c => c >= " " && c <= "~" && c !== '"' && c !== "\\");
}

export function isFraming(name: string): boolean {
  return FRAMING.includes(lowered(name)) || name.includes("$");
}

export function isPath(text: string): boolean {
  if (!text.startsWith("/") || text.length > 120 || text.includes("$") || OF_THE_SYSTEM.some(start => text.startsWith(start))) return false;
  return [...text].every(c => isWordUnit(c.charCodeAt(0)) || "/-.:*{}[]()?+~%@,=&\\".includes(c));
}

/** Words as they are, strings after a quote, and other characters one by one */
function tokensOf(text: string): string[] {
  const all: string[] = [];
  for (let at = 0; at < text.length;) {
    const c = text.charCodeAt(at),
      start = at++;
    if (c <= 32) continue;
    if (isWordUnit(c)) {
      while (at < text.length && isWordUnit(text.charCodeAt(at))) at++;
      all.push(text.slice(start, at));
    } else if (c === 34 || c === 39 || c === 96) {
      while (at < text.length && text.charCodeAt(at) !== c && text.charCodeAt(at) !== 10) at += text.charCodeAt(at) === 92 ? 2 : 1;
      all.push('"' + text.slice(start + 1, at++));
    } else {
      all.push(text[start]);
    }
  }
  return all;
}

/** A place in the input, and what the program has been seen to want there */
export class Slot {
  private static readonly all: Slot[] = [];
  readonly number: int = Slot.all.push(this) - 1;
  readonly mark: string = sum3(E.MARK, this.number | 0, "");
  type = "";
  wasProbed = false;
  /** In an object that had nothing but what was known to be wanted */
  wasProbedAlone = false;
  readonly values: string[] = [];
  /** Also if it is not fit to be printed */
  last = "";
  readonly members = new Map<string, Slot>();

  private inner: Slot | null = null;
  private named: Slot | null = null;

  constructor(private readonly namesIn: Slot | null = null) {}

  /** For the names of the members */
  get names(): Slot {
    return (this.named ??= new Slot(this));
  }

  get element(): Slot {
    return (this.inner ??= new Slot());
  }

  member(name: string): Slot {
    const known = this.members.get(name);
    if (known !== undefined) return known;
    const made = new Slot();
    this.members.set(name, made);
    return made;
  }

  /** Whether that is news */
  private note(wish: E.Wish, text: string): boolean {
    if (wish === E.Wish.Type) return this.type !== text && this.type !== "function" && SEEN.includes(text) && (this.type = text) !== "";
    if (this.namesIn !== null) return wish === E.Wish.Value && text !== E.MARKED && this.namesIn.note(E.Wish.Member, text);
    if (wish === E.Wish.Value) this.last = text;
    if (wish === E.Wish.Value) return isPlain(text) && !this.values.includes(text) && this.values.length < 16 && this.values.push(text) > 0;
    if (!isWord(text) || this.members.has(text) || this.members.size >= 24) return false;
    this.member(text);
    return true;
  }

  /** Whether the program has given anything away since the last time */
  static learn(): boolean {
    let isNews = false;
    for (const { mark, wish, text } of E.curiosity.findings.splice(0)) isNews = Slot.all.at(mark)?.note(wish, text) === true || isNews;
    return isNews;
  }
}

export class Clues {
  /** With the methods that go with them, as far as that is known */
  readonly paths = new Map<string, Gc<string[]>>();
  readonly mounts: string[] = [];
  /** Of fields and parameters, with a type if one is said */
  readonly names = new Map<string, string>();
  readonly fields = new Set<string>();
  readonly cookies = new Set<string>();
  /** What something is compared with */
  readonly words: string[] = [];
  /** And all else that is written in quotes */
  readonly texts: string[] = [];
  private read = 0;

  addPath(path: string, method: string): void {
    if (!isPath(path)) return;
    if (!this.paths.has(path)) this.paths.set(path, []);
    const methods = this.paths.get(path)!;
    if (method !== "" && !methods.includes(method)) methods.push(method);
  }

  private addName(name: string, type: string): void {
    if (isWord(name) && this.names.size < MOST_NAMES) this.names.set(name, type || (this.names.get(name) ?? ""));
  }

  private addField(holder: string, name: string): void {
    const all = holder === "cookies" ? this.cookies : this.fields;
    if (isWord(name) && all.size < 16 && !isFraming(name)) all.add(name);
  }

  /** `{ a, b: c, d = 1 } = something.body` ends at `end`. */
  private unpack(tokens: string[], end: int): void {
    if (!tokens.slice(end + 2, end + 9).some(t => HOLDERS.includes(t) || t === "parse")) return;
    for (let i = end - 1; i > 0 && i > end - 60 && tokens[i] !== "{"; i--) {
      if (tokens[i - 1] === "{" || tokens[i - 1] === ",") this.addName(tokens[i], "");
    }
  }

  readText(text: string): void {
    if ((this.read += text.length) > MOST_TEXT) return;
    const tokens = tokensOf(text);
    const at = (i: int): string => (i >= 0 && i < tokens.length ? tokens[i] : "");
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t === "headers" || t === "header" || t === "cookies")
        this.addField(t, [at(i + 2), at(i + 4)].find(next => next.startsWith('"'))?.slice(1) ?? (at(i + 1) === "." ? at(i + 2) : ""));
      if (t.startsWith('"')) {
        const before = at(i - 1) === "(" || at(i - 1) === ":" ? at(i - 2) : "",
          value = t.slice(1);
        this.addPath(value, at(i - 1) === "(" && VERBS.includes(before) ? before : "");
        if (isPath(value) && value !== "/" && MOUNTS.includes(before) && !this.mounts.includes(value)) this.mounts.push(value);
        if ((before === "get" || before === "has" || before === "query") && at(i + 1) === ")") this.addName(value, "");
        if ((at(i - 1) === "=" || at(i - 1) === "case") && isWord(value) && this.words.length < MOST_NAMES) this.words.push(value);
        if (value.length <= 200 && this.texts.length < MOST_NAMES && isPlain(value)) this.texts.push(value);
        if (before === "type" && at(i - 3) === "{" && at(i - 4) === ":" && TYPES.includes(value)) this.addName(at(i - 5), value);
      } else if (t === "." && HOLDERS.includes(at(i - 1) === "?" ? at(i - 2) : at(i - 1)) && at(i + 2) !== "(") {
        this.addName(at(i + 1), "");
      } else if (t === "}" && at(i + 1) === "=") {
        this.unpack(tokens, i);
      } else if (t === ":" && at(i + 2) === "." && at(i + 4) === "(" && TYPES.includes(lowered(at(i + 3)))) {
        this.addName(at(i - 1), lowered(at(i + 3)));
      } else if (t === "typeof" && TYPES.includes(at(i + 5).slice(1))) {
        this.addName(at(i + 1), at(i + 5).slice(1));
      }
    }
  }

  /** What an object says next to a path */
  private static methodsIn(o: JSObject): string[] {
    const slot = Math.max(o.shape.find("method"), o.shape.find("methods")),
      v = slot < 0 ? undefined : o.slot(slot);
    const all: string[] = [];
    if (typeof v === "string") all.push(v);
    else if (v instanceof E.JSArray) for (const each of v.elems) all.push(typeof each === "string" ? each : "");
    else if (v instanceof JSObject) for (const each of v.shape.names()) all.push(typeof each === "string" ? each : "");
    return all.map(lowered).filter(each => VERBS.includes(each));
  }

  /** Looks at all that can be reached, without running anything */
  search(roots: JS[]): void {
    const seen = new Set<JSObject>(),
      scopes = new Set<E.Scope>(),
      todo: JSObject[] = [];
    const visit = (v: JS, holder: JSObject | null): void => {
      if (typeof v === "string" && v.startsWith("/")) {
        for (const method of ["", ...(holder === null ? [] : Clues.methodsIn(holder))]) this.addPath(v, method);
      } else if (v instanceof JSObject && !seen.has(v) && seen.size < MOST_OBJECTS) {
        seen.add(v);
        todo.push(v);
      }
    };
    seen.add(E.realm.global);
    for (const root of roots) visit(root, null);
    for (let next = 0; next < todo.length; next++) {
      const o = todo[next];
      for (let i = 0; i < o.shape.count; i++) {
        const key = o.shape.table.keys[i];
        if (typeof key === "string") visit(key, null);
        visit(o.slot(i), o);
      }
      if (o instanceof E.JSArray) for (const v of o.elems) if (v !== EMPTY) visit(v, null);
      if (o instanceof E.Collection) for (const { key, value } of o.entries) if (key !== EMPTY) (visit(key, null), visit(value, null));
      if (o instanceof E.BoundFunction) for (const v of [o.target, o.self, ...o.bound]) visit(v, null);
      if (!(o instanceof E.Closure)) continue;
      for (let s: E.Scope | null = o.scope; s !== null && !scopes.has(s); s = s.parent) {
        scopes.add(s);
        for (const v of s.vars) visit(v, null);
      }
    }
  }
}
