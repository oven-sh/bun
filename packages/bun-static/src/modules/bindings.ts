// The variables of all modules share one scope. An import is the variable that it leads to.

import { isBuiltin } from "node:module";
import { basename } from "node:path";
import { isHoistedClass, type Var } from "../scope";
import { DEFAULT, isDefault, type File, type Import } from "./file";
import { withDependencies, type Graph } from "./graph";

export interface Binding {
  id: number;
  name: string;
  file: File;
  v?: Var;
  /** Of an export of CommonJS: the variable that says whether it is there. */
  flag?: string;
  isNamespace?: boolean;
  /** Such a namespace has no variable. */
  isDeferred?: boolean;
}
/** What CommonJS exports is known at run time. `which` gives the id of a candidate, 0 for none, or -1 for several. */
export interface Resolution {
  candidates: Binding[];
  which: number | string;
}
const NONE: Resolution = { candidates: [], which: 0 };
const only = (b: Binding): Resolution => ({ candidates: [b], which: b.flag ? `(${b.flag} ? ${b.id} : 0)` : b.id });
const both = (a: Resolution, b: Resolution) => [...new Set([...a.candidates, ...b.candidates])];
function either(a: Resolution, b: Resolution): Resolution {
  if (!a.which || !b.which || a.which === b.which) return a.which ? a : b;
  if (typeof a.which === "number" && typeof b.which === "number") return { candidates: [], which: -1 };
  return { candidates: both(a, b), which: `__either(${a.which}, ${b.which})` };
}

export const stemOf = ({ path }: File) => basename(path.replace(/(\/index)?\.\w+$/, "")).replace(/^\d|\W+/g, "_");
/** The names that the build knows a file to have, if it is no ES module. */
export function namesOf({ format, path, value, loader }: File) {
  const object = format === "host" ? require(path) : value;
  return Object(object) === object && !Array.isArray(object)
    ? Object.keys(object)
    : format === "data" && loader !== "text"
      ? ["__esModule"]
      : [];
}

/** Later passes write these names, and mean the prelude's. */
export const RESERVED = /^__(module|later|outside|evalIn|annotations)$/;

export class Bindings {
  /** What the renamed variables were called. */
  originalNames = new Map<string, string>();
  /** Of the files that are no ES modules. */
  members = new Map<File, Map<string, Binding>>();
  namespaces = new Map<File, Binding>();
  /** The variables whose dead zone a use has to test. */
  checked = new Set<Var>();
  /** The modules whose functions may be called before they have run. */
  exposed: Set<File>;
  #variables = new Map<Var, Binding>();
  #deferred = new Map<File, Binding>();
  #derived = new Map<File, Map<string, string>>();
  #words = new Set<string>();
  #taken: Set<string>;
  #shadowed = new Set<string>();
  #count = 0;

