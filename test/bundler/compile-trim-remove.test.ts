import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isArm64, isLinux, isMacOS, isWindows, tls } from "harness";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { unsupported } from "../aot/harness/compiler";
import { run } from "../aot/harness/run";
import { inFolderOfItsOwn, inTurn } from "../aot/harness/shared-builds";
import { copyWithoutDebugInformation } from "../aot/harness/without-debug-information";
import { readRemovedFeatures } from "../aot/trimmed-against-whole/removed-features";
import {
  atLeastOnLinux,
  bytesThatLeaveWith,
  canTrim,
  describeBytesRemovedWith,
  model,
  tempDirForAotBuilds,
  trimFeatureNamed,
} from "./compile-trim-features";

// `compile.trim.remove` takes a feature out of an executable whose program uses it. The names stay: an import works, `typeof` answers as
// before. A call throws an error with the code ERR_FEATURE_REMOVED that says how the executable was built.

const getpid = isWindows ? "GetCurrentProcessId" : "getpid";
const told = `(error: any) => console.log(error.code, String(error.message).includes("compile.trim.remove"))`;
const removedOrTried = (call: string) =>
  `try { ${call}; console.log("tried"); } catch (error: any) { console.log(error.code === "ERR_FEATURE_REMOVED" ? "removed" : "tried"); }`;
const keyAndCert = `{ key: process.env.KEY!, cert: process.env.CERT! }`;

type Part = { remove: string; text: string; whole: string; cut: string };

