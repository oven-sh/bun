import { serialize } from "bun:jsc";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, isWindows } from "harness";
import { isBuiltin } from "node:module";
import { join } from "node:path";
import { unsupported } from "../aot/harness/compiler";
import {
  builtinEntries,
  canTrim,
  isModule,
  isNamedFromGlobalObject,
  tempDirForAotBuilds as tempDir,
} from "./compile-trim-features";

const program = `
  const evaluate = (() => {}).constructor as (code: string) => () => Promise<unknown>;
  const snippets: string[] = JSON.parse(process.argv[2]!);
  for (let index = Number(process.argv[3]); index < snippets.length; index++) {
    try {
      console.log(index + " value " + typeof (await evaluate("return (async () => (" + snippets[index] + "))()")()));
    } catch (error) {
      console.log(index + " thrown " + (error as { code?: string } | undefined)?.code);
    }
  }
  console.log("done");
  process.exit();
`;

const startsOrEndsAProcess =
  /^(exit|reallyExit|abort|kill|_kill|execve|spawn|spawnSync|\$|openInEditor|WebView|Terminal|cron|send|disconnect|channel|dlopen|binding|_linkedBinding|FFI|unsafe|jest|build|plugin)$/;
const changesTheProcess =
  /^(chdir|umask|setuid|setgid|seteuid|setegid|setgroups|initgroups|on|once|addListener|prependListener|prependOnceListener|off|removeListener|removeAllListeners|emit|emitWarning)$/;
const waitsForInput = /^(alert|confirm|prompt|stdin|openStdin|sleepSync)$/;
const isSafeToCall = (name: string) =>
  !startsOrEndsAProcess.test(name) && !changesTheProcess.test(name) && !waitsForInput.test(name);
const takesANumberForAnAddress = /^Bun\.FFI\.(CString|closeCallback|toArrayBuffer|toBuffer|read\.\w+)$/;

const instanceOf: Record<string, string> = {
  String: `"a"`,
  Number: "(1)",
  BigInt: "1n",
  Date: "new Date(0)",
  Array: "[1, [2]]",
  "%TypedArray%": "new Uint8Array(2)",
  Uint8Array: "new Uint8Array(2)",
  Object: "({})",
  Map: "new Map()",
  WeakMap: "new WeakMap()",
  Set: "new Set()",
  RegExp: "/a/",
  Blob: `new Blob(["a"])`,
};
const isName = (part: string) => /^[A-Za-z_$][\w$]*$/.test(part);
const members = new Map<string, { holder: string; name: string }>();
for (const { path } of builtinEntries.filter(isNamedFromGlobalObject)) {
  const parts = path.split(".");
  const name = parts.pop()!;
  const instance = parts.length === 2 && parts[1] === "prototype" ? instanceOf[parts[0]!] : undefined;
  if (!isName(name) || (instance === undefined && !parts.every(isName))) continue;
  const holder = parts.length === 0 ? "globalThis" : (instance ?? parts.join("."));
  members.set(holder === "globalThis" ? name : `${holder}.${name}`, { holder, name });
}
const paths = [...members.keys()];
const callable = [...members]
  .filter(([path, { name }]) => isSafeToCall(name) && !takesANumberForAnAddress.test(path))
  .map(([path]) => path);
const modules = [...new Set(builtinEntries.filter(isModule).map(({ path }) => path))];
if (paths.length < 200 || modules.filter(name => isBuiltin(name)).length < 20)
  throw new Error("src/trim/features declares too few built-ins for this test to mean anything");

const instances: Record<string, object> = {
  'new Blob(["a"])': Blob.prototype,
  'new File(["a"], "a")': File.prototype,
  'new Request("http://localhost/")': Request.prototype,
  'new Response("a")': Response.prototype,
  "new Headers()": Headers.prototype,
  'new URL("http://localhost/")': URL.prototype,
  "new URLSearchParams()": URLSearchParams.prototype,
  "new FormData()": FormData.prototype,
  "new TextEncoder()": TextEncoder.prototype,
  "new TextDecoder()": TextDecoder.prototype,
  "new AbortController()": AbortController.prototype,
  "AbortSignal.abort()": AbortSignal.prototype,
  "new EventTarget()": EventTarget.prototype,
  'new Event("a")': Event.prototype,
  "new ReadableStream()": ReadableStream.prototype,
  "new WritableStream()": WritableStream.prototype,
  "new TransformStream()": TransformStream.prototype,
  "Buffer.alloc(8)": Buffer.prototype,
  "new Date(0)": Date.prototype,
  "crypto.subtle": SubtleCrypto.prototype,
};
const membersOfInstances = Object.entries(instances).flatMap(([instance, prototype]) =>
  Object.getOwnPropertyNames(prototype)
    .filter(name => name !== "constructor" && isName(name))
    .map(name => `${instance}.${name}`),
);

