// A proof is only as good as src/parts/models.txt, so this holds that against the runtime.

import { expect, test } from "bun:test";
import { join } from "node:path";
import type { Model } from "../src/parts/models";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const { allModels, parseModels, Use } = hasTier ? await import("../src/parts/models") : ({} as never);

/** The function and its holder, if a program can name them. */
function codeOf({ name }: Model) {
  const code = name.replace(/^new /, "").replace("%iterator", "Object.getPrototypeOf([].values())");
  const [, holder = "globalThis", isGetter, key] = /^(?:(.*)\.)?(get:)?(.*)/.exec(code)!;
  if (name === "runtime:append") return "(a, b) => (a.push(...[...b]), a)";
  if (name === "remember") return "a => void (globalThis.latest = a)";
  if (name === "runtime:clone") return "a => ({ ...a })";
  if (name === "%iterator.next") return "function () { return this.next(); }";
  if (holder !== "PATH" && !(code.split(".")[0] in globalThis)) return;
  return isGetter ? `Object.getOwnPropertyDescriptor(${holder}, "${key}").get` : `${code}, ${holder}`;
}
const WRONG = `
Array.prototype. array
  slice(undefined, undefined)  r = new array; r[] = primitive | new array; r[][] = unknown
  reverse()  r = this
  join(undefined)  r = string
  some(_, _)  a(b, this[], number); r = boolean
  at(symbol)  quiet
global
  remember(object)  r = undefined`;

test.skipIf(!hasTier)(
  "built-ins do no more than their models say",
  async () => {
    using directory = scratch();
    const [source, exe] = ["main.js", "exe"].map(directory.file);
    const models = [...allModels().values(), ...parseModels(WRONG).values()].flat().filter(codeOf);
    await Bun.write(
      source,
      `import PATH from "node:path";
    const Use = ${JSON.stringify(Use)};
    const MODELS = () => [${models.map(model => `[${JSON.stringify(model)}, ${codeOf(model)}]\n`)}];
    ${await Bun.file(join(import.meta.dir, "parts/modeled.js")).text()}`,
    );
    const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe];
    expect(await run([...cli, "--sealed"], {}, 600)).toMatchObject({ code: 0 });
    const { out, errors, code } = await run([exe, process.env.SEED ?? "1"], {}, 600);
    expect([
      ...out
        .replace(/(?<=slice puts).*/, "")
        .trim()
        .split("\n"),
      errors,
      code,
    ]).toEqual([
      "Array.prototype.slice puts",
      "Array.prototype.reverse changes array",
      "Array.prototype.join converts an operand",
      "Array.prototype.some passes array as 3",
      "Array.prototype.at throws, never returns",
      "remember keeps an operand",
      ...["done", "", 0],
    ]);
  },
  900_000,
);

test.skipIf(!hasTier)("nor with proxies and objects of the engine", async () => {
  const fuzzer = join(import.meta.dir, "fuzzers/proofs/strangers.ts");
  expect((await run([process.execPath, fuzzer, "0", "1"], {}, 900)).out).toStartWith("0 findings");
});