// One program. `whole` is what the part prints where the feature is kept, `cut` where it is removed.
const parts: Part[] = [
  {
    remove: "ffi",
    text: `console.log("started");
const { dlopen, suffix } = await import("bun:ffi");
console.log(typeof dlopen, typeof suffix);
try { console.log(typeof dlopen(process.env.LIBC!, { ${getpid}: { returns: "int" } }).symbols.${getpid}()); } catch (error) { (${told})(error); }`,
    whole: "started\nfunction string\nnumber\n",
    cut: "started\nfunction string\nERR_FEATURE_REMOVED true\n",
  },
  {
    remove: "native-addons",
    text: `console.log(typeof process.dlopen);
try { process.dlopen({ exports: {} }, "./none.node"); } catch (error: any) { console.log(error.code === "ERR_FEATURE_REMOVED" ? "removed" : "tried", String(error.message).includes("compile.trim.remove")); }`,
    whole: "function\ntried false\n",
    cut: "function\nremoved true\n",
  },
  {
    remove: "sqlite",
    text: `import { Database } from "bun:sqlite";
console.log(typeof Database);
try { console.log(JSON.stringify(new Database(":memory:").query("select 1 as a").get())); } catch (error) { (${told})(error); }`,
    whole: 'function\n{"a":1}\n',
    cut: "function\nERR_FEATURE_REMOVED true\n",
  },
  {
    remove: "image",
    text: `console.log(typeof Bun.Image);
try { console.log(typeof new Bun.Image(new Uint8Array(8))); } catch (error) { (${told})(error); }`,
    whole: "function\nobject\n",
    cut: "function\nERR_FEATURE_REMOVED true\n",
  },
  {
    remove: "brotli",
    text: `import zlib from "node:zlib";
console.log(zlib.gunzipSync(zlib.gzipSync("abc")).toString(), zlib.zstdDecompressSync(zlib.zstdCompressSync("abc")).toString(), typeof zlib.brotliCompressSync, typeof zlib.createBrotliDecompress);
for (const use of [() => zlib.brotliDecompressSync(zlib.brotliCompressSync("abc")).toString(), () => zlib.brotliDecompressSync(Buffer.from("CwGAYWJjAw==", "base64")).toString(), () => typeof zlib.createBrotliCompress()]) {
  try { console.log(use()); } catch (error) { (${told})(error); }
}
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/br") return new Response(Buffer.from("CwGAYWJjAw==", "base64"), { headers: { "content-encoding": "br" } });
    if (pathname === "/gzip") return new Response(zlib.gzipSync("zipped"), { headers: { "content-encoding": "gzip" } });
    return new Response(request.headers.get("accept-encoding"));
  },
});
console.log(await (await fetch(server.url)).text());
console.log(await (await fetch(new URL("/gzip", server.url))).text());
try { console.log(await (await fetch(new URL("/br", server.url))).text()); } catch (error: any) { console.log("rejected", error.code ?? error.name); }
for (const make of [() => new CompressionStream("brotli" as any), () => new DecompressionStream("brotli" as any), () => new CompressionStream("gzip")]) {
  try { console.log(make().constructor.name); } catch (error) { (${told})(error); }
}
server.stop(true);`,
    whole:
      "abc abc function function\nabc\nabc\nobject\n" +
      "gzip, deflate, br, zstd\nzipped\nabc\nCompressionStream\nDecompressionStream\nCompressionStream\n",
    cut:
      "abc abc function function\nERR_FEATURE_REMOVED true\nERR_FEATURE_REMOVED true\nERR_FEATURE_REMOVED true\n" +
      "gzip, deflate, zstd\nzipped\nrejected BrotliFailedToLoad\nERR_FEATURE_REMOVED true\nERR_FEATURE_REMOVED true\nCompressionStream\n",
  },
  {
    remove: "terminal",
    text: `try {
  const child = Bun.spawn([process.env.BUN!, "--version"], { terminal: { data() {} } });
  console.log(await child.exited);
  child.terminal!.close();
} catch (error) { (${told})(error); }
console.log(await Bun.spawn([process.env.BUN!, "--version"], { terminal: undefined }).exited);`,
    whole: "0\n0\n",
    cut: "ERR_FEATURE_REMOVED true\n0\n",
  },
  {
    remove: "http3",
    text: `{
  const options = { hostname: "127.0.0.1", port: 0, tls: ${keyAndCert}, fetch: (request: Request) => new Response(request.headers.get("x-sent"), { headers: { "alt-svc": 'h3=":1"' } }) };
  const servers = [Bun.serve({ ...options, http2: true })];
  try { servers.push(Bun.serve({ ...options, http3: true })); console.log("listens"); } catch (error) { (${told})(error); }
  servers[0].reload({ ...options, http3: true });
  for (const protocol of ["http1.1", "http2", "http3"] as const) {
    const { url } = protocol === "http3" ? servers.at(-1)! : servers[0];
    try { console.log(await (await fetch(url, { protocol, headers: { "x-sent": protocol }, tls: { rejectUnauthorized: false } })).text()); } catch (error: any) { console.log(error.code); }
  }
  for (const each of servers) await each.stop(true);
}`,
    whole: "listens\nhttp1.1\nhttp2\nhttp3\n",
    cut: "ERR_FEATURE_REMOVED true\nhttp1.1\nhttp2\nHTTP3Unsupported\n",
  },
  {
    remove: "bundled-root-certs",
    text: `import { getCACertificates, rootCertificates } from "node:tls";
console.log(rootCertificates.length > 0, getCACertificates("bundled").length > 0);
{
  using secure = Bun.serve({ hostname: "127.0.0.1", port: 0, tls: ${keyAndCert}, fetch: () => new Response("trusted") });
  for (const ca of [process.env.CERT, undefined]) console.log(await fetch(secure.url, { tls: { ca } }).then(response => response.text(), error => error.code));
}`,
    whole: "true true\ntrusted\nDEPTH_ZERO_SELF_SIGNED_CERT\n",
    cut: "false false\ntrusted\nDEPTH_ZERO_SELF_SIGNED_CERT\n",
  },
  {
    remove: "serialize",
    text: `import { deserialize, serialize } from "bun:jsc";
import v8 from "node:v8";
for (const use of [() => deserialize(serialize(1)), () => v8.deserialize(v8.serialize(2)), () => structuredClone(3)]) {
  try { console.log(use()); } catch (error) { (${told})(error); }
}
for (const serialization of ["advanced", "json"] as const) {
  const echoed = Promise.withResolvers<unknown>();
  await using child = Bun.spawn([process.env.BUN!, "-e", "process.on('message', message => process.send(message))"], { ipc: echoed.resolve, serialization });
  try { child.send(serialization); console.log(await echoed.promise); } catch (error) { (${told})(error); }
}`,
    whole: "1\n2\n3\nadvanced\njson\n",
    cut: "ERR_FEATURE_REMOVED true\nERR_FEATURE_REMOVED true\n3\nERR_FEATURE_REMOVED true\njson\n",
  },
  {
    remove: "s3",
    text: `console.log(typeof Bun.s3, Bun.s3 instanceof Bun.S3Client, Bun.inspect({ a: new Blob(["a"]) }).includes("Blob"));
for (const use of [() => Bun.s3.file("a"), () => new Bun.S3Client(), () => Bun.file("s3://a/b")]) {
  try { console.log(typeof use()); } catch (error) { (${told})(error); }
}
const ownFile = "written-" + process.pid + ".txt";
await Bun.write(ownFile, new Response(new Blob(["written"]).stream()));
console.log(await new Response(Bun.file(ownFile)).text());`,
    whole: "object true true\n" + "object\n".repeat(3) + "written\n",
    cut: "object true true\n" + "ERR_FEATURE_REMOVED true\n".repeat(3) + "written\n",
  },
  {
    remove: "alloc-unsafe",
    text: `for (const use of [() => Bun.allocUnsafe(4), () => Buffer.allocUnsafe(4)]) {
  try { console.log(use().length); } catch (error) { (${told})(error); }
}`,
    whole: "4\n4\n",
    cut: "ERR_FEATURE_REMOVED true\n4\n",
  },
  {
    remove: "web-crypto",
    text: `import { createHash, createSecretKey, subtle } from "node:crypto";
console.log(typeof subtle, subtle === crypto.subtle, typeof SubtleCrypto, typeof CryptoKey, createHash("md5").digest().length);
Bun.gc(true);
for (const use of [() => subtle.digest("SHA-1", new Uint8Array()), () => (SubtleCrypto as any).supports("digest", "SHA-1"), () => createSecretKey("a", "utf8").toCryptoKey("HKDF", false, ["deriveBits"])]) {
  try { console.log(typeof (await use())); } catch (error) { (${told})(error); }
}`,
    whole: "object true function function 16\nobject\nboolean\nobject\n",
    cut: "object true function function 16\n" + "ERR_FEATURE_REMOVED true\n".repeat(3),
  },
  { remove: "mmap", text: removedOrTried(`Bun.mmap("./none")`), whole: "tried\n", cut: "removed\n" },
  { remove: "execve", text: removedOrTried(`(process as any).execve(1)`), whole: "tried\n", cut: "removed\n" },
  {
    remove: "open-in-editor",
    text: removedOrTried(`(Bun as any).openInEditor()`),
    whole: "tried\n",
    cut: "removed\n",
  },
];

