/**
 * What the build remembers: `<buildDir>/.build-log`, appended to as commands start and end.
 *
 * After the first line, a line is JSON and one of
 *
 *   "path"      the next file of the table that the other lines' numbers index
 *   [3, 4]      a command that writes these files started: whatever wrote them before no longer vouches for them
 *   { … }       a command succeeded (`Ran`)
 *
 * so a build that is killed at any point leaves a log that calls nothing up to date that is not.
 */

import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SIGNATURE = "# bun build log 1\n";

/** One time a command ran to success. Files are `BuildLog.id()`s. */
export interface Ran {
  outputs: number[];
  /** A hash of the command. */
  command: string;
  /** A hash of the names, mtimes and sizes of what it read; `undefined` when that changed while it ran. */
  inputs: string | undefined;
  /** What it read beyond its edge's inputs, by its own account (depfile.ts). */
  discovered: number[];
  /**
   * A hash like `inputs`, of what a compiler wrote: one that outlived a killed build can write there later. Not for
   * other commands, whose outputs are edited by hand (vendor/) or shared between build directories.
   */
  wrote?: string | undefined;
  /** `inputs` and `wrote` as they are once the mtimes have lost their fractions of a second, as in a Docker layer. */
  inputsTruncated?: string | undefined;
  wroteTruncated?: string | undefined;
  /** Unix milliseconds: when the build that ran it started. The times below are milliseconds since then. */
  build: number;
  start: number;
  end: number;
  /** The outputs it announced before it ended, and when. */
  released: [output: number, at: number][];
  /** Another command has started to write one of `outputs` since. Only its times still say something. */
  superseded?: true;
}

/** The log is rewritten once this share of its commands, and this many, are not the last to have written anything. */
const COMPACT_SHARE = 0.5;
const COMPACT_COUNT = 500;

export class BuildLog {
  readonly file: string;
  /** Absolute, by id. */
  readonly paths: string[] = [];
  /** Oldest first. */
  readonly history: Ran[] = [];
  /** When this build started: the `build` of what it records. */
  readonly build = Date.now();

  private mode: "read" | "write";
  private readonly zero = performance.now();
  private readonly ids = new Map<string, number>();
  private readonly lastWriter: (Ran | undefined)[] = [];
  /** How many of `paths` the file has. */
  private written = 0;

  /** With `"read"`, nothing on disk changes. */
  constructor(buildDir: string, mode: "read" | "write") {
    this.file = join(buildDir, ".build-log");
    this.mode = mode;
    // Older commits build this directory with ninja. Neither log knows what the other's commands wrote over.
    const loaded = !existsSync(join(buildDir, ".ninja_log")) && this.load();
    if (!loaded) this.reset();
    if (mode === "read") return;
    if (!loaded) {
      writeFileSync(this.file, SIGNATURE);
      for (const name of ["build.ninja", "configure.json", ".ninja_deps", ".ninja_log"]) {
        rmSync(join(buildDir, name), { force: true });
      }
    }
    const last = new Set(this.lastWriter);
    const dead = this.history.length - this.history.filter(ran => last.has(ran)).length;
    if (dead >= COMPACT_COUNT && dead >= this.history.length * COMPACT_SHARE) this.compact(last);
  }

  /** Milliseconds since `build`. */
  now(): number {
    return Math.round(performance.now() - this.zero);
  }

  id(path: string): number {
    let id = this.ids.get(path);
    if (id === undefined) this.ids.set(path, (id = this.paths.push(path) - 1));
    return id;
  }

  /** The last command that wrote `file` and succeeded. */
  writerOf(file: number): Ran | undefined {
    return this.lastWriter[file];
  }

  started(outputs: number[]): void {
    if (outputs.every(file => this.lastWriter[file] === undefined || this.lastWriter[file].superseded)) return;
    this.append(outputs);
    this.supersede(outputs);
  }

  finished(ran: Ran): void {
    this.append(ran);
    this.remember(ran);
  }

  private supersede(outputs: number[]): void {
    for (const file of outputs) {
      const ran = this.lastWriter[file];
      if (ran !== undefined) ran.superseded = true;
    }
  }

  private remember(ran: Ran): void {
    for (const file of ran.outputs) this.lastWriter[file] = ran;
    this.history.push(ran);
  }

  private append(line: number[] | Ran): void {
    if (this.mode === "read") return;
    try {
      appendFileSync(this.file, this.unwrittenPaths() + JSON.stringify(line) + "\n");
    } catch (error) {
      // What came after the hole would take the whole log with it.
      this.mode = "read";
      throw error;
    }
  }

  private unwrittenPaths(): string {
    let text = "";
    while (this.written < this.paths.length) text += JSON.stringify(this.paths[this.written++]) + "\n";
    return text;
  }

  private reset(): void {
    this.paths.length = this.history.length = this.lastWriter.length = this.written = 0;
    this.ids.clear();
  }

  /** False when there is nothing in the file to go by. */
  private load(): boolean {
    if (!existsSync(this.file)) return false;
    const bytes = readFileSync(this.file);
    // A line that a kill cut short is the last, and has no newline.
    const whole = bytes.lastIndexOf("\n") + 1;
    const text = bytes.toString("utf8", 0, whole);
    if (!text.startsWith(SIGNATURE)) return false;
    const known = (file: number) => file < this.paths.length;
    try {
      const lines: (string | number[] | Ran)[] = JSON.parse(
        `[${text.slice(SIGNATURE.length, -1).replaceAll("\n", ",")}]`,
      );
      for (const line of lines) {
        if (typeof line === "string") {
          // Two writers (lock.ts cannot see into another container) number the table differently from here on.
          if (this.ids.has(line)) return false;
          this.id(line);
        } else if (Array.isArray(line)) this.supersede(line);
        else if (line.outputs.every(known) && line.discovered.every(known)) this.remember(line);
        else return false;
      }
    } catch {
      return false;
    }
    this.written = this.paths.length;
    if (whole < bytes.length && this.mode === "write") truncateSync(this.file, whole);
    return true;
  }

  /** Keeps what is not in today's graph while its output is on disk: another branch's graph may still have it. */
  private compact(last: Set<Ran | undefined>): void {
    const paths = [...this.paths];
    const kept = this.history.filter(ran => last.has(ran) && existsSync(paths[ran.outputs[0]!]!));
    this.reset();
    const id = (file: number) => this.id(paths[file]!);
    let text = SIGNATURE;
    for (const old of kept) {
      const ran: Ran = {
        ...old,
        outputs: old.outputs.map(id),
        discovered: old.discovered.map(id),
        released: old.released.map(([file, at]) => [id(file), at]),
      };
      text += this.unwrittenPaths() + JSON.stringify(ran) + "\n";
      this.remember(ran);
    }
    writeFileSync(`${this.file}.tmp`, text);
    renameSync(`${this.file}.tmp`, this.file);
  }
}
