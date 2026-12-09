"use dough";
import { isolate } from "dough";
import counter from "./isolates/counter.ts" with { type: "file" };

function main(): void {
  using port = isolate(counter);
  const bytes = new Uint8Array(1 << 20);
  port.send(bytes);
  console.log(port.receive());
}

main();
