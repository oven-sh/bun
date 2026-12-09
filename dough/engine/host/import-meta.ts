"use dough";
import { EMPTY } from "dough";
import * as E from "../index.ts";
import { Args, JSArray, JSObject, Loose, O, P, realm } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { binding, builtin } from "./builtins.ts";
import { requireAt } from "./commonjs.ts";
import { unitAt } from "./compiled.ts";
import { home, Space } from "./graphs.ts";
import { program, shownMain } from "./loader.ts";
import { Asker, askPlugins, helper, resolveFor, virtualKey } from "./resolving.ts";
import { errorWithCode, fileURL } from "./system.ts";
import { eachGlobal, former } from "./renewal.ts";

/** It has what `inherited` has, but that is not its prototype. */
export class ImportMeta extends Loose {
  readonly path: string;
  readonly query: string;
  require: JS = undefined;
  url: JS = undefined;
  dir: JS = undefined;
  file: JS = undefined;

  constructor(
    readonly key: string,
    readonly space: Space,
    private inherited: JSObject | null,
  ) {
    super(E.rootShape(null).special());
    this.flags = O.Exotic | O.Extensible;
    const at = key.includes("?") ? key.indexOf("?") : key.length;
    this.path = (key.startsWith("/") ? "" : "/") + key.slice(0, at);
    this.query = key.slice(at);
  }

  has(key: Key): boolean {
    return this.hasOwn(key) || this.inherited?.has(key) === true;
  }

  get(key: Key, receiver: JS): JS {
    return this.hasOwn(key) ? super.get(key, receiver) : this.inherited?.get(key, receiver);
  }

  setProto(proto: JSObject | null): boolean {
    for (let p = proto; p !== null && !p.hidesProto(); p = p.shape.proto) if (p === this) return false;
    if (this.isExtensible() && this.inherited !== proto) {
      this.inherited = proto;
      this.renewShape();
    }
    return this.inherited === proto;
  }

  lasting(key: Key): JS | Empty {
    const isMade = key === "env" ? realm.envOfModules !== null : key === "require" ? this.require !== undefined : key !== "main";
    return isMade && !this.ownShape.isDict && !this.hasOwn(key) && this.inherited?.hasOwn(key) === true ? this.get(key, this) : EMPTY;
  }

  isMain(): boolean {
    const graph = this.space.graph;
    return graph !== null ? graph.main === this.path + this.query : !program.isWorker && shownMain() === this.path;
  }
}

function firstPath(from: JS): JS {
  const paths = from instanceof JSObject ? from.getProp("paths") : undefined;
  return paths instanceof JSArray && paths.length > 0 ? E.getIndex(paths, 0) : from;
}

function resolveSync(self: JS, args: Args): JS {
  const name = args.at(0);
  if (name == null) E.throwType("expects a string");
  const second = args.at(1);
  const isImport = typeof second === "boolean" ? second : args.at(2) !== false;
  let from = args.length > 1 ? firstPath(second) : undefined;
  if (typeof from !== "string") from = typeof self === "string" ? self : undefined;
  if (args.length <= 1 && from === undefined) {
    if (!(self instanceof JSObject)) E.throwType("import.meta.resolveSync must be bound to an import.meta object");
    const path = self.getProp("path");
    from = typeof path === "string" ? path : undefined;
  }
  const virtual = typeof name === "string" ? virtualKey(name, E.toStr(from)) : null;
  if (virtual !== null) return virtual;
  const specifier = E.toStr(name);
  if (specifier === "") throw errorWithCode(realm.typeErrorProto, "ERR_INVALID_ARG_VALUE", "The argument 'id' must be a non-empty string. Received ''");
  return resolveFor(specifier, E.toStr(from), true, isImport ? Asker.ImportResolve : Asker.Require);
}

export function urlOf(key: string): string {
  const at = key.includes("?") ? key.indexOf("?") : key.length;
  return key.startsWith("/") ? fileURL(key.slice(0, at)) + key.slice(at) : key;
}

function resolve(self: JS, args: Args): JS {
  const name = E.toStr(args.at(0));
  const given = firstPath(args.at(1));
  const from = typeof given === "string" ? given : self instanceof JSObject ? self.getProp("path") : undefined;
  if (typeof from !== "string") E.throwType("import.meta.resolve must be bound to an import.meta object");
  if (name.startsWith("./") || name.startsWith("../") || name.startsWith("/") || name.startsWith("file://")) {
    const answer = askPlugins("resolveForMeta", name, from);
    return typeof answer === "string" ? urlOf(answer) : helper("urlFrom", name, from);
  }
  if (name.startsWith("node:") || name.startsWith("bun:")) return name;
  return urlOf(resolveFor(name, from, true, Asker.ImportResolve));
}

function firstEnv(): JS {
  const env = program.newEnv === null ? (builtin("process"), E.invoke0(binding(), "ownEnvironment")) : program.newEnv();
  return env instanceof JSObject ? (realm.envOfModules = env) : env;
}

function newInherited(): JSObject {
  const all = E.newProto(realm.objectProto);
  const field = (names: string, get: (meta: ImportMeta) => JS): void => {
    for (const name of names.split(" ")) E.accessor(all, E.keyOfString(name), self => (self instanceof ImportMeta ? get(self) : undefined), null);
  };
  field("dir dirname", meta => (meta.dir ??= meta.path.slice(0, meta.path.lastIndexOf("/"))));
  field("file", meta => (meta.file ??= meta.path.slice(meta.path.lastIndexOf("/") + 1)));
  field("path filename", meta => meta.path);
  field("main", meta => meta.isMain());
  field("require", meta => (meta.require ??= requireAt(unitAt(meta.key) === null ? meta.path : meta.key, meta.space)));
  field("url", meta => (meta.url ??= fileURL(meta.path) + meta.query));
  E.accessor(all, "env", () => realm.envOfModules ?? firstEnv(), null);
  E.method(all, "resolve", 0, resolve);
  E.method(all, "resolveSync", 0, resolveSync);
  all.append(E.symToStringTag, "ImportMeta", P.Configurable);
  return all;
}

let inherited: JSObject | null = null;
eachGlobal<JSObject | null>(it => former(inherited, (inherited = it)), () => null);

export function permitImportMeta(): void {
  E.permitAllIn((inherited ??= newInherited()), 1, ["get env", "resolve", "resolveSync"]);
}

export function newImportMeta(source: E.Source): JSObject {
  return new ImportMeta(source.path, source.registry instanceof Space ? source.registry : home, (inherited ??= newInherited()));
}
