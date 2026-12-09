// As `util.isDeepStrictEqual` and `assert.deepEqual` compare values
/** Negative if each call of a function makes another one */
declare function $numberOfClass(x): int;

const enum Is {
  Primitive,
  Hole,
  Function,
  List,
  Typed,
  Bytes,
  Map,
  Set,
  Object,
  Error,
  Date,
  RegExp,
  Opaque,
}

const enum By {
  Loosely,
  Bun,
  Node,
}

/** What counts of a value */
class Seen {
  origin = "";
  tag = "";
  title = "";
  /** What has to be the same in any case */
  text = "";
  /** What a URL or the like is compared by */
  hidden: string | null = null;
  value: unknown = undefined;
  bytes: Lasting<Uint8Array> | null = null;
  readonly numbers: number[] = [];
  /** The keys and the values of a map take turns. */
  readonly items: Seen[] = [];
  readonly properties = new Map<string, Seen>();
  cause: Seen | null = null;
  private places: Places | null = null;

  constructor(
    readonly is: Is,
    readonly of: unknown,
  ) {}

  get isNothing(): boolean {
    return this.is === Is.Primitive && this.value === undefined;
  }

  /** Of the very same key, or -1 */
  placeOf(key: Seen): int {
    const { ofValues, ofObjects } = (this.places ??= new Places(this.items, this.is === Is.Map ? 2 : 1));
    return (key.is === Is.Primitive ? ofValues.get(key.value) : ofObjects.get(key)) ?? -1;
  }
}

class Places {
  readonly ofValues = new Map<unknown, int>();
  readonly ofObjects = new Map<Seen, int>();

  constructor(items: Seen[], step: int) {
    for (let i = 0; i < items.length; i += step) {
      if (items[i].is === Is.Primitive) this.ofValues.set(items[i].value, i);
      else this.ofObjects.set(items[i], i);
    }
  }
}

function holding(is: Is, value: unknown): Seen {
  const made = new Seen(is, undefined);
  made.value = value;
  return made;
}

function baseOf(e: Error): string {
  if (e instanceof TypeError || e instanceof RangeError || e instanceof SyntaxError) return e instanceof TypeError ? "Type" : e instanceof RangeError ? "Range" : "Syntax";
  if (e instanceof ReferenceError || e instanceof EvalError || e instanceof URIError) return e instanceof URIError ? "URI" : e instanceof EvalError ? "Eval" : "Reference";
  return e instanceof AggregateError ? "Aggregate" : e instanceof SuppressedError ? "Suppressed" : "";
}

function whatIs<T>(it: T): Is {
  if ($kindOf(it) === $Kind.List || $kindOf(it) === $Kind.Typed) return $kindOf(it) === $Kind.List ? Is.List : Is.Typed;
  if ($kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set) return $kindOf(it) === $Kind.Map ? Is.Map : Is.Set;
  if ($kindOf(it) === $Kind.Error) return Is.Error;
  if ($kindOf(it) !== $Kind.OfLibrary || "$comparedBy" in it) return Is.Object;
  return $classNameOf(it) === "Date" ? Is.Date : "$pattern" in it ? Is.RegExp : ["ArrayBuffer", "SharedArrayBuffer", "DataView"].includes($classNameOf(it)) ? Is.Bytes : Is.Opaque;
}

class Looker {
  private readonly met = new Map<u32, Seen[]>();
  private readonly symbols = new Map<unknown, int>();

  private readonly isStrict: boolean;

  constructor(private readonly by: By) {
    this.isStrict = by === By.Node;
  }

  private bySymbols(from, made: Seen): void {
    from.$eachSymbol((key, value) => {
      if (!this.symbols.has(key)) this.symbols.set(key, this.symbols.size);
      made.properties.set("\0" + this.symbols.get(key)!, this.see(value));
    });
  }

  private aside(it: unknown, side, made: Seen): void {
    made.origin += $originAside(it, side);
    if (this.isStrict || made.is === Is.Object) side.$each((key, value) => void made.properties.set(key, this.see(value)));
    check(this.by !== By.Bun && (this.isStrict || made.is === Is.Object || made.is === Is.List || side.$symbols().length === 0));
    this.bySymbols(side, made);
  }

  private ofLibrary<T>(it: T, made: Seen): void {
    if ("$comparedBy" in it) made.hidden = it.$comparedBy();
    else if ($classNameOf(it) === "Date") made.value = it.getTime();
    else if ("$pattern" in it) (made.text = it.toString()), (made.value = it.lastIndex), (made.origin = "RegExp");
    else if ($classNameOf(it) === "ArrayBuffer" || $classNameOf(it) === "SharedArrayBuffer") (made.text = $classNameOf(it)), (made.bytes = it.$bytes.slice());
    else if ($classNameOf(it) === "DataView") made.bytes = it.buffer.$bytes.slice(it.byteOffset, it.byteOffset + (this.isStrict ? it.byteLength : 0));
    else check($isPromise(it) || $classNameOf(it).startsWith("Weak"));
  }

