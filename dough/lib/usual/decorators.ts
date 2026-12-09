class Note {
  readonly initial: unknown[] = [];
  readonly after: unknown[] = [];
  constructor(
    readonly place: int,
    readonly decorators: $Placed<unknown[]>,
    readonly kind: string,
    readonly key: unknown,
    readonly isStatic: boolean,
    /** Its name, if it is private */
    readonly hidden: string,
  ) {}
}

class Notes {
  readonly all: Note[] = [];
  readonly forInstances: unknown[] = [];
  readonly forStatics: unknown[] = [];
  readonly forClass: unknown[] = [];

  at(place: int): Note {
    return this.all.find(it => it.place === place)!;
  }
}

export function $$notes(): Notes {
  return new Notes();
}

export function $$note(notes: Notes, place: int, decorators: unknown, kind: string, key: unknown, isStatic: boolean): void {
  const hidden = typeof key === "string" && key.startsWith("@@#") ? key : "";
  notes.all.push(new Note(place, decorators as $Placed<unknown[]>, kind, hidden !== "" ? $keyForPrivate(hidden) : typeof key === "symbol" ? key : $textOf(key), isStatic, hidden.slice(2, hidden.indexOf("@", 2))));
}

function mustBeFunction(f: unknown): unknown {
  if (typeof f !== "function") throw new TypeError("Function expected");
  return f;
}

function contextOf(kind: string, name: unknown, metadata: unknown, add: Own<(f: unknown) => void>): $Record<unknown> {
  const made = new $Record<unknown>();
  made.$define("kind", kind);
  made.$define("name", name);
  made.$define("metadata", metadata);
  made.$define("addInitializer", add);
  return made;
}

function decorate(it: Note, notes: Notes, c: unknown, metadata: unknown): void {
  const { kind, key, isStatic } = it, home = isStatic ? c : c.prototype, holds = kind === "field" || kind === "accessor", now = kind === "field" ? undefined : Object.getOwnPropertyDescriptor(home, key);
  const part = kind === "method" ? "value" : kind === "getter" ? "get" : "set";
  for (let i = it.decorators.length - 1; i >= 0; i--) {
    const context = contextOf(kind, it.hidden === "" ? key : it.hidden, metadata, f => void (holds ? it.after.push(mustBeFunction(f)) : isStatic ? notes.forStatics.push(mustBeFunction(f)) : notes.forInstances.push(mustBeFunction(f))));
    const access = new $Record<unknown>(), pair = new $Record<unknown>();
    access.$define("has", (x: unknown): boolean => $hasKey(x, $keyOf(key)));
    if (kind !== "setter") access.$define("get", (x: unknown): unknown => x[key]);
    if (holds || kind === "setter") access.$define("set", (x: unknown, value: unknown): void => void (x[key] = value));
    context.$define("static", isStatic);
    context.$define("private", it.hidden !== "");
    context.$define("access", access);
    if (kind === "accessor") pair.$define("get", now.get), pair.$define("set", now.set);
    const result = $call2(it.decorators[i], undefined, kind === "field" ? undefined : kind === "accessor" ? pair : now[part], context);
    if (result === undefined) continue;
    if (kind === "field") it.initial.unshift(mustBeFunction(result));
    else if (kind !== "accessor") now[part] = mustBeFunction(result);
    else {
      if (result === null || typeof result !== "object") throw new TypeError("Object expected");
      if (result.get !== undefined) now.get = mustBeFunction(result.get);
      if (result.set !== undefined) now.set = mustBeFunction(result.set);
      if (result.init !== undefined) it.initial.unshift(mustBeFunction(result.init));
    }
  }
  if (kind !== "field") Object.defineProperty(home, key, now);
}

export function $$decorated(c: unknown, notes: Notes, decorators: unknown): unknown {
  const key = Symbol.for("Symbol.metadata"), above = $openIn(c)!.base, metadata = Object.create(above == null ? null : (above[key] ?? null)), all = decorators as $Placed<unknown[]>;
  for (let round = 0; round < 4; round++) for (const it of notes.all.slice()) if ((it.kind === "field" ? 2 : 0) + (it.isStatic ? 0 : 1) === round) decorate(it, notes, c, metadata);
  let result = c;
  for (let i = all.length - 1; i >= 0; i--) {
    const other = $call2(all[i], undefined, result, contextOf("class", $openIn(c)!.name, metadata, f => void notes.forClass.push(mustBeFunction(f))));
    if (other !== undefined) result = mustBeFunction(other);
  }
  $propertiesOf(result).$define(key, metadata);
  for (const f of notes.forStatics.slice()) $call0(f, result);
  return result;
}

export function $$begin(notes: Notes, self: unknown): void {
  for (const f of notes.forInstances.slice()) $call0(f, self);
}

export function $$initial(notes: Notes, place: int, self: unknown, value: unknown): unknown {
  let result = value;
  for (const f of notes.at(place).initial.slice()) result = $call1(f, self, result);
  return result;
}

export function $$defined(notes: Notes, place: int, self: unknown): void {
  for (const f of notes.at(place).after.slice()) $call0(f, self);
}

export function $$complete(notes: Notes, c: unknown): void {
  for (const f of notes.forClass.slice()) $call0(f, c);
}
