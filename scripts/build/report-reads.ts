/**
 * Loaded in front of a generator (`Rule.reportsReads`), which then says what it read as a compiler does with -MD:
 * the modules it loaded, what it read through node:fs or Bun.file(), what Bun.build() bundled, and the directories
 * that it listed and found one of those under.
 * What a child process or a worker reads is not seen: the edge names it among its inputs.
 *
 * It imports nothing. Bun gives an `import { readFileSync }` what the module had when it was first imported.
 */

const fs = process.getBuiltinModule("node:fs");
const path = process.getBuiltinModule("node:path");
const { fileURLToPath } = process.getBuiltinModule("node:url");
const { createRequire, registerHooks, syncBuiltinESMExports } = process.getBuiltinModule("node:module");

const depfile = process.env.BUN_BUILD_DEPFILE;
delete process.env.BUN_BUILD_DEPFILE;

const read = new Set([import.meta.filename]);
const listedRecursively = new Set<string>();
function note(file: unknown, into = read): void {
  if (typeof file === "string" || Buffer.isBuffer(file)) into.add(path.resolve(String(file)));
  else if (file instanceof URL && file.protocol === "file:") into.add(fileURLToPath(file));
}

type Call = (...args: unknown[]) => unknown;
function wrap(object: object, name: string, around: (call: Call, args: unknown[]) => unknown): void {
  const methods = object as Record<string, Call>;
  const original = methods[name]!;
  methods[name] = Object.assign(function (this: unknown, ...args: unknown[]) {
    return around(original.bind(this), args);
  }, original);
}
const noting = (call: Call, args: unknown[]) => {
  note(args[0]);
  if ((args[1] as { recursive?: boolean } | undefined)?.recursive === true) note(args[0], listedRecursively);
  return call(...args);
};
const notingUnlessWritten = (call: Call, args: unknown[]) => {
  const [, flags] = args;
  const { O_WRONLY, O_RDWR } = fs.constants;
  const writes = typeof flags === "number" ? (flags & (O_WRONLY | O_RDWR)) !== 0 : /[wa+]/.test(`${flags ?? "r"}`);
  return typeof flags !== "function" && writes ? call(...args) : noting(call, args);
};

for (const name of ["readFile", "readdir", "opendir", "copyFile", "open"]) {
  const around = name === "open" ? notingUnlessWritten : noting;
  wrap(fs, name, around);
  wrap(fs, `${name}Sync`, around);
  wrap(fs.promises, name, around);
}
wrap(fs, "createReadStream", noting);
syncBuiltinESMExports();

if (process.versions.bun === undefined) {
  registerHooks({
    load(url, context, next) {
      note(new URL(url));
      return next(url, context);
    },
  });
} else {
  const { Bun } = globalThis as unknown as { Bun: object };
  wrap(Bun, "file", noting);
  wrap(Bun, "build", async (call, [config]) => {
    const cwd = process.cwd();
    const result = (await call({ metafile: true, ...(config as object) })) as { metafile?: { inputs: object } };
    // From the working directory at some moment in between.
    for (const input of Object.keys(result.metafile?.inputs ?? {})) {
      note(input);
      note(path.resolve(cwd, input));
    }
    return result;
  });
}

process.on("exit", code => {
  if (code !== 0 || depfile === undefined) return;
  // Bun has the ES modules in there too.
  if (process.versions.bun !== undefined) for (const module in createRequire(import.meta.url).cache) note(module);
  // A module is named by its real path, and the build knows its directory by the one it was given.
  const buildDir = path.dirname(depfile);
  const realBuildDir = fs.realpathSync.native(buildDir);
  const asGiven = (file: string) => {
    const inside = path.relative(realBuildDir, file);
    return inside.startsWith("..") || path.isAbsolute(inside) ? file : path.join(buildDir, inside);
  };
  const escape = (file: string) =>
    file
      .replace(/(\\*) /g, "$1$1\\ ")
      .replaceAll("#", "\\#")
      .replaceAll("$", "$$$$");
  // What is gone was its own scratch file.
  const files = [...read].filter(file => fs.existsSync(file) && !fs.statSync(file).isDirectory());
  // A walk of src/ passes hundreds of directories that it takes nothing from.
  const directories = new Set<string>();
  for (const file of files) {
    const above: string[] = [];
    for (let up = path.dirname(file); up !== above.at(-1); up = path.dirname(up)) {
      above.push(up);
      if (read.has(up)) directories.add(up);
      if (listedRecursively.has(up)) above.forEach(directory => directories.add(directory));
    }
  }
  fs.writeFileSync(depfile, `read: ${[...files, ...directories].map(file => escape(asGiven(file))).join(" \\\n  ")}\n`);
});