  private typed<T>(it: T, made: Seen): void {
    made.text = $classNameOf(it) === "Buffer" ? "Uint8Array" : $classNameOf(it);
    if ($classNameOf(it) === "Buffer" || $classNameOf(it) === "Uint8Array") made.bytes = "$items" in it ? it.$items.slice() : it.slice();
    else for (const x of it) typeof x === "number" ? made.numbers.push(x) : made.items.push(holding(Is.Primitive, x));
  }

  private fill<T>(it: T, made: Seen): void {
    const put = (key, value): void => void made.properties.set(key, this.see(value));
    made.origin = $kindOf(it) === $Kind.Instance || ($kindOf(it) === $Kind.Error && $numberOfClass(it) !== 0) ? $str($numberOfClass(it)) : $kindOf(it) === $Kind.Record ? "" : $nameOfClass(it);
    if ($mentions("Bun") && this.by === By.Bun && made.is === Is.Object) check($kindOf(it) !== $Kind.Record || $hasMember(it, "$shape") || !it.$isBare), (made.title = $nameOfClass(it));
    if ($kindOf(it) === $Kind.List) {
      $mustTellHoles(it);
      $mustNotBeSunk($kindOfItems(it), -1);
      for (const item of it) made.items.push(this.by !== By.Loosely && ($isUntyped() || $tellsHoles(it)) && $isHole(it, made.items.length) ? holding(Is.Hole, undefined) : this.see(item));
      if (this.isStrict && $hasMember(it, "$items") && $hasMember(it, "groups")) $eachOfMatch(it, put);
    } else if ($kindOf(it) === $Kind.Typed) {
      this.typed(it, made);
    } else if ($kindOf(it) === $Kind.Map) {
      it.forEach((value, key) => void made.items.push(this.see(key), this.see(value)));
    } else if ($kindOf(it) === $Kind.Set) {
      it.forEach(value => void made.items.push(this.see(value)));
    } else if ($kindOf(it) === $Kind.OfLibrary) {
      this.ofLibrary(it, made);
    } else {
      if ($kindOf(it) === $Kind.Record) check(($hasMember(it, "$shape") || !it.$isHeir) && !it.$hasOwn("constructor")), (made.origin = $hasMember(it, "$shape") ? it.$origin() : it.$isBare ? "" : "Object");
      if ($kindOf(it) === $Kind.Error) (made.text = baseOf(it) + " " + it.name.length + " " + it.name + it.message), (made.cause = it.$hasCause ? this.see(it.cause) : null);
      if ($hasMember(it, "@@toStringTag")) made.tag = $textOf(it[Symbol.toStringTag]);
      $eachProperty(it, put);
      if ($hasMember(it, "$shape")) this.bySymbols(it, made), (made.value = it.$inside), (made.text = it.$inside === undefined ? "" : typeof it.$inside);
    }
  }

  private made<T>(it: T): Seen {
    if ($kindOf(it) === $Kind.Primitive || $kindOf(it) === $Kind.Function) return holding($kindOf(it) === $Kind.Function ? Is.Function : Is.Primitive, it);
    if ($kindOf(it) === $Kind.Class) return check(false), holding(Is.Opaque, undefined);
    const made = new Seen(whatIs(it), $isObject<T>() ? $identityOf(it) : undefined);
    if ($isObject<T>()) {
      const hash = identityHash(it), known = this.met.get(hash)?.find(each => isSameWord(each.of, made.of));
      if (known !== undefined) return known;
      if (!this.met.has(hash)) this.met.set(hash, []);
      this.met.get(hash)!.push(made);
    }
    stackGuard();
    this.fill(it, made);
    if ($isUntyped() && $sideOf(it) !== null) check($kindOf(it) !== $Kind.Instance && $kindOf(it) !== $Kind.Object), this.aside(it, $sideOf(it)!, made);
    return made;
  }

  see<T>(x: T): Seen {
    return $asMade(x, (it): Seen => this.made(it));
  }
}

function isSameValue(a: unknown, b: unknown): boolean {
  return typeof a === "number" && typeof b === "number" ? Object.is(a, b) : $sameOfAny(a, b);
}

class Comparison {
  private readonly open: Seen[] = [];

  constructor(
    private readonly isStrict: boolean,
    private readonly isNode: boolean,
    private readonly skips: boolean,
  ) {}