// The same, for what only an executable without `aot` has.
const partsWithoutAot: Part[] = [
  {
    remove: "macros",
    text: `const transpiler = new Bun.Transpiler({ loader: "ts", target: "bun" });
console.log(transpiler.transformSync("const one: number = 1;").trim());
try { console.log(transpiler.transformSync('import { two } from "./macro.ts" with { type: "macro" }; console.log(two());').trim()); } catch (error: any) { console.log(error.message); }
try { console.log((await import(process.cwd() + "/calls-macro.ts")).default); } catch (error: any) { console.log(error.message); }
${removedOrTried(`(Bun as any).registerMacro()`)}`,
    whole: "const one = 1;\nconsole.log(2);\n2\ntried\n",
    cut: "const one = 1;\n" + "Macros cannot be used in this executable: --trim removed them\n".repeat(2) + "removed\n",
  },
  {
    remove: "s3",
    text: `{
  const worker = new Worker(URL.createObjectURL(new Blob(["postMessage(typeof Bun.s3)"])));
  console.log(await new Promise(resolve => (worker.onmessage = event => resolve(event.data))));
  await new Promise(resolve => { worker.addEventListener("close", resolve); worker.terminate(); });
}`,
    whole: "object\n",
    cut: "object\n",
  },
  {
    remove: "bundler",
    text: `{
  const routes = { "/static": new Response("static"), "/files/*": { dir: process.cwd() } };
  using server = Bun.serve({ hostname: "127.0.0.1", port: 0, development: true, routes, fetch: () => new Response("fallback") } as any);
  const ask = async (path: string, host?: string) => {
    const response = await fetch(new URL(path, server.url), { headers: host ? { host } : {} });
    return response.status + " " + (await response.text()).slice(0, 8);
  };
  console.log(await ask("/static"), await ask("/files/macro.ts"), await ask("/other"));
  console.log((await ask("/bun:info")).slice(0, 5), await ask("/bun:info", "example.com:80"));
  server.reload({ routes: { ...routes, "/pages/*": { dir: process.cwd(), style: "nextjs-pages" } }, fetch: () => new Response("reloaded") } as any);
  console.log(await ask("/pages/a"), require("bun:jsc").estimateShallowMemoryUsageOf(server) > 0);
  try { console.log(typeof (await import(process.cwd() + "/page.html")).default); } catch (error: any) { console.log(error.code); }
}`,
    whole: "200 static 200 export c 200 fallback\n200 { 200 fallback\n200 reloaded true\nobject\n",
    cut: "200 static 200 export c 200 fallback\n200 { 200 fallback\n200 reloaded true\nERR_FEATURE_REMOVED\n",
  },
  {
    remove: "shadow-realm",
    text: `console.log(typeof (globalThis as any).ShadowRealm);`,
    whole: "function\n",
    cut: "undefined\n",
  },
  {
    // node:inspector turns on the profiler that the code coverage of `bun test` reads.
    remove: "test",
    text: `import { Session } from "node:inspector/promises";
const session = new Session();
session.connect();
await session.post("Profiler.enable");
await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
await import(process.cwd() + "/macro.ts");
console.log((await session.post("Profiler.takePreciseCoverage")).result.some(script => script.url.endsWith("macro.ts")));
session.disconnect();
${removedOrTried(`require("bun:jsc").codeCoverageForFile("./none")`)}`,
    whole: "true\ntried\n",
    cut: "true\nremoved\n",
  },
];

