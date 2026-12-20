// What `settings["import/resolver"] = { typescript: .. }` resolves a specifier to: one small project per entry of
// typescript-resolver-cases.mjs, compared with what eslint-import-resolver-typescript returns for each of its rows.
// typescript-resolver.expected.json holds those answers and the versions they are recorded from.
//
//   bun typescript-resolver.mjs --scratch=<directory> --bin="bun lint" [--only=substring]
//   node typescript-resolver.mjs --scratch=<directory> --modules=<node_modules> --record    writes the expected file
//
// `--modules` is a node_modules directory with eslint-import-resolver-typescript in it. Record with Node.js: the resolver
// treats other names as built-in under Bun. Nothing above `--scratch` may have a tsconfig.json or a package.json.
//
// `bun lint` doesn't print what a specifier resolves to, so the config of a project has an import/no-restricted-paths
// zone for every file, whose message names the file. A specifier that resolves to nothing is reported by
// import/no-unresolved.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { projects } from "./typescript-resolver-cases.mjs";

const here = import.meta.dirname;
export const expectedPath = path.join(here, "typescript-resolver.expected.json");

/** Resolved, and no zone names the file: a built-in module. */
export const NO_REPORT = "<no report>";
export const NOT_FOUND = "<not found>";

/** The text of each file of a project, without its config. A file of `rows` imports each of its specifiers. */
export function filesOf(project, root) {
  const files = {};
  for (const name of project.files ?? []) files[name] = name.endsWith(".json") ? "{}\n" : "export {};\n";
  for (const [name, value] of Object.entries(project.json ?? {})) files[name] = JSON.stringify(value);
  for (const [name, text] of Object.entries(project.texts ?? {})) files[name] = text;
  for (const [name, specifiers] of Object.entries(project.rows)) {
    files[name] = specifiers.map(it => `import ${JSON.stringify(specifierOf(it, root))};\n`).join("");
  }
  return files;
}

/** `<dir>` in a specifier is the directory of the project. */
export const specifierOf = (specifier, root) => specifier.replaceAll("<dir>", root.replaceAll("\\", "/"));

/** The config: one zone for each file, and for each recorded answer that isn't a file (a path with a fragment). */
export function configOf(project, expected) {
  const answers = Object.values(expected ?? {}).flatMap(it => Object.values(it));
  const names = new Set([...Object.keys(filesOf(project, "")), ...answers.filter(it => !it.startsWith("<"))]);
  const zones = [...names].map(it => ({ target: ".", from: `./${it}`, message: `PICK=${it}` }));
  const resolver = options => ({ "import/resolver": { typescript: options } });
  const blocks = Object.entries(project.optionsOf ?? {}).map(
    ([file, options]) => `  { files: [${JSON.stringify(file)}], settings: ${JSON.stringify(resolver(options))} },\n`,
  );
  return `export default [
  { ignores: ["!**/node_modules/"] },
  {
    files: ["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
    plugins: { import: { meta: { name: "eslint-plugin-import" }, rules: {} } },
    settings: ${JSON.stringify(resolver(project.options ?? true))},
    rules: {
      "import/no-unresolved": "error",
      "import/no-restricted-paths": ["error", { zones: ${JSON.stringify(zones)} }],
    },
  },
${blocks.join("")}];\n`;
}

/**
 * Writes a project into the directory `root`, with the config for the recorded answers `expected`. The links come
 * first, because a file of `rows` can be named through one. The target of a link is a directory, relative to the link.
 */
export function write(project, root, expected) {
  for (const [name, target] of Object.entries(project.links ?? {})) {
    const file = path.join(root, name);
    const directory = path.resolve(path.dirname(file), target);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.mkdirSync(directory, { recursive: true });
    fs.symlinkSync(directory, file, "junction");
  }
  const files = { ...filesOf(project, root), "eslint.config.mjs": configOf(project, expected) };
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(text === null ? file : path.dirname(file), { recursive: true });
    if (text !== null) fs.writeFileSync(file, text);
  }
}

/** From the `results` of the JSON format: for each file of `rows`, what each specifier resolves to. */
export function answersOf(project, results, root) {
  const answers = {};
  for (const [name, specifiers] of Object.entries(project.rows)) {
    const file = path.join(root, name);
    const messages = results.find(it => path.relative(it.filePath, file) === "")?.messages;
    if (!messages) throw new Error(`${project.name}: ${name} is not linted`);
    answers[name] = Object.fromEntries(
      specifiers.map((specifier, at) => {
        const here = messages.filter(it => it.line === at + 1);
        if (here.some(it => it.ruleId === "import/no-unresolved")) return [specifier, NOT_FOUND];
        const picks = here.map(it => /PICK=(.*)$/.exec(it.message)?.[1]).filter(Boolean);
        return [specifier, picks.join(" | ") || NO_REPORT];
      }),
    );
  }
  return answers;
}

