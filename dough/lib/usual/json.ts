class Writer<R> {
  readonly out = new TextBuilder();
  private indent = "";
  private readonly open: unknown[] = [];
  private holder: unknown = undefined;

  constructor(
    private readonly gap: string,
    private readonly replacer: R,
  ) {}

  private next(isFirst: boolean): void {
    if (!isFirst) this.out.addCode(44);
    else this.indent += this.gap;
    if (this.gap === "") return;
    this.out.addCode(10);
    this.out.add(this.indent);
  }

  private end(isEmpty: boolean, bracket: u16): void {
    if (!isEmpty && this.gap !== "") {
      this.indent = this.indent.slice(this.gap.length);
      this.out.addCode(10);
      this.out.add(this.indent);
    }
    this.out.addCode(bracket);
  }

  private key(key: string, isFirst: boolean): void {
    this.next(isFirst);
    this.out.addQuoted(key);
    this.out.add(this.gap === "" ? ":" : ": ");
  }

  private replaced<T>(key: string | int, x: T, use): void {
    if (typeof this.replacer === "function") use(this.replacer.call(this.holder, $str(key), $vagueOf(x)));
    else use(x);
  }

  /** `use` is given what is to be written for it. */
  private seen<T>(key: string | int, x: T, use): void {
    $asMade(x, it => {
      if ($hasMember(it, "$traps")) {
        const method = $getThrough(it, "toJSON");
        this.replaced(key, typeof method === "function" ? $call1(method, it, $str(key)) : $vagueOf(it), use);
      } else if ($isUntyped() && typeof it !== "string" && typeof it !== "number" && typeof it !== "boolean" && typeof $methodAside(it, "toJSON") === "function") this.replaced(key, $call1($methodAside(it, "toJSON"), it, $str(key)), use);
      else if ($isUntyped() && $mentions("toJSON") && $kindOf(it) === $Kind.Function && typeof $vagueOf(x).toJSON === "function") this.replaced(key, $call1($vagueOf(x).toJSON, x, $str(key)), use);
      else if ($kindOf(it) === $Kind.Record && !$isDynamic(it.$own("toJSON"))) this.replaced(key, ($methodIn(it, "toJSON"), it), use);
      else if ($kindOf(it) === $Kind.Record && $methodIn(it, "toJSON") !== undefined) this.replaced(key, $methodIn(it, "toJSON").call(it, $str(key)), use);
      else if ($kindOf(it) === $Kind.Error && $isOpened() && $methodIn(it.$more, "toJSON") !== undefined) this.replaced(key, $methodIn(it.$more, "toJSON").call(it, $str(key)), use);
      else if ($mentions("node:bun/shell") && $hasMember(it, "$besides") && it.$besides() !== "") this.replaced(key, it.toString(), use);
      else if ($kindOf(it) !== $Kind.Primitive && $kindOf(it) !== $Kind.Record && $hasMember(it, "toJSON")) this.replaced(key, it.toJSON($str(key)), use);
      else this.replaced(key, it, use);
    }, "Record Function Error toJSON", () => this.replaced(key, typeof $methodBeside(x, "toJSON") === "function" ? $call1($methodBeside(x, "toJSON"), x, $str(key)) : x, use));
  }

  /** One for all places. False if there is no text for it. */
  any(key: string | int, x: unknown, isMember: boolean, isFirst: boolean): boolean {
    let isWritten = false;
    const use = (value): void => {
      if (!(isWritten = hasText(value))) return;
      if (isMember) this.key($str(key), isFirst);
      this.value(value);
    };
    this.seen(key, x, use);
    return isWritten;
  }

  private member<T>(key: string, x: T, count: int): int {
    if ($isUntyped() && $isDynamic(x)) return this.any(key, x, true, count === 0) ? count + 1 : count;
    let now = count;
    this.seen(key, x, value => {
      if (!hasText(value)) return;
      this.key(key, now++ === 0);
      this.value(value);
    });
    return now;
  }

  private through(proxy: unknown): void {
    let count = 0;
    if (!$isListThrough(proxy)) {
      check(!isList(this.replacer));
      this.out.addCode(123);
      for (const key of $keysThrough(proxy)) count = this.member(key, $getThrough(proxy, key), count);
      return this.end(count === 0, 125);
    }
    this.out.addCode(91);
    for (const length = $numberOf($getThrough(proxy, "length")); count < length; count++) {
      this.next(count === 0);
      if (!this.any(count, $getThrough(proxy, count), false, false)) this.out.add("null");
    }
    this.end(count === 0, 93);
  }

  private compound<T>(it: T): void {
    let count = 0;
    if ($hasMember(it, "$traps")) return this.through(it);
    if ($kindOf(it) === $Kind.List) {
      this.out.addCode(91);
      const length = it.length;
      for (const item of it) {
        if (count === length) break;
        this.next(count === 0);
        if (!$isUntyped() || !$isDynamic(item)) this.seen(count++, item, value => (hasText(value) ? this.value(value) : this.out.add("null")));
        else if (!this.any(count++, item, false, false)) this.out.add("null");
      }
      check(count === length);
      return this.end(count === 0, 93);
    }
    this.out.addCode(123);
    if ($isUntyped() && isList(this.replacer)) {
      for (const wanted of namesIn(this.replacer)) count = this.member(wanted, $vague(it)[wanted], count);
    } else if (typeof this.replacer === "object" && this.replacer !== null && ($isDynamic(this.replacer) ? Array.isArray(this.replacer) : $kindOf(this.replacer) === $Kind.List)) {
      for (const wanted of $isDynamic(this.replacer) ? namesIn(this.replacer) : new Set(this.replacer.map(key => $str(key)))) $eachProperty(it, (key, value) => void (key === wanted && (count = this.member(key, value, count))));
    } else {
      $eachProperty(it, (key, value) => void (count = this.member(key, value, count)));
    }
    this.end(count === 0, 125);
  }

  private made<T>(it: T): void {
    if (typeof it === "string") return this.out.addQuoted(it);
    if (typeof it === "number") return this.out.add(isFinite(it) ? $str(it) : "null");
    if (typeof it === "bigint") throw new TypeError("JSON.stringify cannot serialize BigInt.");
    if ($kindOf(it) === $Kind.Function || $kindOf(it) === $Kind.Class || $hasMember(it, "$callAll")) return;
    if ($kindOf(it) === $Kind.Primitive) return this.out.add($str(it));
    if ($kindOf(it) !== $Kind.Record && $hasMember(it, "$forJson")) return this.value(it.$forJson());
    if ($hasMember(it, "$isBlankInJson") && (!$isUntyped() || $sideOf(it) == null)) return this.out.add("{}");
    if ($mentions("rawJSON") && $kindOf(it) === $Kind.Record && $isRawJson(it)) return this.out.add($textOf(it.$own("rawJSON")));
    if ($hasMember(it, "$shape") && it.$inside !== undefined && typeof it.$inside !== "symbol") return this.value(typeof it.$inside === "number" ? $numberOf(it) : typeof it.$inside === "string" ? $textOf(it) : it.$inside);
    const face = $seenAs(it);
    if (face !== EMPTY) return this.out.add($jsonByJs(face, undefined, this.gap)!.$$replaceAll("\n", "\n" + this.indent));
    if (!$isObject<T>()) return this.compound(it);
    $nested(this.open.length, 39900);
    if (this.open.some(other => isSameWord(other, $identityOf(it)))) throw new TypeError("JSON.stringify cannot serialize cyclic structures.");
    const above = this.holder;
    this.open.push((this.holder = $identityOf(it)));
    this.compound(it);
    this.open.pop();
    this.holder = above;
  }

  value<T>(x: T): void {
    $asMade(x, it => this.made(it));
  }
}

