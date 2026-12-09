"use dough";
import { pagesWritten, prepareToWrite, sys } from "dough";
import { closeSync, existsSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from "node:fs";

const ENOUGH = 9;
/** So many in a row are likely to be one, which a single fault brings in. */
const LARGE = 512;

function whole(text: string): int {
  const n: int = Math.trunc(Number(text));
  return 0 + n;
}

/** Copies of a process leave word of the memory that they have written to, so that later ones need not stop at each page. */
export class Warmth {
  constructor(private readonly path: string) {}

  /** First in a copy of the process that stays */
  use(hasTime: () => boolean): void {
    if (!existsSync(this.path)) return;
    const runs = readFileSync(this.path, "utf8").split(" ").map<int>(whole);
    for (let at = 0; at + 1 < runs.length && ((at & 30) !== 0 || hasTime()); at += 2) prepareToWrite(runs[at], runs[at + 1]);
  }

  /** When all is done. Only those have something to say that have not been told. */
  add(): void {
    sys.setPriority(0, 0, 19);
    if (existsSync(this.path)) return;
    const lesson = new TextEncoder().encode(pagesWritten().join(" ") + "\n");
    const fd = openSync(this.path + ".lessons", 0o2101);
    writeSync(fd, lesson, 0, lesson.length, null);
    closeSync(fd);
    const lines = readFileSync(this.path + ".lessons", "utf8").split("\n").slice(0, -1);
    if (lines.length < ENOUGH) return;
    const lessons = lines.map<Gc<int[]>>(line => line.split(" ").map<int>(whole));
    const times = new Map<int, int>();
    for (const runs of lessons) {
      for (let i = 0; i + 1 < runs.length; i += 2) {
        const end = runs[i] + runs[i + 1];
        for (let k = runs[i]; k < end; k++) {
          if (k % LARGE === 0 && k + LARGE <= end) k += LARGE - 1;
          else times.set(k, (times.get(k) ?? 0) + 1);
        }
      }
    }
    const all: int[] = [];
    for (const page of [...times.keys()].filter(each => 2 * times.get(each)! > lessons.length).sort((a, b) => a - b)) {
      if (all.length > 0 && all[all.length - 2] + all[all.length - 1] === page) all[all.length - 1]++;
      else all.push(page, 1);
    }
    const name = this.path + sys.processNumber();
    writeFileSync(name, all.join(" "));
    renameSync(name, this.path);
  }
}