function scratch(project, root, expected) {
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(root, { recursive: true });
  root = fs.realpathSync(root);
  write(project, root, expected);
  return root;
}

/** In a process of its own, because the resolver keeps the first tsconfig.json that it finds: `--probe=<root>`. */
function probe(project, root, modules) {
  const { resolve } = createRequire(path.join(modules, "x"))("eslint-import-resolver-typescript");
  process.chdir(root);
  const answers = {};
  for (const [name, specifiers] of Object.entries(project.rows)) {
    const options = project.optionsOf?.[name] ?? project.options ?? {};
    answers[name] = Object.fromEntries(
      specifiers.map(specifier => {
        let found;
        try {
          found = resolve(specifierOf(specifier, root), path.join(root, name), options === true ? {} : options);
        } catch {
          found = { found: false };
        }
        if (!found.found) return [specifier, NOT_FOUND];
        return [specifier, found.path === null ? NO_REPORT : path.relative(root, found.path).replaceAll("\\", "/")];
      }),
    );
  }
  return answers;
}

function main() {
  const flags = Object.fromEntries(process.argv.slice(2).map(it => it.replace(/^--/, "").split(/=(.*)/s)));
  if (flags.probe) {
    const project = projects.find(it => it.name === flags.name);
    return void process.stdout.write(JSON.stringify(probe(project, flags.probe, flags.modules)));
  }
  if (!flags.scratch) throw new Error("--scratch=<directory> is required");
  const recorded = fs.existsSync(expectedPath) ? JSON.parse(fs.readFileSync(expectedPath, "utf8")) : { projects: {} };
  const some = projects.filter(it => !flags.only || it.name.includes(flags.only));
  if ("record" in flags) {
    const version = name => JSON.parse(fs.readFileSync(path.join(flags.modules, name, "package.json"), "utf8")).version;
    recorded.versions = Object.fromEntries(
      ["eslint-import-resolver-typescript", "unrs-resolver"].map(it => [it, version(it)]),
    );
    some.forEach((project, at) => {
      const root = scratch(project, path.join(flags.scratch, String(at)));
      const args = [import.meta.filename, `--probe=${root}`, `--name=${project.name}`, `--modules=${flags.modules}`];
      const child = spawnSync(process.execPath, args, { encoding: "utf8" });
      if (child.status !== 0) throw new Error(`${project.name}: ${child.stderr}`);
      recorded.projects[project.name] = JSON.parse(child.stdout);
    });
    const inOrder = projects
      .filter(it => it.name in recorded.projects)
      .map(it => [it.name, recorded.projects[it.name]]);
    const lines = inOrder.map(([name, answers]) => {
      const ofFile = ([file, rows]) =>
        `      ${JSON.stringify(file)}: {\n${Object.entries(rows)
          .map(([specifier, answer]) => `        ${JSON.stringify(specifier)}: ${JSON.stringify(answer)}`)
          .join(",\n")}\n      }`;
      return `    ${JSON.stringify(name)}: {\n${Object.entries(answers).map(ofFile).join(",\n")}\n    }`;
    });
    const text = `{\n  "versions": ${JSON.stringify(recorded.versions)},\n  "projects": {\n${lines.join(",\n")}\n  }\n}\n`;
    fs.writeFileSync(expectedPath, text);
    return void console.log(`${some.length} projects recorded`);
  }
  const [bin, ...binArgs] = (flags.bin ?? "bun lint").split(" ");
  let differing = 0;
  let rows = 0;
  some.forEach((project, at) => {
    const expected = recorded.projects[project.name];
    if (!expected) throw new Error(`"${project.name}" is not recorded`);
    if (project.posix && process.platform === "win32") return;
    const root = scratch(project, path.join(flags.scratch, String(at)), expected);
    const args = [...binArgs, "--threads=1", "-f", "json", ...Object.keys(project.rows)];
    const child = spawnSync(bin, args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
    const answers = answersOf(project, JSON.parse(child.stdout), root);
    for (const [file, ofFile] of Object.entries(expected)) {
      for (const [specifier, answer] of Object.entries(ofFile)) {
        rows++;
        const got = answers[file][specifier];
        if (got === answer) continue;
        differing++;
        console.log(`DIFF ${project.name}\n  ${file}: ${specifier}\n    recorded ${answer}\n    now      ${got}`);
      }
    }
  });
  console.log(`${differing} of ${rows} rows differ`);
  process.exitCode = differing ? 1 : 0;
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) main();
