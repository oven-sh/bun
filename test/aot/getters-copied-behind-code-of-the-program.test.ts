import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { built, slot, spawned } from "./harness/commands";
import { test } from "./supported";

// Between two calls of a bundler's helpers, code of the program may add to the exports that the second one copies.

const helpers = `
var D = Object.defineProperty, GD = Object.getOwnPropertyDescriptor, GN = Object.getOwnPropertyNames, HO = Object.prototype.hasOwnProperty;
var __export = (target, all) => { for (var name in all) D(target, name, { get: all[name], enumerable: true }); };
var __copyProps = (to, from, except, desc) => { if (from && typeof from === "object" || typeof from === "function") { for (let key of GN(from)) if (!HO.call(to, key) && key !== except) D(to, key, { get: () => from[key], enumerable: !(desc = GD(from, key)) || desc.enumerable }); } return to; };
var __toCommonJS = mod => __copyProps(D({}, "__esModule", { value: true }), mod);
`;
const proxy = "new Proxy({}, { defineProperty(t, k, d) { add(); return Reflect.defineProperty(t, k, d); } })";
const program = (other: string, call: string) =>
  `var other = ${other};\nvar x = {};\n__export(x, { a: () => 1 });\n${call}\nvar copy = __toCommonJS(x);\nfunction add() { x.added = 1; }\n`;
const programs = {
  "a proxy": program(proxy, "__export(other, { b: () => 1 });"),
  "a proxy that is marked": `var __mark = t => D(t, "__esModule", { value: true });\n${program(proxy, "__mark(other);")}`,
  "getters that a call makes": `${program("{}", "__export(other, make());")}function make() { add(); return { b: () => 1 }; }`,
  "getters behind a call": program("{}", "__export(other, (add(), { b: () => 1 }));"),
};

for (const [what, text] of Object.entries(programs)) {
  test(
    what,
    () =>
      slot(async () => {
        using dir = tempDir("aot-copied-getters", {
          "package.json": "{}",
          "main.cjs": `${helpers}${text}\nconsole.log(Object.keys(copy).join());\n`,
        });
        const outfile = join(String(dir), isWindows ? "main.exe" : "main");
        built(
          await spawned(
            [bunExe(), "build", "--compile", "--aot", "main.cjs", "--outfile", outfile],
            String(dir),
            bunEnv,
          ),
        );
        const { stdout, stderr, exitCode } = await spawned([outfile], String(dir), bunEnv);
        expect({ stdout, stderr, exitCode }).toEqual({ stdout: "a,added\n", stderr: "", exitCode: 0 });
      }),
    300_000,
  );
}
