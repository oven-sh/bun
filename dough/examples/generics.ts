"use dough";

function label<T>(x: T): string {
  return typeof x === "number" ? "number " + x : "other";
}

function count<S extends Exact<boolean>>(
  text: string,
  skipsSpaces: S,
): int {
  let n = 0;
  for (let i = 0; i < text.length; i++)
    if (!skipsSpaces || text[i] !== " ") n++;
  return n;
}

function sizes<A extends string[]>(...parts: A): int {
  let total = 0;
  for (const part of parts) total += part.length;
  return total;
}

function* squares(limit: int): Generator<int> {
  for (let i = 1; i * i <= limit; i++) yield i * i;
}

console.log(
  label(1.5),
  label("x"),
  count("a b c", true),
  count("a b c", false),
  sizes("ab", "cde"),
);
console.log([...squares(30)].filter(n => n % 2 === 1).join());
