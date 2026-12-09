const all = new $Ties<string>();

export function $givenName<F>(f: F): string | undefined {
  return all.get($bare(f));
}

/** `Object.defineProperty(x, "name", { value })`. Of what else it `says`, only `configurable` is true. */
export function $$renamed<T extends Copy>(x: T, name: string, says: string): T {
  $asMade(x, it => {
    if ($kindOf(it) === $Kind.Error) return it.$rename(name, says);
    if ($kindOf(it) !== $Kind.Function) $refuse("Only functions and errors can be given a name in this way");
    if ($isUntyped() && $mentions("%redefines")) return $nameAnew(x, name, says.includes("configurable"));
    $asMade(it, held => all.set($bare(typeof held === "function" ? held : held.f), name));
  });
  return x;
}
