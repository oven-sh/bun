"use dough";
// usage: cc [flags] files -o out     an executable, or with -shared a library
//        cc [flags] --ahead=beginning.c rest.c out ...     the same for each rest, in a copy of the process
//        cc [flags] --ahead=beginning.c --serve=socket     the same for each line `rest.c<tab>out[<tab>-O1[<tab>claim]]`. The answer says what is wrong
import { Descriptor, isolated, sys } from "dough";
import { readFileSync, writeFileSync } from "node:fs";
import { Lines, listenAt, serveFrom, Staff, standBack } from "../net/lines.ts";
import { respect } from "../net/processors.ts";
import { Warmth } from "../net/warmth.ts";
import { ThrownDiagnostic } from "./all.ts";
import { complaint, Driver, Resident } from "./own/driver.ts";

/** From the first connection, which need not ask for anything, for as long as `lifeline` is open. What has been learnt is kept in `lessons`. */
export function serveWith(resident: Resident, listener: Descriptor, lifeline: i32, lessons: string, sign: string, copies: int): void {
  const warmth = new Warmth(lessons);
  standBack();
  const serve = (from: Lines): void => {
    const line = from.next(true);
    if (line === null) return;
    const [rest, out, ...more] = line.split("\t");
    respect(more.at(1) ?? "");
    from.send(resident.finish(readFileSync(rest), out, more.includes("-O1")));
    from.close();
    warmth.add();
  };
  while (sys.pollNumbers(new Int32Array([listener.number, 1, lifeline, 1]), -1) < 0);
  writeFileSync(sign, "");
  serveFrom(listener, lifeline, -1, serve, new Staff(copies, hasTime => warmth.use(hasTime), () => 2147483647, copies + 1));
}

function compile(args: string[]): void {
  const ahead = args.findIndex(it => it.startsWith("--ahead="));
  if (ahead >= 0) {
    const resident = new Resident(args.slice(0, ahead), readFileSync(args[ahead].slice(8)));
    if (args.length === ahead + 2) {
      const socket = args[ahead + 1].slice(8);
      using listener = listenAt(socket);
      if (listener !== null) serveWith(resident, listener, 0, socket + ".warm", socket + ".awake", 4);
      return;
    }
    for (let k = ahead + 1; k + 1 < args.length; k += 2) {
      const since = performance.now();
      const status = isolated(100, () => {
        const wrong = resident.finish(readFileSync(args[k]), args[k + 1], false);
        if (wrong !== "") console.error(wrong);
        process.exit(wrong === "" ? 0 : 1);
      });
      console.log(`${args[k + 1]}: ${status} after ${(performance.now() - since).toFixed(1)} ms`);
    }
    return;
  }
  const at = args.indexOf("-o");
  const out = at < 0 ? "a.out" : args[at + 1];
  const words = args.filter((it, i) => (at < 0 || (i !== at && i !== at + 1)) && it !== "--relocatable");
  const driver = new Driver(words.slice(), false);
  if (args.includes("--relocatable")) return driver.writeRelocatable(out);
  try {
    driver.write(driver.compile(null), out);
  } catch (e) {
    if (!(e instanceof ThrownDiagnostic) || !driver.host.mayBeOfSkipping(e)) throw e;
    const other = new Driver(words, true);
    other.write(other.compile(null), out);
  }
}

export function compileC(args: string[]): int {
  try {
    compile(args);
    return 0;
  } catch (e) {
    if (!(e instanceof ThrownDiagnostic)) throw e;
    console.error(complaint(e));
    return 1;
  }
}
