type List = $Placed<unknown[]>;
declare function $is<T>(x: unknown): boolean;

declare function $lentTo(x, name, kind, ...args): unknown;
declare function $isContentWith(name, kind, count): boolean;

function byCount(self: unknown, name, kind, a: List): unknown {
  if ($isContentWith(name, kind, 0) || a.length === 0) return $lentTo(self, name, kind);
  if ($isContentWith(name, kind, 1) || a.length === 1) return $lentTo(self, name, kind, a[0]);
  if ($isContentWith(name, kind, 2) || a.length === 2) return $lentTo(self, name, kind, a[0], a[1]);
  if ($isContentWith(name, kind, 3) || a.length === 3) return $lentTo(self, name, kind, a[0], a[1], a[2]);
  return $lentTo(self, name, kind, ...a);
}

function likePromise(self: unknown, name: string, f: unknown): unknown {
  if (name === "finally" && (self === null || (typeof self !== "object" && typeof self !== "function"))) throw new TypeError("|this| is not an object");
  if (self == null) throw new TypeError($unknownMessage());
  const then = self.then;
  if (typeof then !== "function") throw new TypeError("|this|.then is not a function");
  check(name === "catch" || typeof f !== "function" || ($mentions("Proxy()") && $trapsOf(self) !== null));
  return $call2(then, self, name === "catch" ? undefined : f, f);
}

function onReceiver(self: unknown, name, kind, a: List): unknown {
  if (kind === "Array") return $is<List>(self) ? byCount(self, name, kind, a) : $onLists(name, self, a);
  if (kind === "string") return byCount($$textToUse(name === "toString" || name === "valueOf" ? $workedOn(kind, self) : self), name, kind, a);
  if (kind === "Iterator" && name === "@@iterator") return self;
  if (kind === "Iterator") return byCount($cursorIn($workedOn(kind, self)), name, "Generator", a);
  if (kind === "Promise" && name !== "then" && !$asMade(self, (it): boolean => $isPromise(it))) return likePromise(self, name, a.at(0));
  if (kind === "$View" && $mentions("Buffer") && $kindCalled(self) === "Buffer" && " slice fill includes indexOf lastIndexOf ".includes(" " + name + " ")) return $onPlainBytes(self, name === "slice", byCount($plainBytes(self), name, kind, a));
  if (kind === "$View" && $isOfBytes(name)) $mustBeBytes(self, name);
  if (kind === "Date" && name === "toJSON" && !(self instanceof Date)) return self.toISOString();
  return byCount($workedOn(kind, self, name), name, kind, a);
}

function makesAlike(name) {
  return name === "map" || name === "filter" || name === "slice" || name === "concat" || name === "splice" || name === "flat" || name === "flatMap" || name === "subarray";
}

/** A method of the library. `kind` is what compiler/standard.ts calls its owner. */
export function $$member(name, kind): unknown {
  return $knownMember(kind, name) ?? $memberBy(kind, name, (self, a) => ($mentions("%reified Array") && makesAlike(name) ? $alike(self, name, () => onReceiver(self, name, kind, a)) : onReceiver(self, name, kind, a)));
}

export function $$getter(name, kind): unknown {
  return $memberBy(kind, "get " + name, self => $asMade($workedOn(kind, self, "get " + name), (it): unknown => ($classNameOf(it) === kind || $classNameOf(it) === "$Global" + kind || (kind === "$View" && $kindOf(it) === $Kind.Typed) ? it[name] : check(false))));
}

function isPattern(x: unknown): boolean {
  if (x === null || (typeof x !== "object" && typeof x !== "function")) return false;
  const told = $wayOf(x, $$wellKnown("@@match"));
  return told === EMPTY || told === undefined ? x instanceof RegExp : !!told;
}

/** What a method of strings leaves to its first argument, or `undefined` */
export function $protocolOf(x: unknown, name, key): unknown {
  if (x === null || (typeof x !== "object" && typeof x !== "function")) return undefined;
  if ((name === "matchAll" || name === "replaceAll") && isPattern(x) && !$$textToUse(x.flags).includes("g")) throw new TypeError("String.prototype." + name + " argument must not be a non-global regular expression");
  const way = $wayOf(x, $$wellKnown(key));
  if (way === EMPTY) return $mustBeNoHeir(x, name), undefined;
  check(way != null || !(x instanceof RegExp));
  if (way != null && typeof way !== "function") throw new TypeError($unknownMessage());
  return way ?? undefined;
}

export function $noPattern(x: unknown, name): unknown {
  if (isPattern(x)) throw new TypeError("Argument to String.prototype." + name + " cannot be a RegExp");
  return $textOf(x);
}
