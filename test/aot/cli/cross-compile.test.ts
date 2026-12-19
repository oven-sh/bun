// Builds for another platform, without the Bun of that platform: a stand-in says of itself what that Bun would.
// cross-compile-between-machines.test.ts takes the real ones.
import { expect } from "bun:test";
import { chmodSync, existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isArm64, isLinux, isMusl, isWindows, tempDirWithBunTypes as tempDir } from "harness";
import { basename, dirname, join } from "path";
import { skipOrFail, testaot, toolEnv, whyNoTestaot } from "../engine/testaot";
import "../hardened";
import { without } from "../harness/capabilities";
import { built, spawned } from "../harness/commands";
import { buildFlags } from "../harness/flags";
import "../harness/real-executables";
import { withoutDebugInformation } from "../harness/without-debug-information";
import { describe, test, unsupported } from "../supported";
import { findImage, imageHeader } from "./compiled-image";
import { entryPoints, machineCodeFor, outputOn, project, projectToObfuscate } from "./cross-compile-project";

const env = { ...bunEnv, NO_COLOR: "1" };
const interpreterForbidden = { ...env, BUN_JSC_crashIfInterpreterIsUsed: "1" };
const otherArch = isArm64 ? "x64" : "arm64";
const thisBun = unsupported ? Buffer.alloc(0) : readFileSync(bunExe());

/** JSC::AOT::RuntimeDescription::platform, and BuiltinPlatform. */
const offsetOfPlatform = 25;
const platforms = { windows: 4, freebsd: 8, android: 16 };

/** Bun's own code holds the same eight bytes as an immediate. */
function find(magic: string, isIt: (at: number) => boolean) {
  for (let at = thisBun.indexOf(magic, 0, "latin1"); at >= 0; at = thisBun.indexOf(magic, at + 1, "latin1")) {
    if (isIt(at)) return at;
  }
  throw new Error(`${bunExe()} has no ${magic}`);
}
const findEngine = () =>
  find("BUNAOTRT", at => thisBun.readUInt32LE(at + 8) === 32 + 4 * thisBun.readUInt32LE(at + 12));
const recordAt = (at: number) => thisBun.subarray(at, at + thisBun.readUInt32LE(at + 8));
const recordOfSize = (magic: string, size: number) =>
  recordAt(find(magic, at => thisBun.readUInt32LE(at + 8) === size));

/** This Bun, which says that it is for another system. The code that is made for it runs here. */
function writeCopyFor(platform: number, path: string) {
  const copy = Buffer.from(thisBun);
  copy[findEngine() + offsetOfPlatform] = platform;
  writeFileSync(path, copy);
  chmodSync(path, 0o755);
}