  constructor(
    graph: Graph,
    private flat: Set<File>,
    reserved: string[],
  ) {
    const files = graph.files.filter(file => file.origins);
    this.#taken = new Set(reserved);
    for (const file of files) {
      for (const name of file.freeNames) this.#taken.add(name);
      for (const names of [file.innerNames, file.variables, file.imports])
        for (const name of names.keys()) this.#words.add(name);
      if (file.imports.size) for (const name of file.innerNames) this.#shadowed.add(name);
    }
    this.exposed = withDependencies(
      files.filter(
        file =>
          file.isOwn && (graph.isCyclic(file) || (file.awaits && /\bimport\(/.test(file.text) && !flat.has(file))),
      ),
    );
    // The text of an eval knows the names as they were written.
    for (const file of files.filter(file => file.format === "esm" && file.freeNames.has("eval"))) {
      for (const v of file.variables.values()) this.variable(file, v);
      for (const [local, imported] of file.imports) this.follow(imported, local);
    }
  }

  /** `isShared` says that it may be written where another name was. */
  #claim(wanted: string, isShared: boolean) {
    const isFree = !this.#taken.has(wanted) && !(isShared && this.#shadowed.has(wanted));
    return isFree ? (this.#taken.add(wanted), wanted) : this.fresh(wanted, 2);
  }
  fresh(stem: string, n = 1): string {
    for (; ; n++) {
      const name = n > 1 ? stem + n : stem;
      if (!this.#taken.has(name) && !this.#words.has(name)) return (this.#taken.add(name), name);
    }
  }
  /** The name of something that the linker makes for a file. */
  nameFor(file: File, what: string, stem = `${what}_${stemOf(file)}`) {
    return this.#derived.getOrInsert(file, new Map()).getOrInsertComputed(what, () => this.fresh(stem));
  }
  variable(file: File, v: Var) {
    return this.#variables.getOrInsertComputed(v, () => {
      const isExported = this.#shadowed.has(v.name) && file.exports.values().some(local => local === v.name);
      const written = isDefault(v.name) ? `${stemOf(file)}_default` : v.name;
      const name = RESERVED.test(v.name)
        ? this.fresh(`own${written}`)
        : isDefault(v.name)
          ? this.fresh(written)
          : this.#claim(written, isExported);
      if (name !== v.name) this.originalNames.set(name, v.name === DEFAULT ? "default" : written);
      return { id: ++this.#count, name, file, v };
    });
  }
  namespace(file: File, local?: string) {
    return this.namespaces.getOrInsertComputed(file, () => ({
      id: ++this.#count,
      name: local ? this.#claim(local, true) : this.nameFor(file, "exports"),
      file,
      isNamespace: true,
    }));
  }
  deferred(file: File) {
    return this.#deferred.getOrInsert(file, { id: ++this.#count, name: "", file, isNamespace: true, isDeferred: true });
  }
  #member(file: File, key: string, local?: string) {
    return this.members.getOrInsert(file, new Map()).getOrInsertComputed(key, () => {
      const name = local ? this.#claim(local, true) : this.fresh(`${stemOf(file)}_${key.replace(/\W/g, "_")}`);
      const flag = file.format === "cjs" && key !== "default" ? this.fresh(`has_${name}`) : undefined;
      return { id: ++this.#count, name, file, flag };
    });
  }

  follow({ request: { target, isDeferred }, name }: Import, local?: string, seen?: Map<File, Set<string>>): Resolution {
    if (isDeferred && target.format !== "host") return only(this.deferred(target));
    return name === undefined ? only(this.namespace(target, local)) : this.resolve(target, name, local, seen);
  }
  resolve(file: File, name: string, local?: string, seen = new Map<File, Set<string>>()): Resolution {
    if (file.format === "data" && !file.isBroken && name !== "default" && !namesOf(file).includes(name)) return NONE;
    if (file.format === "host" && name !== "default" && isBuiltin(file.path) && !(name in require(file.path)))
      return NONE;
    if (file.format !== "esm") return only(this.#member(file, name, local));
    const names = seen.getOrInsert(file, new Set());
    if (names.has(name)) return NONE;
    names.add(name);
    let own = file.exports.get(name);
    if (typeof own === "string") {
      if (file.variables.has(own)) return only(this.variable(file, file.variables.get(own)!));
      own = file.imports.get(own);
    }
    // JavaScriptCore goes on to the stars if a statement finds nothing.
    const first = own ? this.follow(own, local, seen) : NONE;
    if (name === "default" || (first.which && typeof first.which === "number")) return first;
    const rest = file.stars
      .filter(({ target }) => target.format !== "host" || namesOf(target).includes(name))
      .reduce((found, { target }) => either(found, this.resolve(target, name, local, seen)), NONE);
    if (!first.which || !rest.which) return first.which ? first : rest;
    return { candidates: both(first, rest), which: `(${first.which} || ${rest.which})` };
  }

  /** Where a module's progress has to be. Bun puts simple classes first. */
  readyAt(file: File, v: Var) {
    return file.body.some(s => s.id?.v === v && isHoistedClass(s)) ? 1 : v.ready;
  }
  /** The variables of a module that is not flat have no dead zone of their own. */
  check({ file, v }: Binding, written: string) {
    if (!v || !file.isOwn || this.flat.has(file) || v.kind === "var" || v.kind === "function") return "";
    this.checked.add(v);
    return `${this.nameFor(file, "at")} < ${this.readyAt(file, v)} && __tooEarly(${JSON.stringify(written)}), `;
  }
}
