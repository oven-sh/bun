// What a generator starts and ends with: `readOptions()` and `writeOutputs()`. Nothing else here writes a file.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { BuildError } from "../../scripts/build/error.ts";

interface Kinds {
  /** Made absolute. */
  path: string;
  "path?": string | undefined;
  text: string;
  /** Separated by commas. */
  list: string[];
  "list?": string[];
  flag: boolean;
  /** The arguments that are no option. */
  paths: string[];
}

export function fail(error: BuildError): never {
  // Bun exits without the rest of what process.stderr could not put into a pipe at once.
  console.error(error.format().trimEnd());
  process.exit(1);
}

/** `{ typesDir: "path" }` reads `--types-dir=<path>`. */
export function readOptions<const T extends Record<string, keyof Kinds>>(spec: T): { [K in keyof T]: Kinds[T[K]] } {
  const options = Object.entries(spec).map(([key, kind]) => {
    const name = key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
    const spelled = kind === "paths" ? `<${name}>…` : kind === "flag" ? `--${name}` : `--${name}=<${kind}>`;
    const isRequired = kind === "path" || kind === "text" || kind === "list";
    return { key, kind, name, isRequired, spelled: isRequired ? spelled : `[${spelled.replace("?", "")}]` };
  });
  const hint = `usage: ${basename(process.argv[1]!)} ${options.map(option => option.spelled).join(" ")}`;

  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: process.argv.slice(2),
      options: Object.fromEntries(
        options.flatMap(({ kind, name }) =>
          kind === "paths" ? [] : [[name, { type: kind === "flag" ? "boolean" : "string" }]],
        ),
      ),
      allowPositionals: options.some(({ kind }) => kind === "paths"),
    });
  } catch (error) {
    fail(new BuildError((error as Error).message, { hint }));
  }

  const read: Record<string, Kinds[keyof Kinds]> = {};
  for (const { key, kind, name, isRequired, spelled } of options) {
    const value = parsed.values[name] as string | undefined;
    if (isRequired && !value) fail(new BuildError(`${spelled} is missing`, { hint }));
    if (kind === "paths") read[key] = parsed.positionals.map(path => resolve(path));
    else if (kind === "flag") read[key] = value !== undefined;
    else if (kind.startsWith("list")) read[key] = (value ?? "").split(",").filter(item => item !== "");
    else read[key] = kind === "text" || !value ? value : resolve(value);
  }
  return read as { [K in keyof T]: Kinds[T[K]] };
}

/** By absolute path. Text ends up with `\n` for a line break and one at its end; bytes are written as they are. */
export type Outputs = Map<string, string | Uint8Array>;

/** Writes what differs. In a build, nothing is written unless these are the files that the step declares. */
export function writeOutputs(outputs: Outputs): void {
  checkAgainstDeclared([...outputs.keys()]);
  for (const [file, content] of outputs) {
    const bytes = typeof content === "string" ? Buffer.from(content.replaceAll("\r\n", "\n").trim() + "\n") : content;
    try {
      if (readFileSync(file).equals(bytes)) continue;
    } catch {}
    // Through a rename, so a reader never sees half a file: the build directories of two profiles both write the
    // declarations in build/types, and tsc or an editor may be reading them.
    const temporary = `${file}.${process.pid}.tmp`;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(temporary, bytes);
    renameSync(temporary, file);
  }
}

function checkAgainstDeclared(written: string[]): void {
  const list = process.env.BUN_BUILD_OUTPUTS;
  if (list === undefined) return;
  const declared = new Set(readFileSync(list, "utf8").split("\n").slice(0, -1));
  const made = new Set(written.map(file => resolve(file)));
  const lines = [
    ...[...made].filter(file => !declared.has(file)).map(file => `\n  not declared: ${file}`),
    ...[...declared].filter(file => !made.has(file)).map(file => `\n  not generated: ${file}`),
  ];
  if (lines.length === 0) return;
  fail(
    new BuildError(`${basename(process.argv[1]!)} and the build disagree about its outputs${lines.join("")}`, {
      hint: "The step is in scripts/build/codegen.ts or scripts/build/aot.ts",
    }),
  );
}
