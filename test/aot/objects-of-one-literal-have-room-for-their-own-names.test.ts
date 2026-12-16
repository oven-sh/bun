import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

// Where one literal makes the objects that many functions define names on, such as the exports of the CommonJS modules of a bundle, an object has room for the names of
// its own function, not for those of all.
const commonJS = `var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);`;
const shapes: Record<string, [helper: string, use: (i: number) => string]> = {
  "getters of the modules of a bundle": [
    commonJS,
    i =>
      `var require_${i} = __commonJS((exports, module) => { Object.defineProperty(exports, "name${i}", { enumerable: true, get: function () { return ${i}; } }); }); kept.push(require_${i}());`,
  ],
  "values of the modules of a bundle": [
    commonJS,
    i =>
      `var require_${i} = __commonJS((exports, module) => { Object.defineProperty(exports, "name${i}", { enumerable: true, value: ${i} }); }); kept.push(require_${i}());`,
  ],
  "getters on what a function makes": [
    `function make() { return {}; }`,
    i => `kept.push(Object.defineProperty(make(), "name${i}", { enumerable: true, get() { return ${i}; } }));`,
  ],
};

async function bytesOf(shape: string, objects: number) {
  const [helper, use] = shapes[shape];
  using dir = tempDir("room-for-own-names", {
    "main.mjs": `import { heapStats } from "bun:jsc";
const kept = [];
globalThis.kept = kept;
${helper}
${Array.from({ length: objects }, (_, i) => use(i)).join("\n")}
Bun.gc(true);
const bytes = heapStats().heapSize;
console.log(bytes, kept.filter((object, i) => object["name" + i] === i && Object.keys(object).join() === "name" + i).length);
`,
  });
  const cwd = String(dir);
  const built = await run([bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile", "main"], cwd);
  expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
  const { stdout, stderr, exitCode } = await run([join(cwd, isWindows ? "main.exe" : "main")], cwd, bunEnv);
  const [bytes, right] = stdout.split(" ").map(Number);
  expect({ right, stderr, exitCode }).toEqual({ right: objects, stderr: "", exitCode: 0 });
  return bytes;
}

test.concurrent.each(Object.keys(shapes))("%s", async shape => {
  const [small, medium, large] = await Promise.all([100, 300, 900].map(objects => bytesOf(shape, objects)));
  expect((large - medium) / 600).toBeLessThan(2 * ((medium - small) / 200));
});
