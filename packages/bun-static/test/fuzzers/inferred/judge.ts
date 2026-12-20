// Builds a program and compares it with plain Bun. The compiler stays in a process of its own, where it gets warm.

import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nodesOf, parsed } from "./reduce";

export interface Mode {
  extension: string;
  image?: boolean;
  onlyClosed?: boolean;
  engine?: boolean;
  check?: boolean;
  sealed?: boolean;
  without?: string[];
  rules?: string;
  /** For ../sanitized.sh. */
  stress?: number;
}
export interface Verdict {
  /** What was built, or why nothing was. */
  label: string;
  finding?: string;
  detail?: string;
}

/** Where the limits or the text of a function show, the two differ by design. */
const UNFAIR = /Maximum call stack|[oO]ut of memory|too (large|long|big)|exceed/;
const BY_DESIGN = /[oO]ut of memory|can only be called right there|Cannot change a built-in object/;

const PRELOAD = `Function.prototype.toString = { toString() { process.exit(9); } }.toString;`;

export class Judge {
  #server?: Bun.Subprocess;

  #answer = Promise.withResolvers<any>();
  constructor(public directory: string) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "preload.js"), PRELOAD);
    symlinkSync(join(import.meta.dir, "../../../index.ts"), join(directory, "annotations.ts"));
  }
  stop() {
    this.#server?.kill("SIGKILL");
    this.#server = undefined;
  }
  async #run(timeout: number, cmd: string[], env = {}) {
    const proc = Bun.spawn({
      cmd,
      cwd: this.directory,
      stderr: "pipe",
      timeout,
      killSignal: "SIGKILL",
      maxBuffer: 4e6,
      env: { ...process.env, BUN_ENABLE_CRASH_REPORTING: "0", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", ...env },
    });
    // Both tiers reserve too many addresses for a limit of the system.
    const pages = async () =>
      +(
        await Bun.file(`/proc/${proc.pid}/statm`)
          .text()
          .catch(() => "0 0")
      ).split(" ")[1];
    const watch = setInterval(async () => (await pages()) > 2 ** 20 && proc.kill("SIGKILL"), 250);
    const [stdout, stderr, code] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    clearInterval(watch);
    return { stdout, stderr, code };
  }
  async #build(entry: string, options: object) {
    this.#answer = Promise.withResolvers();
    this.#server ??= Bun.spawn({
      cmd: [process.execPath, import.meta.path],
      stdio: ["ignore", "ignore", "ignore"],
      env: {
        ...process.env,
        BUN_JSC_useFTLJIT: "0",
        BUN_JSC_numberOfGCMarkers: "1",
        BUN_STATIC_VERIFY: "1",
        BUN_ENABLE_CRASH_REPORTING: "0",
        TMPDIR: this.directory,
      },
      ipc: message => (message.rss < 2.5e9 || this.stop(), this.#answer.resolve(message)),
      onExit: server =>
        void (server === this.#server && (this.stop(), this.#answer.resolve({ error: "the compiler died" }))),
    });
    this.#server.send([entry, options]);
    const timer = setTimeout(() => (this.stop(), this.#answer.resolve({ error: "the build hangs" })), 200e3);
    return this.#answer.promise.finally(() => clearTimeout(timer));
  }
  /** The output of plain Bun, unless the program is of no use. */
  async expected(source: string, mode: Mode, env = {}) {
    writeFileSync(join(this.directory, "p" + mode.extension), source);
    const { stdout, code } = await this.#run(
      1500 + (source.length >> 5),
      [process.execPath, "--no-install", "-r", "./preload.js", "./p" + mode.extension],
      env,
    );
    return code || UNFAIR.test(stdout) ? undefined : stdout;
  }
  async #overflows(source: string, mode: Mode) {
    const report = "catch (e) { if (/call stack/.test(e?.message)) process.exit(9); throw e; }";
    const blocks = nodesOf(parsed(source)).filter(n => n.parent?.block === n);
    const marks = blocks
      .flatMap(n => [
        [n.start, "{ try "],
        [n.end, ` ${report} }`],
      ])
      .sort((a, b) => b[0] - a[0]);
    return (
      (await this.expected(
        marks.reduce((text, [at, mark]) => text.slice(0, at) + mark + text.slice(at), source),
        mode,
      )) === undefined
    );
  }
  async verdict(source: string, mode: Mode, accepts = (_: string) => true): Promise<Verdict> {
    const expected = await this.expected(source, mode);
    if (expected === undefined || !accepts(expected)) return { label: "discarded" };
    const [entry, outfile, rules, profile] = ["p" + mode.extension, "p", "p.sig", "p.profile"].map(name =>
      join(this.directory, name),
    );
    const options: any = { without: [], ...mode, outfile };
    if (mode.rules) writeFileSync((options.signatures = rules), mode.rules);
    if (mode.sealed) {
      for (const file of [profile, profile + ".patterns"]) rmSync(file, { force: true });
      await this.#build(entry, { ...options, record: profile });
      await this.#run(10e3, [outfile, "another input"]);
      if (await Bun.file(profile).exists()) options.profile = profile;
    }
    const { error, reason, label } = await this.#build(entry, options);
    const found = (text: string, detail = text) => ({
      label: label ?? "failed",
      finding: text
        .split("\n")[0]
        .replace(/\w*\d\w*/g, "N")
        .slice(0, 70),
      detail,
    });
    if (/is not an? (object|function)|Maximum call stack/.test(error)) return found(error);
    if (error)
      return /^(Error: closed: |BrokenRule)/.test(error) || (mode.image && /^Error: unsupported/.test(error))
        ? { label: "refused", detail: error }
        : found(error);
    // An exception in the closed attempt only makes the program open.
    if (/is not an? (object|function)|Maximum call stack/.test(reason)) return found(reason);
    const { stdout, stderr, code } = await this.#run(process.env.BUN_STATIC_STRESS ? 120e3 : 15e3, [outfile], {
      BUN_STATIC_STATS: "1",
      ...(process.env.BUN_STATIC_STRESS && { BUN_STATIC_STRESS: `${mode.stress}` }),
    });
    if (
      !mode.engine &&
      label !== "parts" &&
      ((code && code !== 139) || /starting the engine/.test(stderr)) &&
      !/^fatal: .*(free|leak)/m.test(stderr)
    )
      return this.verdict(source, { ...mode, engine: true });
    const fatal = /^(fatal: |.*ERROR: Address|.*runtime error).*/m.exec(stderr)?.[0];
    if (fatal && (UNFAIR.test(fatal) || (mode.rules && /does not hold|unsupported/.test(fatal))))
      return { label: "stopped" };
    // A recursion that catches its own overflow takes much longer with a deeper stack.
    if (code === 137 && (await this.#overflows(source, mode))) return { label: "discarded" };
    if (fatal || code > 128) return found(fatal ?? (code === 137 ? "hangs" : "crashes"), stderr.slice(0, 600));
    if (stdout === expected && !code)
      return { label: label + (stderr.includes("starting the engine") ? " with the engine" : ""), detail: reason };
    if (BY_DESIGN.test(stdout + stderr) || expected !== (await this.expected(source, mode, { BUN_JSC_useJIT: "0" })))
      return { label: "discarded" };
    if (await this.#overflows(source, mode)) return { label: "discarded" };
    // Bun's own transpiler and engine have their mistakes. One that a second opinion shows is none of this tier's.
    if (Bun.which("node")) {
      const other = await this.#run(5e3, ["node", entry]);
      if (!other.code && !code && other.stdout === stdout) return { label: "agrees with Node" };
    }
    const [wanted, got] = [expected.split("\n"), stdout.split("\n")];
    const line = wanted.findIndex((text, n) => text !== got[n]);
    let at = 0;
    while (at < wanted[line]?.length && wanted[line][at] === got[line]?.[at]) at++;
    const around = (lines: string[]) => lines[line]?.substr(Math.max(0, at - 40), 120);
    return found(
      "differs",
      JSON.stringify([line, around(wanted), around(got), ...(code ? [stderr.slice(0, 200)] : [])]),
    );
  }
}

if (import.meta.main) {
  const compiler = import("../../../src/compile");
  process.on("disconnect", () => process.exit());
  process.on("message", async ([entry, options]: any) => {
    (await import("../../../src/lower")).forgetSites();
    try {
      const { makeExecutable, compileProgram } = await compiler;
      options.beforeOpening = (reason: string) => {
        if (options.onlyClosed) throw new Error("closed: " + reason);
      };
      // The engine's part takes long to build, and few programs get to it.
      const image = options.image || !(options.engine || options.sealed || options.without.includes("inference"));
      const make: typeof compileProgram = async (entry, rules, given) => {
        const without = [...options.without, "parts"];
        const result: any = await compileProgram(entry, rules, { ...given, without, strict: options.image });
        return image ? { ...result, engine: undefined } : result;
      };
      const { reason, inParts } = (await makeExecutable(entry, { ...options, image }, make)) as any;
      process.send!({
        rss: process.memoryUsage.rss(),
        reason,
        label: inParts !== undefined ? "parts" : reason ? "open" : "closed",
      });
    } catch (error: any) {
      process.send!({
        rss: process.memoryUsage.rss(),
        error: `${error?.constructor.name === "BrokenRule" ? "BrokenRule " : ""}${error}\n${error?.stack
          ?.match(/^ +at .*/gm)
          ?.slice(0, 4)
          .join("\n")}`,
      });
    }
  });
}