const modulesWithNativeBindings: [specifier: string, remove: string, call: string][] = [
  ["bun:sqlite", "sqlite", `new imported.Database(":memory:")`],
  ["node:vm", "node-vm", `imported.runInNewContext("1")`],
  ["node:crypto", "node-crypto", `imported.createHash("sha256")`],
  ["node:crypto", "node-crypto", `imported.KeyObject.from(null!)`],
  ["node:crypto", "node-crypto", `new imported.X509Certificate("")`],
  ["node:worker_threads", "worker", `new imported.Worker("./none.js")`],
  ["node:dns", "dns", `new imported.Resolver()`],
  ["node:dns", "dns", `imported.lookup("localhost", () => {})`],
  ["node:dgram", "udp", ""],
  ["node:net", "sockets", `imported.connect(1)`],
  ["node:tls", "sockets", `imported.connect(1)`],
  ["node:test", "test", ""],
];

// What leaves the file with each at the least, in KB: the native library behind it, not only the functions that JavaScript calls.
const smallest: Record<string, number> = {
  "ffi": 256,
  "native-addons": 128,
  // On macOS Bun loads the system's SQLite, so only what calls it leaves.
  "sqlite": isMacOS ? 256 : 1024,
  "image": 512,
  "brotli": 256,
};

// What leaves a program that uses a neighbor of the feature, in KB at the least.
const leavesItsNeighbor: [name: string, entry: string, kept: object, cut: object, least: number][] = [
  ["shell", "spawns.ts", { allow: ["shell"] }, {}, 256],
  ["http3", "fetches.ts", {}, { remove: ["http3"] }, 256],
  ["bundled-root-certs", "fetches.ts", {}, { remove: ["bundled-root-certs"] }, 96],
];
// Only whole pages leave the file. They have 64 KB there, and the one at each end of what is removed may stay.
const lostToPages = isLinux && isArm64 ? 128 : 0;