const snippets: Record<string, string[]> = {
  "typeof": paths.map(path => `typeof ${path}`),
  "in": [...members.values()].map(({ holder, name }) => `${JSON.stringify(name)} in Object(${holder})`),
  "reading": paths.map(path => `(${path}, 1)`),
  "calling": callable.map(path => `${path}()`),
  "calling with an argument": callable.map(path => `${path}(1)`),
  "new": callable.map(path => `new ${path}()`),
  "Bun.inspect": paths.map(path => `Bun.inspect(${path})`),
  "import()": modules.map(name => `import(${JSON.stringify(name)})`),
  "process.getBuiltinModule": modules.map(name => `process.getBuiltinModule(${JSON.stringify(name)})`),
  "enumerating every property": [
    "Bun",
    "globalThis",
    "process",
    "Intl",
    "performance",
    "console",
    "crypto",
    "navigator",
  ].flatMap(holder => [
    `Object.entries(${holder}).length`,
    `({ ...${holder} })`,
    `Object.getOwnPropertyDescriptors(${holder})`,
    `Bun.inspect(${holder})`,
    `JSON.stringify(${holder})`,
  ]),
  "reading every member of a built-in class": membersOfInstances.map(path => `(${path}, 1)`),
  "calling every method of a built-in class": membersOfInstances.map(
    path => `(Promise.resolve(${path}()).catch(() => {}), 1)`,
  ),
};

// The list is one argument. A command line of Windows holds 32,767 characters, and a quote inside an argument takes two.
function piecesThatFitACommandLine(list: string[]) {
  if (!isWindows) return [list];
  const pieces: string[][] = [[]];
  let length = 0;
  for (const snippet of list) {
    const added = 2 * JSON.stringify(snippet).length + 2;
    if (length + added > 24_000 && pieces.at(-1)!.length > 0) {
      pieces.push([]);
      length = 0;
    }
    pieces.at(-1)!.push(snippet);
    length += added;
  }
  return pieces;
}