/** An executable of Windows without code: an identity, the descriptions, and the head of the built-in modules. */
function writeExecutableOfWindows(engine: Uint8Array, path: string) {
  const description = Buffer.from(engine);
  description[offsetOfPlatform] = platforms.windows;
  const padded = (bytes: Buffer, multiple: number) =>
    Buffer.concat([bytes], Math.ceil(bytes.length / multiple) * multiple);
  const debugDirectory = Buffer.alloc(28 + 24);
  const modules = find("BUNBLTNS", at => thisBun.readUInt32LE(at + 8) < 256 && thisBun.readUInt32LE(at + 44) !== 0);
  const sections: [string, Buffer][] = [
    [".rdata", debugDirectory],
    [
      ".bunaot",
      Buffer.concat(
        [description, recordOfSize("BUNAOTHO", 56), recordOfSize("BUNAOTTB", 24)].map(record => padded(record, 8)),
      ),
    ],
    [".bunblt", thisBun.subarray(modules, modules + 48)],
  ];
  const [pe, optional, table, sizeOfHeaders] = [0x40, 0x58, 0x148, 0x400];
  debugDirectory.writeUInt32LE(2, 12);
  debugDirectory.writeUInt32LE(24, 16);
  debugDirectory.writeUInt32LE(sizeOfHeaders + 28, 24);
  debugDirectory.write("RSDSthe identity ...", 28, "latin1");

  const headers = Buffer.alloc(sizeOfHeaders);
  headers.write("MZ", 0, "latin1");
  headers.writeUInt32LE(pe, 0x3c);
  headers.write("PE", pe, "latin1");
  headers.writeUInt16LE(sections.length, pe + 6);
  headers.writeUInt16LE(table - optional, pe + 20);
  headers.writeUInt16LE(0x20b, optional);
  headers.writeUInt32LE(0x1000, optional + 32);
  headers.writeUInt32LE(0x200, optional + 36);
  headers.writeUInt32LE(sizeOfHeaders, optional + 60);
  headers.writeUInt32LE(16, optional + 108);
  headers.writeUInt32LE(0x1000, optional + 112 + 6 * 8);
  headers.writeUInt32LE(28, optional + 112 + 6 * 8 + 4);
  let [address, offset] = [0x1000, sizeOfHeaders];
  for (const [index, [name, bytes]] of sections.entries()) {
    const at = table + index * 40;
    headers.write(name, at, "latin1");
    headers.writeUInt32LE(bytes.length, at + 8);
    headers.writeUInt32LE(address, at + 12);
    headers.writeUInt32LE(padded(bytes, 0x200).length, at + 16);
    headers.writeUInt32LE(offset, at + 20);
    address += padded(bytes, 0x1000).length;
    offset += padded(bytes, 0x200).length;
  }
  writeFileSync(path, Buffer.concat([headers, ...sections.map(([, bytes]) => padded(bytes, 0x200))]));
}

const compile = (cwd: string, ...args: string[]) => spawned([bunExe(), "compile", ...args], cwd, env);

function readImage(path: string) {
  const file = readFileSync(path);
  const at = findImage(file);
  const word = (offset: number) => Number(file.readBigUInt64LE(at + offset));
  const code = at + word(imageHeader.codeOffset);
  return {
    file,
    image: file.subarray(at, at + word(imageHeader.size)),
    code: file.subarray(code, code + word(imageHeader.executableSize)),
    behind: file.subarray(
      at + word(imageHeader.size),
      file.lastIndexOf("\n---- Bun! ----\n", undefined as any, "latin1"),
    ),
  };
}

/** `encode_further_package_names` in src/standalone_graph/compiled_program.rs. */
function readFollowedName(behind: Buffer, key: string) {
  const record = Buffer.alloc(4 + key.length);
  record.writeUInt32LE(key.length);
  record.write(key, 4, "latin1");
  let at = behind.indexOf(record);
  if (at < 0) return;
  at += record.length;
  const text = () => {
    const length = behind.readUInt32LE(at);
    at += 4;
    return length === 0xffffffff ? null : behind.latin1Slice(at, (at += length));
  };
  return { required: text(), imported: text() };
}

/** Some strings are coded, so their characters aren't in the file. */
async function readStoredStrings(path: string) {
  const cmd = [bunExe(), "build", "--aot-stored-strings", path];
  const { stdout, exitCode } = await spawned(cmd, dirname(path), { ...env, BUN_OPTIONS: undefined });
  // 2: it couldn't read all of the image.
  expect(exitCode).toBeOneOf([0, 1]);
  return stdout;
}

/** The paths of the entry points, in the order in which the executable searches them (append_record() in src/standalone_graph/compiled_program.rs). */
function readEntryPointsInOrder(path: string) {
  const { file, image, behind } = readImage(path);
  const length = Buffer.alloc(4);
  length.writeUInt32LE(image.length);
  const record = behind.subarray(behind.indexOf(length) - 4);
  const payload = file.subarray(image.byteOffset - file.byteOffset - record.readUInt32LE(0));
  const count = record.readUInt32LE(8);
  return Array.from({ length: count }, (_, place) => {
    const entry = 16 + 16 * record.readUInt32LE(16 + 16 * count + 4 * place);
    const start = record.readUInt32LE(entry + 8);
    return payload.latin1Slice(start, start + record.readUInt32LE(entry + 12));
  });
}

