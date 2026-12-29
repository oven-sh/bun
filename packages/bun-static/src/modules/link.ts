// Makes one script of a graph, which does what Bun's loader would. runtime/loader.js is the part of that which is left to run time.

import { basename, dirname, join, relative } from "node:path";
import {
  ASKS_IF_FROZEN,
  COMMON_JS_ENTRY,
  isInModulePackage,
  metaOf,
  READS_PATHS,
  SERVE,
  SETS_MARK,
  variablesIn,
  virtualPath,
} from "../loader";
import { DESCRIBES, isPassed, Rule, ruleForBuiltins, rulesOf } from "../namespaces";
import { mayName, RENAMED } from "../open/eval";
import { shownPath } from "../origins";
import { mentions } from "../parse";
import { isClass, isFunction, isHoistedClass, type Node, type Var } from "../scope";
import { declarationsOf } from "../sloppy";
import { HAS_CONTEXTS, unitsIn, unitsReached } from "./awaits";
import { Bindings, namesOf, type Binding, type Resolution } from "./bindings";
import {
  constantOf,
  isCalled,
  isDefault,
  keyOf,
  literalOf,
  memberOf,
  NeedsBundler,
  setsRequire,
  type File,
  type Import,
  type Request,
} from "./file";
import { Graph, hostName, inOrder, isOfBun, PLUGIN, reach, resolveName, type Host } from "./graph";
import { fullName, isMissing, mayExtend, READS_REQUIRERS } from "./missing";
import { loaderDeclarations, Output } from "./output";
import { LISTS_MEMBERS, Relatives, SHOW_MAIN, SOURCES } from "./relatives";
import { keysBehind, literalWithoutUnread } from "./unread";

const STATES = { NEW: 0, FETCHING: 1, FETCHED: 2, LOADED: 3, LINKED: 4, EVALUATING: 5, EVALUATED: 6 };
/** The loader and the code around the modules use these. */
const GLOBALS =
  "Math Bun Error Function JSON Map Object Promise Proxy ReferenceError Reflect Set String Symbol SyntaxError TypeError WeakMap globalThis console process decodeURI encodeURI undefined NaN Infinity exports module require __module __later __thisModule __loadFor __parentFor __value __loading __isGone __dirname __filename";
