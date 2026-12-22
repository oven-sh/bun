// A .cjs or .cts file without exports is CommonJS for a require() and an ES module for an import. It runs once all the same, as in Node.js.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

const counts = `globalThis.runs = (globalThis.runs ?? 0) + 1;`;
const requires = `import { createRequire } from "node:module"; const require = createRequire(import.meta.url);`;

async function run(files: Record<string, string>, ...args: string[]) {
  using dir = tempDir("commonjs-file-runs-once", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim().split("\n"), stderr, exitCode };
}

const print = `console.log(globalThis.runs, typeof required, Object.keys(namespace).length);`;

describe.each(["cjs", "cts"])("a .%s file without exports", extension => {
  const file = `./file.${extension}`;
  const asks = `module.exports = require("${file}");`;
  const programs: [title: string, main: string, files: Record<string, string>][] = [
    [
      "import, then require()",
      "main.mjs",
      { "main.mjs": `${requires} import * as namespace from "${file}"; const required = require("${file}"); ${print}` },
    ],
    [
      "import(), then require()",
      "main.mjs",
      {
        "main.mjs": `${requires} const namespace = await import("${file}"); const required = require("${file}"); ${print}`,
      },
    ],
    [
      "require(), then import()",
      "main.mjs",
      {
        "main.mjs": `${requires} const required = require("${file}"); const namespace = await import("${file}"); ${print}`,
      },
    ],
    [
      "require(), then import() in a CommonJS file",
      "main.cjs",
      { "main.cjs": `const required = require("${file}"); import("${file}").then(namespace => { ${print} });` },
    ],
    [
      "a file in front require()s it, then an import",
      "main.mjs",
      {
        "main.mjs": `import required from "./asks.cjs"; import * as namespace from "${file}"; ${print}`,
        "asks.cjs": asks,
      },
    ],
    [
      "an import, then a file behind require()s it",
      "main.mjs",
      {
        "main.mjs": `import * as namespace from "${file}"; import required from "./asks.cjs"; ${print}`,
        "asks.cjs": asks,
      },
    ],
    [
      "require(), then import() of a module that imports it",
      "main.mjs",
      {
        "main.mjs": `${requires} const required = require("${file}"); const namespace = await import("./module.mjs"); ${print}`,
        "module.mjs": `import "${file}";`,
      },
    ],
    [
      "import() and require() at once",
      "main.mjs",
      {
        "main.mjs": `${requires} const promise = import("${file}"); const required = require("${file}"); const namespace = await promise; ${print}`,
      },
    ],
  ];
  test.concurrent.each(programs)("%s", async (_, main, files) => {
    expect(await run({ [file.slice(2)]: counts, ...files }, main)).toEqual({
      stdout: ["1 object 0"],
      stderr: "",
      exitCode: 0,
    });
  });
});

test.concurrent.each(["file.cjs?v=1", "file.cts?a.js", "file.cjs?", "file.cjs?\u{1F600}"])(
  "a file with a query runs once: %s",
  async name => {
    const files = {
      [name.slice(0, name.indexOf("?"))]: counts,
      "main.mjs": `${requires} const required = require("./${name}"); const namespace = await import("./${name}"); ${print}`,
    };
    expect(await run(files, "main.mjs")).toEqual({ stdout: ["1 object 0"], stderr: "", exitCode: 0 });
  },
);

test.concurrent("the file runs in its place among ES modules", async () => {
  const files = {
    "polyfill.mjs": `globalThis.greet = name => console.log("hello", name);`,
    "uses.cjs": `greet("uses");`,
    "behind.mjs": `console.log("behind");`,
    "main.mjs": `import "./polyfill.mjs"; import "./uses.cjs"; import "./behind.mjs"; console.log("main");`,
  };
  expect(await run(files, "main.mjs")).toEqual({ stdout: ["hello uses", "behind", "main"], stderr: "", exitCode: 0 });
});