const tlsClients: Record<string, string> = {
  "fetch": `await fetch(address);`,
  "WebSocket": `new WebSocket(address);`,
  "Bun.connect": `await Bun.connect({ hostname: address, port: 1, tls: true, socket: { data() {} } });`,
  "Bun.SQL": `await new Bun.SQL(address).connect();`,
  "Bun.RedisClient": `await new Bun.RedisClient(address).connect();`,
  "Bun.S3Client": `await new Bun.S3Client({ endpoint: address }).exists("a");`,
  "node:tls": `(await import("node:tls")).connect(1, address);`,
};

const libc = isWindows ? "kernel32.dll" : isLinux ? "libc.so.6" : "/usr/lib/libSystem.B.dylib";
const fileOf = (executable: string) => (isWindows ? executable + ".exe" : executable);

// What the link of this Bun wrote down about the features with `name` in their names: how large their groups are, and what of them other code keeps.
function readLinkReview(name: string): string {
  const folder = bunExe() + ".trim";
  if (!existsSync(folder)) return "";
  const isNamed = (text: string) => text.toLowerCase().includes(name.replaceAll("-", ""));
  const read = (file: string) => readFileSync(join(folder, file), "utf8");
  const kept = read("retained-by.txt")
    .split("\n\n")
    .filter(block => isNamed(block.slice(0, block.indexOf(":"))))
    .flatMap(block => block.split("\n").slice(0, 24));
  return [...read("groups.txt").split("\n").filter(isNamed), ...kept].map(line => line.slice(0, 240)).join("\n");
}