async function spawned(cmd: string[], cwd: string) {
  await using child = Bun.spawn({ cmd, cwd, env: bunEnv, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  return { stdout, stderr, exitCode: child.signalCode ? null : exitCode, signal: child.signalCode };
}

type Exit = { snippet: string; exitCode: number | null; signal: string | null; stderr: string };

async function findExits(executable: string, cwd: string, list: string[]) {
  const exits: Exit[] = [];
  for (const piece of piecesThatFitACommandLine(list)) exits.push(...(await findExitsOfPiece(executable, cwd, piece)));
  return exits;
}

async function findExitsOfPiece(executable: string, cwd: string, list: string[]) {
  const exits: Exit[] = [];
  for (let next = 0; next <= list.length;) {
    const { stdout, stderr, exitCode, signal } = await spawned([executable, JSON.stringify(list), String(next)], cwd);
    const lines = stdout.trimEnd().split("\n");
    const errors = stderr.split("\n").filter(line => line.startsWith("error"));
    if (lines.at(-1) === "done") {
      if (exitCode !== 0)
        exits.push({ snippet: "(an uncaught error)", exitCode, signal: signal ?? null, stderr: errors[0] ?? "" });
      break;
    }
    const finished = lines.filter(line => /^\d+ (value|thrown) /.test(line)).length;
    exits.push({
      snippet: list[next + finished] ?? "(after the last snippet)",
      exitCode,
      signal: signal ?? null,
      stderr: errors.at(-1) ?? "",
    });
    next += finished + 1;
  }
  return exits;
}

for (const kind of ["plain", "aot"] as const) {
  describe.skipIf(!canTrim || (kind === "aot" && !!unsupported))(
    `code passed to the Function constructor in a trimmed executable${kind === "aot" ? " (--aot)" : ""}`,
    () => {
      const dir = tempDir("compile-trim-never-exits", { "program.ts": program });
      const cwd = String(dir);
      const executable = join(cwd, "program");

      beforeAll(async () => {
        await Bun.build({
          entrypoints: [join(cwd, "program.ts")],
          compile: { outfile: executable, trim: true, aot: kind === "aot" },
        });
      }, 120_000);

      afterAll(() => dir[Symbol.dispose]());

      test("dynamic standard-stream access does not exit the process", async () => {
        expect(await findExits(executable, cwd, ["process.stdin", "process.stdout", "process.stderr"])).toEqual([]);
      });

      test.concurrent.each(Object.keys(snippets))(
        "%s does not exit the process",
        async name => expect(await findExits(executable, cwd, snippets[name]!)).toEqual([]),
        120_000,
      );
    },
  );

  describe.skipIf(!canTrim || (kind === "aot" && !!unsupported))(
    `standard-stream constructor exceptions in trimmed ${kind} executables`,
    () => {
      describe.each(["stdin", "stdout", "stderr"] as const)("process.%s", name => {
        const constructor = name === "stdin" ? "ReadStream" : "WriteStream";
        const dir = tempDir(`compile-trim-stdio-${kind}-${name}`, {
          "program.ts": `
            const fs = require("node:fs");
            const original = new Error("stdio constructor sentinel");
            const Constructor = fs.${constructor};
            let calls = 0;
            let caught: unknown;
            fs.${constructor} = function () {
              calls++;
              throw original;
            };
            try {
              void process.${name};
            } catch (error) {
              caught = error;
            } finally {
              fs.${constructor} = Constructor;
            }
            fs.writeSync(1, JSON.stringify({ calls, caughtOriginal: caught === original }) + "\\n");
            process.exitCode = calls === 1 && caught === original ? 0 : 1;
            // A named .on call retains the full builder without reading the stream before injection.
            process.${name}.on("error", () => {
              process.exitCode = 1;
              fs.writeSync(2, "stream error\\n");
            });
            ${name === "stdin" ? `fs.writeSync(1, "recovered stdin " + process.stdin.fd + "\\n");` : `process.${name}.write("recovered ${name}\\n");`}
          `,
        });
        const cwd = String(dir);
        const executable = join(cwd, "program");

        beforeAll(async () => {
          await Bun.build({
            entrypoints: [join(cwd, "program.ts")],
            compile: { outfile: executable, trim: true, aot: kind === "aot" },
          });
        }, 120_000);

        afterAll(() => dir[Symbol.dispose]());

        test.concurrent("catches the original error once and recovers", async () => {
          await using child = Bun.spawn({
            cmd: [executable],
            cwd,
            env: bunEnv,
            stdin: "pipe",
            stdout: "pipe",
            stderr: "pipe",
          });
          child.stdin.end();
          const [stdout, stderr, exitCode] = await Promise.all([
            child.stdout.text(),
            child.stderr.text(),
            child.exited,
          ]);
          expect({ stdout, stderr, exitCode, signal: child.signalCode }).toEqual({
            stdout:
              JSON.stringify({ calls: 1, caughtOriginal: true }) +
              "\n" +
              (name === "stdin" ? "recovered stdin 0\n" : name === "stdout" ? "recovered stdout\n" : ""),
            stderr: name === "stderr" ? "recovered stderr\n" : "",
            exitCode: 0,
            signal: null,
          });
        });
      });
    },
  );
}

test.skipIf(!canTrim || !!unsupported)(
  "what outlives its feature can be iterated, and the iterator collected",
  async () => {
    using dir = tempDir("compile-trim-iterators", {
      "program.js": `
        console.log(new Function(process.argv[2])());
        Bun.gc(true);
        console.log("collected");
      `,
    });
    const cwd = String(dir);
    const executable = join(cwd, "program");
    await Bun.build({
      entrypoints: [join(cwd, "program.js")],
      compile: { outfile: executable, trim: true, aot: true },
    });
    expect((await spawned([executable, `return new FormData()`], cwd)).stderr).toContain("--trim");
    expect(await spawned([executable, `return [...FormData.from("a=1")].join()`], cwd)).toEqual({
      stdout: "a,1\ncollected\n",
      stderr: "",
      exitCode: 0,
      signal: null,
    });
  },
  120_000,
);

test.concurrent.skipIf(!canTrim)("what needs the algorithms of WebCrypto says that they were removed", async () => {
  const key = await crypto.subtle.importKey("raw", new Uint8Array(16), "AES-GCM", true, ["encrypt"]);
  using dir = tempDir("compile-trim-supports", {
    "program.js": `
      import { deserialize } from "bun:jsc";
      const key = deserialize(new Uint8Array([${new Uint8Array(serialize(key))}]));
      Bun.gc(true);
      console.log(key.type);
      console.log(process.argv[2] === "supports" ? SubtleCrypto.supports("digest", "SHA-256") : key.algorithm);
    `,
  });
  const cwd = String(dir);
  const executable = join(cwd, "program");
  await Bun.build({
    entrypoints: [join(cwd, "program.js")],
    compile: { outfile: executable, trim: { remove: ["web-crypto"] } },
  });
  for (const member of ["supports", "algorithm"]) {
    expect(await spawned([executable, member], cwd)).toEqual({
      stdout: "secret\n",
      stderr: expect.stringContaining("--trim removed crypto.subtle, SubtleCrypto and CryptoKey from this executable"),
      exitCode: 70,
      signal: null,
    });
  }
});

const callsOfRemovedMembers: { remove: Bun.Build.TrimFeature[]; names?: string; calls: string[] }[] = [
  {
    remove: ["ffi", "shell"],
    calls: [
      "Bun.FFI.ptr(new Uint8Array(8))",
      ...Object.keys((Bun as any).FFI.read).map(name => `Bun.FFI.read.${name}(0)`),
      "Bun.FFI.CString(0)",
      "new Bun.FFI.CString(0)",
      `Bun.$.braces("{a,b}")`,
      `Bun.$.escape("a b")`,
    ],
  },
  {
    remove: ["s3", "archive", "image", "yaml", "toml", "json5", "xml", "macros"],
    names: `import { S3Client } from "bun"; const { stringify } = Bun.YAML;`,
    calls: [
      ...["delete", "exists", "file", "presign", "size", "stat", "unlink"].map(name => `Bun.S3Client.${name}("a", {})`),
      "Bun.S3Client.list({}, {})",
      `Bun.S3Client.write("a", "b", {})`,
      `Bun.Archive.write("a.tar", {})`,
      ...["clipboardChangeCount", "fromClipboard", "hasClipboardImage"].map(name => `Bun.Image.${name}()`),
      `new Blob(["a"]).image()`,
      ...["YAML", "TOML", "JSON5", "XML"].map(name => `Bun.${name}.stringify({})`),
      "Bun.registerMacro(1, () => {})",
      `S3Client.file("a", {})`,
      `stringify({})`,
    ],
  },
];

for (const kind of ["plain", "aot"] as const) {
  test.skipIf(!canTrim || (kind === "aot" && !!unsupported)).each(callsOfRemovedMembers)(
    `what the program calls by name throws without $remove${kind === "aot" ? " (--aot)" : ""}`,
    async ({ remove, names = "", calls }) => {
      using dir = tempDir("compile-trim-removed-members", {
        "program.js": [
          names,
          ...calls.map(call => `try { console.log(typeof ${call}); } catch (error) { console.log(error.code); }`),
        ].join("\n"),
      });
      const cwd = String(dir);
      const executable = join(cwd, "program");
      await Bun.build({
        entrypoints: [join(cwd, "program.js")],
        compile: { outfile: executable, trim: { remove }, aot: kind === "aot" },
      });
      const { stdout, exitCode } = await spawned([executable], cwd);
      const answers = stdout.split("\n");
      expect(calls.map((call, index) => `${call}: ${answers[index]}`)).toEqual(
        calls.map(call => `${call}: ERR_FEATURE_REMOVED`),
      );
      expect(exitCode).toBe(0);
    },
    120_000,
  );
}
