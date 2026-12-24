// What a program asks of its module objects. Most have nothing but their exports, so that the types of files do not mix.

import { basename, dirname, join, relative } from "node:path";
import { homeOf, READS_PATHS } from "../loader";
import { children, isFunction, type Node, type Var } from "../scope";
import { hasInCode, testForCode } from "../skim";
import type { Edit } from "../sloppy";
import { constantOf, isTarget, keyOf } from "./file";
import { isOfBun, reach, resolveName } from "./graph";

export interface Family {
  entry: string;
  /** Whether the entry is CommonJS. Otherwise there is no main module. */
  hasMain: boolean;
  hasAssets: boolean;
  forwarding: Map<string, string[]>;
  requests: Map<string, { name: string; file: string; isRequired: boolean }[]>;
  textOf(path: string): string;
}
interface Value {
  /** "load" is the member `require` of a module object, and "require" is the variable. */
  type: "module" | "children" | "load" | "require";
  path: string;
  /** The steps from that file: "p" to a parent, "c" to a child, and a capital for any number of them. */
  route: string;
}

/** Where a module object may come from. */
export const SOURCES = /\bmodule\d*\b(?!\.exports\b)|\bmainModule\b|\.main\b|require(Value\(|\b(?!\())|\beval\(/g;
export const SHOW_MAIN = `Object.defineProperty(process, "mainModule", { get: () => __processMain, configurable: true });`;
const MEMBERS = /^(id|filename|paths?|loaded|parent|children|require)$/;
/** The variable that has the main module under each name, and the function that looks for it in any object. */
const WAYS_TO_MAIN: Record<string, string[]> = {
  main: ["__mainModule", "__mainOfLoader"],
  mainModule: ["__processMain", "__mainOfProcess"],
};
const IS_TEST = /^(Unary|Binary|If|While|DoWhile|For|Switch|Expression)(Expression|Statement)$/;
const TAKES_KEY = /(\bdefineProperty|\b__defProp\d*|\.hasOwn|[hH]asOwn\w*\.call|\.getOwnPropertyDescriptor)$/;
const PASSES_REQUIRE = /(?<!factory|function ?\w*)\((?:[^()\n]*, )?_*require(Value\d*\(\))?[,)](?! =>)/;
/** As in AOT, code from a string only finds the main module if the program names it or an evaluator. */
const SHOWS_MAIN = /\b(eval|Function|runIn\w+|mainModule|_*require\.main)\b/g;
/** It prints a module object, or lists its keys. */
export const LISTS_MEMBERS =
  /(\bconsole\.\w+\((.*, )?|\bBun\.inspect\(|\bfor \(.* in )(module\d*(\.parent)?|_*require\.main|process\.mainModule)[,)]/;
const PROCESS = /^(global(This)?\??\.)?process$/;
const CALLS_LOAD = /\.require(?:(?:\?\.)?\((?:"([^"\\]*)"\))?|\.(?:call|apply|bind)\(|")/g;
/** Packages have many other methods of that name. */
const SEEMS_MODULE = /(?:[mM]od(?:ule)?\d*|[pP]arent|[mM]ain|[cC]aller|(?<![\w$.])[\w$]{1,2})\??$/;
/** Not what computed.ts adds to a `require` that is passed on. */
const HAS_REAL_PATHS =
  /\b__(dir|file)name\b|[rR]equire\w*\.(resolve|cache)\b(?<!__requireValue\d*\(\) \{[^}]{0,300})|__resolveOwn/;
const OPENS_FILES = /"(node:)?(fs(\/promises|-extra)?|child_process|module)"|\bBun\.(file|spawn|write)/;
/** One of the program's files that is larger is taken for a bundle of packages, whose words say little. */
const MAX_WRITTEN = 200_000;
const quote = JSON.stringify;
const isOwn = (path: string) => !homeOf(path);
const keyIn = ({ computed, property, key = property }: Node): string | undefined =>
  key && (computed ? constantOf(key) : (key.name ?? key.value));
const further = (route: string, step: string) =>
  route.length < 2 ? route + step : route.includes(step.toUpperCase()) ? route : route + step.toUpperCase();

const callOf = (n: Node, p = n.parent) =>
  p.callee === n ? p : p.object === n && keyIn(p) === "call" && p.parent.callee === p ? p.parent : undefined;
const argumentsOf = (call: Node): Node[] => call.arguments.slice(+(keyIn(call.callee) === "call"));
/** The function that an expression surely is. The factory of UMD is a parameter. */
function functionOf(n?: Node): Node | undefined {
  if (!n || isFunction(n)) return n;
  const v: Var | undefined = n.v;
  if (!v || v.reassigned) return;
  if (v.kind !== "param") return v.kind === "self" ? v.fn.node : v.value && isFunction(v.value) ? v.value : undefined;
  const [outer, call] = [v.fn.node, callOf(v.fn.node)];
  return call && functionOf(argumentsOf(call)[outer.params.findIndex((param: Node) => param.v === v)]);
}

export class Relatives {
  /** The members that may be used. */
  keys = new Set<string>();
  /** Whether code from a string may ask `process` for the main module. */
  showsMain = false;
  listsMembers = false;
  #asked: Value[] = [];
  /** A name that is missing is computed. */
  #loads: (Value & { name?: string })[] = [];
  /** The files that may see the path of a module object. */
  #readers = new Set<string>();
  /** Those that use the `require` of one. */
  #lenders = new Set<string>();
  #parents?: Map<string, string[]>;
  /** The bundler passes over a file that only exports what it requires. This leads from it to that file. */
  #forwards = new Map<string, string>();
  constructor(private family: Family) {
    const { requests, forwarding } = family;
    const seen = new Set<string>();
    const isKnown = (path: string): boolean => {
      for (const name of requests.has(path) || seen.has(path) ? [] : (seen.add(path), forwarding.get(path) ?? [])) {
        const file = resolveName(name, path, true);
        if (!file || !isKnown(file)) continue;
        requests.set(path, [{ name, file, isRequired: true }]);
        return !!this.#forwards.set(path, file);
      }
      return requests.has(path);
    };
    forwarding.keys().forEach(isKnown);
  }
  #chainFrom = (path: string) => [
    ...reach([path], from => (this.#forwards.has(from) ? [this.#forwards.get(from)!] : [])),
  ];
  /** The function that puts those files back among the parents, if any could be missed. */
  forwarders(filenameOf: (path: string) => string) {
    if (!this.keys.has("parent")) return "";
    const targets = this.described.intersection(new Set(this.#forwards.values()));
    const found = new Map<string, string | undefined>();
    for (const [from, list] of this.family.requests)
      for (const { name, file, isRequired } of list.filter(({ file }) => targets.has(file))) {
        const chain = this.#chainFrom(resolveName(name, from, isRequired) ?? file);
        for (let at = chain.indexOf(file); at >= 0; at--)
          found.getOrInsert(`${filenameOf(chain[at])} ${isRequired ? filenameOf(from) : ""}`, chain[at - 1]);
      }
    const cases = Array.from(found, ([key, path]) =>
      path ? `    case ${quote(key)}: return new __Module(${quote(filenameOf(path))}, parent, true);\n` : "",
    ).join("");
    const key = 'filename + " " + (parent?.filename ?? "")';
    return cases && `function __parentFor(filename, parent) {\n  switch (${key}) {\n${cases}  }\n  return parent;\n}\n`;
  }

  #childrenOf = (path: string) => this.family.requests.get(path)?.flatMap(r => (r.isRequired ? r.file : [])) ?? [];
  #parentsOf = (path: string) => {
    for (const from of this.#parents ? [] : ((this.#parents = new Map()), this.family.requests.keys()))
      for (const file of this.#childrenOf(from)) this.#parents!.getOrInsert(file, []).push(from);
    return this.#parents!.get(path) ?? [];
  };
  /** The files that those values may stand for. They all have the same route. */
  #filesOf(values: Value[]) {
    const [{ route }] = values;
    const next = (steps: string) => (from: string) => [
      ...(/p/i.test(steps) ? this.#parentsOf(from) : []),
      ...(/c/i.test(steps) ? this.#childrenOf(from) : []),
    ];
    let files = new Set(values.map(value => value.path));
    for (const step of route.match(/[pc]/g) ?? []) files = new Set(files.values().flatMap(next(step)));
    return reach(files, next(route.replace(/[pc]/g, "")));
  }
  #homes?: Map<string | undefined, string[]>;
  #spellings = new Map<string | undefined, ReturnType<typeof spellingsIn>>();
  /** Of the files that may get what that one hands out: its parents, the program's own, and the packages next to it. */
  #spellingsNear(path: string) {
    const { requests, textOf } = this.family;
    const homes = (this.#homes ??= Map.groupBy(requests.keys(), homeOf));
    const below = (from: string) => requests.get(from)?.map(({ file }) => file) ?? [];
    const near = [path, ...below(path), ...below(path).flatMap(below)].map(homeOf);
    return Array.from(new Set([undefined, ...near, ...this.#parentsOf(path)]), place =>
      this.#spellings.getOrInsertComputed(place, () => spellingsIn(homes.get(place) ?? (place ? [place] : []), textOf)),
    );
  }
  /** From here on, only the spelling tells what is done with it. */
  #lose(from: string, { type, path, route }: Value) {
    if (type === "require") return;
    if (type === "load") return void this.#loads.push({ type, path, route });
    const [names, steps] = [new Set<string | undefined>(), new Set<string>()];
    for (const found of this.#spellingsNear(from)) {
      if (found.readers.length) this.#readers.add(from);
      for (const key of found.keys) (this.keys.add(key), steps.add(key[0].toUpperCase()));
      for (const name of found.names) names.add(name);
    }
    route += [...steps].sort().join("");
    this.keys.add("require").add("exports");
    this.listsMembers ||= LISTS_MEMBERS.test(this.family.textOf(from));
    this.#asked.push({ type, path, route });
    for (const name of names) this.#loads.push({ type, path, route, name });
  }
  /** Notes the use of a member, and gives what it leads to. */
  #read(from: string, value: Value, key?: string): Value | void {
    const { type, path, route } = value;
    if (type === "require") return key === "main" ? this.#main : undefined;
    if (type === "load") return key === "main" ? undefined : this.#lose(from, value);
    if (type === "children" && key === undefined) return { type: "module", path, route };
    if (type === "children" ? key !== "length" : key === undefined) return this.#lose(from, value);
    if (key === "constructor" || (key === "exports" && (route || path !== from))) this.keys.add(key);
    if (!MEMBERS.test(key!)) return;
    (this.keys.add(key!), this.#asked.push(value));
    if (/^(id|filename|paths?)$/.test(key!)) this.#readers.add(from);
    if (key === "require") return (this.#lenders.add(from), { type: "load", path, route });
    if (key !== "parent" && key !== "children") return;
    const next = { type: key === "parent" ? "module" : key, path, route: further(route, key[0]) } as const;
    return (this.#asked.push(next), next);
  }
  #hasSetter?: boolean;
  get #setsMain() {
    const { requests, textOf } = this.family;
    return (this.#hasSetter ??= requests
      .keys()
      .some(path => /\.mainModule (\?\?|\|\|)?= |"mainModule",/.test(textOf(path))));
  }
  #borrowers?: Set<string | undefined>;
  /** Whether it takes any `mainModule`, or the `main` of what seems to be the `require` of another file. */
  namesMain(n: Node, parent: Node, path: string) {
    const [key, { requests, textOf, hasMain }] = [n.type === "MemberExpression" && keyIn(n), this.family];
    if (key !== "main") return key === "mainModule";
    if (/(?<!webpack_|ncc\w*)require/i.test((n.object.property ?? n.object).name)) return true;
    if (!hasMain || !n.object.name || parent.object !== n || !MEMBERS.test(keyIn(parent)!)) return false;
    this.#borrowers ??= new Set(
      requests
        .entries()
        .flatMap(([from, list]) => (PASSES_REQUIRE.test(textOf(from)) ? list.map(r => homeOf(r.file)) : [])),
    );
    return this.#borrowers.has(homeOf(path));
  }
  get #main(): Value {
    const main = { type: "module", path: this.family.entry, route: "" } as const;
    return (this.#asked.push(main), main);
  }

  /**
   * Follows the module objects through resolved code of a file, and gives the edits that lead it to the main one.
   * `kindOf` knows the file's `module` and `require`, and `isShared` the variables that other code sees.
   */
  follow(
    path: string,
    source: string,
    roots: Node[],
    matters: (n: Node) => boolean,
    kindOf: (n: Node) => "module" | "require" | undefined,
    isShared: (v: Var) => boolean,
  ) {
    const { hasMain } = this.family;
    const text = (n: Node) => source.slice(n.start, n.end);
    const [seen, edits] = [new Map<unknown, Set<string>>(), new Map<Node, Edit[]>()];
    const work: [Node, Value][] = [];
    const isNew = (at: Node | Var, value: Value) => {
      const [known, key] = [seen.getOrInsert(at, new Set()), Object.values(value).join()];
      return !known.has(key) && known.add(key);
    };
    const flow = (n: Node, value: Value | void) => void (value && isNew(n, value) && work.push([n, value]));
    const lose = (value: Value) => void (isNew(roots[0], value) && this.#lose(path, value));
    const isProcess = (n: Node) => PROCESS.test(text(n)) && !(n.object ?? n).v;
    const isHolder = (n: Node, key: string) => (key === "main" ? kindOf(n) === "require" : isProcess(n));
    const mayBeProcess = (n: Node) => (n.name && !n.v) || /process/i.test(text(n) + text(n.v?.initializer ?? n));
    const takeMain = (n: Node) => {
      const [{ object, parent: p }, key] = [n, keyIn(n)!];
      const [variable, finder] = WAYS_TO_MAIN[key];
      if (isTarget(n)) {
        // That of `require` cannot be changed.
        if (!isHolder(object, key)) return;
        if (key === "main") return void edits.set(n, [[n.start, n.end, "({ get main() {} }).main"]]);
        const deletion: Edit = [p.start, p.end, `!(${variable} = void 0)`];
        if (hasMain) edits.set(n, [p.operator === "delete" ? deletion : [n.start, n.end, variable]]);
        return void (hasMain && this.#main);
      }
      if (isHolder(object, key) && (hasMain || key === "main" || !this.#setsMain))
        edits.set(n, [[n.start, n.end, hasMain ? variable : "(void 0)"]]);
      else if (!hasMain || p.callee === n || object.type === "Super" || (key === "mainModule" && !mayBeProcess(object)))
        return;
      else {
        const [closing, isOptional] = [source.slice(object.end, n.end).replace(/[^)]/g, ""), text(n).includes("?.")];
        // The rest of the chain is skipped as before.
        const link = !isOptional || p.object !== n || p.optional ? "" : p.computed ? "?." : "?";
        edits.set(n, [
          [n.start, n.start, `(${finder}(`],
          [object.end, n.end, `${closing}, ${isOptional}))${/^[.[]/.test(source[n.end]) ? link : ""}`],
        ]);
      }
      if (hasMain) flow(n, this.#main);
    };
    /** `const { main } = require` */
    const takeApart = ({ id, init, end }: Node, key: string) => {
      const at = hasMain && init ? id.properties.findIndex((p: Node) => keyIn(p) === key) : -1;
      if (at < 0 || (key === "mainModule" && !mayBeProcess(init))) return;
      const [p, [variable, finder]] = [id.properties[at], WAYS_TO_MAIN[key]];
      const found = isHolder(init, key) ? variable : `${finder}(holder)`;
      const members = id.properties
        .map(keyIn)
        .map((name?: string) => name && `${keyOf(name)}: ${name === key ? found : `holder[${quote(name)}]`}`);
      if (!members.every(Boolean) || !source.startsWith(" = ", id.end)) return;
      edits.set(p, [
        [id.end, id.end + " = ".length, ` = ((holder) => ({ ${members} }))(`],
        [end, end, ")"],
      ]);
      bind(p.value, this.#main);
    };
    const bind = (target: Node, value: Value | void): void => {
      if (!value) return;
      if (target.type === "AssignmentPattern") return bind(target.left, value);
      if (target.properties) {
        if (value.type === "require") return takeApart(target.parent, "main");
        for (const p of target.properties) bind(p.value ?? p, this.#read(path, value, keyIn(p)));
        return;
      }
      if (!target.v || isShared(target.v)) lose(value);
      if (target.v && isNew(target.v, value)) for (const { node } of target.v.refs) node.written || flow(node, value);
    };
    const giveBack = (fn: Node, value: Value) => {
      while (fn && !isFunction(fn)) fn = fn.parent;
      const v: Var | undefined = fn && (fn.type === "FunctionDeclaration" ? fn.id?.v : fn.parent.id?.v);
      if (!fn || fn.async || fn.generator || (v && isShared(v))) return lose(value);
      for (const { node } of [...(v?.refs ?? [{ node: fn }]), ...(fn.fn.self?.refs ?? [])])
        callOf(node) ? flow(callOf(node), value) : lose(value);
    };
    const pass = (call: Node, n: Node, value: Value) => {
      const { callee } = call;
      if (callee.name === "Object") return flow(call, value);
      const [first, key] = [call.arguments[0] === n, constantOf(call.arguments[1])];
      if (first && key && TAKES_KEY.test(text(callee).slice(-40))) return void this.#read(path, value, key);
      if (first && keyIn(callee) === "call" && !isFunction(callee.object) && /require/i.test(text(callee))) return;
      // computed.ts has seen to that one.
      if (/^__withRequire\d*$/.test(callee.name)) return;
      const [fn, given] = [functionOf(keyIn(callee) === "call" ? callee.object : callee), argumentsOf(call)];
      const [at, vars] = [given.indexOf(n), fn && [...fn.fn.scope.vars.values()]];
      if (!fn || at < 0 || [...given, ...fn.params].some(other => /^(Spread|Rest)/.test(other.type))) lose(value);
      else if (vars.some((v: Var) => v.kind === "arguments" && v.refs.length)) lose(value);
      if (fn?.params[at]) bind(fn.params[at], value);
    };
    const use = (n: Node, value: Value) => {
      const [{ parent: p }, call] = [n, callOf(n)];
      if (call) value.type === "load" && this.#loads.push({ ...value, name: constantOf(argumentsOf(call)[0]) });
      else if (p.object === n && p.property) {
        if (value.type === "require") return keyIn(p) === "main" && takeMain(p);
        if (value.type === "children" && callOf(p) && /^(at|find|findLast|pop|shift)$/.test(keyIn(p)!))
          flow(p.parent, { ...value, type: "module" });
        if (hasFallback(p, path, this.family)) return;
        const next = this.#read(path, value, keyIn(p));
        if (!isTarget(p)) flow(p, next);
      } else if (p.operator === "in" && p.right === n) this.#read(path, value, constantOf(p.left));
      else if (p.operator === "instanceof") lose(value);
      else if (p.test === n || IS_TEST.test(p.type) || (p.operator === "&&" && p.left === n)) return;
      else if (/^(Chain|Logical|Conditional|Await)/.test(p.type)) flow(p, value);
      else if (p.type === "SequenceExpression") p.expressions.at(-1) === n && flow(p, value);
      else if (p.init === n) bind(p.id, value);
      else if (p.type.startsWith("Assignment")) (bind(p.left, value), p.operator && flow(p, value));
      else if (p.arguments) pass(p, n, value);
      else if (p.type === "ReturnStatement" || p.body === n) giveBack(p, value);
      else lose(value);
    };
    const visit = (n: Node) => {
      if (!matters(n)) return;
      const type = n.written ? undefined : kindOf(n);
      if (type) flow(n, { type, path, route: "" });
      else if (this.namesMain(n, n.parent, path)) takeMain(n);
      else if (n.id?.properties && n.init) takeApart(n, "mainModule");
      else if (evaluatesModule(n, source)) lose({ type: "module", path, route: "" });
      (n.shorthand ? [n.value] : children(n)).forEach(visit);
    };
    roots.forEach(visit);
    for (const [n, value] of work) use(n, value);
    return [...edits.values()].flat();
  }
  /** For the text of one of the program's own files. */
  noteStrings(path: string, text: string) {
    if (!this.family.hasMain || !text.includes("process.mainModule")) return;
    if (this.family.textOf(path).length > MAX_WRITTEN) return;
    const isCode = testForCode(text);
    if (text.matchAll(/process\.mainModule\b/g).every(({ index }) => isCode(index))) return;
    const { requests, textOf } = this.family;
    if (!requests.keys().some(other => isOwn(other) && hasInCode(textOf(other), SHOWS_MAIN))) return;
    this.showsMain = true;
    this.#lose(path, this.#main);
  }

  get isAsked() {
    return this.#asked.length > 0;
  }
  /** The files whose module objects need more than their exports. */
  get described() {
    const groups = Map.groupBy(this.#asked, value => value.route);
    return new Set(groups.values().flatMap(values => this.#filesOf(values)));
  }
  /**
   * As in AOT, the paths are those in the executable. But they are Bun's where they may meet `__filename`,
   * or may be opened although there are no assets.
   */
  get needsRealPaths() {
    const { textOf, requests, hasAssets } = this.family;
    const others = this.#spellings.values().flatMap(found => found.readers);
    const readers = Array.from(this.#readers.union(new Set(others)), path => textOf(path));
    if (readers.some(text => HAS_REAL_PATHS.test(text))) return true;
    if (!readers.length || hasAssets || readers.some(text => /[=!]= process\.argv\[1\]|argv\[1\] [=!]=/.test(text)))
      return false;
    const own = [...requests.keys().filter(isOwn).map(textOf)];
    return (
      [...readers, ...own].some(text => OPENS_FILES.test(text)) ||
      own.some(text => HAS_REAL_PATHS.test(text) || /\bcwd\(/.test(text))
    );
  }
  get loads() {
    return this.#loads.length > 0;
  }
  /** Whether the `require` of a module object may be given something that the table lacks. */
  get computes() {
    return this.#loads.some(({ name }) => name === undefined);
  }
  /**
   * The function behind the `require` of module objects. It only knows the modules that the program has anyway:
   * `loadOf` gives the expression for one of those, in which `parent` is the module object.
   */
  table(filenameOf: (path: string) => string, loadOf: (path: string) => string | undefined, otherwise = "") {
    const { requests, entry } = this.family;
    const [byName, byPlace, ofProgram] = Array.from({ length: 3 }, () => new Map<string, string>());
    const [wanted, found] = [new Map<string, Set<string | undefined>>(), new Map<string, string | undefined>()];
    for (const loads of Map.groupBy(this.#loads, ({ route, name }) => quote([route, name])).values())
      for (const from of this.#filesOf(loads)) wanted.getOrInsert(from, new Set()).add(loads[0].name);
    const find = (name: string, from: string) =>
      found.getOrInsertComputed(name[0] === "/" ? name : `${dirname(from)} ${name}`, () =>
        resolveName(name, from, true),
      );
    const namesOf = (file: string) =>
      [file, file.replace(/\.\w+$/, ""), file.replace(/ts$/, "js"), dirname(file), dirname(file) + "/"].filter(
        name => find(name, file) === file,
      );
    const expressions = new Map<string, string | undefined>();
    const add = (key: string, file?: string, table = byPlace) => {
      const load = file && !table.has(key) && expressions.getOrInsertComputed(this.#chainFrom(file).at(-1)!, loadOf);
      return load ? table.set(key, load) : table.has(key);
    };
    const packagesOf = (path: string) =>
      requests.get(path)?.flatMap(({ name }) => (/^[^./]/.test(name) && !isOfBun(name) ? name : [])) ?? [];
    const own = this.computes ? [...requests.keys().filter(isOwn)] : [];
    const hasRealPaths =
      this.computes && [...own, ...this.#lenders].some(path => /\b__(dir|file)name\b/.test(this.family.textOf(path)));
    // The engine has another one than the program.
    if (this.computes && requests.values().some(list => list.some(({ name }) => /^(node:)?stream$/.test(name))))
      for (const name of ["stream", "node:stream"]) byName.set(name, '__module("node:stream")');
    const done = new Set<string>();
    let misses = false;
    for (const [from, names] of wanted) {
      const here = dirname(filenameOf(from));
      const keyFor = (name: string) => (name[0] === "." ? "." + placeOf(here, name) : `${here} ${name}`);
      const isWide = names.delete(undefined);
      for (const name of names as Set<string>)
        if (isOfBun(name)) byName.set(name, `__module(${quote(name)})`);
        else if (!add(name[0] === "/" ? name : keyFor(name), find(name, from)) && name[0] !== ".") misses = true;
      if (!isWide) continue;
      for (const name of packagesOf(from)) add(keyFor(name), find(name, from));
      // The program's own files may ask for each other, and for each other's packages. Most see them in the same places.
      const view = isOwn(from) ? join(here, relative(dirname(from), entry)) : from;
      if (done.has(view)) continue;
      done.add(view);
      const askers = isOwn(from) ? own : [from];
      const asked = askers.flatMap(path => requests.get(path) ?? []);
      for (const name of isOwn(from) ? own.flatMap(packagesOf) : []) add(name, find(name, entry), ofProgram);
      for (const file of new Set([...askers, ...asked.map(r => r.file)]))
        for (const name of requests.has(file) ? namesOf(file) : []) {
          const place = placeOf(here, relative(dirname(from), name) + (name.endsWith("/") ? "/." : ""));
          add("." + place, file);
          // Data under a full path on the disk is the program's input.
          const isCode = /\.[cm]?[jt]sx?$/.test(file) || basename(file) === "package.json";
          for (const key of [place, ...(name === file ? [filenameOf(file)] : []), ...(hasRealPaths ? [name] : [])])
            if (isCode || key !== name) add(key, file);
        }
    }
    const cases = (table: Map<string, string>) =>
      Array.from(
        Map.groupBy(table.keys(), key => table.get(key)),
        ([load, keys]) => `    ${keys.map(key => `case ${quote(key)}: `).join("")}return ${load};\n`,
      ).join("");
    const last =
      otherwise ||
      (this.computes || misses ? "__loadOutside(name, parent)" : "__throw(__notFound(name, parent.filename, false))");
    return [
      "function __loadFor(name, parent, options) {\n",
      byName.size ? `  switch (name) {\n${cases(byName)}  }\n` : "",
      byPlace.size ? `  switch (__placeOf(name, parent)) {\n${cases(byPlace)}  }\n` : "",
      ofProgram.size
        ? `  if (!parent?.filename.includes("/node_modules/")) switch (name) {\n${cases(ofProgram)}  }\n`
        : "",
      `  return ${last};\n}\n`,
    ].join("");
  }
}

/** As `__placeOf` of runtime/loader.js. */
const placeOf = (directory: string, name: string) => join(directory, name.replace(/(^|\/)\.\.?$/, "$&/"));
export const evaluatesModule = (n: Node, source: string) =>
  n.callee?.name === "eval" && /\bmodule\b(?!\.exports)/.test(source.slice(n.start, n.end));

function spellingsIn(paths: string[], textOf: Family["textOf"]) {
  const [readers, keys, names] = [[] as string[], new Set<string>(), new Set<string | undefined>()];
  for (const path of paths) {
    const text = textOf(path);
    const isOfModule = (before: string) =>
      isOwn(path) && text.length <= MAX_WRITTEN ? !/(meta|prototype)$/.test(before) : SEEMS_MODULE.test(before);
    if (READS_PATHS.test(text)) readers.push(path);
    for (const key of ["parent", "children"])
      if (RegExp(`\\.${key}\\b|"${key}"|\\b${key}\\b[^{}\n]*\\}( =|\\))`).test(text)) keys.add(key);
    for (const { 1: name, index } of text.matchAll(CALLS_LOAD))
      if (isOfModule(text.substring(index - 20, index))) names.add(name);
  }
  return { readers, keys, names };
}
/** Without a `require` there, lodash has another way to util.types, and React's act() to a task. */
function hasFallback(member: Node, path: string, { textOf }: Family) {
  if (isOwn(path)) return false;
  if (member.computed) return member.property.name === "requireString";
  return keyIn(member) === "require" && /\.require\("util"\)\.types[^]{0,200}\.binding\("util"\)/.test(textOf(path));
}