export const REFLECTS =
  /\b(getOwnPropertyDescriptors?|is(Sealed|Frozen|Extensible)|Reflect\.(set|de\w+Property)|__lookupGetter__)\(/;
const HOOKS =
  /\b_(extensions|resolveFilename)\b|\b(require\.extensions|prototype\.require|Module\._cache)\b|\bmodule\.constructor\b|"createRequire"|^(?!import |(var|let|const) \{[\w, ]+\}).*\bcreateRequire\b(?!\)?\()/m;
const GETTERS = /\bget( [\w$["]|\(\) \{|: )|\bProxy\b|Getter__/;
/** In the place of the number of a module. */
const ABSENT = -1;
const SHORTER: [RegExp, string][] = [
  [/\.\w+$/, ""],
  [/\/index\.\w+$/, ""],
  [/\/index\.\w+$/, "/"],
  [/ts$/, "js"],
];
const quote = JSON.stringify;
const readOnly = (value: string) => `({ get value() { return ${value}; } }).value`;

/** Whether `require` gives its namespace. */
const isModule = (file: File) => file.format === "esm" || (file.loader === "text" && file.isOwn);
/** The statement or the declarator of the top level. */
const unitOf = (n: Node): Node =>
  !n.parent.parent || (n.parent.declarations && !n.parent.parent.parent) ? n : unitOf(n.parent);
const isMainTest = (n: Node) =>
  /^[=!]==?$/.test(n?.operator) &&
  [n.left, n.right].some(side => side.name === "module" && !side.v) &&
  [n.left, n.right].some(side => side.object?.name === "require" && !side.object.v && side.property.name === "main");
/** Whether this is the index of a directory that resolves to another file. */
function isPassedOver(path: string) {
  try {
    return /\/index\.\w+$/.test(path) && !Bun.resolveSync("./", dirname(path)).startsWith(`${dirname(path)}/index.`);
  } catch {
    return false;
  }
}
/** Whether a computed name starts with a directory. */
const isNarrow = (n?: Node): boolean =>
  n?.operator === "+" ? isNarrow(n.left) : /^\.\.?\/\w/.test(n?.quasis?.[0].value.cooked ?? n?.value);

function passesNamespace({ identifiers, imports, requests, computedImports }: File) {
  const isPassed = (n: Node): boolean => {
    const { parent: p } = n;
    if (p.init === n) return !!p.id.v?.refs.some(({ node }: Var["refs"][0]) => node.parent.object !== node);
    return p.type === "AwaitExpression"
      ? isPassed(p)
      : p.type !== "ExpressionStatement" && (p.object !== n || memberOf(n) === "then");
  };
  return [
    ...identifiers.filter(
      n => !n.v && imports.has(n.name) && !imports.get(n.name)!.name && imports.get(n.name)!.request.target.loader,
    ),
    ...requests.flatMap(({ node, kind, target }) =>
      node && (kind === "import" ? target.loader : isModule(target)) ? node : [],
    ),
    ...computedImports,
  ].some(isPassed);
}

const isPassedIn = (file: File, n: Node, isPromise = false) =>
  isPassed(
    n,
    ({ name, v }) =>
      file.exports.values().some(local => local === name) ? undefined : v?.refs.map(({ node }: Var["refs"][0]) => node),
    isPromise,
  );

/** What the program's own files can see of the loader. */
function featuresOf(graph: Graph) {
  const own = graph.files.filter(file => file.isOwn);
  const modules = own
    .flatMap(file => (file.format === "cjs" ? file.identifiers : []))
    .filter(
      ({ name, parent: p }) =>
        name === "module" && p.property?.name !== "exports" && p.operator !== "typeof" && !isMainTest(p),
    );
  const loaders = own.flatMap(file => file.loaders).filter(n => !isMainTest(n.parent.parent));
  const asks = modules.length > 0 || loaders.length > 0 || graph.spells(/\bmainModule\b/);
  const values = loaders.filter(n => memberOf(n) !== "main");
  // Code from strings gets the engine's node:module.
  const hooks = graph.spells(HOOKS) && !graph.spells(/\beval\b|\bFunction\(/);
  const handsOn =
    hooks ||
    // Each module has its own.
    own.some(file => /\brequire\.(cache|extensions) = /.test(file.text)) ||
    own.some(
      file => file.seesWrapper || file.makers.entries().some(([n, isNeeded]) => isNeeded || (asks && n.callee)),
    ) ||
    (asks &&
      graph.spells(/(?<!meta)\.require\b|"require"|\bObject\.(entries|values)\((module|[\w.]*\.main(Module)?)\)/)) ||
    values.some(n => !isCalled(n) || !isNarrow(n.parent.arguments?.[0]));
  const computes = handsOn || values.length > 0;
  const imports = own.flatMap(file => file.computedImports);
  return {
    RELATIVES: asks || computes,
    LENDS: false,
    FORWARDS: false,
    COMPUTES: computes,
    HOOKS: hooks,
    CACHE: hooks || (handsOn && graph.spells(/\.cache\b|"cache"|\bcache(:.*)? \} = /)),
    LOOKS_AT_REQUIRE: handsOn && graph.spells(/\b(cache|extensions|main|paths)\b/),
    REFLECTS: graph.spells(REFLECTS) && own.some(file => REFLECTS.test(file.text) && passesNamespace(file)),
    READS_DISK: graph.host.readsDisk || graph.hasPlugins,
    RUNS_DISK: graph.host.runsDisk,
    PLUGINS: graph.hasPlugins,
    DEFERS: graph.files.some(
      file => file.requests.some(r => r.isDeferred) || file.computedImports.some(n => file.defers(n)),
    ),
    computesImports: imports.length > 0,
    requiresAnything: handsOn,
    importsAnything: imports.some(n => !isNarrow(n.source)),
  };
}

class ModuleLinker {
  #out = new Output();
  #files: File[];
  #features: ReturnType<typeof featuresOf>;
  #flat: Set<File>;
  #stepped: Map<File, Node[]>;
  #partial: Set<File>;
  #replaced: Map<string, Set<string>>;
  #patched: Map<string, Set<string>>;
  #names: Bindings;
  #numbers: Map<File, number>;
  #entryPath: string;
  /** Whether the program may come by a path of the build, or look at one. Otherwise the executable has none. */
  #knowsRealPaths: boolean;
  #relatives: Relatives;
  /** Whether module objects have those paths. */
  #hasRealNames: boolean;
  /** Whether a CommonJS file is both imported and required. */
  #shares = false;
  /** Whether an import() may meet a module that awaits, below the one that it asks for. */
  #followsLeads: boolean;
  /** The files that have code in the program. */
  #live = new Set<File>();
  #required = new Set<File>();
  #imported = new Set<File>();
  #usedNamespaces = new Set<File>();
  /** Those that code may get hold of as a whole, and the rules for the mark of each that is made. */
  #passed = new Set<File>();
  #exportRules = new Map<File, [string, Rule][]>();
  /** The CommonJS files all of whose names are needed. */
  #copied = new Set<File>();
  /** Of the exports of data, the keys behind each use. */
  #keysRead = new Map<Binding, string[][]>();
  #declarations = new Set<string>();
  /** What happens when a module is linked. */
  #links = new Map<File, Set<string>>();
  /** Of the files that have several, or that are data for both `import` and `require`. */
  #forms = new Map<File, File[]>();
  #twins: Map<File, File>;
  #needed = new Set<Var>();
  /** The declarations that the bundler has shaken out, and the edits to make if one turns out to be needed. */
  #unneeded = new Map<Var, (() => void)[]>();
  /** What a function around a CommonJS file starts with. */
  #locals = new Map<File, Set<string>>();
  #hoisted = new Set<Var>();
  /** What an identifier means, if that is one variable and needs no check. */
  #meanings = new Map<Node, Var | undefined>();

  constructor(private graph: Graph) {
    const { entry, files, host } = graph;
    [this.#files, this.#features] = [files, featuresOf(graph)];
    this.#twins = graph.findTwins(this.#features.requiresAnything);
    this.#flat = graph.findFlat(this.#twins);
    const asked = this.#features.computesImports ? files : files.flatMap(file => graph.targetsOf(file, "import"));
    this.#followsLeads = inOrder(asked.flatMap(file => file.dependencies)).some(f => f.awaits && !this.#flat.has(f));
    this.#stepped = graph.findStepped();
    this.#partial = graph.findPartial();
    this.#replaced = graph.findReplaced();
    this.#patched = graph.findPatched(this.#replaced);
    const redeclares =
      entry.variables.has("exports") ||
      entry.variables.has("module") ||
      entry.body
        .flatMap(variablesIn)
        .flatMap(n => n.declarations)
        .some(d => entry.body.some(s => s.id && s.id.v === d.id.v));
    const mayRunAgain = graph.spells(/\bdelete .*cache\b/) && this.#features.CACHE;
    if (entry.format === "cjs" && !entry.returns && !entry.seesWrapper && !redeclares && !mayRunAgain)
      this.#flat.add(entry);
    this.#names = new Bindings(graph, this.#flat, [...GLOBALS.split(" "), ...loaderDeclarations().keys()]);
    this.#numbers = new Map(files.map((file, n) => [file, n]));
    const [required, imported] = [["require"], ["statement", "import"]].map(
      kinds => new Set(files.flatMap(file => graph.targetsOf(file, ...(kinds as "import"[])))),
    );
    for (const forms of Map.groupBy(
      files.filter(file => file.isOwn && file.loader && !this.#partial.has(file)),
      file => file.path + file.query,
    ).values()) {
      const isShared = (required.has(forms[0]) || this.#features.requiresAnything) && imported.has(forms[0]);
      if (forms.length > 1 || (isShared && forms[0].format === "data"))
        for (const file of forms) this.#forms.set(file, forms);
      this.#shares ||= isShared && forms[0].format === "cjs";
    }
    this.#shares ||= graph.nesting.length > 0;
    const knowsMain = graph.spells(/\bBun\.main\b|\bargv(\[1\]|;|\.at\(1|\.slice\(1)|\bmain\b.* from "bun"/);
    this.#entryPath = knowsMain ? host.script : virtualPath(entry.path, entry.path);
    const { needsRealPaths } = (this.#relatives = this.#findRelatives());
    const { RELATIVES, CACHE, COMPUTES, computesImports } = this.#features;
    this.#knowsRealPaths =
      graph.spells(/\b__(dir|file)name\b|(?<!Promise)\.resolve\b/) ||
      (RELATIVES && (CACHE || graph.spells(/\bcwd\(/) || graph.spells(READS_PATHS) || needsRealPaths));
    this.#hasRealNames = RELATIVES && this.#knowsRealPaths && (COMPUTES || computesImports || needsRealPaths);
  }
  #findRelatives() {
    const [{ entry, host }, features] = [this.graph, this.#features];
    const files = this.#files.filter(file => file.loader && (file.isOwn || !host.isDropped(file.path)));
    const texts = new Map(files.flatMap(file => (file.origins ? [[file.path, file.text]] : [])));
    const requestsOf = (file: File) =>
      [...file.requests, ...(this.graph.guesses.get(file) ?? [])].map(({ name, target, kind }) => ({
        name,
        file: target.path,
        isRequired: kind === "require",
      }));
    const relatives = new Relatives({
      entry: entry.path,
      hasMain: entry.format === "cjs",
      hasAssets: host.hasAssets,
      forwarding: host.forwarding,
      requests: new Map(files.map(file => [file.path, requestsOf(file)])),
      textOf: path => texts.get(path) ?? "",
    });
    for (const file of files.filter(file => file.origins)) {
      const { path, text, body, isOwn, format, imports, variables } = file;
      if (isOwn) relatives.noteStrings(path, text);
      // The loader has everything for those.
      if (isOwn && features.requiresAnything) continue;
      const kindOf = (n: Node) => {
        if (/^__requireValue\d*$/.test(n.callee?.name)) return "require";
        // `var module = module || {}` declares the parameter again.
        const isParameter = format === "cjs" && n.name === "module" && n.v === variables.get(n.name);
        if (!n.isUse || (n.v && !isParameter) || imports.has(n.name)) return;
        return n.name === "require" || (n.name === "module" && format === "cjs") ? n.name : undefined;
      };
      const mentionsOne = mentions(text, SOURCES);
      const matters = (n: Node) => mentionsOne(n) && !isMainTest(n);
      const isShared = (v: Var) => format === "esm" && variables.get(v.name) === v;
      const hidesProcess = () => !!imports.get("process")?.request.target.loader;
      for (const edit of relatives.follow(path, text, body, matters, kindOf, isShared, hidesProcess))
        this.#out.edit(file, ...edit);
    }
    features.RELATIVES ||= relatives.isAsked;
    features.LENDS = features.COMPUTES
      ? relatives.loads && !features.HOOKS && !features.PLUGINS
      : relatives.keys.has("require");
    return relatives;
  }
  #filenameAt = (path: string) => this.#filenameOf({ path, loader: "code" } as File);
  #lend() {
    const { graph } = this;
    const required = new Set(this.#files.flatMap(file => graph.targetsOf(file, "require")));
    const byPath = Map.groupBy(this.#files, file => file.path);
    const loadOf = (path: string) => {
      const file = byPath
        .get(path)
        ?.find(file => file.isPlain && !file.query && (file.format === "cjs" || required.has(file)));
      if (!file || (!file.isOwn && graph.host.isDropped(path))) return;
      return this.#forms.has(file)
        ? `__loadForm(${this.#numbers.get(file)}, parent)`
        : `${this.#requirer(file)}(parent)`;
    };
    return this.#relatives.table(
      this.#filenameAt,
      loadOf,
      this.#features.COMPUTES ? "__loadName(name, parent, options)" : "",
    );
  }
  /** What its module object has. */
  #filenameOf(file: File) {
    return this.#hasRealNames ? file.path : this.#pathOf(file);
  }
  #pathOf({ path, loader }: File) {
    if (!loader) return path;
    return path === this.graph.entry.path ? this.#entryPath : virtualPath(path, this.graph.entry.path);
  }
  #declare(name: string, value?: string) {
    return (this.#declarations.add(`var ${name}${value ? ` = ${value}` : ""};\n`), name);
  }
  #atLink(file: File, statement: string) {
    this.#links.getOrInsert(file, new Set()).add(statement);
  }
  #replace(file: File, n: Node, text: string) {
    const isShorthand = n.parent.shorthand || (n.parent.left === n && n.parent.parent.shorthand);
    if (text !== n.name) this.#out.edit(file, n.start, n.end, isShorthand ? `${n.name}: ${text}` : text);
  }

  // Uses

  #use(b: Binding, from?: File, written = "", n?: Node): string {
    if (b.file.format === "data") this.#keysRead.getOrInsert(b, []).push(n ? keysBehind(n) : []);
    if (b.isDeferred) return `(__deferred(${this.#numbers.get(b.file)}, ${this.#namespaceGetter(b.file)}))`;
    if (b.file.format !== "host") this.#live.add(b.file);
    if (b.v) this.#needed.add(b.v);
    if (b.isNamespace) this.#usedNamespaces.add(b.file);
    // A module that is linked while such a file runs keeps what it has found.
    if (from && this.graph.mayBeReentered(b.file)) {
      const name = this.#declare(this.#names.nameFor(from, b.name));
      return (this.#atLink(from, `${name} = ${b.name};`), name);
    }
    const check = from && this.#names.exposed.has(from) && this.#names.check(b, written);
    return check ? `(${check}${b.name})` : b.name;
  }
  #read({ candidates, which }: Resolution, from: File, written: string, n?: Node) {
    if (candidates.length === 1) return this.#use(candidates[0], from, written, n);
    return `(${candidates.map(b => `${which} === ${b.id} ? ${this.#use(b, from, written)} : `).join("")}void 0)`;
  }
  #editImport(file: File, n: Node, imported: Import) {
    if (n.written) {
      const value = this.#read(this.#names.follow(imported, n.name), file, n.name);
      return this.#replace(file, n, readOnly(value));
    }
    let [found, written] = [this.#names.follow(imported, n.name), n.name];
    let first = "";
    for (let key; found.candidates[0]?.isNamespace && (key = memberOf(n)) !== undefined; n = n.parent) {
      const { file: of, isDeferred } = found.candidates[0];
      if (found.candidates.length > 1 || key === "__esModule" || (isDeferred && key === "then")) break;
      if (of.format === "host" && (!this.#isReplaced(of, key) || (isCalled(n.parent) && this.#needsThis(of)))) break;
      const member = this.#names.resolve(of, key);
      const mayUseThis = (b: Binding) =>
        /\bthis\b/.test(b.v?.value && !b.v.reassigned ? b.file.textOf(b.v.value) : b.file.text);
      if (!member.candidates.length || (isCalled(n.parent) && member.candidates.some(mayUseThis))) break;
      if (isDeferred) first += `__evaluateDeferred(${this.#numbers.get(of)}), `;
      [found, written] = [member, key];
    }
    for (const b of found.candidates) if (b.isNamespace && isPassedIn(file, n)) this.#passed.add(b.file);
    const value = this.#read(found, file, written, n);
    const text = first ? `(${first}${value})` : value;
    if (text[0] !== "(") this.#meanings.set(n, found.candidates[0].v);
    this.#replace(file, n, text);
  }
  #editVariable(file: File, n: Node) {
    const [{ v, parent: p }, b] = [n, this.#names.variable(file, n.v)];
    this.#needed.add(v);
    const isInFunction = (v.early || this.#names.exposed.has(file)) && isFunction(unitOf(n));
    const isEarly = isInFunction || (n.start < v.ready && n.start < this.#names.readyAt(file, v));
    const check =
      n.isUse && !n.isSelf && isEarly && !(isClass(unitOf(n)) && unitOf(n).id.v === v) && this.#names.check(b, n.name);
    if (!check) this.#meanings.set(n, v);
    else if (!n.written) return this.#replace(file, n, `(${check}${b.name})`);
    else {
      let whole = p;
      while (/Pattern$|^(Property|RestElement)$/.test(whole.type)) whole = whole.parent;
      const { start, end } = whole.operator ? whole : whole.body;
      this.#out.edit(file, start, start, whole.operator ? `(${check}` : `{ ${check}0; `);
      this.#out.edit(file, end, end, whole.operator ? ")" : "}");
    }
    // Such a module declares its constants with `var`.
    const isRefused = n.written && /const|using/.test(v.kind) && !this.#flat.has(file);
    this.#replace(file, n, isRefused ? readOnly(b.name) : b.name);
  }
  #isWrapper(file: File) {
    return file.format === "cjs" && !this.#flat.has(file);
  }
  /** The module object that is the parent of what a file requires. */
  #self(file: File) {
    if (this.#isWrapper(file)) return "__thisModule";
    const made = `new __Module(${quote(this.#filenameOf(file))}${file.format === "cjs" ? ", null, true" : ""})`;
    return this.#declare(this.#names.nameFor(file, "self"), this.#features.RELATIVES ? made : "{ exports: {} }");
  }
  /** What Bun's function around a file has under that name. */
  #given(file: File, name: string) {
    if (name === "__filename" || name === "__dirname")
      return quote(name === "__dirname" ? dirname(file.path) : file.path);
    if (name === "require")
      return file.isOwn && this.#features.COMPUTES ? `${this.#self(file)}.require` : "import.meta.require";
    if (file.format === "cjs" && name === "module") return this.#self(file);
    if (file.format === "cjs" && name === "exports") return `${this.#self(file)}.exports`;
  }
  #requirer(file: File) {
    return (this.#live.add(file), this.#required.add(file), this.#names.nameFor(file, "require"));
  }
  #namespaceGetter(file: File) {
    return (this.#imported.add(file), `() => ${this.#use(this.#names.namespace(file))}`);
  }
  #reached = new Map<File, (file: File, at: number) => boolean>();
  #units = new Map<File, ReturnType<typeof unitsIn>>();
  /** It only leaves out the functions that nothing below that module can get hold of. */
  #reachedBy = (module: File) => {
    const unitsOf = (file: File) => this.#units.getOrInsertComputed(file, () => unitsIn(file.text, file.body));
    const exportsOf = (file: File) =>
      [...reach([file], f => f.stars.map(star => star.target))].flatMap(f => [...f.exports.keys()]);
    const aliasesOf = ({ imports, exports }: File) =>
      [...imports, ...exports].map(([name, from]) => ({
        names: [name],
        words: typeof from === "string" ? [from] : from.name ? [from.name] : exportsOf(from.request.target),
      }));
    const loaded = [...reach([module], f => this.graph.targetsOf(f, "statement", "require", "import"))];
    const units = loaded.flatMap(unitsOf);
    const whole = new Set(loaded.flatMap(f => this.graph.targetsOf(f, "require", "import")));
    const reached = unitsReached(
      [
        { names: [], words: [...whole].flatMap(exportsOf) },
        ...units.filter(u => u.acts || u.awaits || !u.names.length),
      ],
      [...units, ...loaded.flatMap(aliasesOf)],
    );
    const sites = new Set<unknown>();
    for (const unit of units) if (reached.has(unit) && unit.words.includes("import")) sites.add(unit);
    return (file: File, at: number) => unitsOf(file).some(u => u.start <= at && at < u.end && sites.has(u));
  };
  /** The modules that may be waiting for that `import()`. */
  #gated(file: File, { start }: Node) {
    const leadsHere = (other: File) =>
      other === file ||
      (!this.#flat.has(other) && this.#reached.getOrInsertComputed(other, this.#reachedBy)(file, start));
    const guessed = this.#files.flatMap((other, n) => (other.awaits && leadsHere(other) ? n : []));
    return `[${this.#followsLeads ? [this.#numbers.get(file), ...guessed] : guessed}]`;
  }
  #call(file: File, { name, kind, target, node, isDeferred }: Request) {
    const { RELATIVES, COMPUTES, CACHE, HOOKS } = this.#features;
    const [n, self] = [this.#numbers.get(target), () => (RELATIVES ? this.#self(file) : "")];
    if (target.text === "__Module" && kind === "require") return target.text;
    if (
      HOOKS &&
      file.isOwn &&
      kind !== "import" &&
      (target.format !== "host" || this.graph.spells(/_resolveFilename|prototype\.require/))
    )
      return;
    if (this.graph.hasPlugins && file.isOwn) {
      if (kind === "resolve" && (COMPUTES || target.format === "host"))
        return `__resolveName(${quote(name)}, ${quote(this.#pathOf(file))})`;
      if (kind === "require" && COMPUTES && node.callee.object?.meta) return;
    }
    if (isDeferred && target.format !== "host") return `__importDeferred(${n}, ${this.#namespaceGetter(target)})`;
    if (this.#forms.has(target))
      return kind === "import" ? `__importForm(${n}, ${this.#gated(file, node)})` : `__loadForm(${n}, ${self()})`;
    // As Bun's printer has it. A computed name gives a namespace.
    if (kind === "import" && !isDeferred && name === "bun" && target.format === "host")
      return "globalThis.Promise.resolve(globalThis.Bun)";
    if (kind === "import" && target.format === "host" && this.#patched.has(hostName(target))) {
      const host = this.#hostsLike(target)[0];
      return `__importBuiltin(${this.#names.nameFor(host, "copy")}).then(() => ${this.#names.namespace(host).name})`;
    }
    if (kind === "import")
      return (
        target.format !== "host" &&
        `__loadLater(${n}, ${this.#gated(file, node)}).then(${this.#namespaceGetter(target)})`
      );
    if (kind === "resolve")
      return target.isBroken
        ? target.text
        : target.format === "host" && !isOfBun(name)
          ? `import.meta.require.resolve(${quote(name)})`
          : quote(target.path);
    if (target.format === "host") {
      const loaded = `${/^[./]/.test(name) || file.innerNames.has("__module") || file.variables.has("__module") ? "import.meta.require" : "__module"}(${quote(name)})`;
      return CACHE && file.isOwn && !/^\.|:/.test(name)
        ? `(__strangers.get(${quote(name)})?.exports ?? ${loaded})`
        : loaded;
    }
    const maker = node.callee.v?.initializer ?? node.callee;
    if (COMPUTES && maker.callee && file.makers.has(maker)) return;
    return `${this.#requirer(target)}(${self()})`;
  }
  #editMeta(file: File, n: Node) {
    const [key, path] = [memberOf(n) ?? "", this.#pathOf(file)];
    const known = { ...metaOf(path), main: file === this.graph.entry };
    known.url += file.query;
    const resolve = `(name => __resolveURL(name, ${quote(path)}))`;
    if (key === "require" || setsRequire(n)) this.#replace(file, n.parent, this.#given(file, "require")!);
    else if (Object.hasOwn(known, key)) this.#replace(file, n.parent, quote(known[key as "url"]));
    else if (key === "resolve" && n.parent.parent.arguments?.length === 1) this.#replace(file, n.parent, resolve);
    else if (!(key in import.meta) && file !== this.graph.entry) {
      const above = `{ __proto__: null, ${literalOf(known).slice(1, -1)}, resolve: ${resolve}, require: ${this.#isWrapper(file) ? "import.meta.require" : this.#given(file, "require")}, get env() { return process.env; } }`;
      this.#replace(file, n, this.#declare(this.#names.nameFor(file, "meta"), `Object.create(${above})`));
    }
  }
  #editGlobal(file: File, n: Node) {
    const [{ name, parent: p }, isWrapper] = [n, this.#isWrapper(file)];
    const isMain = file === this.graph.entry && file.format === "cjs";
    if (name === "module" && isMainTest(p)) return this.#replace(file, p, `${isMain === (p.operator[0] === "=")}`);
    if (name === "require" && (p.isReplaced || p.parent?.isReplaced || isMainTest(p.parent))) return;
    if (this.#features.RELATIVES && /^(require\.main|process\.mainModule)$/.test(`${name}.${memberOf(n)}`))
      return this.#replace(file, p, name === "require" ? "__mainModule" : "__processMain");
    if (isWrapper && (file.seesWrapper || name === "exports" || name === "module")) return;
    const value = this.#given(file, name);
    if (value && isWrapper) this.#locals.getOrInsert(file, new Set()).add(`var ${name} = ${value};`);
    else if (value) this.#replace(file, n, this.#declare(this.#names.nameFor(file, `given ${name}`, name), value));
  }
  #edit(file: File) {
    const { COMPUTES } = this.#features;
    const mayShake =
      file.format === "esm" &&
      !file.disposes &&
      !file.freeNames.has("eval") &&
      !(file.isOwn && this.#names.exposed.has(file));
    for (const { id } of mayShake ? file.body.flatMap(s => s.declarations ?? s) : [])
      if (id?.v && !isDefault(id.name) && this.graph.host.isDropped(file.path, id.name)) this.#unneeded.set(id.v, []);
    const ifNeeded = (n: Node, edit: () => void) => this.#unneeded.get(unitOf(n).id?.v)?.push(edit) ?? edit();
    for (const request of file.requests.filter(request => request.node))
      ifNeeded(request.node, () => {
        const text = this.#call(file, request);
        if (text) this.#replace(file, Object.assign(request.node, { isReplaced: true }), text);
      });
    for (const n of file.identifiers)
      ifNeeded(n, () => {
        if (n.v) this.#isWrapper(file) || this.#editVariable(file, n);
        else if (file.imports.has(n.name)) this.#editImport(file, n, file.imports.get(n.name)!);
        else this.#editGlobal(file, n);
      });
    for (const n of file.metas) ifNeeded(n, () => this.#editMeta(file, n));
    for (const n of file.makers.keys())
      if (n.callee && !this.#features.HOOKS)
        COMPUTES ? this.#replace(file, n.callee, "__createLoader") : this.#replace(file, n, "0");
    for (const n of file.isOwn ? file.computedImports : [])
      this.#out.edit(
        file,
        n.start,
        n.start + "import(".length,
        `__importName(${quote(this.#pathOf(file))}, ${file.defers(n) ? null : this.#gated(file, n)}, `,
      );
    if (file.freeNames.has("eval") && !this.#isWrapper(file)) this.#showNames(file);
    if (file.isOwn || this.#lacksBuiltin(file)) this.#checkImports(file);
  }
  /** The text of an `eval` knows the variables as they were written. */
  #showNames(file: File) {
    const members: string[] = [];
    for (const [local, imported] of file.imports) {
      const value = this.#read(this.#names.follow(imported), file, local);
      if (value !== local) members.push(`get ${local}() { return ${value}; }`);
    }
    for (const [local, v] of file.variables) {
      const b = this.#names.variable(file, v);
      const check = this.#names.check(b, local);
      if ((check || b.name !== local) && !isDefault(local))
        members.push(
          `get ${local}() { return ${check}${b.name}; }, set ${local}(__value) { ${check}${b.name} = __value; }`,
        );
    }
    for (const { name, v, parent: p } of file.identifiers) {
      if (name !== "eval" || v || p.callee?.name !== name || !p.arguments.length) continue;
      if (p.optional || p.arguments[0].type === "SpreadElement") continue;
      const text = constantOf(p.arguments[0]);
      const isNamed = typeof text === "string" ? mayName(text) : () => true;
      const wanted = members.filter(member => isNamed(member.slice(4, member.indexOf("("))));
      if (wanted.length) this.#out.edit(file, p.end - 1, p.end, `, { ${RENAMED}: true, ${wanted} })`);
    }
  }
  #lacksBuiltin({ imports }: File) {
    const texts = () => this.#files.map(file => file.text);
    return imports
      .values()
      .some(
        ({ name, request: { target } }) =>
          name &&
          target.format === "host" &&
          isMissing(name, target.path, texts) &&
          !texts().some(text => mayExtend(text, target.path)),
      );
  }
  #checkImports(file: File) {
    const check = ({ which }: Resolution, missing: string, ambiguous: string) => {
      if (typeof which === "number" && which > 0) return;
      // The bundler says what is wrong with a program that cannot start.
      if (typeof which === "number" && inOrder([this.graph.entry]).includes(file)) throw new NeedsBundler();
      this.#atLink(file, `if (${which} < 1) __refuseLink(${which} ? ${quote(ambiguous)} : ${quote(missing)});`);
    };
    const isTyped = /\.[cm]?tsx?$/.test(file.path);
    for (const [name, from] of isTyped ? [] : file.exports) {
      const { request } = (typeof from === "string" ? file.imports.get(from) : from) ?? {};
      if (request?.target.isOwn)
        check(
          this.#names.resolve(file, name),
          `export '${name}' not found in '${request.name}'`,
          `Cannot export '${name}' multiple times in '${request.name}'`,
        );
    }
    for (const [local, imported] of file.imports) {
      const [{ name }, { target }] = [imported, imported.request];
      if (!file.identifiers.some(n => n.name === local) && (isTyped || !target.isOwn)) continue;
      const where = `in module '${fullName(this.#pathOf(target))}'.`;
      const missing =
        name === "default" ? `Missing 'default' export ${where}` : `Export named '${name}' not found ${where}`;
      if (name === "default" && this.#shares && target.isOwn && target.format === "cjs")
        this.#atLink(file, `if (__modules[${this.#numbers.get(target)}].isEmpty) __refuseLink(${quote(missing)});`);
      check(
        this.#names.follow(imported, local),
        missing,
        `Export named '${name}' cannot be resolved due to ambiguous multiple bindings ${where}`,
      );
    }
  }

  // Namespaces and tables

  #makeNamespace(file: File) {
    const { name } = this.#names.namespace(file);
    const sources = [...reach([file], f => f.stars.map(star => star.target))];
    const keys = new Set(sources.flatMap(f => [...f.exports.keys(), ...namesOf(f)]));
    if (file.format === "data") keys.add("default");
    const rules: [string, Rule][] = [];
    const members = [...keys].sort().flatMap(key => {
      const found = this.#names.resolve(file, key);
      for (const b of found.candidates) if (b.isNamespace) this.#passed.add(b.file);
      if (found.candidates.some(b => b.file.format === "host"))
        rules.push([key, ruleForBuiltins(this.graph.host.sealed)]);
      return found.which ? { key: keyOf(key), which: found.which, value: this.#read(found, file, key) } : [];
    });
    const copies = sources
      .filter(f => f.format === "cjs")
      .map(f => (this.#live.add(f), this.#copied.add(f), this.#names.nameFor(f, "copy")));
    if (file.format === "cjs") return this.#declare(name);
    this.#exportRules.set(file, rules);
    if (copies.length || members.some(m => typeof m.which === "string")) {
      const known = members.map(m => `${m.key}: [${m.which} > 0, () => ${m.value}]`);
      return this.#atLink(
        file,
        `${this.#declare(name)} = __mergedNamespace({ __proto__: null, ${known} }, [${copies}]);`,
      );
    }
    const getters = members.flatMap(m => (m.which === -1 ? [] : `\n  get ${m.key}() { return ${m.value}; }`));
    this.#declare(name, `__namespace({ __proto__: __aboveNamespaces,${getters} })`);
  }
  /** See src/namespaces.ts. The namespace of a CommonJS file is marked where it is made. */
  #markNamespaces() {
    const [live, passed, { REFLECTS, RUNS_DISK, COMPUTES }] = [[...this.#live], this.#passed, this.#features];
    if (REFLECTS || !(RUNS_DISK || live.some(file => DESCRIBES.test(file.text)))) return passed.clear();
    for (const file of live)
      for (const { node, kind, target } of file.requests)
        if (
          node &&
          (kind === "import" || (kind === "require" && isModule(target))) &&
          isPassedIn(file, node, kind === "import")
        )
          passed.add(target);
    if (live.some(file => file.computedImports.some(n => isPassedIn(file, n, true))))
      for (const file of this.#imported) passed.add(file);
    if (COMPUTES) for (const file of this.#required) if (isModule(file)) passed.add(file);
    const marks = new Map<string, string>();
    for (const [file, rules] of this.#exportRules) {
      if (!passed.has(file)) continue;
      const usual = !file.isOwn && this.graph.isCyclic(file) ? Rule.ONCE_DEFINED : Rule.DATA;
      marks.set(this.#names.namespace(file).name, rulesOf(usual, rules));
    }
    const withMark = (statement: string) =>
      statement.replace(/^((?:var )?(\S+) = )(__(?:namespace|mergedNamespace)\(.*\));/s, (all, start, name, value) =>
        marks.has(name) ? `${start}__withRules(${marks.get(name)}, ${value});` : all,
      );
    this.#declarations = new Set(this.#declarations.values().map(withMark));
    for (const [file, statements] of this.#links) this.#links.set(file, new Set(statements.values().map(withMark)));
  }
  #tables() {
    const { graph } = this;
    const { COMPUTES, computesImports, requiresAnything, importsAnything } = this.#features;
    // Data that the program may write, or can only have found from the working directory, is its input.
    const hasInputs =
      graph.spells(/writeFile|\bBun\.write\(/) ||
      (!this.#features.HOOKS && !graph.spells(/\b__(dir|file)name\b|[rR]equire\.resolve\b|\.filename\b/));
    const [names, lines] = [new Map<string, number>(), new Set<string>()];
    const own = this.#files.filter(file => file.isOwn && file.loader && !this.#partial.has(file));
    const askers = own.filter(file => file.computedImports.length || file.loaders.length || file.makers.size);
    /** Where the loader takes a name to lead. That is not the file's path if it leaves or enters the entry's directory. */
    const landing = (from: File, name: string) => join(dirname(this.#pathOf(from)), name);
    const keyAt = (from: File, kind: string, name: string) =>
      `${kind} ${kind === "require" ? this.#filenameOf(from) : this.#pathOf(from)} ${name}`;
    /** The paths under which the loader finds each file. */
    const places = new Map<string, string[]>();
    const add = (file: File, kind: string) => {
      const n = this.#numbers.get(file)!;
      const forms = this.#files.filter(other => other.path === file.path && other.query === file.query);
      const plain = this.#numbers.get(forms.find(form => form.isPlain) ?? forms[0])!;
      const paths = [
        this.#pathOf(file),
        virtualPath(file.path, graph.entry.path),
        ...(this.#knowsRealPaths ? [file.path] : []),
      ];
      for (const path of paths) names.set(path + file.query, plain);
      if (graph.asksForTypes && file.loader === "code") names.set(`code ${plain}`, plain);
      if (isPassedOver(file.path)) for (const path of paths) names.set(`main ${dirname(path)}`, plain);
      const landings = (file.isOwn ? askers : []).map(from => landing(from, relative(dirname(from.path), file.path)));
      for (const path of landings) names.getOrInsert(path + file.query, plain);
      places.set(file.path, [...new Set([...paths, ...landings])]);
      for (const form of forms.length > 1 ? forms : [])
        names.set(
          `${form.form ? "import" : "require"} ${form.form === "import" ? "" : form.loader} ${plain}`,
          this.#numbers.get(form)!,
        );
      if (
        this.#knowsRealPaths &&
        hasInputs &&
        file.format === "data" &&
        file.isOwn &&
        basename(file.path) !== "package.json"
      )
        lines.add(`__inputs.push(${quote(file.path)});`);
      lines.add(
        kind === "require"
          ? `__requirers.set(${n}, ${this.#requirer(file)});`
          : `__namespaces.set(${n}, ${this.#namespaceGetter(file)});`,
      );
    };
    for (const [file, forms] of this.#forms) {
      const n = this.#numbers.get(file);
      lines.add(
        `__addForms([${forms.map(form => this.#numbers.get(form))}], [${forms.map(({ form }) => ["typed", "json"].indexOf(form) + 1)}]);`,
      );
      (add(file, "require"), add(file, "import"));
      if (file.format === "data") lines.add(`__values.set(${n}, ${this.#names.nameFor(file, "data")});`);
    }
    for (const { from, name, path } of COMPUTES ? graph.resolved : [])
      for (const key of name[0] === "." ? [landing(from, name), join(dirname(from.path), name)] : [name])
        // A name that means several packages has no answer here.
        if (key !== name || graph.resolved.every(other => other.name !== name || other.path === path))
          lines.add(`__resolved.set(${quote(key)}, ${quote(path)});`);
    if (this.#features.HOOKS)
      lines.add(
        `__installHooks(${quote(Object.keys(require("node:module")).filter(key => key !== "prototype" && graph.spells(RegExp(`\\b${key}\\b`))))});`,
      );
    if (
      this.#relatives.showsMain ||
      (graph.spells(/(?<!\bprocess\.)\bmainModule\b|\b(eval|Function|constructor)\(["'`][^]*\bmainModule\b/) &&
        graph.entry.format === "cjs")
    )
      lines.add(SHOW_MAIN);
    if (this.#relatives.listsMembers || (requiresAnything && graph.spells(LISTS_MEMBERS)))
      lines.add("__showMembers();");
    const forwarders = this.#relatives.forwarders(this.#filenameAt);
    if ((this.#features.FORWARDS = !!forwarders)) lines.add(forwarders);
    if (this.#features.LENDS) lines.add(this.#lend());
    for (const [kind, computes, isWide] of [
      ["require", COMPUTES, requiresAnything],
      ["import", computesImports, importsAnything],
    ] as const)
      for (const file of computes ? own : []) {
        if (isWide) add(file, kind);
        for (const { name, kind: how, target, type } of [
          ...(graph.guesses.get(file) ?? []),
          ...file.requests.filter(r => isWide || !r.node),
        ]) {
          if (
            !target.loader ||
            this.#partial.has(target) ||
            (how !== kind && !(isWide && (target.isOwn || how === "require")))
          )
            continue;
          add(target, kind);
          const n = this.#numbers.get(target)!;
          const fileFor = (from: File) => resolveName(name.split("?")[0], from.path, kind === "require");
          // The other kind of request has other conditions, and another order of extensions.
          if (how !== kind && fileFor(file) !== target.path) continue;
          if (/^[^./]/.test(name) && !names.has(`${kind} ${name}`)) {
            names.set(`${kind} ${name}`, n);
            for (const from of askers)
              if ((fileFor(from) ?? fileFor(file)) !== fileFor(file))
                names.getOrInsert(keyAt(from, kind, name), ABSENT);
          }
          const strays =
            name[0] === "." && landing(file, name) !== virtualPath(join(dirname(file.path), name), graph.entry.path);
          if (strays) names.getOrInsert(landing(file, name), n);
          const key = keyAt(file, kind, name);
          if (names.get(key) === ABSENT || (!type && (strays || !basename(target.path).startsWith(basename(name)))))
            names.set(key, n);
        }
      }
    // A shorter name of a file may mean another one, which the executable lacks.
    for (const [path, keys] of COMPUTES || computesImports ? places : [])
      for (const [ending, by] of SHORTER.filter(([ending]) => ending.test(path)))
        for (const kind of ["require", "import"]) {
          const name = path.replace(ending, by);
          const meant = resolveName(
            `./${basename(name)}${by === "/" ? by : ""}`,
            name.replace(/\/$/, ""),
            kind === "require",
          );
          if (meant && !places.has(meant))
            for (const key of keys)
              if (ending.test(key)) names.getOrInsert(`${kind} ${key.replace(ending, by)}`, ABSENT);
        }
    return [...names.entries().map(([key, n]) => `__names.set(${quote(key)}, ${n});`), ...lines].join("\n");
  }

  // Files

  get #requiresModules() {
    return this.#required.values().some(isModule) || this.#forms.size > 0;
  }
  /** The statements that give the imports from a file their values. */
  #make(file: File) {
    const members = [...(this.#names.members.get(file) ?? [])];
    const isLoaded =
      this.#usedNamespaces.has(file) ||
      this.#files.some(other => other.requests.some(r => r.kind === "statement" && r.target === file));
    if (file.format === "esm" || !this.#live.has(file) || !isLoaded) return;
    const read = (from: string, key: string) => (keyOf(key) === key ? `${from}.${key}` : `${from}[${quote(key)}]`);
    const heedsMark = file.format === "cjs" && !isInModulePackage(file.path);
    // Bun runs every getter.
    const hasGetters = (other: File) => other.isOwn && GETTERS.test(other.text);
    const isCopied =
      this.#copied.has(file) ||
      (file.format === "cjs" &&
        file.isOwn &&
        reach([file], f => this.graph.targetsOf(f, "require"))
          .values()
          .some(hasGetters));
    const copy = isCopied && this.#declare(this.#names.nameFor(file, "copy"));
    const isData = file.format === "data";
    const loaded =
      isData && this.#forms.has(file)
        ? `__valueOfForm(${this.#numbers.get(file)})`
        : `${this.#names.nameFor(file, isData ? "data" : "require")}()`;
    const mayBeGone = this.#shares && file.isOwn && !isData;
    let text = `const __value = ${mayBeGone ? "__isGone ? void 0 : " : ""}${loaded};`;
    // A load inside of the file has made its record already. An import() of it from under a `require` replaces that.
    if (this.graph.nesting.length)
      text += `if (__modules[${this.#numbers.get(file)}].steps.record.isDone && !__modules[${this.#numbers.get(file)}].isAskedFor) return${copy ? " void __exportsOf(__value, false)" : ""};`;
    if (copy)
      text += `${copy} = ${mayBeGone ? "__isGone ? Object.create(null) : " : ""}__exportsOf(__value, ${heedsMark});`;
    for (const [key, { name, flag }] of members) {
      const has = copy ? `${quote(key)} in ${copy}` : `__isObject(__value) && Object.hasOwn(__value, ${quote(key)})`;
      const value =
        copy || key !== "default"
          ? read(copy || "__value", key)
          : heedsMark
            ? `${has} && __value.__esModule${this.#requiresModules ? " && !__marked.includes(__value)" : ""} ? __value.default : __value`
            : "__value";
      text += `\n${flag ? `if (${this.#declare(flag)} = ${has}) ` : ""}${this.#declare(name)} = ${isData && key === "__esModule" ? true : value};`;
    }
    if (copy && this.#usedNamespaces.has(file)) {
      const made = `__copiedNamespace(${copy})`;
      const value = this.#passed.has(file) ? `__withRules(${rulesOf(Rule.DATA)}, ${made})` : made;
      text += `${this.#names.namespace(file).name} = ${value};`;
    }
    return text;
  }
  /** The members of data that nothing reads stay out of the executable. */
  #dataOf(file: File) {
    const [keys, value] = [new Map(this.#names.members.get(file)), file.value as any];
    // Its uses may all have been in branches that are gone.
    for (const [key, b] of keys) if (!this.#keysRead.has(b)) keys.delete(key);
    const isWhole = this.#required.has(file) || keys.has("default");
    if (keys.has("default") && file.isOwn && !file.text && !this.#required.has(file)) {
      const uses = [...keys].flatMap(([key, b]) => (key === "default" ? (this.#keysRead.get(b) ?? []) : [[key]]));
      return literalWithoutUnread(literalOf(value), uses);
    }
    return file.text || literalOf(isWhole ? value : Object.fromEntries(keys.keys().map(key => [key, value?.[key]])));
  }
  #emitRequirer(file: File, isImported: boolean) {
    const [out, n] = [this.#out, this.#numbers.get(file)];
    const whole = { start: 0, end: file.text.length };
    const data = file.format === "data" && this.#names.nameFor(file, "data");
    if (data)
      out.add(
        isImported && this.#required.has(file)
          ? `var ${data} = ((make, value) => isNew => isNew ? make() : value ??= make())(() => (${this.#dataOf(file)}));\n`
          : `var ${data} = () => (${this.#dataOf(file)});\n`,
      );
    if (data && !this.#required.has(file)) return;
    out.add(`var ${this.#names.nameFor(file, "require")} = __commonJS(`);
    if (file.format === "cjs" && this.#flat.has(file)) return out.add(`() => {}, ${n}, false, ${this.#self(file)});\n`);
    const params = ["exports", "module"].map(name =>
      /let|const/.test(file.variables.get(name)?.kind!) ? `__${name}` : name,
    );
    out.add(
      `function(${params.join(", ")}${this.#features.RELATIVES ? ", __thisModule" : ""}) {${file.isSloppy ? `"use sloppy";` : ""}\n`,
      file,
    );
    for (const [module, twin] of this.#twins) {
      const k = this.#numbers.get(module);
      if (twin === file && this.#live.has(module))
        out.add(`if (!__runsAs(${n}, ${n})) return __loadNow(${k});\n`, file);
    }
    if (data && !isModule(file)) out.add(`module.exports = ${data}(${file.isOwn});`);
    else if (isModule(file)) {
      const { name } = this.#names.namespace(file);
      out.add(
        `__loadNow(${n}); __mark(${name}); module.exports = ${this.graph.files.some(f => f.exports.has("module.exports")) ? `${name}["module.exports"] ?? ` : ""}${name};`,
      );
    } else if (file.seesWrapper) {
      const [require, filename, directory] = ["require", "__filename", "__dirname"].map(name =>
        this.#given(file, name),
      );
      out.add(`(function(${params[0]}, require, ${params[1]}, __filename, __dirname) {`).copy(file, whole);
      out.add(`}).call(${params[0]}, ${params[0]}, ${require}, ${params[1]}, ${filename}, ${directory});`);
    } else out.add([...(this.#locals.get(file) ?? [])].join(""), file).copy(file, whole);
    out.add(`}, ${n}, ${isModule(file)});\n`);
  }

  #unitsOf(file: File): Node[] {
    return file.body.flatMap(s => s.declarations ?? s).filter(s => !s.directive && !this.#unneeded.has(s.id?.v));
  }
  /** Whether the build can make it ahead of its turn, which only the checks of dead zones could show. */
  #isInert(n: Node): boolean {
    if (!isClass(n)) return isFunction(n) || (n?.type === "Literal" && !n.regex);
    const { superClass: base } = n;
    const isGlobal = (n: Node, pattern: RegExp) => !n?.v && !this.#meanings.has(n) && pattern.test(n?.name);
    return (
      (!base ||
        this.#hoisted.has(this.#meanings.get(base)!) ||
        isGlobal(base, /^((Type|Range|Syntax)?Error|Map|Set|Array)$/)) &&
      n.body.body.every(
        (m: Node) =>
          m.key &&
          (!m.computed || isGlobal(m.key.object, /^Symbol$/)) &&
          (!m.static || !m.value || this.#isInert(m.value)),
      )
    );
  }
  /** Its variables and functions are at the top level, and the rest is in a function. */
  #emitWrapped(file: File) {
    const [out, names] = [this.#out, this.#names];
    for (const { start, parent, declarations } of file.body.flatMap(s => (s.kind ? [] : variablesIn(s))))
      out.edit(file, start, declarations[0].start, parent.left ? "" : "0, ");
    for (const { start, end } of this.#stepped.get(file) ?? []) {
      out.edit(file, start, start + "await".length, "(yield (");
      out.edit(file, end, end, "))");
    }
    const head = this.#stepped.has(file) ? "function* ()" : file.awaits ? "async () =>" : "() =>";
    const [steps, moved] = [[] as Node[], new Set<Var>()];
    const fixed = file.freeNames.has("eval") ? /const/ : /let|const/;
    for (const s of this.#unitsOf(file)) {
      const [v, value] = [s.id?.v as Var, s.init ?? s];
      if (isFunction(s) || (v && !v.reassigned && fixed.test(v.kind) && this.#isInert(value))) {
        out
          .add(s.init ? "const " : "")
          .copy(file, s)
          .add(s.init ? ";\n" : "\n");
        moved.add(v);
        if (isClass(value)) this.#hoisted.add(v);
      }
      if (!isFunction(s)) steps.push(s);
    }
    for (const v of file.variables.values())
      if (!moved.has(v) && !this.#unneeded.has(v)) out.add(`var ${names.variable(file, v).name};\n`);
    const marks = new Set(file.variables.values().flatMap(v => (names.checked.has(v) ? [names.readyAt(file, v)] : [])));
    const mark = (at: number) => (marks.has(at) ? `${names.nameFor(file, "at")} = ${at};\n` : "");
    if (marks.size) out.add(`var ${names.nameFor(file, "at")} = 0;\n`);
    out.add(`var ${names.nameFor(file, "init")} = __esm(${head} {\n${mark(1)}`);
    for (const s of new Set([...steps.filter(isHoistedClass), ...steps])) {
      if (!s.id) out.copy(file, s).add("\n");
      else if (moved.has(s.id.v) || (!s.init && !isClass(s))) out.add("");
      else if (isClass(s))
        out
          .add(`${names.variable(file, s.id.v).name} = `)
          .copy(file, s)
          .add(";\n");
      else if (s.parent.kind.endsWith("using"))
        out.add(`${s.parent.kind} __used${s.start} = `).copy(file, s).add(";\n");
      else
        out
          .add(s.id.v ? "" : "(")
          .copy(file, s)
          .add(s.id.v ? ";\n" : ");\n");
      out.add(mark(s.end));
    }
    out.add("});\n");
  }
  #emitFlat(file: File) {
    const out = this.#out;
    // The compiler would put these classes in front of all modules.
    const first =
      file.isOwn && file.format === "esm" && this.#names.exposed.has(file) ? file.body.filter(isHoistedClass) : [];
    if (file.isSloppy) out.add(`"use sloppy";`);
    for (const s of first)
      out
        .add(`let ${this.#names.variable(file, s.id.v).name} = `)
        .copy(file, s)
        .add(";\n");
    for (const s of this.#unitsOf(file))
      if (s.parent.kind) out.add(`${s.parent.kind} `).copy(file, s).add(";\n");
      else if (!first.includes(s)) out.copy(file, s).add("\n");
    if (file.awaits && file !== this.graph.entry) out.add("await 0;\n");
  }
  #isReplaced(host: File, key: string) {
    return this.#replaced.get(hostName(host))?.has(key);
  }
  /** Whether a replacement may do more with `this` than to pass it on. */
  #needsThis(host: File) {
    const isOfHost = ({ kind, target }: Request) => kind === "require" && hostName(target) === hostName(host);
    return this.#files.some(
      file => file.isOwn && file.requests.some(isOfHost) && /(?<!\.(call|apply)\()\bthis\b/.test(file.text),
    );
  }
  /** With and without "node:". */
  #hostsLike(host: File) {
    const targets = this.#files.flatMap(file => file.requests.map(request => request.target));
    return [...new Set(targets.filter(other => other.format === "host" && hostName(other) === hostName(host)))];
  }
  /**
   * It has the same copies as the named imports. Its other members are only read on demand, which may start the engine.
   * Returns the statement that makes it at the first import, with the members that the program has added by then.
   */
  #makePatchedNamespace([host, ...others]: File[], keys: Set<string>) {
    const [names, module] = [this.#names, `__module(${quote(host.path)})`];
    const members = [...new Set([...namesOf(host), "default"])].sort().map(key => {
      const copy = keys.has(key) && names.resolve(host, key).candidates[0].name;
      return [keyOf(key), copy || (key === "default" ? module : `${module}.${key}`)];
    });
    const targets = [host, ...others].map(file => this.#declare(names.namespace(file).name));
    for (const file of [host, ...others]) names.namespaces.delete(file);
    const readers = members.map(([key, value]) => `${key}: [true, () => ${value}]`);
    return `${targets.join(" = ")} = __grownNamespace({ __proto__: null, ${readers} }, ${module});`;
  }
  /** Such members are read when their module is first imported, and not at the start. */
  #copyReplaced(hosts: File[]) {
    const [[host], copies] = [hosts, [] as string[]];
    const patched = this.#patched.get(hostName(host));
    const making = patched && this.#makePatchedNamespace(hosts, patched);
    for (const members of hosts.flatMap(file => this.#names.members.get(file) ?? []))
      for (const [key, { name }] of members)
        if (this.#isReplaced(host, key) && members.delete(key))
          copies.push(`${this.#declare(name)} = __module(${quote(host.path)}).${key};`);
    if (making) copies.push(making);
    if (!copies.length && !patched) return;
    const isCopied = this.#declare(this.#names.nameFor(host, "copied"));
    const copy = `if (!${isCopied}) { ${isCopied} = true; ${copies.join(" ")} }`;
    if (patched) this.#declare(this.#names.nameFor(host, "copy"), `() => { ${copy} }`);
    for (const file of copies.length ? this.#files : [])
      if (file.requests.some(r => r.kind === "statement" && hosts.includes(r.target))) this.#atLink(file, copy);
  }
  #emitHostImports() {
    const { members, namespaces } = this.#names;
    const targets = new Set(inOrder(this.#live).flatMap(file => file.requests.map(request => request.target)));
    const changed = new Set([...this.#replaced.keys(), ...this.#patched.keys()]);
    for (const file of targets) {
      if (file.format !== "host") continue;
      const hosts = changed.delete(hostName(file)) ? this.#hostsLike(file) : [];
      if (hosts.length) (this.#copyReplaced(hosts), targets.add(hosts[0]));
      const clauses = Array.from(members.get(file) ?? [], ([key, { name }]) =>
        key === "default" ? name : `{ ${key} as ${name} }`,
      );
      if (namespaces.has(file) && file.path === "bun") clauses.push(namespaces.get(file)!.name);
      else if (namespaces.has(file)) clauses.push(`* as ${namespaces.get(file)!.name}`);
      for (const clause of clauses) this.#out.add(`import ${clause} from ${quote(file.path)};\n`);
    }
  }
  /** What Bun does with the exports of the entry. */
  #ending() {
    const { entry } = this.graph;
    if (entry.format === "esm" && (this.#names.resolve(entry, "then").which as number) > 0)
      return `Promise.resolve(${this.#use(this.#names.namespace(entry))});`;
    if (!this.#files.some(file => /\bfetch\b/.test(file.text))) return "";
    const value = entry.exports.has("default")
      ? this.#read(this.#names.resolve(entry, "default"), entry, "default")
      : entry.format === "cjs" && /^module\.exports = /m.test(entry.text) && `${this.#requirer(entry)}()`;
    return value ? SERVE.replaceAll("__default", () => value) : "";
  }

  /** Edits what the entry leads to. */
  #editAll() {
    const [live, edited, namespaces, seen] = [this.#live, new Set<File>(), new Set<File>(), new Set<File>()];
    while (edited.size < live.size || !this.#needed.isDisjointFrom(this.#unneeded)) {
      for (const file of live.difference(edited)) {
        for (const other of inOrder([file], seen))
          if (other.isOwn || !this.graph.host.isDropped(other.path)) live.add(other);
        (edited.add(file), this.#edit(file));
      }
      for (const v of this.#needed) {
        for (const edit of this.#unneeded.get(v) ?? []) edit();
        this.#unneeded.delete(v);
      }
      for (const file of this.#required) if (isModule(file)) this.#use(this.#names.namespace(file));
      for (const file of this.#usedNamespaces)
        if (file.format !== "host" && !namespaces.has(file)) (namespaces.add(file), this.#makeNamespace(file));
    }
  }
  link() {
    const [{ entry, undeclared }, out, names, live] = [this.graph, this.#out, this.#names, this.#live];
    const [ending, tables] = [(live.add(entry), this.#ending()), this.#tables()];
    this.#editAll();
    this.#markNamespaces();
    const makes = new Map(this.#files.map(file => [file, this.#make(file)]));
    const linkOf = (file: File) => [...(this.#links.get(file) ?? [])].join("\n");
    const isWrapped = (file: File) => file.format === "esm" && live.has(file) && !this.#flat.has(file);
    if (entry.format === "cjs" && (this.#features.RELATIVES || makes.get(entry) || this.#required.has(entry)))
      this.#self(entry);

    const heading = (file: File) =>
      out.add(
        `\n// ${quote(relative("", file.path))
          .slice(1, -1)
          .replace(/[\u2028\u2029]/g, " ")}\n`,
      );
    const emitWrapped = (file: File) => {
      heading(file);
      if (isWrapped(file)) this.#emitWrapped(file);
      if (this.#required.has(file) || makes.get(file) || this.#isWrapper(file))
        this.#emitRequirer(file, !!makes.get(file));
    };
    this.#emitHostImports();
    out.addOwn(declarationsOf(undeclared, undeclared.size ? this.#files.map(file => file.text).join("") : ""));
    out.add([...this.#declarations].join(""));
    // A cycle comes in the order in which it is entered, for zones.ts.
    const starts = [...live].reverse().filter(file => file.isOwn || !isWrapped(file) || !this.graph.isCyclic(file));
    for (const file of inOrder([...starts, ...live])) if (live.has(file) && file !== entry) emitWrapped(file);
    emitWrapped(entry);

    const eager = inOrder([entry]);
    if (eager.some(file => file.isBroken && !this.#forms.has(file))) throw new NeedsBundler();
    const hasRecords =
      this.#features.RELATIVES ||
      this.#features.DEFERS ||
      this.#imported.size > 0 ||
      this.#files.some(file => isWrapped(file) || (isModule(file) && this.#required.has(file))) ||
      this.#shares;
    for (const [n, file] of hasRecords ? this.#files.entries() : []) {
      let body = isWrapped(file) && names.nameFor(file, "init");
      const twin = this.#twins.get(file)!;
      if (body && live.has(twin))
        body = `() => void (__runsAs(${this.#numbers.get(twin)}, ${n}) ? ${body}() : ${names.nameFor(twin, "require")}())`;
      const steps = [makes.get(file), linkOf(file)].map(text => (text ? `(__isGone) => {\n${text}\n}` : "void 0"));
      const run =
        body && file.awaits
          ? `${this.#stepped.has(file) ? "__stepping" : "__awaiting"}(${n}, ${body})`
          : body || (file.format === "esm" && !this.#flat.has(file) ? "() => {}" : "void 0");
      out.add(
        `__addModule(${quote(this.#filenameOf(file))}, [${file.dependencies.map(other => this.#numbers.get(other))}], ${!!body && file.awaits}, ${steps}, ${run});\n`,
      );
      const stated = file.requests.filter(r => r.kind === "statement" && r.target.format !== "host");
      if (stated.some(r => r.isDeferred))
        out.add(`__phases.set(${n}, [${stated.map(r => (r.isDeferred ? "~" : "") + this.#numbers.get(r.target))}]);\n`);
    }
    out.add(tables + "\n");
    const made = eager.flatMap(file => makes.get(file) ?? []);
    const hasTicks = this.#files.some(file => file.isOwn && file.format === "cjs" && /\bnextTick\b/.test(file.text));
    const pause = this.graph.startsWithJobs
      ? "await 0; await new Promise(resolve => process.nextTick(resolve));\n"
      : "";
    if (entry.format === "cjs")
      out.add(COMMON_JS_ENTRY + (this.#flat.has(entry) ? "" : `${names.nameFor(entry, "require")}(null);`));
    else if (this.graph.nesting.length)
      out.add(
        `var __loading = __startEntry(${!!pause});\n${pause ? `await __whenLoaded(__loading);\n${hasTicks ? pause : ""}` : "__stepEntry();\n".repeat(made.length)}__finishEntry(__loading);\n`,
      );
    else if (hasRecords)
      out.add(
        `var __loading = __startLoad(0, false);\n${"__loadNext(__loading);\n".repeat(made.length)}${pause}__finishLoad(__loading);\n`,
      );
    else out.add(made.map(text => `{\n${text}\n}\n`).join("") + eager.map(linkOf).join(""));
    const seen = new Set<File>();
    const start = (file: File) => {
      if (seen.has(file) || !seen.add(file)) return;
      const leadsToFlat = () => inOrder([file]).some(other => this.#flat.has(other) && !seen.has(other));
      const isFlat = this.#flat.has(file);
      if (!isFlat && file.format !== "esm") return;
      for (const other of file.prerequisites) if (isFlat || leadsToFlat()) start(other);
      if (isFlat && live.has(file)) (heading(file), this.#emitFlat(file));
      else if (
        !isFlat &&
        hasRecords &&
        (file === entry || !inOrder([file]).some(other => other.awaits && isWrapped(other)))
      )
        out.add(`__evaluate(${this.#numbers.get(file)}, []);\n`);
    };
    start(entry);
    if (isWrapped(entry) && eager.some(file => file.awaits)) out.add("await __completion(0);\n");

    const spells = (pattern: RegExp) => live.values().some(file => pattern.test(file.text));
    const setsMarks =
      spells(SETS_MARK) ||
      // As a key for Reflect.set or a computed store. Transpilers only define it, and compare keys with it.
      spells(/"__esModule"(?<![=!]= .{12})(?!, \{| [=!]=| in )/) ||
      (this.#requiresModules && spells(/\.__esModule = |\b__esModule: /));
    const origins = out.add(ending).finish({
      ...STATES,
      ABSENT,
      ...this.#features,
      AWAITS: this.#files.some(file => file.awaits && isWrapped(file)),
      LEADS: this.#followsLeads,
      CONTEXTS: spells(HAS_CONTEXTS),
      STEPS: this.#stepped.size > 0,
      MAIN: this.#filenameOf(entry),
      FORMS: this.#forms.size > 0,
      SHARES: this.#shares,
      TWINS: hasRecords && this.#twins.size > 0,
      NESTS: this.graph.nesting.length > 0,
      CYCLES: this.graph.mayRunEntryInside,
      MARKS: this.#requiresModules || setsMarks,
      SETS_MARKS: setsMarks,
      ASKS_IF_FROZEN: spells(ASKS_IF_FROZEN),
      READS_REQUIRERS: spells(READS_REQUIRERS),
    });
    for (const file of live) if (file.format === "cjs") origins.commonJS.add(shownPath(relative("", file.path)));
    return { origins, names: names.originalNames, renamed: out.renamed, inputs: Array.from(live, file => file.path) };
  }
}

export async function linkModules(host: Host) {
  let graph = new Graph(host);
  await graph.read();
  if (graph.spells(PLUGIN)) await (graph = new Graph(host, true)).read();
  const { COMPUTES, HOOKS, computesImports } = featuresOf(graph);
  if (COMPUTES || computesImports) await graph.readGuesses();
  if (HOOKS) graph.replaceHostModule();
  if (COMPUTES || computesImports) await graph.askForUnknownName();
  return new ModuleLinker(graph).link();
}