(canTrim && !unsupported ? describe.concurrent : describe.skip)("compile.trim.remove", () => {
  const dir = tempDirForAotBuilds("compile-trim-remove", {
    "build.mjs": `const [entry, outfile, trim, aot, executablePath] = process.argv.slice(2);
try {
  const result = await Bun.build({
    entrypoints: [entry],
    compile: { outfile, aot: aot === "aot", trim: JSON.parse(trim), ...(executablePath && { executablePath }) },
  });
  for (const { message } of result.logs) console.error(message.split(": ", 2).join(": "));
  console.log(result.success ? "built" : "failed");
} catch (error) {
  console.log(String(error.message));
}`,
    "hello.ts": `console.log("hello world");`,
    "uses-them.ts": parts.map(({ text }) => text).join("\n"),
    "uses-them-without-aot.ts": partsWithoutAot.map(({ text }) => text).join("\n"),
    "macro.ts": `export const two = () => 2;`,
    "calls-macro.ts": `import { two } from "./macro.ts" with { type: "macro" };\nexport default two();`,
    "page.html": `<!doctype html>`,
    "serves-bun-info.ts": `using server = Bun.serve({ hostname: "127.0.0.1", port: 0, development: true, fetch: () => new Response("fallback") });
console.log((await (await fetch(new URL("/bun:info", server.url))).text()).slice(0, 8));`,
    "serves-http2.ts": `const server = Bun.serve({ hostname: "127.0.0.1", port: 0, tls: ${keyAndCert}, http2: true, fetch: request => new Response(request.headers.get("x-sent")) });
console.log(server.port);`,
    "holds-instances.ts": `const held = [Bun.s3, Bun.redis, Bun.stdout, Bun.file("none"), new Blob(["a"]), new Request("http://localhost/"), new Response("a"), new Bun.Glob("*"), setTimeout(() => {}, 0), Bun.serve({ port: 0, fetch: () => new Response() }).unref()];
Bun.gc(true);
const { nodeClassNames } = Bun.generateHeapSnapshot();
console.log(["Blob", "Request", "Response", "Glob", "Timeout"].filter(name => !nodeClassNames.includes(name)).join(), Bun.generateHeapSnapshot("v8").length > 0, held.filter(Boolean).length);`,
    // Not among the parts: to read the class counts as loading code by name, which keeps much of what the others do without.
    "makes-a-graph.ts": `console.log(typeof Bun.ModuleGraph, Bun.ModuleGraph.current);
try { using graph = new Bun.ModuleGraph(); console.log(graph.run(() => "made")); } catch (error: any) { console.log(error.code); }`,
    "spawns.ts": `console.log(Bun.spawnSync([process.argv[2]!]).exitCode);`,
    "fetches.ts": `const response = await fetch(process.argv[2]!, { protocol: "http3", tls: { rejectUnauthorized: false } });
console.log(await response.text());`,
    ...Object.fromEntries(
      Object.values(tlsClients).map((text, index) => [
        `client-${index}.ts`,
        `const address = process.argv[2]!;\n${text}\nexport {};`,
      ]),
    ),
    "imports-modules.ts": modulesWithNativeBindings
      .map(
        ([specifier, , call], index) => `import * as imported${index} from ${JSON.stringify(specifier)};
console.log(typeof imported${index});
try { ${call.replace("imported", "imported" + index) || "throw { code: 'ERR_FEATURE_REMOVED', message: 'compile.trim.remove' }"}; console.log("returned"); } catch (error) { (${told})(error); }`,
      )
      .join("\n"),
  });
  afterAll(() => dir[Symbol.dispose]());
  const folder = String(dir);

  type Built = { executable: string; stdout: string; stderr: string; exitCode: number };
  type How = "aot" | "plain";
  const buildTo = (executable: string, entry: string, trim: object, how: How): Promise<Built> => {
    const carrier = copyWithoutDebugInformation ? [copyWithoutDebugInformation] : [];
    return inTurn(async () => ({
      executable,
      ...(await run([bunExe(), "build.mjs", `./${entry}`, executable, JSON.stringify(trim), how, ...carrier], folder)),
    }));
  };
  const builds = new Map<string, Promise<Built>>();
  /** What several cases ask for stays until the last one ends. */
  const build = (entry: string, trim: object, how: How = "aot") =>
    builds.getOrInsertComputed(JSON.stringify([entry, trim, how]), () =>
      buildTo(join(folder, `built-${builds.size}`), entry, trim, how),
    );
  /** What one case asks for goes with it. Such cases run one after the other: the disk of a machine may have room for few executables. */
  const withBuild = (entry: string, trim: object, how: How, work: (built: Built) => Promise<void>) =>
    inFolderOfItsOwn("compile-trim-remove", async own => work(await buildTo(join(own, "built"), entry, trim, how)));
  const env = { ...bunEnv, LIBC: libc, BUN: bunExe(), KEY: tls.key, CERT: tls.cert };
  const sizeOf = ({ executable }: { executable: string }) => statSync(fileOf(executable)).size;
  const isRemovedFrom = ({ executable }: { executable: string }, feature: string) =>
    readRemovedFeatures(fileOf(executable))!.includes(model.features.find(({ name }) => name === feature)!.index);

  describe.each([
    ["aot", "uses-them.ts", parts],
    ["plain", "uses-them-without-aot.ts", partsWithoutAot],
  ] as const)("%s", (how, entry, parts) => {
    test.serial.each([
      ["is kept", {}, "whole"],
      ["is removed", { remove: parts.map(({ remove }) => remove) }, "cut"],
    ] as const)("where each %s: the names stay, and a call says whether the feature is there", (_, trim, which) =>
      withBuild(entry, trim, how, async built => {
        expect(built).toMatchObject({ stdout: "built\n", exitCode: 0 });
        expect(await run([built.executable], folder, env)).toMatchObject({
          stdout: parts.map(part => part[which]).join(""),
          exitCode: 0,
        });
      }),
    );
  });

  test.serial.each(Object.keys(smallest))("the executable is smaller without %s", name =>
    withBuild("hello.ts", { allow: [name], log: true }, "aot", async kept => {
      const withoutIt = await build("hello.ts", { log: true });
      expect([kept, withoutIt]).toMatchObject([
        { stdout: "built\n", exitCode: 0 },
        { stdout: "built\n", exitCode: 0 },
      ]);
      const saved = statSync(fileOf(kept.executable)).size - statSync(fileOf(withoutIt.executable)).size;
      if (saved <= smallest[name]! * 1024) {
        const removed = readRemovedFeatures(fileOf(withoutIt.executable)) ?? [];
        const bytes = trimFeatureNamed(name).features.map(feature => describeBytesRemovedWith(feature, removed));
        console.log(
          `with ${name}:\n${kept.stderr}without:\n${withoutIt.stderr}${bytes.join("\n")}\n${readLinkReview(name)}`,
        );
      }
      expect(saved).toBeGreaterThan(smallest[name]! * 1024);
    }),
  );

  test.each(leavesItsNeighbor)("%s leaves %s", async (_, entry, kept, cut, least) => {
    const both = [await build(entry, kept), await build(entry, cut)];
    expect(both).toMatchObject([
      { stdout: "built\n", exitCode: 0 },
      { stdout: "built\n", exitCode: 0 },
    ]);
    expect(sizeOf(both[0]!) - sizeOf(both[1]!)).toBeGreaterThan(atLeastOnLinux((least - lostToPages) * 1024));
  });

  test.each([
    ["s3", 128],
    ["macros", 32],
    ["terminal", 18],
  ])("what only a value of %s leads to leaves with it, whatever else stays", (name, least) => {
    expect(bytesThatLeaveWith(trimFeatureNamed(name).features)).toBeGreaterThan(atLeastOnLinux(least * 1024));
  });

  test("fetch speaks HTTP/3 without the HTTP/3 server and node:quic", async () => {
    const built = await build("fetches.ts", {});
    expect(["Http3", "NodeQuic", "FetchHttp3"].map(feature => isRemovedFrom(built, feature))).toEqual([
      true,
      true,
      false,
    ]);
    using server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      http3: true,
      http1: false,
      fetch: () => new Response("over HTTP/3"),
    });
    expect(await run([built.executable, server.url.href], folder)).toEqual({
      stdout: "over HTTP/3\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.serial.each([
    ["names neither fetch nor HTTP/3", {}, "aot"],
    ["is built without http3", { remove: ["http3"] }, "plain"],
  ] as const)("an HTTP/2 server that %s answers", (_, trim, how) =>
    withBuild("serves-http2.ts", trim, how, async built => {
      expect(isRemovedFrom(built, "Http3")).toBe(true);
      await using server = Bun.spawn({ cmd: [built.executable], env, stdout: "pipe", stderr: "inherit" });
      const { value } = await server.stdout.getReader().read();
      if (!value) throw new Error(`the server exited with code ${await server.exited} before it listened`);
      const response = await fetch(`https://127.0.0.1:${parseInt(new TextDecoder().decode(value))}/`, {
        protocol: "http2",
        headers: { "x-sent": "over HTTP/2" },
        tls: { ca: tls.cert },
      });
      expect(await response.text()).toBe("over HTTP/2");
    }),
  );

  test.serial.each([
    ["aot", {}, "made"],
    ["aot", { remove: ["module-graph"] }, "ERR_FEATURE_REMOVED"],
    ["plain", {}, "made"],
    ["plain", { remove: ["module-graph"] }, "ERR_FEATURE_REMOVED"],
  ] as const)("%s, %j: new Bun.ModuleGraph() answers %s", (how, trim, answer) =>
    withBuild("makes-a-graph.ts", trim, how, async built => {
      expect(built).toMatchObject({ stdout: "built\n", exitCode: 0 });
      expect(await run([built.executable], folder)).toEqual({
        stdout: `function undefined\n${answer}\n`,
        stderr: "",
        exitCode: 0,
      });
    }),
  );

  test.serial("without bun-info the request for /bun:info is the program's to answer", () =>
    withBuild("serves-bun-info.ts", { remove: ["bun-info"] }, "aot", async built => {
      expect(await run([built.executable], folder)).toEqual({ stdout: "fallback\n", stderr: "", exitCode: 0 });
    }),
  );

  test.serial.each(["aot", "plain"] as const)(
    "%s: the GC and heap snapshots visit the objects that a program has, whatever was removed",
    how =>
      withBuild("holds-instances.ts", { remove: ["s3", "redis", "bundler", "http3"] }, how, async built => {
        expect(built).toMatchObject({ stdout: "built\n", exitCode: 0 });
        expect(await run([built.executable], folder)).toEqual({ stdout: " true 10\n", stderr: "", exitCode: 0 });
      }),
  );

  test.serial.each(Object.keys(tlsClients).map((name, index) => [name, index] as const))(
    "%s keeps the bundled root certificates",
    (_, index) =>
      withBuild(`client-${index}.ts`, {}, "aot", async built => {
        expect(built).toMatchObject({ stdout: "built\n", exitCode: 0 });
        expect(isRemovedFrom(built, "BundledRootCerts")).toBe(false);
      }),
  );

  test("the bytes of the certificates are gone without bundled-root-certs", async () => {
    const certificates = readFileSync(join(import.meta.dir, "../../packages/bun-usockets/root_certs.der"));
    const pieces = [1024, certificates.length >> 1, certificates.length - 256].map(at =>
      certificates.subarray(at, at + 256),
    );
    const found = async (trim: object) => {
      const file = readFileSync(fileOf((await build("fetches.ts", trim)).executable));
      return pieces.map(piece => file.includes(piece));
    };
    expect(await found({})).toEqual([true, true, true]);
    expect(await found({ remove: ["bundled-root-certs"] })).toEqual([false, false, false]);
  });

  test("--use-bundled-ca is refused where the certificates were asked to go, and changes nothing without TLS", async () => {
    const startedWith = { ...bunEnv, BUN_OPTIONS: "--use-bundled-ca" };
    const withoutTls = await build("hello.ts", { log: true });
    expect(isRemovedFrom(withoutTls, "BundledRootCerts")).toBe(true);
    expect(await run([withoutTls.executable], folder, startedWith)).toEqual({
      stdout: "hello world\n",
      stderr: "",
      exitCode: 0,
    });
    const asked = await build("fetches.ts", { remove: ["bundled-root-certs"] });
    expect(await run([asked.executable], folder, startedWith)).toEqual({
      stdout: "",
      stderr:
        "error: --use-bundled-ca can't be used with this executable because --trim removed the feature it needs\n",
      exitCode: 1,
    });
  });

  test.each(["--watch", "--hot"])("%s is refused without reload", async option => {
    const built = await build("hello.ts", { remove: ["reload"] }, "plain");
    expect(await run([built.executable], folder, { ...bunEnv, BUN_OPTIONS: option })).toEqual({
      stdout: "",
      stderr: `error: ${option} can't be used with this executable because --trim removed the feature it needs\n`,
      exitCode: 1,
    });
  });

  test("importing a module works without the feature behind it, and a call throws", async () => {
    const built = await build("imports-modules.ts", {
      remove: [...new Set(modulesWithNativeBindings.map(([, remove]) => remove))],
    });
    expect(built).toMatchObject({ stdout: "built\n", exitCode: 0 });
    const { stdout, exitCode } = await run([built.executable], folder);
    const answers = stdout.split("\n");
    expect({
      exitCode,
      answers: modulesWithNativeBindings.map(
        ([specifier, , call], index) => `${specifier} ${call}: ${answers[2 * index]}, ${answers[2 * index + 1]}`,
      ),
    }).toEqual({
      exitCode: 0,
      answers: modulesWithNativeBindings.map(
        ([specifier, , call]) => `${specifier} ${call}: object, ERR_FEATURE_REMOVED true`,
      ),
    });
  });

  test("a name in both lists, and a name that Bun doesn't know, fail the build", async () => {
    expect((await build("hello.ts", { allow: ["image"], remove: ["image"] })).stdout).toBe(
      'compile.trim: "image" is listed in both allow and remove\n',
    );
    expect((await build("hello.ts", { remove: ["imag"] })).stdout).toBe(
      'compile.trim: unknown name "imag". Did you mean "image"?\n',
    );
  });
});