test.concurrent("a file that throws when it is require()d runs again for the import", async () => {
  const files = {
    "file.cjs": `${counts} if (globalThis.runs === 1) throw new Error("first");`,
    "main.mjs": `${requires}
      try { require("./file.cjs"); } catch (error) { console.log("caught", error.message); }
      await import("./file.cjs");
      console.log(globalThis.runs);`,
  };
  expect(await run(files, "main.mjs")).toEqual({ stdout: ["caught first", "2"], stderr: "", exitCode: 0 });
});

// With a require() in its text the file would be CommonJS for an import too.
test.concurrent("a file that still runs isn't run again for an import below it", async () => {
  const files = {
    "file.cjs": `${counts} console.log("begins"); globalThis.loadModule(); console.log("ends");`,
    "module.mjs": `import "./file.cjs"; console.log("module", globalThis.runs);`,
    "main.cjs": `globalThis.loadModule = () => require("./module.mjs"); require("./file.cjs"); import("./file.cjs").then(() => console.log(globalThis.runs));`,
  };
  expect(await run(files, "main.cjs")).toEqual({
    stdout: ["begins", "module 1", "ends", "1"],
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent("a file that was deleted from require.cache runs again for the import", async () => {
  const files = {
    "file.cjs": counts,
    "main.cjs": `
      require("./file.cjs");
      delete require.cache[require.resolve("./file.cjs")];
      import("./file.cjs").then(() => console.log(globalThis.runs));`,
  };
  expect(await run(files, "main.cjs")).toEqual({ stdout: ["2"], stderr: "", exitCode: 0 });
});

describe("an error names the line of the text that ran", () => {
  const fails = `// The text of the ES module starts on another line than that of the CommonJS file.


globalThis.fail = isWrong => {
  if (isWrong) throw new Error("here");
  return isWrong;
};
`;
  const line = `const line = () => { try { fail(true); } catch (error) { return /:(\\d+):\\d+\\)?$/.exec(error.stack.split("\\n")[1])[1]; } };`;
  const programs: [title: string, body: string, file?: string][] = [
    ["require()", `require(file); console.log(line());`],
    ["require(), then import()", `require(file); await import(file); console.log(line());`],
    ["the same with a query", `require(file); await import(file); console.log(line());`, "./file.cjs?v=1"],
    ["the same with a .cts file", `require(file); await import(file); console.log(line());`, "./file.cts"],
    [
      "while the import() is loading",
      `require(file);
      const lines = new Set();
      let isLoading = true;
      const promise = import(file).finally(() => (isLoading = false));
      for (; isLoading; await new Promise(resolve => setImmediate(resolve))) {
        lines.add(line());
        await null;
        lines.add(line());
      }
      await promise;
      lines.add(line());
      console.log(...lines);`,
    ],
    ["import(), then require()", `await import(file); require(file); console.log(line());`],
    ["only import()", `await import(file); console.log(line());`],
    [
      "both run",
      `require(file);
      const first = line();
      delete require.cache[require.resolve(file)];
      await import(file);
      console.log(...new Set([first, line()]));`,
    ],
  ];
  const files = { "file.cjs": fails, "file.cts": fails };

  test.concurrent.each(programs)("%s", async (_, body, file = "./file.cjs") => {
    const main = `${requires} const file = ${JSON.stringify(file)}; ${line} ${body}`;
    expect(await run({ ...files, "main.mjs": main }, "main.mjs")).toEqual({ stdout: ["5"], stderr: "", exitCode: 0 });
  });

  test.concurrent("in a Worker", async () => {
    const worker = `${requires} const file = "./file.cjs"; ${line} require(file); await import(file); postMessage(line());`;
    const main = `const worker = new Worker("./worker.mjs"); worker.onmessage = ({ data }) => { console.log(data); worker.terminate(); };`;
    expect(await run({ ...files, "worker.mjs": worker, "main.mjs": main }, "main.mjs")).toEqual({
      stdout: ["5"],
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent.each([[[]], [["--isolate"]]])("in test files: bun test %j", async flags => {
    const loads = (
      body: string,
    ) => `${requires} import { expect, test } from "bun:test"; const file = "./file.cjs"; ${line}
      test("loads", async () => { ${body} expect(line()).toBe("5"); });`;
    const { stderr, exitCode } = await run(
      {
        ...files,
        "a.test.mjs": loads(`require(file); await import(file);`),
        "b.test.mjs": loads(`await import(file);`),
        "c.test.mjs": loads(`require(file); await import(file);`),
      },
      "test",
      ...flags,
      "./a.test.mjs",
      "./b.test.mjs",
      "./c.test.mjs",
    );
    expect(stderr).toContain(" 3 pass");
    expect(exitCode).toBe(0);
  });

  test.concurrent("the code in front of an error that nothing catches", async () => {
    const main = `${requires} require("./file.cjs"); await import("./file.cjs"); fail(true);`;
    const { stderr, exitCode } = await run({ ...files, "main.mjs": main }, "main.mjs");
    expect(stderr).toContain(`5 |   if (isWrong) throw new Error("here");`);
    expect(stderr).not.toContain("6 | ");
    expect(stderr).toContain("file.cjs:5:");
    expect(exitCode).toBe(1);
  });
});

// The delete takes the ES module along. Node.js keeps that, so the file runs only twice there.
test.concurrent("behind a delete and a require() that throws, the import runs the file again", async () => {
  const files = {
    "file.cjs": `${counts} if (globalThis.runs === 2) throw new Error("second");`,
    "main.mjs": `${requires}
      require("./file.cjs");
      const first = await import("./file.cjs");
      delete require.cache[require.resolve("./file.cjs")];
      try { require("./file.cjs"); } catch (error) { console.log("caught", error.message); }
      const again = await import("./file.cjs").catch(error => error.message);
      console.log(globalThis.runs, typeof again);`,
  };
  expect(await run(files, "main.mjs")).toEqual({ stdout: ["caught second", "3 object"], stderr: "", exitCode: 0 });
});

// Bun's own parser doesn't look into a regular expression.
test.concurrent.each(["from disk", "from a plugin"])(
  "an error that only the engine finds in the text is told as for an .mjs file: %s",
  async origin => {
    const text = `console.log("no"); globalThis.expression = /(/;`;
    const files = {
      "plugin.mjs": `Bun.plugin({ name: "p", setup(build) {
      build.onLoad({ filter: /broken\\.[cm]js$/ }, () => ({ contents: ${JSON.stringify(text)}, loader: "js" }));
    } });`,
      "main.mjs": `
      const told = [];
      for (const name of ["./broken.cjs", "./broken.mjs"]) {
        const errors = [await import(name).catch(error => error), await import(name).catch(error => error)];
        told.push([...errors.map(error => error.name + ": " + error.message), errors[0] === errors[1]].join());
      }
      console.log(told[0] === told[1], told[0]);`,
      "broken.cjs": origin === "from disk" ? text : "",
      "broken.mjs": origin === "from disk" ? text : "",
    };
    const { stdout, stderr, exitCode } = await run(
      files,
      ...(origin === "from disk" ? [] : ["--preload", "./plugin.mjs"]),
      "main.mjs",
    );
    expect(stdout).toEqual([expect.stringMatching(/^true SyntaxError: Invalid regular expression/)]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  },
);

test.concurrent("a file that has exports when it is imported runs", async () => {
  const files = {
    "file.cjs": counts,
    "main.cjs": `
      require("./file.cjs");
      require("node:fs").writeFileSync(require.resolve("./file.cjs"), "export const value = globalThis.runs + 1;");
      import("./file.cjs").then(({ value }) => console.log(globalThis.runs, value));`,
  };
  expect(await run(files, "main.cjs")).toEqual({ stdout: ["1 2"], stderr: "", exitCode: 0 });
});

test.concurrent("what stands in require.cache without having run answers no import", async () => {
  const files = {
    "file.cjs": counts,
    "main.cjs": `
      const { Module } = require("node:module");
      const name = require.resolve("./file.cjs");
      require.cache[name] = Object.assign(new Module(name), { exports: { stands: "in" }, loaded: true });
      console.log(require("./file.cjs").stands);
      import("./file.cjs").then(() => console.log(globalThis.runs));`,
  };
  expect(await run(files, "main.cjs")).toEqual({ stdout: ["in", "1"], stderr: "", exitCode: 0 });
});

test.concurrent("a Worker runs the file once for itself", async () => {
  const files = {
    "file.cjs": counts,
    "worker.mjs": `${requires} require("./file.cjs"); await import("./file.cjs"); postMessage(globalThis.runs);`,
    "main.mjs": `${requires} require("./file.cjs"); await import("./file.cjs");
      const worker = new Worker(new URL("./worker.mjs", import.meta.url));
      worker.onmessage = ({ data }) => { console.log(globalThis.runs, data); worker.terminate(); };`,
  };
  expect(await run(files, "main.mjs")).toEqual({ stdout: ["1 1"], stderr: "", exitCode: 0 });
});

test.concurrent.each(["sync", "async"])("what an %s onLoad gives for the file runs once", async kind => {
  const contents = `{ contents: ${JSON.stringify(counts + ` console.log("plugin");`)}, loader: "js" }`;
  const files = {
    "file.cjs": `console.log("disk");`,
    "plugin.mjs": `Bun.plugin({ name: "p", setup(build) {
      build.onLoad({ filter: /file\\.cjs$/ }, ${kind === "async" ? `async () => { await 1; return ${contents}; }` : `() => (${contents})`});
    } });`,
    "main.mjs": `${requires}
      ${kind === "async" ? `await import("./file.cjs"); require("./file.cjs");` : `require("./file.cjs"); await import("./file.cjs");`}
      console.log(globalThis.runs);`,
  };
  expect(await run(files, "--preload", "./plugin.mjs", "main.mjs")).toEqual({
    stdout: ["plugin", "1"],
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent.each([[[]], [["--isolate"]]])(
  "each test file runs the file once, also behind mock.module(): bun test %j",
  async flags => {
    const loads = (name: string) => `${requires}
    import { expect, mock, test } from "bun:test";
    test("${name}", async () => {
      const before = globalThis.runs ?? 0;
      require("./file.cjs");
      await import("./file.cjs");
      expect((globalThis.runs ?? 0) - before).toBe(${flags.length ? 1 : `"${name}" === "a" ? 1 : 0`});
      mock.module("./other.cjs", () => ({ mocked: true }));
      expect(require("./other.cjs").mocked).toBe(true);
      expect((await import("./other.cjs")).mocked).toBe(true);
      expect(globalThis.others).toBe(undefined);
    });`;
    const files = {
      "file.cjs": counts,
      "other.cjs": `globalThis.others = 1;`,
      "a.test.mjs": loads("a"),
      "b.test.mjs": loads("b"),
    };
    const { stderr, exitCode } = await run(files, "test", ...flags, "./a.test.mjs", "./b.test.mjs");
    expect(stderr).toContain(" 2 pass");
    expect(exitCode).toBe(0);
  },
);

test.concurrent.each(["--hot", "--watch"])("the file runs once for each reload: bun %s", async flag => {
  const main = (time: number) =>
    `globalThis.runs = 0; require("./file.cjs"); import("./file.cjs").then(() => console.log("time ${time} runs", globalThis.runs)); setInterval(() => {}, 1000);`;
  using dir = tempDir("commonjs-file-runs-once", { "file.cjs": counts, "main.cjs": main(1) });
  await using proc = Bun.spawn({
    cmd: [bunExe(), flag, "--no-clear-screen", "main.cjs"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });
  // One write can be answered with two reloads.
  const runsByTime = new Map<string, Set<string>>();
  let text = "";
  for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
    text += chunk;
    const complete = text.split("\n");
    text = complete.pop()!;
    for (const line of complete.filter(Boolean)) {
      const [, time, runs] = /^time (\d) runs (\d+)$/.exec(line)!;
      if (runsByTime.has(time)) runsByTime.get(time)!.add(runs);
      else {
        runsByTime.set(time, new Set([runs]));
        if (runsByTime.size < 3) await Bun.write(join(String(dir), "main.cjs"), main(runsByTime.size + 1));
      }
    }
    if (runsByTime.size >= 3) break;
  }
  proc.kill();
  expect(Object.fromEntries(Array.from(runsByTime, ([time, runs]) => [time, Array.from(runs)]))).toEqual({
    1: ["1"],
    2: ["1"],
    3: ["1"],
  });
});
