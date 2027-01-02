// Bun's own modules, in the engine, get the arrays, maps and sets of static code.
import { Console } from "node:console";
import { subscribe } from "node:diagnostics_channel";

async function headersAfter(change) {
  subscribe("undici:request:create", ({ request }) => change(request));
  using server = Bun.serve({
    port: 0,
    fetch: ({ headers }) => Response.json([headers.get("given"), headers.get("added")]),
  });
  console.log(await (await fetch(server.url, { headers: { given: "1" } })).text());
}
const CASES = {
  replacedHeaders: () => headersAfter(request => (request.headers = [...request.headers, "added", "2"])),
  listOfValues: () => headersAfter(request => request.addHeader("added", ["2", "3"])),
  cellOfTable() {
    for (const C of [class extends Console {}, Console])
      for (const rows of [[{ cell: [1, 2, 3, 4] }], new Map([["key", [1, 2, 3]]]), new Set([[1, 2, 3]])])
        new C(process.stdout).table(rows);
  },
  async consolesAreFreed() {
    class Own extends Console {}
    const made = Array.from({ length: 100 }, () => new WeakRef((new Own(process.stdout).lines = [])));
    for (let n = 0; n < 5; n++) (await new Promise(setImmediate), Bun.gc(true));
    console.log(made.filter(ref => ref.deref()).length < 50);
  },
  tableOfIterator: () => console.log(Bun.inspect.table([{ a: 1 }].values())),
  tableOfMap: () => console.log(Bun.inspect.table(new Map([["key", [1, 2]]])), Bun.inspect.table(new Set([1]))),
};
process.argv[2] ? CASES[process.argv[2]]() : console.log(Object.keys(CASES).join());