function isList<R>(replacer: R): boolean {
  return $isDynamic(replacer) ? Array.isArray(replacer) : $kindOf(replacer) === $Kind.List;
}

function hasText<T>(x: T): boolean {
  return $asMade(x, (it): boolean => it !== undefined && $kindOf(it) !== $Kind.Function && !$hasMember(it, "$callAll") && $kindOf(it) !== $Kind.Class && typeof it !== "symbol", "none", (): boolean => !$isHeld(x));
}

function $vagueOf<T>(x: T): unknown {
  return x;
}

declare function $isPlainData(x): boolean;

function around(x: unknown): unknown {
  const made: $Shared<$Record<unknown>> = new $Record<unknown>();
  made.$set("", x);
  return made;
}

function namesIn(list: unknown): Set<string> {
  const all = new Set<string>();
  for (const each of list) {
    const it = $isUntyped() && each instanceof $Record ? each.$inside : each;
    if (typeof it === "string" || typeof it === "number") all.add($textOf(each));
  }
  return all;
}

function written<T, R>(x: T, replacer: R, gap: string): string | undefined {
  if ($isGuest() && typeof replacer === "function") return $jsonByJs(x, replacer, gap);
  if ($isGuest() && (!$isPlainData(x) || replacer != null)) return $jsonByJs($jsCopy(x, true), $jsCopy(replacer, true), gap);
  const w = new Writer<R>(gap, replacer);
  let isWritten = false;
  if (typeof replacer === "function") w.holder = around(x);
  if ($isUntyped() && $isDynamic(x)) return w.any("", x, false, false) ? w.out.finish() : undefined;
  w.seen("", x, value => {
    if ((isWritten = hasText(value))) w.value(value);
  });
  return isWritten ? w.out.finish() : undefined;
}

export function $json<T>(x: T): string | undefined {
  return written(x, null, "");
}

function gapOf<G>(gap: G): string {
  check(!$isGuest() || gap === null || typeof gap !== "object");
  return typeof gap === "number" ? " ".repeat(gap > 0 ? Math.min(gap, 10) | 0 : 0) : typeof gap === "string" ? gap.slice(0, 10) : "";
}

export abstract class JSON$more {
  static stringify<T, R, G>(x: T, replacer?: R, gap?: G) {
    if ($isUntyped() && $isDynamic(replacer)) return written($vagueOf(x), replacer, gapOf(gap));
    if ($isPartOf<undefined, T>() || $isDynamic(x) || typeof x === "function" || typeof x === "symbol") return written(x, replacer, gapOf(gap));
    return written(x, replacer, gapOf(gap))!;
  }
}
