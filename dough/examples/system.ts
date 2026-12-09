"use dough";
import { pipe, sys } from "dough";

function echo(bytes: Uint8Array): int {
  const ends = pipe(0);
  if (typeof ends === "number") return ends;
  const [from, to] = ends;
  using reader = from;
  using writer = to;
  sys.write(writer, bytes);
  return sys.read(reader, new Uint8Array(64));
}

console.log(echo(new Uint8Array(5)));
