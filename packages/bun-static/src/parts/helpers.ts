// The threads that compile parts, and the process that compiles the prelude.

import { deserialize } from "bun:jsc";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOME, ownFile } from "../home";
import { ToolFailure } from "../tools";
import type { Needs, Order, Stages } from "./prelude";
import type { REQUESTS } from "./worker";

export class Helper {
  #worker = new Worker(join(import.meta.dir, HOME.executables ? "worker.js" : "worker.ts"));
  #replies: (PromiseWithResolvers<any> & { take?: (n: number, value: any) => void })[] = [];
  #failure?: Error;
  constructor(source: string) {
    // A message that is only a string is not copied.
    this.#worker.postMessage(source);
    this.#worker.onmessage = ({ data }) =>
      "item" in data
        ? this.#replies[0].take!(data.item, data.value)
        : data.error
          ? this.#replies.shift()!.reject(new Error(data.error))
          : this.#replies.shift()!.resolve(data.value);
    this.#worker.onerror = ({ message }) => this.#fail(message);
    this.#worker.addEventListener("close", () => this.#fail("a thread of the compiler has ended"));
  }
  #fail(message: string) {
    this.#failure ??= new ToolFailure(message);
    for (const reply of this.#replies) reply.reject(this.#failure);
  }
  ask<Name extends keyof typeof REQUESTS>(
    name: Name,
    ...args: Parameters<(typeof REQUESTS)[Name]>
  ): Promise<ReturnType<(typeof REQUESTS)[Name]>> {
    if (this.#failure) return Promise.reject(this.#failure);
    this.#worker.postMessage([name, ...args]);
    return this.#replies[this.#replies.push(Promise.withResolvers()) - 1].promise;
  }
  /** If it fails, so do the later requests. */
  tell<Name extends keyof typeof REQUESTS>(name: Name, ...args: Parameters<(typeof REQUESTS)[Name]>) {
    this.ask(name, ...args).catch(error => this.#fail(error.message));
  }
  /** Takes the requests that no other helper has taken yet. */
  share(name: string, items: unknown[][], taken: Int32Array, take: (n: number, value: any) => void) {
    const done = this.ask("share", name, items, taken);
    if (!this.#failure) this.#replies.at(-1)!.take = take;
    return done;
  }
  stop() {
    this.#worker.terminate();
  }
}

/** Makes one request for each list of arguments. The helpers take the next one by themselves, since this thread may be busy. */
export function distribute<Name extends keyof typeof REQUESTS>(
  helpers: Helper[],
  name: Name,
  items: Parameters<(typeof REQUESTS)[Name]>[],
  costOf: (n: number) => number,
) {
  const results = items.map(() =>
    Promise.withResolvers<{ helper: Helper; value: ReturnType<(typeof REQUESTS)[Name]> }>(),
  );
  const order = [...items.keys()].sort((a, b) => costOf(b) - costOf(a));
  const [queue, taken] = [order.map(n => items[n]), new Int32Array(new SharedArrayBuffer(4))];
  for (const { promise } of results) promise.catch(() => {});
  for (const helper of helpers)
    helper
      .share(name, queue, taken, (n, value) => results[order[n]].resolve({ helper, value }))
      .catch(error => results.forEach(({ reject }) => reject(error)));
  return results.map(({ promise }) => promise);
}

/** Its results come one by one, in the order of `Stages`. */
export class PreludeCompiler {
  #directory = mkdtempSync(join(HOME.executables ?? tmpdir(), "prelude-"));
  #child: Bun.Subprocess<"pipe", "pipe">;
  #results = Object.fromEntries(["engine", "data", "code"].map(name => [name, Promise.withResolvers<any>()]));

  constructor(source: string, order: Order) {
    writeFileSync(join(this.#directory, "source"), source);
    writeFileSync(join(this.#directory, "order"), JSON.stringify(order));
    const command = HOME.executables ? [join(HOME.executables, "prelude")] : [HOME.bun, ownFile("parts/prelude.ts")];
    this.#child = Bun.spawn([...command, this.#directory], { stdin: "pipe" });
    this.#listen().catch(error => {
      for (const { promise, reject } of Object.values(this.#results)) (promise.catch(() => {}), reject(error));
    });
  }
  async #listen() {
    for await (const text of this.#child.stdout.pipeThrough(new TextDecoderStream()))
      // A preload of the project may print too.
      for (const [, name] of text.matchAll(/\0(\w+)\n/g)) {
        const value = deserialize(readFileSync(join(this.#directory, name)));
        if (name === "error") throw new Error(value);
        this.#results[name].resolve(value);
      }
    throw new ToolFailure("the compiler of the prelude has crashed");
  }
  tell(needs: Needs) {
    this.#child.stdin.write(JSON.stringify(needs));
    Promise.resolve(this.#child.stdin.end()).catch(() => {});
  }
  result<Name extends keyof Stages>(name: Name): Promise<Stages[Name]> {
    return this.#results[name].promise;
  }
  stop() {
    this.#child.kill("SIGKILL");
    rmSync(this.#directory, { recursive: true, force: true });
  }
}