  equal(a: Seen, b: Seen, opens: boolean): boolean {
    if (a === b) return true;
    if (a.is <= Is.Function || b.is <= Is.Function) return a.is === b.is && isSameValue(a.value, b.value);
    const depth = this.open.length;
    for (let i = 0; i < depth; i += 2) {
      if (this.open[i] === a) return this.open[i + 1] === b;
      if (this.open[i + 1] === b) return false;
    }
    $nested(depth >> 1, this.isNode ? 10100 : 13460);
    if (opens) this.open.push(a, b);
    const result = this.objects(a, b);
    this.open.length = depth;
    return result;
  }

  private objects(a: Seen, b: Seen): boolean {
    if (a.is === Is.Opaque || b.is === Is.Opaque) return check(this.isNode || a.origin === b.origin), !this.isNode;
    if (a.is !== b.is || a.text !== b.text || a.title !== b.title || (this.isNode && ((a.origin !== b.origin && !this.skips) || a.tag !== b.tag))) return false;
    check(!this.isNode || this.skips || !a.origin.startsWith("-"));
    return this.insides(a, b) && this.properties(a, b);
  }

  private insides(a: Seen, b: Seen): boolean {
    if (a.is === Is.Date) return this.isNode ? isSameValue(a.value, b.value) : (a.value as number) === (b.value as number);
    if (a.is === Is.RegExp) return !this.isNode || a.value === b.value;
    if (a.is === Is.Map || a.is === Is.Set) return this.collections(a, b);
    if (a.bytes !== null) return a.bytes.length === b.bytes!.length && hasLatin1(a.bytes, 0, latin1(b.bytes!));
    if (a.is === Is.Typed && (a.numbers.length !== b.numbers.length || !a.numbers.every((x, i) => (this.isStrict ? Object.is(x, b.numbers[i]) : x === b.numbers[i])))) return false;
    if (a.is === Is.List || a.is === Is.Typed) return this.lists(a, b);
    if (a.hidden !== b.hidden && (this.isStrict || (a.hidden !== null && a.origin === b.origin))) return false;
    return a.is === Is.Error ? this.causes(a.cause, b.cause) : isSameValue(a.value, b.value);
  }

  private causes(a: Seen | null, b: Seen | null): boolean {
    if (a !== null && b !== null) return this.equal(a, b, true);
    return a === b || (!this.isStrict && (a ?? b)!.isNothing);
  }

  private lists(a: Seen, b: Seen): boolean {
    const both = Math.min(a.items.length, b.items.length);
    if (a.items.length !== b.items.length && (this.isStrict || a.is === Is.Typed)) return false;
    for (let i = 0; i < both; i++) if (!this.equal(a.items[i], b.items[i], true)) return false;
    return a.items.every((it, i) => i < both || it.isNothing) && b.items.every((it, i) => i < both || it.isNothing);
  }

  private properties(a: Seen, b: Seen): boolean {
    if (this.isStrict && a.properties.size !== b.properties.size) return false;
    const mayLack = (key: string, value: Seen): boolean => !this.isStrict && (value.isNothing || (a.is === Is.Error && (key === "name" || key === "cause")));
    for (const [key, value] of a.properties) {
      const other = b.properties.get(key);
      if (other === undefined ? !mayLack(key, value) : !this.equal(value, other, true)) return false;
    }
    for (const [key, value] of b.properties) if (!a.properties.has(key) && !mayLack(key, value)) return false;
    return true;
  }

  private collections(a: Seen, b: Seen): boolean {
    const step = a.is === Is.Map ? 2 : 1;
    if (a.items.length !== b.items.length) return false;
    for (let i = 0; i < a.items.length; i += step) {
      let at = b.placeOf(a.items[i]);
      for (let k = 0; at < 0 && a.items[i].is !== Is.Primitive && k < b.items.length; k += step) if (this.equal(a.items[i], b.items[k], false)) at = k;
      if (at < 0 || (step === 2 && !this.equal(a.items[i + 1], b.items[at + 1], false))) return false;
    }
    return true;
  }
}

export function $isDeeplyEqual<A, B>(a: A, b: B, isStrict: boolean, skipsPrototypes: boolean = false): boolean {
  const looker = new Looker(isStrict ? By.Node : By.Loosely), first = looker.see(a);
  return new Comparison(isStrict, isStrict, skipsPrototypes).equal(first, looker.see(b), true);
}

export function $isAlikeForBun<A, B>(a: A, b: B, isStrict: boolean): boolean {
  const looker = new Looker(isStrict ? By.Bun : By.Loosely), first = looker.see(a);
  return new Comparison(isStrict, false, false).equal(first, looker.see(b), true);
}
