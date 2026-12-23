// The table hangs some features on an operand: an option of Bun.serve, the scheme of an address. Such a feature is kept where a call may meet the condition, and wherever nobody knows the operands.
// It hangs code of the library on an operand too: the JavaScript of the channel on the `ipc` option of Bun.spawn.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir, tempDirWithBunTypes } from "harness";
import { join } from "node:path";
import { removedAtTheEnd, run } from "./harness/run";
import { describe, test } from "./supported";

// What the program uses. A Bun that can trim also keeps what those features need.
async function kept(text: string) {
  using dir = tempDirWithBunTypes("aot-trim-report-features-by-operand", { "main.ts": text });
  const { stderr } = await run([bunExe(), "check", "--aot", "--no-pretty", "--explain=trim", "main.ts"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  return stderr
    .split("\n")
    .flatMap(line => /^aot: trim: kept (?<feature>.+?)(?: \([a-z0-9-]+\))?: used\b/.exec(line)?.groups?.feature ?? []);
}

const interpreter = "eval, new Function and the JavaScript interpreter";
const temporal = "Temporal and Date.prototype.toTemporalInstant";
const bundler = "Bun.build, HTML imports and the development server";
const nodeServers = "node:http and node:https servers";
const laterProtocols = "HTTP/2 and HTTP/3 in Bun.serve";
const client = "the HTTP client behind fetch, S3 and WebSocket";
const s3 = ["S3 response parsing", "Bun.s3, Bun.S3Client and s3: URLs"];
const information = "the development server's /bun:info route";
const byOptionsOfServer = [interpreter, temporal, bundler, nodeServers, laterProtocols, "TLS", client, information];
const handler = `fetch() { return new Response("a"); }`;

describe.concurrent("the options of Bun.serve", () => {
  test("a server that names none of them keeps none of their features", async () => {
    const features = await kept(`Bun.serve({ port: 3000, ${handler} });`);
    expect(features).toContain("Bun.serve");
    expect(features.filter(feature => byOptionsOfServer.includes(feature))).toEqual([]);
  });
  test("a server that names `tls` keeps TLS", async () => {
    expect(await kept(`Bun.serve({ port: 3000, tls: { key: "a", cert: "b" }, ${handler} });`)).toContain("TLS");
  });
  test.each([
    ["options that nobody knows", `Bun.serve(JSON.parse(process.argv[2]!));`],
    [
      "an option that is laid later",
      `const options: Record<string, unknown> = { port: 3000, ${handler} }; options.tls = { key: "a", cert: "b" }; Bun.serve(options as never);`,
    ],
    [
      "a default export that is no literal, which the host starts",
      `const options: Record<string, unknown> = { port: 3000, ${handler} }; options.tls = { key: "a", cert: "b" }; export default options;`,
    ],
  ])("%s: every feature stays", async (_, text) => {
    expect(await kept(text)).toEqual(expect.arrayContaining([bundler, nodeServers, laterProtocols, "TLS"]));
  });
  test("a literal exported by default, which the host starts, keeps what its options name", async () => {
    const features = await kept(`export default { port: 3000, tls: { key: "a", cert: "b" }, ${handler} };`);
    expect(features).toContain("TLS");
    expect(features.filter(feature => [bundler, nodeServers, laterProtocols, information].includes(feature))).toEqual(
      [],
    );
  });
  // The link leaves a call that require() finds to code it does not see, and reads no option of it.
  test.each([
    ["require()", `require("bun").serve`],
    ["module.require()", `module.require("bun").serve`],
    ["import.meta.require()", `import.meta.require("bun").serve`],
    ["createRequire()", `import { createRequire } from "node:module"; createRequire(import.meta.url)("bun").serve`],
    ["a pattern takes off what require() answers", `const { serve } = require("bun"); serve`],
    ["require() finds, called through call()", `require("bun").serve.call`, "null, "],
  ])("a server that %s: every feature stays", async (_, serve, receiver = "") => {
    expect(await kept(`${serve}(${receiver}{ port: 3000, ${handler} });`)).toEqual(
      expect.arrayContaining([bundler, nodeServers, laterProtocols, "TLS", information]),
    );
  });
  // The link follows these to Bun.serve and reads the options.
  test.each([
    ["a pattern takes off Bun", `const { serve } = Bun; serve`],
    [
      "a pattern takes off globalThis.Bun, as a bundle of Bun spells an import",
      `var { serve } = globalThis.Bun; serve`,
    ],
    ["an optional call finds", `Bun.serve?.`],
    ["a pattern takes off import()", `const { serve } = await import("bun"); serve`],
  ])("a server that %s keeps what its options name", async (_, serve) => {
    const plain = await kept(`${serve}({ port: 3000, ${handler} });`);
    expect(plain).toContain("Bun.serve");
    expect(plain.filter(feature => byOptionsOfServer.includes(feature))).toEqual([]);
    const secure = await kept(`${serve}({ port: 3000, tls: { key: "a", cert: "b" }, development: true, ${handler} });`);
    expect(secure).toEqual(expect.arrayContaining(["TLS", information]));
    expect(secure.filter(feature => [bundler, nodeServers, laterProtocols].includes(feature))).toEqual([]);
  });
});

// ServerConfig::from_js reads `development` with ToBoolean, unless it is an object. Only a server in development has the route.
describe.concurrent("the `development` option of Bun.serve", () => {
  test.each([
    ["false", `Bun.serve({ port: 3000, development: false, ${handler} });`],
    ["null", `Bun.serve({ port: 3000, development: null as never, ${handler} });`],
    ["undefined", `Bun.serve({ port: 3000, development: undefined, ${handler} });`],
    ["0", `Bun.serve({ port: 3000, development: 0 as never, ${handler} });`],
    ["NaN", `Bun.serve({ port: 3000, development: NaN as never, ${handler} });`],
    ["an empty string", `Bun.serve({ port: 3000, development: "" as never, ${handler} });`],
    ["false, in a literal of data alone", `Bun.serve({ port: 3000, development: false } as never);`],
    ["0, in a literal of data alone", `Bun.serve({ port: 3000, development: 0 } as never);`],
    ["false, in a default export", `export default { port: 3000, development: false, ${handler} };`],
    [
      "false, in a server that the module bun starts",
      `import { serve } from "bun"; serve({ port: 3000, development: false, ${handler} });`,
    ],
    [
      "nothing, in a server of node:http",
      `import { createServer } from "node:http"; createServer(() => {}).listen(3000);`,
    ],
  ])("a literal that writes %s keeps nothing of /bun:info", async (_, text) => {
    const features = await kept(text);
    expect(features).toContain("Bun.serve");
    expect(features).not.toContain(information);
  });
  test.each([
    ["true", `Bun.serve({ port: 3000, development: true, ${handler} });`],
    ["1", `Bun.serve({ port: 3000, development: 1 as never, ${handler} });`],
    ["a string", `Bun.serve({ port: 3000, development: "no" as never, ${handler} });`],
    ["true, in a literal of data alone", `Bun.serve({ port: 3000, development: true } as never);`],
    ["an object", `Bun.serve({ port: 3000, development: { hmr: false }, ${handler} });`],
    ["what the run decides", `Bun.serve({ port: 3000, development: process.argv.length > 2, ${handler} });`],
    [
      "true, in an object that is spread",
      `const shared = { development: true }; Bun.serve({ ...shared, port: 3000, ${handler} });`,
    ],
    ["true, in a default export", `export default { port: 3000, development: true, ${handler} };`],
    [
      "false, in options that are written on later",
      `const options: Record<string, unknown> = { port: 3000, development: false, ${handler} }; options.development = true; Bun.serve(options as never);`,
    ],
  ])("a literal that writes %s keeps /bun:info", async (_, text) => {
    expect(await kept(text)).toContain(information);
  });
});

describe.concurrent("the scheme of an address", () => {
  test("fetch of a written address of another scheme keeps nothing of S3", async () => {
    const features = await kept(`console.log((await fetch("https://made.up/")).ok);`);
    expect(features).toContain(client);
    expect(features.filter(feature => s3.includes(feature))).toEqual([]);
  });
  // The parser of addresses drops blanks in front, and tabs and line breaks everywhere.
  test.each([
    `"s3://made-up/key"`,
    `"S3://made-up/key"`,
    `" s3://made-up/key"`,
    `"\\ts3://made-up/key"`,
    `"s\\n3://made-up/key"`,
    `process.argv[2]!`,
  ])("fetch(%s) keeps S3", async address => {
    expect(await kept(`console.log((await fetch(${address})).ok);`)).toEqual(expect.arrayContaining(s3));
  });
  test("Bun.file of a written path keeps neither S3 nor the HTTP client", async () => {
    const features = await kept(`console.log(await Bun.file("a.txt").text());`);
    expect(features).toContain("Bun.file and Bun.write");
    expect(features.filter(feature => feature === client || s3.includes(feature))).toEqual([]);
  });
  test("Bun.file that require() finds keeps both, whatever the path", async () => {
    expect(await kept(`console.log(await require("bun").file("a.txt").text());`)).toEqual(
      expect.arrayContaining([client, ...s3]),
    );
  });
  test("Bun.file that a pattern takes off Bun keeps neither for a written path", async () => {
    const features = await kept(`const { file } = Bun; console.log(await file("a.txt").text());`);
    expect(features).toContain("Bun.file and Bun.write");
    expect(features.filter(feature => feature === client || s3.includes(feature))).toEqual([]);
  });
  test("Bun.file of an address of S3 keeps both", async () => {
    expect(await kept(`console.log(await Bun.file("s3://made-up/key").text());`)).toEqual(
      expect.arrayContaining([client, ...s3]),
    );
  });
});

// The link leaves a call that require() finds to code it does not see, and reads no option of it: the call may be one with `ipc`.
describe.concurrent("the `ipc` option of Bun.spawn", () => {
  test.each([
    ["Bun.spawn", "", "Bun.spawn"],
    ["what require() finds", "", `require("bun").spawn`],
    ["what a pattern takes off what require() answers", `const { spawn } = require("bun");`, "spawn"],
  ])("a compiled parent that calls %s with `ipc` has the channel", async (_, declares, spawn) => {
    using dir = tempDir("aot-trim-report-features-by-operand-channel", {
      "parent.js": `
${declares}
const child = ${spawn}({
  cmd: [process.argv[2], process.argv[3]],
  stdio: ["ignore", "inherit", "inherit"],
  ipc(message) {
    console.log("parent got", message.text);
    child.kill();
  },
});
child.send({ text: "hello" });
await child.exited;
`,
      "child.js": `process.on("message", message => process.send({ text: message.text + " and back" }));`,
    });
    const executable = join(String(dir), isWindows ? "parent.exe" : "parent");
    await using _removed = removedAtTheEnd(executable);
    const built = await run(
      [bunExe(), "build", "--compile", "--aot", "parent.js", "--outfile", executable],
      String(dir),
    );
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({
      stderr: expect.not.stringMatching(/^error\b/m),
      exitCode: 0,
    });
    const { stdout, stderr, exitCode } = await run([executable, bunExe(), join(String(dir), "child.js")], String(dir));
    expect({ stdout, error: stderr.split("\n").find(line => /error/i.test(line)) ?? "", exitCode }).toEqual({
      stdout: "parent got hello and back\n",
      error: "",
      exitCode: 0,
    });
  });
});
