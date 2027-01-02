import { jscDescribe } from "bun:jsc";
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

// Only an 8-bit string can become the name itself. A 16-bit one would be looked up each time that it is used as one.
const add = <T extends URLSearchParams | FormData>(list: T, method: "append" | "set", name: string) => {
  list[method](name, "");
  return list;
};
test.each<[string, (name: string) => URLSearchParams | FormData | Promise<FormData>]>([
  ["new URLSearchParams(string)", name => new URLSearchParams(name + "=\u540d")],
  ["new URLSearchParams(pairs)", name => new URLSearchParams([[name, ""]])],
  ["URLSearchParams.append()", name => add(new URLSearchParams(), "append", name)],
  ["URLSearchParams.set()", name => add(new URLSearchParams(), "set", name)],
  ["FormData.append()", name => add(new FormData(), "append", name)],
  ["FormData.set()", name => add(new FormData(), "set", name)],
  ["FormData.set() of a name that it has", name => add(add(new FormData(), "append", name), "set", name)],
  [
    "Response.formData()",
    name =>
      new Response(name + "=\u540d", { headers: { "content-type": "application/x-www-form-urlencoded" } }).formData(),
  ],
])("%s keeps a name as an 8-bit string if it is Latin-1", async (_, makeList) => {
  const is8Bit = (string: string) => jscDescribe(string).includes("8Bit:(1)");
  for (const [text, isLatin1] of [
    ["name-\u00ff", true],
    ["name-\u0100", false],
  ] as const) {
    const name = Buffer.from(text, "utf16le").toString("utf16le");
    expect(is8Bit(name)).toBe(false);
    const [key] = (await makeList(name)).keys();
    expect([key, is8Bit(key)]).toEqual([text, isLatin1]);
  }
});

test.each([URLSearchParams, FormData])("%p makes no 8-bit copy of a long name", List => {
  const areCopied = [128, 129].map(length => {
    const name = Buffer.alloc(2 * length, "a", "utf16le").toString("utf16le");
    const [key] = add(new List(), "append", name).keys();
    expect(key).toBe(name);
    return jscDescribe(key).includes("8Bit:(1)");
  });
  expect(areCopied).toEqual([true, false]);
});

test("the names of a 16-bit query string are decoded", () => {
  const params = new URLSearchParams("a+b=\u540d&%2B+%C3%BF=&=x&\u012b+\u0125=&100%");
  expect([...params.keys()]).toEqual(["a b", "+ \u00ff", "", "\u012b \u0125", "100%"]);
});