describe.skipIf(!without("hardened build")).concurrent("--target", () => {
  test.skipIf(!isLinux).each([
    ["android", `bun-linux-${process.arch}-android`],
    ["freebsd", `bun-freebsd-${process.arch}`],
  ] as const)("an executable for %s is made for it, and runs", async (platform, target) => {
    using dir = tempDir("cross-compile-system", project);
    const [folder, app] = [String(dir), join(String(dir), "app")];
    writeCopyFor(platforms[platform], join(folder, "template"));
    const flags = [`--target=${target}`, "--compile-executable-path=../template", "--outfile=../out"];
    built(await compile(app, ...entryPoints, ...flags));
    for (const name of ["app", "shared"]) renameSync(join(folder, name), join(folder, `${name}, moved away`));
    const { stdout, stderr, exitCode } = await spawned([join(folder, "out")], folder, interpreterForbidden);
    expect({ stdout, stderr }).toEqual({ stdout: outputOn(platform, process.arch), stderr: "" });
    expect(exitCode).toBe(0);
  });

  test.skipIf(!isLinux)("a program file is made for the Bun of the target", async () => {
    using dir = tempDir("cross-compile-program-file", project);
    const [folder, app] = [String(dir), join(String(dir), "app")];
    const installed = join(app, `bun-freebsd-${isArm64 ? "aarch64" : "x64"}-v${Bun.version.replace(/-.*/, "")}`);
    writeCopyFor(platforms.freebsd, installed);
    const flags = [`--target=bun-freebsd-${process.arch}`, "--no-compile-runtime", "--outfile=../out.aot"];
    const build = await compile(app, ...entryPoints, ...flags);
    built(build);
    expect(build.stdout).not.toContain("run with");
    const trailer = readFileSync(join(folder, "out.aot")).subarray(-128).latin1Slice();
    expect(trailer).toContain(` (FreeBSD ${process.arch})\0`);

    renameSync(installed, join(folder, "bun"));
    for (const name of ["app", "shared"]) renameSync(join(folder, name), join(folder, `${name}, moved away`));
    const command = [join(folder, "bun"), "--aot-program-file", "out.aot"];
    const { stdout, stderr, exitCode } = await spawned(command, folder, interpreterForbidden);
    expect({ stdout, stderr }).toEqual({ stdout: outputOn("freebsd", process.arch), stderr: "" });
    expect(exitCode).toBe(0);
  });

  test.each([
    `bun-freebsd-${process.arch}`,
    `bun-${{ darwin: "darwin", win32: "windows" }[process.platform as string] ?? "linux"}-${otherArch}${isMusl ? "-musl" : ""}`,
  ])("%s does not take the Bun of this platform", async target => {
    using dir = tempDir("cross-compile-mismatch", { "main.ts": "console.log(1);\n" });
    const flags = [`--target=${target}`, `--compile-executable-path=${bunExe()}`, "--outfile=out.exe"];
    const { stderr, exitCode } = await compile(String(dir), "main.ts", ...flags);
    expect(stderr).toContain(
      `error: ${bunExe()} is built for ${process.platform} ${process.arch}, and the target is '${target.replace("arm64", "aarch64")}-v`,
    );
    expect(exitCode).toBe(1);
    expect(existsSync(join(String(dir), "out.exe"))).toBe(false);
  });

  test("a description with a size of pages that no system has is refused", async () => {
    using dir = tempDir("cross-compile-damaged", { "main.ts": "console.log(1);\n" });
    const engine = Buffer.from(recordAt(findEngine()));
    // The last facts are FOR_EACH_AOT_FACT_OF_TARGET_RUNTIME.
    const imagePageSize = engine.length - 7 * 4;
    const here = engine.readUInt32LE(imagePageSize);
    engine.writeUInt32LE(3, imagePageSize);
    writeExecutableOfWindows(engine, join(String(dir), "template.exe"));
    const flags = [`--target=bun-windows-${process.arch}`, "--compile-executable-path=./template.exe"];
    const { stderr, exitCode } = await compile(String(dir), "main.ts", ...flags, "--outfile=out.exe");
    expect(stderr).toContain(
      `error: ./template.exe can't run code compiled by this Bun: imagePageSize is 3 there and ${here} here`,
    );
    expect(exitCode).toBe(1);
  });

  test.skipIf(isWindows)("an executable for Windows spells its paths as Windows does", async () => {
    using dir = tempDir("cross-compile-paths", project);
    const [folder, app] = [String(dir), join(String(dir), "app")];
    writeExecutableOfWindows(recordAt(findEngine()), join(folder, "template.exe"));
    const flags = [`--target=bun-windows-${process.arch}`, "--compile-executable-path=../template.exe"];
    const builds = await Promise.all([
      compile(app, ...entryPoints, "--outfile=../here/out.exe"),
      compile(app, ...entryPoints, ...flags, "--outfile=../there/out.exe"),
    ]);
    builds.forEach(built);

    expect(readEntryPointsInOrder(join(folder, "there", "out.exe"))).toEqual([
      String.raw`B:\~BUN\_.._\_.._\shared\job.ts`,
      String.raw`B:\~BUN\root\imports\loaded.ts`,
      String.raw`B:\~BUN\root\node_modules\prebuilt\prebuilds\pe.node`,
      String.raw`B:\~BUN\root\node_modules\tool\lib\joined.cjs`,
      String.raw`B:\~BUN\root\node_modules\tool\lib\plugin.cjs`,
      String.raw`B:\~BUN\root\src\a\worker.ts`,
      String.raw`B:\~BUN\root\src\aB.ts`,
      String.raw`B:\~BUN\root\src\folder\lib\entry.cjs`,
      String.raw`B:\~BUN\root\src\kid.ts`,
      String.raw`B:\~BUN\root\src\lib\answer.ts`,
      String.raw`B:\~BUN\root\src\main.ts`,
      String.raw`B:\~BUN\root\src\spins.ts`,
      expect.stringMatching(/^blob:/),
    ]);

    const namesBehindImage = (name: string, mount: RegExp) =>
      readImage(join(folder, name, "out.exe"))
        .behind.latin1Slice()
        .split(mount)
        .slice(1)
        .map(rest => /^[\w./\\-]*/.exec(rest)![0].replaceAll("\\", "/"))
        .sort();
    const names = namesBehindImage("there", /B:[\\/]~BUN[\\/]/);
    const [[addonHere, libraryHere], [addon, library]] = [
      machineCodeFor(process.platform, process.arch),
      machineCodeFor("win32", process.arch),
    ];
    const namesHere = namesBehindImage("here", /\/\$bunfs\//);
    expect(names).toEqual(namesHere.map(name => name.replace(addonHere, addon).replace(libraryHere, library)).sort());
    expect(names).toContain(`root/node_modules/prebuilt/prebuilds/${library}`);
    expect(names).toContain("_.._/_.._/shared/job.ts");

    const { file, image, behind } = readImage(join(folder, "there", "out.exe"));
    const strings = await readStoredStrings(join(folder, "there", "out.exe"));
    const root = "C:" + realpathSync(app).replaceAll("/", "\\");
    expect({
      root: behind.includes(root),
      dirname: image.includes(String.raw`${root}\node_modules\tool\lib`),
      codeOfWorker: image.includes(String.raw`${root}\node_modules\tool\lib\index.cjs` + "`));"),
      pathOfThisMachine: file.includes(realpathSync(app)) || strings.includes(realpathSync(app)),
      mainFileOfFolder: /\/src\/folder\/.\0\0\0(B:[\w~./\\]+)/s.exec(behind.latin1Slice())?.[1],
      namesFollowed: ["src//#loaded", "src//#resolved", "imports//#resolved"].map(name =>
        readFollowedName(behind, `B:/~BUN/root/${name}`),
      ),
    }).toEqual({
      root: true,
      dirname: true,
      codeOfWorker: true,
      pathOfThisMachine: false,
      mainFileOfFolder: String.raw`B:\~BUN\root\src\folder\lib\entry.cjs`,
      namesFollowed: [
        { required: null, imported: String.raw`B:\~BUN\root\imports\loaded.ts` },
        { required: String.raw`B:\~BUN\root\imports\resolved.ts`, imported: null },
        { required: String.raw`B:\~BUN\root\imports\resolved.ts`, imported: null },
      ],
    });
  });

  test.skipIf(isWindows)("an obfuscated executable for Windows holds no folder of the build", async () => {
    using dir = tempDir("cross-compile-obfuscated", projectToObfuscate);
    const folder = String(dir);
    writeExecutableOfWindows(recordAt(findEngine()), join(folder, "template.exe"));
    const flags = [`--target=bun-windows-${process.arch}`, "--compile-executable-path=../template.exe"];
    built(await compile(join(folder, "app"), ...entryPoints, ...flags, buildFlags.obfuscate, "--outfile=../out.exe"));
    const [file, strings] = [readFileSync(join(folder, "out.exe")), await readStoredStrings(join(folder, "out.exe"))];
    expect({
      dirname: strings.includes(String.raw`B:\~BUN\root\node_modules\tool\lib`),
      pathOfAnotherSystem: file.includes("/$bunfs/") || strings.includes("/$bunfs/"),
      folderOfBuild: file.includes(basename(folder)) || strings.includes(basename(folder)),
    }).toEqual({ dirname: true, pathOfAnotherSystem: false, folderOfBuild: false });
  });

  test.skipIf(isWindows).each([
    ["require", "main.cjs", "file.json", []],
    ["require.resolve", "main.cjs", "file.json", []],
    ["await import", "main.mjs", "file.json", []],
    ["import.meta.require", "main.mjs", "file.json", []],
    ["require", "main.cjs", "file.js", ["--aot-allow-code-from-disk"]],
  ])("%s() in %s looks for %s at an absolute path of the target when it runs", async (load, main, file, options) => {
    const program = (root: string) => ({ [main]: `console.log(${load}(${JSON.stringify(root + file)}));\n` });
    using dir = tempDir("cross-compile-absolute", {
      everywhere: program("/not-at-build/"),
      slashes: program("C:/not-at-build/"),
      backslashes: program("C:\\not-at-build\\"),
    });
    writeExecutableOfWindows(recordAt(findEngine()), join(String(dir), "template.exe"));
    const flags = [`--target=bun-windows-${process.arch}`, "--compile-executable-path=../template.exe"];
    const said = async (name: string, ...target: string[]) => {
      const args = [main, ...options, ...target, `--outfile=out-${target.length}.exe`];
      const result = await compile(join(String(dir), name), ...args);
      built(result);
      return result.stderr.match(/TS\d+/g);
    };
    const [everywhere, slashes, backslashes, slashesHere] = await Promise.all([
      said("everywhere", ...flags),
      said("slashes", ...flags),
      said("backslashes", ...flags),
      said("slashes"),
    ]);
    expect({ everywhere, slashes, backslashes, slashesHere }).toEqual({
      everywhere: null,
      slashes: null,
      backslashes: null,
      slashesHere: ["TS100150"],
    });
  });

  test.skipIf(isWindows)("require.resolve() of an absolute path answers for Windows with --obfuscate", async () => {
    using dir = tempDir("cross-compile-resolve", { "outside.txt": "", "app/inside.txt": "" });
    const folder = realpathSync(String(dir));
    const [outside, inside] = [join(folder, "outside.txt"), join(folder, "app", "inside.txt")];
    writeFileSync(
      join(folder, "app", "main.cjs"),
      [outside, inside].map(path => `console.log(require.resolve(${JSON.stringify(path)}));\n`).join(""),
    );
    writeExecutableOfWindows(recordAt(findEngine()), join(folder, "template.exe"));
    const flags = [`--target=bun-windows-${process.arch}`, "--compile-executable-path=../template.exe"];
    built(await compile(join(folder, "app"), "main.cjs", ...flags, buildFlags.obfuscate, "--outfile=../out.exe"));
    const strings = (await readStoredStrings(join(folder, "out.exe"))).split("\0");
    expect(strings.filter(text => text.endsWith("\\inside.txt") || text.endsWith("outside.txt")).sort()).toEqual([
      String.raw`B:\~BUN\root\inside.txt`,
      outside.replaceAll("/", "\\"),
    ]);
  });

  test.skipIf(isWindows)("a build for Windows advises flags with the paths of this machine", async () => {
    using dir = tempDir("cross-compile-advice", {
      "app/package.json": "{}",
      "app/public/far.txt": "",
      "app/src/near.txt": "",
      "app/src/server/data/notes/de.txt": "",
      "app/src/server/data/whole/de.json": "{}",
      "app/src/server/data/words/de.json": "{}",
      "app/src/server/data/words/more/de.txt": "",
      "app/src/server/main.cjs": `const fs = require("node:fs"), path = require("node:path"), name = process.argv[2];
require("./data/whole/" + name + ".json");
fs.readdirSync(path.join(__dirname, "data/whole"));
require("./data/words/" + name + ".json");
fs.readdirSync(path.join(__dirname, "data/words"), { recursive: true });
fs.readFileSync(path.join(__dirname, "data/notes", name + ".txt"));
require("./above.mjs");
`,
      "app/src/server/above.mjs": `import fs from "node:fs";
fs.readFileSync(new URL("../near.txt", import.meta.url));
fs.readFileSync(new URL("../../public/far.txt", import.meta.url));
`,
    });
    const folder = realpathSync(String(dir));
    writeExecutableOfWindows(recordAt(findEngine()), join(folder, "template.exe"));
    const target = [`--target=bun-windows-${process.arch}`, `--compile-executable-path=${folder}/template.exe`];
    const app = "C:" + join(folder, "app").replaceAll("/", "\\");
    const build = async (name: string, advice: string[]) => {
      const args = ["main.cjs", ...target, ...advice.flatMap(it => it.split(" ")), `--outfile=${folder}/${name}.exe`];
      const result = await compile(join(folder, "app/src/server"), ...args);
      built(result);
      const behind = readImage(join(folder, `${name}.exe`)).behind.latin1Slice();
      return {
        said: (result.stderr.match(/^(warn|error).*/gm) ?? [])
          // TS100064: a require() of a computed name finds only what is embedded.
          .filter(line => !line.includes("TS100064"))
          .map(line => /Embed it with (--asset \S+(?: --root \S+)?)/.exec(line)?.[1] ?? line)
          .sort(),
        files: [...new Set(behind.match(/B:[\w~./\\]+\.(txt|json|cjs)/g))].sort(),
        rootBelowApp: behind.split(app)[1]?.match(/^(\\\w+)*/)![0],
      };
    };
    const far = "--asset ../../public/far.txt --root ../..";
    const near = ["--asset ../near.txt", "--asset data/notes", "--asset data/words"];
    const data = ["notes/de.txt", "whole/de.json", "words/de.json", "words/more/de.txt"];
    // data/whole needs no --asset once the rest of data is in the executable.
    expect(await Promise.all([build("none", []), build("near", near), build("all", [far, ...near])])).toEqual([
      {
        said: [far, ...near, "--asset data/whole"].sort(),
        files: [String.raw`B:\~BUN\root\main.cjs`],
        rootBelowApp: String.raw`\src\server`,
      },
      {
        said: [far],
        files: [
          "B:/~BUN/_.._/_.._/near.txt",
          ...data.map(it => `B:/~BUN/root/data/${it}`),
          String.raw`B:\~BUN\root\main.cjs`,
        ],
        rootBelowApp: String.raw`\src\server`,
      },
      {
        said: [],
        files: [
          "B:/~BUN/root/public/far.txt",
          "B:/~BUN/root/src/near.txt",
          ...data.map(it => `B:/~BUN/root/src/server/data/${it}`),
          String.raw`B:\~BUN\root\src\server\main.cjs`,
        ],
        rootBelowApp: "",
      },
    ]);
  });

  test("a machine that can't run a module of WebAssembly compiles it", async () => {
    const moduleOf = (name: string) =>
      readFileSync(join(import.meta.dir, "../parallel/webassembly", name, "module.wasm"));
    using dir = tempDir("cross-compile-webassembly", {
      "main.ts": `import shared from "./shared.wasm";
import vectors from "./vectors.wasm";
for (const path of [shared, vectors]) console.log(WebAssembly.validate(await Bun.file(path).arrayBuffer()));
`,
      "wasm.d.ts": `declare module "*.wasm" {\n  const path: string;\n  export default path;\n}\n`,
      "shared.wasm": moduleOf("shared-memory-atomics"),
      "vectors.wasm": moduleOf("vectors"),
    });
    const [folder, name] = [String(dir), isWindows ? "out.exe" : "out"];
    // The engine turns these off by itself: on macOS without a JIT, and where the processor lacks AVX.
    const unable = { ...env, BUN_JSC_useWasmFaultSignalHandler: "0", BUN_JSC_useWasmSIMD: "0" };
    const build = (outdir: string, env: Record<string, string | undefined>) =>
      spawned([bunExe(), "compile", ...withoutDebugInformation, "main.ts", `--outfile=${outdir}/${name}`], folder, env);
    const builds = await Promise.all([build("able", env), build("unable", unable)]);
    for (const { stderr } of builds) expect(stderr).not.toContain("TS100058");
    builds.forEach(built);
    const hashOf = (outdir: string) => Bun.hash(readImage(join(folder, outdir, name)).image);
    expect(hashOf("unable")).toBe(hashOf("able"));

    const { stdout, stderr, exitCode } = await spawned([join(folder, "unable", name)], folder, unable);
    expect({ stdout, stderr }).toEqual({ stdout: "false\nfalse\n", stderr: "" });
    expect(exitCode).toBe(0);
  });

  if (whyNoTestaot) return void skipOrFail(whyNoTestaot);

  test("one process builds for both processors at once, as a process for each does", async () => {
    using dir = tempDir("cross-compile-processor", {
      "main.ts": `import path from "./module.wasm";
const { exports } = new WebAssembly.Instance(new WebAssembly.Module(await Bun.file(path).arrayBuffer()));
console.log(process.arch, Object.keys(exports), /a(b+)c/.exec(process.argv[2])?.[1]);
`,
      "wasm.d.ts": `declare module "*.wasm" {\n  const path: string;\n  export default path;\n}\n`,
      "module.wasm": readFileSync(join(import.meta.dir, "../parallel/webassembly/branch-tables/module.wasm")),
      "build.ts": `const [name, ...archs] = process.argv.slice(2);
await Promise.all(archs.map((arch, index) => Bun.build({
  entrypoints: ["./main.ts"],
  compile: { aot: true, target: \`bun-windows-\${arch}\` as any, executablePath: \`./\${arch}.exe\`, outfile: \`./\${name}-\${index}/out.exe\` },
})));
`,
    });
    const folder = String(dir);
    await using lister = Bun.spawn({
      cmd: [testaot!, "list", "runtime-description", "--target-runtime=other-cpu"],
      env: toolEnv,
      stderr: "pipe",
    });
    const [description, stderr, exitCode] = await Promise.all([
      lister.stdout.bytes(),
      lister.stderr.text(),
      lister.exited,
    ]);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    writeExecutableOfWindows(recordAt(findEngine()), join(folder, `${process.arch}.exe`));
    writeExecutableOfWindows(description, join(folder, `${otherArch}.exe`));

    const atOnce = ["x64", "arm64", "x64", "arm64"];
    const build = (name: string, ...archs: string[]) => spawned([bunExe(), "build.ts", name, ...archs], folder, env);
    (await Promise.all([build("x64", "x64"), build("arm64", "arm64"), build("at-once", ...atOnce)])).forEach(built);

    const isCodeOfARM64 = (arch: string) => {
      const { code } = readImage(join(folder, `${arch}-0`, "out.exe"));
      let returns = 0;
      for (let at = 0; at + 4 <= code.length; at += 4) if (code.readUInt32LE(at) === 0xd65f03c0) returns++;
      return returns > 100;
    };
    expect({ x64: isCodeOfARM64("x64"), arm64: isCodeOfARM64("arm64") }).toEqual({ x64: false, arm64: true });
    const hashOf = (name: string) => Bun.hash(readFileSync(join(folder, name, "out.exe")));
    expect(atOnce.map((_, index) => hashOf(`at-once-${index}`))).toEqual(atOnce.map(arch => hashOf(`${arch}-0`)));
  });
});
