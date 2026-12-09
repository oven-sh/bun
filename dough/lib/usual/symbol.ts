const registry = new Map<string, Symbol>();

export class Symbol {
  $atom: i32 = 0;
  private constructor(readonly description: string | undefined) {}

  static $call(description?): Symbol {
    return new Symbol(description === undefined ? undefined : $textOf(description));
  }

  static for(key: string): Symbol {
    if (!registry.has(key)) registry.set(key, $isUntyped() ? $registered(new Symbol(key), key) : new Symbol(key));
    return registry.get(key)!;
  }

  static keyFor(s): string | undefined {
    if (typeof s !== "symbol") throw new TypeError("Symbol.keyFor requires that the first argument be a symbol");
    return s.description !== undefined && registry.get(s.description) === s ? s.description : undefined;
  }

  toString(): string {
    return "Symbol(" + (this.description ?? "") + ")";
  }
}
