// One file, transpiled alone as Bun's loader does it: its format, what it asks for, and what it exports.

import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, relative, resolve } from "node:path";
import { GIVEN_DEFINES, GIVEN_LOADERS } from "../bunfig";
import { MACROS } from "../home";
import { hasThis, isInModulePackage, nearest, returns } from "../loader";
import { Origins } from "../origins";
import { Checked, statementsOf } from "../parse";
import {
  awaits,
  boundNames,
  children,
  contains,
  isClass,
  isFunction,
  isHoistedClass,
  type Node,
  type Var,
} from "../scope";
import { findInCode, hasInCode } from "../skim";
import {
  applyEdits,
  makeSloppy,
  ODD_NAMES,
  resolveAlone,
  respell,
  saysUseStrict,
  WITH,
  type Edit,
  type Undeclared,
} from "../sloppy";
import { failOnMacro } from "../tools";
import { withCountedMembers } from "./enums";

/** A member of that name need not be the built-in one. */
const OWN_MAKER = /\bcreateRequire(\([^()]*\) \{|(:| =) (\(|function\b|async\b))/;

/** The program has something that only the bundler can do. */
export class NeedsBundler extends Error {}

/** NODE_ENV and BUN_ENV are left to the mode of the build, as in AOT. A define would also replace `process.env["NODE_ENV"]`. */
export const define = { "import.meta.env": "process.env", ...GIVEN_DEFINES };
/** What `staticTierMode` marks those other forms with, until `withDefaultMode`. A read keeps its length there. */
export const MODE = "NODE_ENV__or_as_production";
export const WITH_MODE = { staticTierMode: true };
export const UNDECIDED = {
  "process.env.NODE_ENV": "process.env.NODE_ENV",
  "process.env.BUN_ENV": "process.env.BUN_ENV",
};
export const READS_MODE = /_ENV(?<=\.\s*(NODE|BUN)_ENV)\b/;
const transpilers = new Map<string, Bun.Transpiler>();
export function transpile(path: string, source: string, options: Bun.TranspilerOptions) {
  const isTyped = options.loader!.startsWith("ts");
  const { experimentalDecorators, emitDecoratorMetadata, useDefineForClassFields } = isTyped
    ? compilerOptionsFor(path)
    : {};
  const all = {
    ...options,
    tsconfig: { compilerOptions: { experimentalDecorators, emitDecoratorMetadata, useDefineForClassFields } },
    trimUnusedImports: options.trimUnusedImports ?? isTyped,
    // It would throw a warning.
    logLevel: "error",
    staticTierSourceMap: true,
    ...WITH_MODE,
    ...MACROS,
  } as Bun.TranspilerOptions;
  const transpiler = transpilers.getOrInsertComputed(JSON.stringify(all), () => new Bun.Transpiler(all));
  try {
    return Origins.inline(transpiler.transformSync(source), relative("", path));
  } catch (error: any) {
    failOnMacro(error.errors ?? [error]);
    throw error;
  }
}
export function loaderOf(path: string) {
  const given = GIVEN_LOADERS[extname(path)];
  if (given) return given === "ts" || given === "tsx" ? given : "js";
  return /\.[jt]sx$/.test(path) ? "tsx" : /\.[cm]?js$/.test(path) ? "js" : "ts";
}
/** The transpiler leaves globs and the imports of JSX and of decorators undone, and escapes the raw strings of a tag. */
export function isUnfinished(text: string, maxParsed = 1e6) {
  const isEscaped = (n: Node) => !!n.tag && /\\u[\dA-F{]/.test(text.slice(n.quasi.start, n.end));
  return (
    /import\.meta\.glob\(|\b(jsx|createElement)\w*_\w{8}\(|from "bun:wrap"/.test(text) ||
    (/[\w$)\]]`[^`]*\\u[\dA-F{]/.test(text) &&
      (text.length > maxParsed || statementsOf(text).some(s => contains(s, isEscaped))))
  );
}

/** What `bun build --format=cjs` makes for Bun. */
export const WRAPPED =
  /^((?:#!.*\n)?)\/\/ @bun .*@bun-cjs.*(\n(?:\/\/.*\n)*)(\(function ?\(exports, ?require,[\w, ]*\) ?\{)/;
export function withoutWrapper(text: string) {
  const [head, first, comments, opening] = WRAPPED.exec(text) ?? [];
  if (!head) return text;
  const body = text.slice(head.length, text.lastIndexOf("})"));
  return first + comments + " ".repeat(opening.length) + body + "\n;Object(exports);";
}

function optionsIn(path: string, depth = 0): Record<string, unknown> {
  let config: any = {};
  try {
    config = Object(Bun.JSONC.parse(readFileSync(path, "utf8")));
  } catch {}
  const find = (name: string) => {
    const names = [name, `${name}.json`, `${name}/tsconfig.json`].filter(name => name.endsWith(".json"));
    for (let from = dirname(path); ; from = dirname(from)) {
      const found = names.map(name => resolve(from, name[0] === "." ? "" : "node_modules", name)).find(existsSync);
      if (found || name[0] === "." || from === "/") return found && depth < 9 && optionsIn(found, depth + 1);
    }
  };
  return Object.assign({}, ...[config.extends ?? []].flat().map(find), config.compilerOptions);
}
const configs = new Map<string, Record<string, unknown>>();
export const compilerOptionsFor = (path: string): Record<string, unknown> =>
  configs.getOrInsertComputed(resolve(path, "../tsconfig.json"), file =>
    existsSync(file) ? optionsIn(file) : dirname(path) === "/" ? {} : compilerOptionsFor(dirname(path)),
  );

/** Unlike the bundler, the transpiler would still define those of a class with a computed key. */
export const assignsFields = (path: string, text: string) =>
  !/\.[cm]?jsx?$/.test(path) && compilerOptionsFor(path).useDefineForClassFields === false && /\bclass\b/.test(text);

/** Other than those of types, and those that the transpiler adds. */
function hasImports(path: string, text: string) {
  const isTyped = !/\.[cm]?jsx?$/.test(path);
  const transpiler = new Bun.Transpiler({ loader: isTyped ? loaderOf(path) : "jsx", trimUnusedImports: isTyped });
  try {
    const imports = transpiler.scanImports(transpiler.transformSync(text));
    return imports.some(({ kind, path }) => kind === "import-statement" && text.includes(path));
  } catch {
    return false;
  }
}
/** For the bundler, a direct `eval` makes a file CommonJS. So does a test for `module` beside an import. */
export const isMistakenForScript = (path: string, text: string) =>
  (/\.m?[jt]sx?$/.test(path) &&
    /\beval\(/.test(text) &&
    !/\b(module|exports?|import|require|use strict)\b/.test(text)) ||
  (/\btypeof (module|exports)\b/.test(text) && /^[ \t]*import /m.test(text) && hasImports(path, text));
/** For an ES module that the transpiler cannot finish. */
async function bundleAlone(path: string, text: string) {
  const { success, outputs, metafile } = await Bun.build({
    entrypoints: [path],
    plugins: isMistakenForScript(path, text)
      ? [
          {
            name: "module",
            setup: build =>
              void build.onLoad({ filter: /./ }, ({ loader }) => ({ contents: `${text}\n;export {};`, loader })),
          },
        ]
      : [],
    target: "bun",
    external: ["*"],
    env: "disable",
    define,
    ...WITH_MODE,
    loader: GIVEN_LOADERS,
    sourcemap: "external",
    metafile: true,
    throw: false,
  });
  if (!success || Object.values(metafile!.inputs).some(input => input.format === "cjs")) throw new NeedsBundler();
  return new Origins(withCountedMembers(await outputs[0].text(), path), await outputs[0].sourcemap!.json());
}

/** The transpiler does not know where the file is, so it could not find the macro. */
export const IMPORTS_MACRO =
  /\b(with|assert)["']?([\s:]|\/\*([^*]|\*(?!\/))*\*\/|\/\/.*[\r\n])*\{[^{}]*\btype["']?\s*:\s*["']macro["']|\bfrom\s*["']macro:/;

/** As Bun prints `import source`, with its variable and its path, and `import.source()`. */
export const SOURCE_PHASE = /import(?<![\w$.]import)(?: source ([^\s,]+) from ("[^"]+")[^;\n]*|\.source(?=\())/g;

export const DEFERS = /import(?<![\w$.]import)(?:\s+defer\s*\*|\.defer\()/g;
/** The parser does not know that phase. A comment of the same length stands for it. */
export const withMarkedPhase = (text: string) =>
  applyEdits(
    text,
    Array.from(text.includes("defer") ? findInCode(text, DEFERS) : [], ({ 0: found, index }): Edit => [
      index,
      index + found.length,
      found.endsWith("(") ? "import(/*df*/" : "import /*df*/*",
    ]),
  );
export interface Request {
  name: string;
  kind: "statement" | "require" | "import" | "resolve";
  type?: string;
  isDeferred?: boolean;
  /** The call, if it is to be replaced. */
  node?: Node;
  target: File;
}
/** Without a name, it is the namespace. */
export interface Import {
  request: Request;
  name?: string;
}
/** As long as "export default" once it is declared. */
export const DEFAULT = "__dflt";
/** The transpiler makes up the second name. */
export const isDefault = (name: string) => name === DEFAULT || name === "input_default";
const OF_WRAPPER = /^(exports|require|module|__filename|__dirname)$/;
/** Of `import.meta`. */
export const setsRequire = (n: Node) =>
  n.parent.property?.name === "require" &&
  n.parent.parent.left === n.parent &&
  n.parent.parent.type === "AssignmentExpression";
const THIS_FILE = /^(new URL\(|[\w.]*fileURLToPath\()?(import\.meta\.(url|path|filename)|__filename)\)?$/;
const INJECTED =
  /^#!.*|var \{require\}=import\.meta;|var (__dirname = ""|(__dirname = "", )?__filename = "input\.\w+");/g;
/** The transpiler declares these as for a file that is nowhere. */
export const withoutInjected = (text: string) =>
  text.slice(0, 200).replace(INJECTED, found => " ".repeat(found.length)) + text.slice(200);

const nameOf = (n: Node): string => n.name ?? n.value;
export const constantOf = (n?: Node): string | undefined =>
  typeof n?.value === "string" ? n.value : n?.quasis?.length === 1 ? n.quasis[0].value.cooked : undefined;
/** The name of a member that is read from `n`. */
export function memberOf(n: Node): string | undefined {
  const { parent: p } = n;
  if (p.object === n && p.property && !isTarget(p)) return p.computed ? constantOf(p.property) : p.property.name;
}
export const isTarget = ({ parent: p, start }: Node) =>
  p.operator === "delete" ||
  /^(Update|ArrayPattern|Rest)/.test(p.type) ||
  (/^(Assignment|For[IO])/.test(p.type) && p.left.start === start) ||
  (p.parent?.type === "ObjectPattern" && p.value?.start === start);
export const isCalled = (n: Node) =>
  (n.parent.type === "CallExpression" && n.parent.callee === n) || n.parent.tag === n;
/** Null if it is not known. */
export function typeIn(options: Node | undefined, ...keys: string[]) {
  for (const key of keys) {
    if (!options) return;
    if (!options.properties?.every((p: Node) => p.key && !p.computed)) return null;
    options = options.properties.findLast((p: Node) => nameOf(p.key) === key)?.value;
  }
  return options && (constantOf(options) ?? null);
}

/** Longer code is taken to have a sign of its format, since it is slow to parse. */
const MAX_WITHOUT_SIGN = 100_000;
const lostSigns = new Map<string, string>();
export class File {
  /** The engine has what is of the host. A file that is missing or broken is data whose value throws. */
  format: "esm" | "cjs" | "data" | "host" = "data";
  /** Of data: an expression, unless there is a value. */
  text = "";
  value: unknown;
  isBroken = false;
  origins!: Origins;
  body: Node[] = [];
  variables = new Map<string, Var>();
  /** The identifiers that are free, or mean a variable of the top level. */
  identifiers: Node[] = [];
  innerNames = new Set<string>();
  freeNames = new Set<string>();
  requests: Request[] = [];
  imports = new Map<string, Import>();
  exports = new Map<string, string | Import>();
  stars: Request[] = [];
  metas: Node[] = [];
  computedImports: Node[] = [];
  /** Where `require` is more than called with a constant. */
  loaders: Node[] = [];
  /** Calls of `createRequire`, and whether the result is needed. */
  makers = new Map<Node, boolean>();
  awaits = false;
  isSloppy = false;
  /** It needs the five parameters that Bun gives it. */
  seesWrapper = false;
  returns = false;
  /** Only its extension says that it is CommonJS. */
  isUnmarked = false;
  isOwn: boolean;

  constructor(
    public path: string,
    public query = "",
    public loader = "",
    /** "json" or "typed" if an import has a type, and "import" for the other form of an unmarked file. */
    public form = "",
  ) {
    this.isOwn = !path.includes("/node_modules/");
  }
  get isPlain() {
    return this.loader === loaderFor(this.path) && !this.form;
  }
  get dependencies(): File[] {
    const all = this.requests.flatMap(r => (r.kind === "statement" && r.target.format !== "host" ? r.target : []));
    // The loader stops at a name that leads nowhere.
    return [...new Set(all.slice(0, all.findIndex(file => file.isBroken && !file.loader) + 1 || undefined))];
  }
  /** Those that run before it. */
  get prerequisites(): File[] {
    if (!this.requests.some(r => r.isDeferred)) return this.dependencies;
    const all = this.requests.flatMap(r => (r.kind === "statement" && !r.isDeferred ? r.target : []));
    return all.filter(file => this.dependencies.includes(file));
  }
  /** Of a statement or a call. */
  defers({ start }: Node) {
    return this.text.startsWith("/*df*/", start + "import(".length);
  }
  /** Whether something is to be disposed of at its end. */
  get disposes() {
    return this.body.some(s => s.kind?.endsWith("using"));
  }
  /** Whether its top level queues a job. */
  get startsJobs() {
    const starts = (n: Node): boolean =>
      !isFunction(n) &&
      (n.type === "ImportExpression" ||
        (n.callee?.v?.value ?? n.callee)?.async ||
        /^(then|queueMicrotask|nextTick)$/.test((n.callee?.property ?? n.callee)?.name) ||
        children(n).some(starts));
    return this.body.some(starts);
  }
  textOf(n: Node) {
    return this.text.slice(n.start, n.end);
  }
  breakWith(error: string) {
    return Object.assign(this, { text: `__throw(${error})`, isBroken: true, format: "data" });
  }

  async #transpile(original: string) {
    const { path } = this;
    const loader = /(^|\.[cm]?)jsx?$/.test(GIVEN_LOADERS[extname(path)] ?? path) ? "jsx" : loaderOf(path);
    const options = { loader, target: "bun", inline: true, define } as const;
    const isOdd = /\.c?js$/.test(path) && ODD_NAMES.test(original);
    const origins = transpile(path, isOdd ? respell(original) : original, options);
    return isUnfinished(origins.text, Infinity) || assignsFields(path, origins.text)
      ? bundleAlone(path, original)
      : origins;
  }
  /** `undeclared` gets the names that sloppy code assigns. */
  async readCode(reveal: (text: string) => string, undeclared: Undeclared) {
    const original = File.withFormatKept(this.path, withoutWrapper(readFileSync(this.path, "utf8")));
    if (IMPORTS_MACRO.test(original)) throw new NeedsBundler();
    let origins: Origins, isModule: boolean;
    try {
      origins = await this.#transpile(original);
      if (hasInCode(origins.text, SOURCE_PHASE)) throw new NeedsBundler();
      this.text = reveal(withMarkedPhase(withoutInjected(origins.text)));
      isModule = this.#scan();
    } catch (error: any) {
      if (!/^(BuildMessage|AggregateError|SyntaxError)$/.test(error.name)) throw error;
      return this.breakWith(`new SyntaxError(${JSON.stringify((error.errors?.[0] ?? error).message)})`);
    }
    const isMarked = this.#isMarked(original, isModule);
    this.isUnmarked = !isMarked && !isModule && /\.c[jt]s$/.test(this.path);
    const isCommonJS = isMarked || (this.isUnmarked && this.form !== "import");
    this.format = isCommonJS && !isModule ? "cjs" : "esm";
    if (
      isModule &&
      !this.exports.size &&
      !this.identifiers.some(id => /^(module|exports)$/.test(id.name) && id.parent.operator === "typeof") &&
      this.identifiers.some(
        id => !id.v && id.name === "module" && id.parent.property?.name === "exports" && !this.imports.has("module"),
      )
    )
      throw new NeedsBundler();
    // What only a script may have has got this far.
    try {
      if (this.format === "esm" && !isModule) Checked.parse(this.text, { ecmaVersion: "latest", sourceType: "module" });
    } catch (error: any) {
      [this.body, this.identifiers, this.metas] = [[], [], []];
      return this.breakWith(`new SyntaxError(${JSON.stringify(error.message)})`);
    }
    if (this.format === "cjs") this.#scanCommonJS(!saysUseStrict(original), undeclared);
    this.origins = origins.after(this.text);
    this.#findCalls();
    return this;
  }
  /** Whether it has a sign of CommonJS. */
  #isMarked(original: string, isModule: boolean) {
    const uses = (...names: string[]) =>
      names.some(name => this.freeNames.has(name) || this.variables.get(name)?.kind === "var");
    const isOfScripts = /"type":\s*"commonjs"/.test(nearest("package.json", this.path));
    const seemsScript = uses("require", "__dirname", "__filename") || saysUseStrict(original) || isOfScripts;
    return (
      uses("exports", "module") ||
      this.returns ||
      (!isModule && !this.metas.length && this.body.some(hasThis)) ||
      hasInCode(this.text, WITH) ||
      (seemsScript && !/\.m[jt]s$/.test(this.path) && !isInModulePackage(this.path))
    );
  }
  /** A file keeps its format if the only sign of that is in a branch that NODE_ENV rules out. This gives it another. */
  static withFormatKept(path: string, text: string) {
    if (!READS_MODE.test(text) || IMPORTS_MACRO.test(text)) return text;
    return text + lostSigns.getOrInsertComputed(Bun.hash(text) + path, () => File.#lostSign(path, text));
  }
  static #lostSign(path: string, text: string) {
    /** "exports" is a sign that the bundler also goes by, and "script" is another. */
    const signWith = (define: Record<string, string>, maxParsed = Infinity) => {
      const [file, loader] = [new File(path), loaderOf(path) === "js" ? "jsx" : loaderOf(path)] as const;
      file.text = withoutInjected(transpile(path, text, { loader, target: "bun", inline: true, define }).text);
      if (file.text.length > maxParsed) return "exports";
      if (file.#scan()) return "module";
      if (file.freeNames.has("exports") || file.freeNames.has("module")) return "exports";
      if (file.#isMarked(text, false)) return "script";
    };
    try {
      const left = signWith(define, MAX_WITHOUT_SIGN);
      if (left === "module" || left === "exports") return "";
      const sign = signWith({ ...UNDECIDED, ...define }) ?? left;
      return sign === left ? "" : sign === "module" ? "\n;export {};" : "\n;Object(exports);";
    } catch {
      return "";
    }
  }
  #scanCommonJS(isSloppy: boolean, undeclared: Undeclared) {
    const program = this.body[0]?.parent;
    this.isSloppy = isSloppy;
    this.seesWrapper =
      (this.isOwn && this.freeNames.has("eval")) ||
      program?.scope.parent.vars.values().some((v: Var) => v.refs.length) ||
      this.identifiers.some(
        id => (id.v ? id.v.kind === "var" : id.written) && /^(require|__filename|__dirname)$/.test(id.name),
      );
    const edits = isSloppy && program ? makeSloppy(program, undeclared) : [];
    for (const name of undeclared.keys()) if (OF_WRAPPER.test(name)) undeclared.delete(name);
    if (edits.length) ((this.text = applyEdits(this.text, edits)), this.#scan());
  }

  #request(name: string, kind: Request["kind"], type?: string, node?: Node) {
    const request = { name, kind, type, node } as Request;
    return (this.requests.push(request), request);
  }
  /** What is left of a statement of import or export. */
  #takeApart(s: Node): Node | undefined {
    const type = s.attributes?.find((a: Node) => nameOf(a.key) === "type")?.value.value;
    const request = s.source && this.#request(s.source.value, "statement", type);
    if (request) request.isDeferred = this.defers(s);
    const { declaration } = s;
    if (s.type === "ExportAllDeclaration")
      s.exported ? this.exports.set(nameOf(s.exported), { request }) : this.stars.push(request);
    for (const { type, local, imported, exported } of s.specifiers ?? [])
      if (exported) this.exports.set(nameOf(exported), request ? { request, name: nameOf(local) } : local.name);
      else
        this.imports.set(local.name, {
          request,
          name: type === "ImportDefaultSpecifier" ? "default" : imported && nameOf(imported),
        });
    if (s.type !== "ExportDefaultDeclaration") {
      for (const d of declaration?.declarations ?? [declaration])
        for (const { name } of boundNames(d?.id)) this.exports.set(name, name);
      return declaration;
    }
    // Bun moves such a class up in spite of its parentheses.
    const { start, end, type: kind, id } = declaration;
    if (kind === "ClassExpression" && !id && isHoistedClass({ ...declaration, type: "ClassDeclaration" })) {
      const bare = (
        "export default " + this.text.slice(start, end).replace("class", "class".padEnd(start - s.start - 10))
      ).padEnd(s.end - s.start);
      this.text = this.text.slice(0, s.start) + bare + this.text.slice(s.end);
      return this.#takeApart(statementsOf(this.text, s.start, s.end).next().value);
    }
    const isDeclaration = declaration.type.endsWith("Declaration");
    this.exports.set("default", (isDeclaration && declaration.id?.name) || DEFAULT);
    if (isDeclaration && declaration.id) return declaration;
    const [head, keyword] = (isDeclaration ? /^export default (class|(async )?function ?\*?)/ : /^export default/).exec(
      this.textOf(s),
    )!;
    const named = (isDeclaration ? `${keyword.trim()} ${DEFAULT}` : `const ${DEFAULT} =`).padStart(head.length);
    this.text = this.text.slice(0, s.start) + named + this.text.slice(s.start + head.length);
    return statementsOf(this.text, s.start, s.end).next().value;
  }
  #calls: Node[] = [];
  /** Tells whether it has the syntax of an ES module. */
  #scan() {
    const statements = [...statementsOf(this.text)];
    const isLink = (s: Node) => /^(Import|Export)/.test(s.type);
    this.body = statements.flatMap(s => (isLink(s) ? (this.#takeApart(s) ?? []) : s));
    const program = resolveAlone({ type: "Program", start: 0, end: this.text.length, body: this.body });
    [this.variables, this.awaits, this.returns] = [program.scope.vars, awaits(program), returns(program)];
    [this.identifiers, this.metas, this.#calls] = [[], [], []];
    const visit = (n: Node) => {
      if (n.type === "Identifier" && (n.v || n.isUse)) {
        const top = this.variables.get(n.name);
        // Inside of a function or class, its name is a variable apart.
        const isSelf =
          n.v?.kind === "self"
            ? top && top.value === n.v.fn.node && (top.kind === "function" || top.value.id?.name !== n.name)
            : isClass(n.v?.scope.node) && n.v.scope.node.id?.v === top;
        if (top && isSelf) Object.assign(n, { v: top, isSelf });
        n.v && n.v !== top ? this.innerNames.add(n.name) : this.identifiers.push(n);
        if (!n.v && !this.imports.has(n.name)) this.freeNames.add(n.name);
      } else if (n.meta?.name === "import") this.metas.push(n);
      else if (n.type === "ImportExpression" || n.type === "CallExpression") this.#calls.push(n);
      for (const child of n.shorthand ? [n.value] : children(n)) visit(child);
    };
    visit(program);
    return this.awaits || statements.some(isLink);
  }

  /** Tells whether this use of a `require` is a constant request. */
  #requireAt(n: Node, replaces: boolean) {
    const kind = memberOf(n) === "resolve" ? "resolve" : "require";
    const callee = kind === "resolve" ? n.parent : n;
    const [first, options] = (isCalled(callee) && callee.parent.arguments) || [];
    const [name, type] = [constantOf(first), typeIn(options, "type")];
    const isPlain = name !== undefined && (!options || !!type);
    if (name !== undefined)
      this.#request(name, kind, type ?? undefined, replaces && isPlain ? callee.parent : undefined);
    return isPlain;
  }
  #findCalls() {
    const free = this.identifiers.filter(
      id => id.name === "require" && (id.v ? this.seesWrapper : !this.imports.has("require")),
    );
    const isFixed = !free.some(id => id.written || id.v);
    const isAllConstant = (n: Node, replaces = true) => {
      const v: Var | undefined = n.parent.init === n ? n.parent.id.v : undefined;
      const uses = v ? v.refs.map(ref => ref.node) : [n];
      const isKept = v?.reassigned || [...this.exports.values()].includes(v?.name!);
      return !uses.map(use => this.#requireAt(use, replaces && !v?.reassigned)).includes(false) && !isKept;
    };
    const setsResolve = this.isOwn && free.some(id => id.parent.property?.name === "resolve" && isTarget(id.parent));
    for (const id of free)
      if (!this.#requireAt(id, isFixed && !(setsResolve && memberOf(id) === "resolve"))) this.loaders.push(id);
    const keepsMeta = !this.metas.some(setsRequire);
    for (const n of this.metas)
      if (memberOf(n) === "require")
        isAllConstant(n.parent, keepsMeta) ? this.makers.set(n.parent, false) : this.loaders.push(n.parent);
    for (const n of this.#calls) {
      const callee = n.callee?.expressions?.at(-1) ?? n.callee;
      if (!callee) {
        const [name, type] = [constantOf(n.source), typeIn(n.options, "with", "type")];
        if (name !== undefined)
          this.#request(name, "import", type ?? undefined, type === null ? undefined : n).isDeferred = this.defers(n);
        if (name === undefined || type === null) this.computedImports.push(n);
      } else if (
        this.isOwn &&
        n.arguments.length === 1 &&
        (callee.property?.name ?? this.imports.get(callee.name)?.name ?? callee.name) === "createRequire" &&
        !callee.v?.value &&
        !(
          /^(This|Object)Expression$/.test((callee.object?.v?.initializer ?? callee.object)?.type) &&
          OWN_MAKER.test(this.text)
        )
      )
        this.makers.set(n, !(THIS_FILE.test(this.textOf(n.arguments[0])) && isAllConstant(n)));
    }
  }
}

const LOADERS: Record<string, string> = { txt: "text", yml: "yaml", node: "napi" };
export function loaderFor(path: string, type?: string) {
  type ??= GIVEN_LOADERS[extname(path)];
  const name = type ?? extname(path).slice(1);
  if (/^([cm]?[jt]sx?|javascript|)$/.test(name)) return "code";
  if (!type && /\/(package|[jt]sconfig[\w.]*)\.json$/.test(path)) return "jsonc";
  return (
    LOADERS[name] ?? (type || /^(json[5c]?|toml|yaml|text|xml|md|markdown|css|html|sh)$/.test(name) ? name : "file")
  );
}
export const MAX_BLANK_DATA = 32;
/** Bun asks no parser about such data, and gives an empty object. */
export const isBlankData = async (data: Bun.BunFile, loader: string) =>
  /^(json[5c]|toml|yaml|xml)$/.test(loader) && data.size <= MAX_BLANK_DATA && /^[ \r\n]*$/.test(await data.text());
export const PARSERS: Record<string, (text: any) => unknown> = {
  json: JSON.parse,
  jsonc: text => Bun.JSONC.parse(text.trim() || "{}"),
  json5: text => Bun.JSON5.parse(text),
  toml: text => Bun.TOML.parse(text),
  yaml: text => Bun.YAML.parse(text),
  xml: text => Bun.XML.parse(text),
  text: String,
  md: text => (text.trim() ? Bun.markdown.html(text) : undefined),
  markdown: text => PARSERS.md(text),
};
const OPENINGS: Record<string, RegExp> = { jsonc: /\/[/*]/g, json5: /\/[/*]/g, toml: /#/g, yaml: /#/g, xml: /<!--/g };
/** Of a data file. What only looks like the start of one is still there in its value. */
export function hasComments(path: string) {
  const loader = loaderFor(path);
  if (!Object.hasOwn(OPENINGS, loader)) return false;
  let count = 0;
  const text = readFileSync(path, "utf8").replace(OPENINGS[loader], opening => `${opening}__opening${count++}_`);
  try {
    // Unlike JSON, this does not repeat what an alias stands for.
    return count > 0 && new Set(Bun.YAML.stringify(PARSERS[loader](text)).match(/__opening\d+_/g)).size < count;
  } catch {
    return true;
  }
}
export function literalOf(value: any): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (Object(value) !== value) return Object.is(value, -0) ? "-0" : String(value);
  if (Array.isArray(value)) return `[${value.map(literalOf).join(", ")}]`;
  if (Object.getPrototypeOf(value) !== Object.prototype) throw new NeedsBundler();
  return `{ ${Object.entries(value)
    .map(([key, x]) => `${keyOf(key)}: ${literalOf(x)}`)
    .join(",\n")} }`;
}
export const keyOf = (key: string) =>
  key === "__proto__" ? `["__proto__"]` : /^[a-z_$][\w$]*$/i.test(key) ? key : JSON.stringify(key);
export const readOf = (from: string, key: string) =>
  keyOf(key) === key ? `${from}.${key}` : `${from}[${JSON.stringify(key)}]`;
