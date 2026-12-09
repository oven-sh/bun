"use dough";
import type { Port } from "dough";

export default function (parent: Own<Port<string, Uint8Array>>): void {
  using port = parent;
  for (let bytes = port.receive(); bytes !== null; bytes = port.receive())
    port.send("got " + bytes.length);
}
