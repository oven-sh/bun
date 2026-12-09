"use dough";
// All additions to a host begin alike. With DOUGH_KEPT=directory, a process that has got that far stays for a while,
// and copies of it make the next ones.
import { afterwards, apart, collectGarbage, complainTo, Descriptor, environment, getenv, setenv, sleep, socketPair, sys } from "dough";
import { mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { Lines, listenAt, serveFrom } from "../bun/net/lines.ts";
import { Order, Product } from "../compiler/pipeline.ts";
import { endOf } from "./aot-batches.ts";
import { digest, stampOf } from "./index.ts";

export const PATIENCE = 300000;
/** In one directory */
const MOST = 2;
const ENDED = "\0";
/** What is not asked for until then, or not at all */
const LATE = "BRISK CC CFLAGS DISTRUST KEEP LIE LOOSE MUTATE_COPIES NEAR STAGES STATS STRICT TELL_PICKED THREADS TRY TYPED UNSEEN";
const OF_ORDER = ["JOBS", ...LATE.split(" ").map(name => "DOUGH_" + name)];

function stampsIn(directory: string, all: string[]): void {
  for (const e of readdirSync(directory, { withFileTypes: true })) {
    const path = directory + "/" + e.name;
    if (e.isDirectory()) stampsIn(path, all);
    else all.push(path + " " + stampOf(path));
  }
}

function quietly(run: () => void): void {
  try {
    run();
  } catch {}
}

class Listening {
  constructor(private fd: Descriptor | null) {}

  /** In a copy of the process */
  serve(place: string, carryOut: (from: Lines, server: i32) => void): void {
    const taken = this.fd;
    this.fd = null;
    using fd = taken!;
    const stay = (): void => {
      const server = sys.processNumber();
      serveFrom(fd, -1, PATIENCE, from => carryOut(from, server));
      quietly(() => unlinkSync(place));
    };
    afterwards(0, stay, fd.number);
  }
}

export class Kept extends Order {
  private readonly place: string;
  /** Of all that is read on the way. */
  private readonly stamps: string;
  private listening: Listening | null = null;

  constructor(
    private readonly directory: string,
    root: string,
    host: string,
    out: string,
    private readonly take: (rest: string[]) => void,
  ) {
    super(out, Product.Addition);
    const settings = environment().filter(e => (e.startsWith("DOUGH_") || e.startsWith("NODE_")) && !OF_ORDER.includes(e.split("=")[0]));
    const program = process.argv[1], files = [stampOf("/proc/self/exe")];
    for (const name of ["bun", "compiler", "engine", "lib", "nucleus"]) stampsIn(root + "/" + name, files);
    this.place = directory + "/" + digest([process.cwd(), program, root, host, ...settings.sort()].join("\n"));
    this.stamps = digest(files.sort().join("\n"));
    quietly(() => mkdirSync(directory, 0o700));
  }

  /** The exit code, or -1 if this process is to be the one that stays. Others wait for it from now on. */
  ask(rest: string[]): int {
    for (let tries = 0; tries < 8; tries++) {
      const listener = listenAt(this.place);
      if (listener !== null) {
        this.listening = new Listening(listener);
        this.makeRoom();
        break;
      }
      using to = Lines.to(this.place) ?? this.later();
      if (to === null) quietly(() => unlinkSync(this.place));
      to?.send([this.stamps, this.out, ...OF_ORDER.map(name => getenv(name) ?? ENDED), ...rest].join("\t"));
      let isBegun = false;
      for (let line = to?.next(true) ?? null; line !== null; line = to?.next(true) ?? null) {
        if (line.startsWith(ENDED)) return Number(line.slice(1)) | 0;
        if (isBegun) console.error(line);
        isBegun = true;
      }
      if (isBegun) return 1;
    }
    return -1;
  }

  /** Those that have come first go first. */
  private makeRoom(): void {
    const since = (path: string): number => statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    const all = readdirSync(this.directory, { withFileTypes: true }).map(e => this.directory + "/" + e.name);
    for (const path of all.sort((a, b) => since(b) - since(a)).slice(MOST)) {
      using to = Lines.to(path);
      if (to === null) quietly(() => unlinkSync(path));
      to?.send("");
    }
  }

  /** Another one may be about to listen. */
  private later(): Lines | null {
    sleep(50);
    return Lines.to(this.place);
  }

  private carryOut(from: Lines, server: i32, finish: () => int): void {
    const [stamps, out, ...more] = (from.next(true) ?? "").split("\t");
    if (stamps !== this.stamps) {
      quietly(() => unlinkSync(this.place));
      return void sys.kill(server, 9);
    }
    const ends = socketPair(1);
    if (typeof ends === "number") return;
    const [one, other] = ends;
    using here = new Lines(one);
    using there = new Lines(other);
    from.send("");
    const pid = apart(0, () => {
      complainTo(from.number);
      OF_ORDER.forEach((name, i) => setenv(name, more[i] === ENDED ? undefined : more[i]));
      this.out = out;
      this.take(more.slice(OF_ORDER.length));
      process.exit(finish());
    });
    there.close();
    const awaited = new Int32Array([here.number, 1, from.number, 1]);
    while (sys.pollNumbers(awaited, -1) <= 0);
    if (awaited[3] >> 16 !== 0) sys.kill(0, 9);
    from.send(ENDED + endOf(pid, true, new BigInt64Array(18)));
  }

  fulfil(beginning: string, finish: () => int): int {
    collectGarbage();
    this.listening?.serve(this.place, (from, server) => this.carryOut(from, server, finish));
    return finish();
  }
}
