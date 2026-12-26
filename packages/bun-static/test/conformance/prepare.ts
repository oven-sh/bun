// Copies a test and what it imports, with stand-ins for what would start the engine in every test. Lines keep their numbers.

import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative } from "node:path";
import type { Script } from "./sandbox";

export const TESTS = realpathSync(join(import.meta.dir, "../../../../test"));
const SCRIPTS = join(TESTS, "../scripts");
const HARNESS = join(TESTS, "harness.ts");
const COMMON = join(TESTS, "js/node/test/common");
const ts = require(join(TESTS, "../node_modules/typescript"));
type Node = any;

const quote = JSON.stringify;
export const standIn = (name: string) => quote(join(import.meta.dir, "stand-ins", `${name}.cjs`));
const STAND_INS = new Map([
  ["bun:test", "bun-test"],
  ["node:test", "node-test"],
  ["node:assert", "assert"],
  ["node:assert/strict", "strict-assert"],
  ["bun:jsc", "internals"],
  ["bun:internal-for-testing", "internals"],
  ["internal/test/binding", "internals"],
]);
const GLOBALS = new Set("test it describe expect beforeAll afterAll beforeEach afterEach jest".split(" "));

/** These replace the declarations of test/harness.ts. */
const OWN_HELPERS = `
export const libcFamily = "glibc";
export const isASAN = false;
export const withoutAggressiveGC = f => f();
export const gcTick = () => (Bun.gc(true), Bun.sleep(1));
export function hideFromStackTrace() {}
export async function expectMaxObjectTypeCount() {}
const ownTemporaryFolder = path => path;
const locksEnvironment = false;`;
const IS_MAIN: [RegExp, string] = [/const \{ isMainThread \} = .*/, "const isMainThread = true;"];
const PATCHES: Record<string, [RegExp, string][]> = {
  [`${COMMON}/index.js`]: [
    IS_MAIN,
    [/^if \(process.argv.length === 2[^]*?^\}/m, ""],
    [/^if \(process.versions.bun &&\n[^]*?^\}/m, ""],
    [/^function installBunExposeInternals[^]*?^\}/gm, ""],
    [/^if \(process.env.NODE_TEST_WITH_ASYNC_HOOKS[^]*?^\}/m, ""],
    [/^let knownGlobals[^]*?(?=^function allowGlobals)/m, "let knownGlobals = [];"],
    [/(?<=^const has(Intl|Temporal|Quic|Inspector) = ).*/gm, "true;"],
    [/(?<=^const (hasLocalStorage|isDebug) = ).*/gm, "false;"],
    [/process.config.target_defaults \?/, "false ?"],
    [/(?<=get (isASan|hasFipsCrypto|opensslCli)\(\) )\{/g, "{ return false;"],
    [/stack: inspect\(new Error\(\)\),/, "stack: '\\n\\n' + fn,"],
    [/getCallSite\(mustNotCall\)/, "''"],
    [/process.exit\(require.main.*/, "process.exit(77);"],
    [/new Proxy\(common[^]*?^\}\)/m, "common"],
  ],
  [`${COMMON}/index.mjs`]: [
    [/^import[^]*?const common = .*/m, "import common from './index.js';"],
    [/createRequire,/, ""],
  ],
  [`${COMMON}/tmpdir.js`]: [IS_MAIN],
  [HARNESS]: [[/Bun.version_with_sha/g, quote(Bun.version_with_sha)]],
};
function read(path: string) {
  let text = readFileSync(path, "utf8").replace(/^#!.*/, "");
  for (const [from, to] of PATCHES[path] ?? [])
    if (text === (text = text.replace(from, all => to + all.replace(/.+/g, ""))))
      throw new Error(`a patch no longer applies to ${path}: ${from}`);
  // From the disk, this could not import the files that it shares with the test.
  return text.replace("require(fixtures.path('tls-connect'))", "require('../fixtures/tls-connect')");
}

const parse = (path: string, text: string): Node => ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
function namesIn(n: Node, names = new Set<string>()) {
  const isKey = n.parent?.name === n && (ts.isPropertyAccessExpression(n.parent) || ts.isPropertyAssignment(n.parent));
  if (ts.isIdentifier(n) && !isKey) names.add(n.text);
  n.forEachChild((child: Node) => void namesIn(child, names));
  return names;
}
const declaredBy = (s: Node): string[] =>
  (s.declarationList?.declarations.map((d: Node) => d.name) ?? [s.importClause ?? s.name]).flatMap((n?: Node) =>
    n ? [...namesIn(n)] : [],
  );

/** The statements of test/harness.ts by what they declare. A file only gets those that it needs. */
const helpers = new Map<string, { text: string; uses?: Set<string> }>();
/** Those that a file uses without importing them. */
const preloaded: string[] = [];
function addPreloaded(name: string, n: Node, text = n.getText()) {
  preloaded.push(`${name}(`);
  helpers.set(`${name}(`, { text, uses: namesIn(n) });
}
for (const s of [read(HARNESS), OWN_HELPERS].flatMap(text => parse(HARNESS, text).statements)) {
  const text = s.getText();
  if (s.importClause?.namedBindings?.elements) {
    const [{ name, namedBindings }, from] = [s.importClause, s.moduleSpecifier.getText()];
    if (name) helpers.set(name.text, { text: `import ${name.text} from ${from};` });
    for (const e of namedBindings.elements)
      helpers.set(e.name.text, { text: `import { ${e.getText()} } from ${from};` });
  } else if (text.startsWith("if (expect.extend)"))
    for (const matcher of s.thenStatement.expression.arguments[0].properties)
      addPreloaded(matcher.name.text, matcher, `require("bun:test").expect.extend({ ${matcher.getText()} });`);
  else if (text.startsWith("Buffer.prototype.toUnixString")) addPreloaded("toUnixString", s);
  else if (!ts.isModuleDeclaration(s)) for (const name of declaredBy(s)) helpers.set(name, { text, uses: namesIn(s) });
}
function harnessWith(names: Set<string>) {
  for (const name of names) for (const other of helpers.get(name)?.uses ?? []) names.add(other);
  const texts = new Set(helpers.entries().flatMap(([name, { text }]) => (names.has(name) ? [text] : [])));
  return [...texts, "export {};"].join("\n");
}

/** What a file says to find itself. */
function placesOf(path: string, spell: (text: string) => string) {
  const places = new Map([
    ["process.argv0", "process.execPath"],
    ["import.meta.file", spell(basename(path))],
    ["import.meta.url", spell(`file://${path}`)],
  ]);
  for (const name of ["__dirname", "import.meta.dir", "import.meta.dirname"]) places.set(name, spell(dirname(path)));
  for (const name of ["__filename", "import.meta.path", "import.meta.filename"]) places.set(name, spell(path));
  return places;
}
function resolveFrom(path: string, name: string, isRequired: boolean) {
  try {
    return isRequired ? createRequire(path).resolve(name) : Bun.resolveSync(name, dirname(path));
  } catch {}
}
/** Such a load is left to run time, or it would take the other tests of its file with it. */
function failsBuild(name: string, target = "") {
  try {
    if (/^\/.*\.js$/.test(target)) transpiler.scan(readFileSync(target));
  } catch {
    return true;
  }
  return /^$|^data:.*;base64,/.test(name);
}
const transpiler = new Bun.Transpiler({ loader: "jsx", target: "bun" });
/** A text that the build does not see. */
const hidden = (text: string) => `atob(${quote(btoa(text))})`;

export interface Program {
  /** The test's path, or the key of a child. */
  key: string;
  copy: string;
  isModule: boolean;
  /** It may start a worker, or load a file that no build would find. */
  needsDisk: boolean;
  /** Code from the disk may load what it has resolved, which fails if another program has that in the executable. */
  resolves: boolean;
  /** It changes how the other programs of its executable are loaded. */
  usesLoader: boolean;
  /** Otherwise it is a script, which passes if it ends well. */
  declaresTests: boolean;
  execArgv?: string[];
}

export class Copies {
  #programs = new Map<string, Program>();
  /** AOT has to be told to ignore the types, which many tests break. */
  constructor(
    private directory: string,
    private isForAOT = false,
  ) {
    mkdirSync(directory);
    symlinkSync(join(TESTS, "node_modules"), join(directory, "node_modules"));
  }

  ofFile(path: string) {
    const key = relative(TESTS, path);
    return this.#programs.get(key) ?? this.ofText(key, path, read(path));
  }
  ofChild(key: string, [path, text, execArgv, configs]: Script) {
    const program = Object.assign(this.ofText(key, path, text, true, configs.length ? join(key, key) : key), {
      execArgv,
    });
    for (const [name, text] of configs) writeFileSync(join(program.copy, "..", name), text);
    return program;
  }
  /** "path" is where the text believes that it is. */
  ofText(key: string, path: string, text: string, isMain = false, copy = key): Program {
    if (this.#programs.has(key)) return this.#programs.get(key)!;
    const tree = parse(key, text);
    const program = {
      key,
      copy: join(this.directory, copy),
      isModule: ts.isExternalModule(tree) || /\.m[jt]s$/.test(key),
      needsDisk: /\bWorker\b/.test(text),
      resolves: text.includes("require.resolve("),
      usesLoader: /['"](node:)?module['"]|\brequire\.(cache|extensions)/.test(text),
      declaresTests: /\.test\.\w+$/.test(key),
    };
    this.#programs.set(key, program);

    const edits: [from: number, to: number, text: string][] = [];
    const replace = (n: Node, text: string) =>
      void edits.push([n.getStart(), n.end, text + n.getText().replace(/.+/g, "")]);
    const fill = `require(${standIn("start")}).fill(`;
    function spell(place: string) {
      if (place.includes("__hole")) return `${fill}${quote(place)})`;
      // The build would embed a file that it sees being forked or preloaded, which is meant to come from the disk.
      return /\b(fork|preload)\b/.test(text) ? hidden(place) : quote(place);
    }
    const places = placesOf(path, spell);
    if (isMain) places.set("import.meta.main", "true").set("require.main", "module");
    const harness = quote(`${program.copy}.harness.ts`);
    const wanted = new Set(program.declaresTests ? preloaded.filter(call => text.includes(call)) : []);
    let head = !wanted.size ? "" : program.isModule ? `import ${harness};` : `require(${harness});`;

    const redirect = (n: Node) => {
      const [name, clause] = [n.text.replace(/^assert\b/, "node:$&"), n.parent.importClause];
      const own = name.includes("assert") && /\/(test-)?assert/.test(path) ? undefined : STAND_INS.get(name);
      const target = resolveFrom(path, name, n.parent.expression?.text === "require");
      if (clause && (own === "internals" || (!target && program.declaresTests))) {
        const members = clause.namedBindings?.elements?.map(
          (e: Node) => `${(e.propertyName ?? e.name).text}: ${e.name.text}`,
        );
        for (const pattern of [clause.name?.text, clause.namedBindings?.name?.text, members && `{ ${members} }`])
          if (pattern) head += `const ${pattern} = require(${standIn("internals")});`;
        return replace(n.parent, "");
      }
      program.declaresTests ||= !isMain && !!own?.endsWith("-test");
      if (own) return replace(n, standIn(own));
      if (isLoad(n.parent) && failsBuild(name, target)) {
        program.needsDisk = true;
        replace(n, hidden(target?.[0] === "/" ? target : name));
      } else if (target === HARNESS) {
        for (const word of (clause?.namedBindings?.elements ? clause : tree).getText().match(/\w+/g)) wanted.add(word);
        replace(n, harness);
      } else if (target?.[0] === "/" && !target.startsWith(join(TESTS, "node_modules"))) {
        const isCode = /\.[cm]?[jt]sx?$/.test(target) && !n.parent.attributes;
        const isOwn = [TESTS, SCRIPTS].some(root => target.startsWith(`${root}/`)) && !target.includes("node_modules");
        replace(n, quote(isCode && isOwn ? this.ofFile(target).copy : target));
      }
    };
    function visit(n: Node) {
      const { parent } = n;
      if (ts.isStringLiteral(n) && (parent.moduleSpecifier === n || isLoad(parent))) return redirect(n);
      if (isLoad(n)) program.needsDisk ||= !n.arguments.length || !ts.isStringLiteral(n.arguments[0]);
      if (ts.isCallExpression(n) && n.expression.getText() === "Bun.jest")
        return replace(n, `require(${standIn("bun-test")})`);
      if (awaits(n) && !ts.findAncestor(n, ts.isFunctionLike)) program.isModule = true;
      if ((ts.isIdentifier(n) || ts.isPropertyAccessExpression(n)) && ![parent.name, parent.propertyName].includes(n)) {
        const name = n.getText();
        if (places.has(name) && !ts.isAssignmentTarget(n)) return replace(n, places.get(name)!);
        if (/^__hole\d+__$/.test(name)) return replace(n, `Number(${fill}"${name}"))`);
      }
      if (isMain && (ts.isStringLiteral(n) || ts.isTemplateLiteral(n)) && !parent.tag && n.getText().includes("__hole"))
        edits.push([n.getStart(), n.getStart(), ` ${fill}`], [n.end, n.end, ")"]);
      n.forEachChild(visit);
    }
    tree.forEachChild(visit);

    if (wanted.size) this.ofText(`${key}.harness.ts`, HARNESS, harnessWith(wanted));
    const free = [...GLOBALS.intersection(namesIn(tree)).difference(new Set(tree.statements.flatMap(declaredBy)))];
    if (free.length && program.declaresTests) head += `const { ${free} } = require(${standIn("bun-test")});`;
    const start = tree.statements.find((s: Node) => !ts.isPrologueDirective(s))?.getStart() ?? 0;
    edits.unshift([start, start, head]);
    if (this.isForAOT) {
      edits.unshift([0, 0, "// @ts-nocheck\n"]);
      const end = tree.statements.find(({ end }: Node) => text.startsWith(";\n", end - 1))?.end;
      if (end) edits.push([end, end + 1, ""]);
    }
    for (const [from, to, added] of edits.sort(([a], [b]) => a - b).reverse())
      text = text.slice(0, from) + added + text.slice(to);
    mkdirSync(dirname(program.copy), { recursive: true });
    writeFileSync(program.copy, text);
    return program;
  }
}
const isLoad = (n: Node) =>
  ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || n.expression.text === "require");
const awaits = (n: Node) =>
  ts.isAwaitExpression(n) || n.awaitModifier || (ts.isVariableDeclarationList(n) && ts.isVarAwaitUsing(n));

/** The source of an executable that runs whichever of the programs it is told to. */
export function entryOf(programs: Program[]) {
  const [{ isModule, copy, declaresTests }] = programs;
  const main = `require(${standIn("suites")}).main();`;
  if (isModule && programs.length === 1)
    return `import ${standIn("start")};\nimport ${quote(copy)};\n${declaresTests ? main : ""}`;
  const cases = programs.map(({ key, copy, declaresTests }) => {
    const load = `${isModule ? "await import" : "require"}(${quote(copy)});`;
    return `case ${quote(key)}: ${load} ${declaresTests ? main : ""} break;\n`;
  });
  return `switch (require(${standIn("start")}).key) {\n${cases.join("")}default: process.exit(97);\n}`;
}
