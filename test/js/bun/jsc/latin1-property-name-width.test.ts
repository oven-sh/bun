import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// A property name is one string for the whole process. If the 16-bit string that it is first made of became that string,
// every thread would have a 16-bit name, and JSON.stringify would leave its fast path for every object that has it.
test.concurrent.each([
  ["a value of a query string that is not Latin-1", `new URLSearchParams("q=\\u540d\\u524d&by=" + name).get("by")`],
  ["the result of normalize()", `("\\uff53" + name.slice(1)).normalize("NFKC")`],
])("a Latin-1 property name is 8-bit on every thread when it is first made of %s", async (_, makeKey) => {
  using dir = tempDir("latin1-property-name-width", {
    "width.js": `
      import { jscDescribe } from "bun:jsc";
      export const widthOf = string => ({ 0: 16, 1: 8 })[/8Bit:\\((\\d)\\)/.exec(jscDescribe(string))[1]];
    `,
    "main.js": `
      import { widthOf } from "./width.js";
      // Not a literal: the parser would make the name first.
      const name = process.argv[2];
      const key = ${makeKey};
      const widthOfKey = widthOf(key);
      globalThis.row = { [key]: 1 };

      const worker = new Worker(new URL("./worker.js", import.meta.url));
      const inWorker = await new Promise((resolve, reject) => {
        worker.onmessage = event => resolve(event.data);
        worker.onerror = event => reject(new Error(event.message));
      });
      const [nameInMain] = Object.keys(row);
      console.log(JSON.stringify({ widthOfKey, inMain: [nameInMain, widthOf(nameInMain)], inWorker }));
    `,
    "worker.js": `
      import { widthOf } from "./width.js";
      const [name] = Object.keys({ stockKeepingUnit: 1 });
      postMessage([name, widthOf(name)]);
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.js", "stockKeepingUnit"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ widthOfKey: 16, inMain: ["stockKeepingUnit", 8], inWorker: ["stockKeepingUnit", 8] }),
    stderr: "",
    exitCode: 0,
  });
});
