// Makes the stocks, and gets the prelude of a program from one. See format.ts.

import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { freemem, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { product } from "../../dist";
import { HOME, ownFile } from "../../home";
import { withoutGaps, type SystemLibrary } from "../../system";
import { ProgramText } from "../../text";
import { progress, ToolFailure } from "../../tools";
import type { PartOptions } from "../front";
import { Helper, PreludeCompiler } from "../helpers";
import type { Needs, Order, Stages } from "../prelude";
import { LAYERS, numberOfStock, readStockFile } from "./format";

const NAME = "stocks";
/** What compiling one takes. */
const [CPUS, MEMORY] = [2, 3e9];

/** The prelude mirrors its host, which other variables may change. */
const PASSED_ON = /^(BUN_(STATIC|DEBUG)_|LD_|\w+SAN_OPTIONS$|TMPDIR$)/;

function startStock(directory: string, number: number, isProfiled: boolean) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => PASSED_ON.test(name)));
  const args = [directory, `${number}`, ...(isProfiled ? ["profiled"] : [])];
  return Bun.spawn([HOME.bun, ownFile("parts/stock/compile.ts"), ...args], {
    cwd: directory,
    env: { ...env, BUN_STATIC_HOME: JSON.stringify({ ...HOME, compiler: undefined }) },
    stdio: ["ignore", "ignore", "pipe"],
  });
}
async function finishStock({ stderr, exited }: ReturnType<typeof startStock>) {
  const [text, exitCode] = await Promise.all([stderr.text(), exited]);
  if (exitCode) throw new ToolFailure(`the compiler of the prelude has crashed\n${text}`.trim());
}

/** A step of build.ts. */
export async function compileStocks(dist: string) {
  const [directory, numbers] = [join(dist, NAME), Array(2 ** LAYERS.length).keys()];
  mkdirSync(directory);
  async function work() {
    for (const n of numbers) await finishStock(startStock(directory, n, true));
  }
  // The first of these is that of the whole machine, also in a container.
  const memory = Math.min(freemem(), process.constrainedMemory());
  const length = Math.max(Math.min(navigator.hardwareConcurrency / CPUS, memory / MEMORY), 1);
  await Promise.all(Array.from({ length }, work));
}

/** These change the code of the prelude. */
export const mayUseStock = ({ check }: PartOptions) => !check && !process.env.BUN_STATIC_TRAINING;
const mayBeProfiled = ({ record, profile }: PartOptions) => !!(record || profile);

/** Makes the one stock that a build needs if build.ts has not, so that the program is the same either way. */
class StockCompiler {
  #directory = mkdtempSync(resolve(HOME.temporary ?? tmpdir(), "prelude-"));
  #child?: ReturnType<typeof startStock>;
  #ahead?: Promise<string | undefined>;

  constructor(
    private number: number,
    private isProfiled: boolean,
  ) {
    this.#ahead = foundAhead(number);
    if (!this.#ahead) this.#child = startStock(this.#directory, number, isProfiled);
  }
  async finish() {
    const found = await this.#ahead;
    if (found) return found;
    await finishStock((this.#child ??= startStock(this.#directory, this.number, this.isProfiled)));
    return this.#directory;
  }
  stop() {
    this.#child?.kill("SIGKILL");
    rmSync(this.#directory, { recursive: true, force: true });
  }
}

const placeAhead = (temporary: string, number: number) => join(temporary, `stock${number}`);
/** Starts on it while bootstrap.ts still compiles the compiler, which then finds it with `foundAhead`. */
export function compileStockAhead(temporary: string, program: string, system: SystemLibrary, options: PartOptions) {
  const source = withoutGaps(system.source + program, system);
  const number = numberOfStock(new ProgramText(source, system.source.length - system.padding));
  const directory = placeAhead(temporary, number);
  for (const path of [directory, directory + ".busy"]) mkdirSync(path);
  const remove = (path: string) => rmSync(path, { recursive: true, force: true });
  const child = startStock(directory, number, mayBeProfiled(options));
  // After a failure, the compiler tries it itself and reports that.
  finishStock(child)
    .catch(() => remove(directory))
    .then(() => remove(directory + ".busy"));
  return child;
}
/** Resolves to the directory, unless that has failed. */
function foundAhead(number: number) {
  const directory = HOME.temporary && placeAhead(HOME.temporary, number);
  if (!directory || !existsSync(directory)) return;
  return (async () => {
    while (existsSync(directory + ".busy")) await Bun.sleep(20);
    return existsSync(directory) ? directory : undefined;
  })();
}

type Linked = { [Name in keyof Stages]: Stages[Name] | Promise<Stages[Name]> };
/** Stands in for a `PreludeCompiler`, and starts one if no stock fits. */
export class StockPrelude {
  #linked = Promise.withResolvers<Linked | undefined>();
  #profiler?: Helper;
  #compiler?: PreludeCompiler;
  #stocks: string | StockCompiler;
  #isStopped = false;

  constructor(
    private helper: Helper,
    private source: string,
    private order: Order,
    options: PartOptions,
  ) {
    const isProfiled = mayBeProfiled(options);
    this.#stocks =
      product(NAME) ?? new StockCompiler(numberOfStock(new ProgramText(source, order.system!.end)), isProfiled);
    if (isProfiled) this.#profiler = new Helper("");
  }
  async #link(needs: Needs) {
    const directory = typeof this.#stocks === "string" ? this.#stocks : await this.#stocks.finish();
    const linked = await this.helper.ask("linkStock", directory, this.order, needs);
    if (this.#isStopped) throw new Error("the prelude is no longer needed");
    if (typeof linked === "string") {
      progress(`the prelude is compiled for ${linked}`);
      return void (this.#compiler = new PreludeCompiler(this.source, this.order)).tell(needs);
    }
    const { data, code, number } = linked;
    progress(`linked the prelude: ${data.image.bytes.length} bytes of data, ${code.order.length} procedures`);
    if (!needs.room && !needs.profile)
      return { ...linked, code: { ...readStockFile(join(directory, `code${number}`)), ...code } };
    const profiled = this.#profile(join(directory, `profiled${number}`), code, data.lane, needs);
    // Nothing waits for it if the prelude starts again.
    profiled.catch(() => {});
    return { ...linked, code: profiled };
  }
  async #profile(file: string, linked: Pick<Stages["code"], "fixups" | "caveats">, lane: number, needs: Needs) {
    const pointers = new Set(linked.fixups.map(([at]) => at));
    const code = await this.#profiler!.ask("profileStock", file, pointers, lane, this.order, needs);
    this.#profiler!.stop();
    progress(`the prelude has ${code.order.length} procedures`);
    return { ...code, caveats: linked.caveats };
  }
  tell(needs: Needs) {
    this.#linked.resolve(this.#link(needs));
  }
  async result<Name extends keyof Stages>(name: Name): Promise<Stages[Name]> {
    const stages = await this.#linked.promise;
    return stages ? (stages[name] as Stages[Name]) : this.#compiler!.result(name);
  }
  stop() {
    this.#isStopped = true;
    if (typeof this.#stocks !== "string") this.#stocks.stop();
    this.#profiler?.stop();
    this.#compiler?.stop();
  }
}
