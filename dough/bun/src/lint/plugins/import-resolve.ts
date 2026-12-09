"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut, isSame, isText } from "../../../rust/bytes.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned, vecCopied, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { wtf8ByteSequenceLength } from "../../bun-core/index.ts";
import { contains, containsChar } from "../../bun-core/string/immutable.ts";
import { type Lookup, LookupKind, type Modules, modules as modulesModules } from "../modules.ts";
import { Style, isAbsolute, resolve, styleOf } from "../paths.ts";
import { isPackageOrFileInIt } from "./import-settings.ts";
import type { File } from "../runner.ts";
import { isBuiltinModule } from "../utils/node.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { type Json, JsonKind, jsonAsStr, jsonGet, jsonIsTruthy } from "../../sema/json.ts";

/** eslint-import-resolver-node's default extensions. */
const EXTENSIONS: [Bytes, Bytes, Bytes, Bytes] = [letters(".mjs"), letters(".js"), letters(".json"), letters(".node")];

const OPTS_TABLE: Lasting<Bytes[]> = [EXTENSIONS[0], EXTENSIONS[1], EXTENSIONS[2], EXTENSIONS[3]];

/** A file's resolvers. */
export class Resolvers implements Value {
  constructor(
    /** `resolverReducer`'s `Map`, keyed by the name as written in the settings. */
    readonly map: Inline<Pinned<Vec<[Bytes, Lookup]>>>,
    /** `settings["import/core-modules"]`: an array or a string. */
    readonly coreModules: Json | null,
  ) {}

  moved(): Resolvers {
    return new Resolvers(this.map.moved(), this.coreModules);
  }

  /** `map.set(name, config)` */
  set(this: Pinned<Resolvers>, name: Bytes, config: Json | null): true | null {
    const lookup = requireResolver(name, config);
    if (lookup === null) return null;
    const all = this.map.all();
    let known: One<[Bytes, Lookup]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (isSame(all[i][0], name)) {
        known = oneOf(all, i);
        break;
      }
    }
    if (known !== null) known[0] = [known[0][0], lookup];
    else this.map.push([name, lookup]);
    return true;
  }

  /** `resolverReducer`. `null` if it throws or a resolver isn't supported. */
  resolverReducer(this: Pinned<Resolvers>, resolvers: Json): true | null {
    const pending = pinned(new Vec<Lasting<Json[]>>(64));
    const all: Lasting<Json[]> = [resolvers];
    pending.push(all);
    for (;;) {
      const last = pending.length - 1;
      if (pending.length === 0) break;
      const left = pending.room[last];
      if (left.length > 0) pending.room[last] = subarray(left, 1);
      const json = left.length > 0 ? left[0] : null;
      if (json === null) {
        if (pending.length > 0) pending.pop();
      } else if (json !== null && json.kind === JsonKind.Array) {
        pending.push(json.value.all());
      } else if (json !== null && json.kind === JsonKind.String) {
        const name = json.value;
        if (this.set(name.bytes(), null) === null) return null;
      } else if (json !== null && json.kind === JsonKind.Object) {
        const entries = json.value;
        const bufs = entries.all();
        for (const [name, config] of bufs) if (this.set(name.bytes(), config) === null) return null;
      } else if (!(json !== null && json.kind === JsonKind.Null)) {
        // `for (const key in null)`
        return null;
      }
    }
    return true;
  }

  /** `null` if specifiers can't be resolved, because a resolver isn't supported or `resolve` throws. */
  static of(settings: Json): Pinned<Resolvers> | null {
    // `new Set(..)`
    const iterable = jsonGet(settings, letters("import/core-modules"));
    let coreModules: Json | null;
    if (iterable === null || (iterable !== null && iterable.kind === JsonKind.Null)) coreModules = null;
    else if (iterable !== null && (iterable.kind === JsonKind.Array || iterable.kind === JsonKind.String)) coreModules = iterable;
    else return null;
    const resolvers = pinned(new Resolvers(new Vec<[Bytes, Lookup]>(88), coreModules));
    const configured = jsonGet(settings, letters("import/resolver"));
    if (configured !== null && jsonIsTruthy(configured)) {
      if (resolvers.resolverReducer(configured) === null) return null;
    } else {
      // "backward compatibility"
      if (resolvers.set(letters("node"), jsonGet(settings, letters("import/resolve"))) === null) return null;
    }
    return resolvers;
  }

  /** `coreSet.has(specifier)` */
  isCoreModule(this: Pinned<Resolvers>, specifier: Bytes): boolean {
    const coreModules = this.coreModules;
    if (coreModules !== null && coreModules.kind === JsonKind.Array) {
      return coreModules.value.all().some(x => {
        const str = jsonAsStr(x);
        return str !== null && isSame(str, specifier);
      });
    }
    if (coreModules !== null && coreModules.kind === JsonKind.String) {
      const points = coreModules.value;
      // `new Set(string)` holds the string's code points.
      const lead = specifier.length > 0 ? specifier[0] : 0;
      return wtf8ByteSequenceLength(lead) === specifier.length && contains(points.bytes(), specifier);
    }
    return false;
  }

  /** `resolve.relative(specifier, from, settings)` */
  resolveFrom(this: Pinned<Resolvers>, modules: Modules, from: Bytes, specifier: Bytes, isRequire: boolean): Resolved {
    if (this.isCoreModule(specifier)) return { kind: ResolvedKind.Builtin };
    // Each resolver starts with an `isCoreModule` check.
    if (this.map.length !== 0 && isBuiltinModule(specifier)) return { kind: ResolvedKind.Builtin };
    // `path.resolve(file)`
    const from2: Cow<Bytes, Pinned<Buf>> = isAbsolute(from)
      ? { kind: CowKind.Borrowed, value: from }
      : { kind: CowKind.Owned, value: pinned(resolve(modules.cwd(), from)) };
    // POSIX `path.resolve` and `path.join` treat `\` as part of a name.
    const isPosix = styleOf(cowDeref_U8s(from2)) === Style.Posix;
    if (isPosix && containsChar(specifier, ch("\\"))) return { kind: ResolvedKind.Nothing };
    const all = this.map.all();
    let found: Pinned<Buf> | null = null;
    for (const item of all) {
      const file: Pinned<Buf> | null = modules.resolveFile(cowDeref_U8s(from2), specifier, isRequire, item[1]);
      if (file !== null) {
        found = file;
        break;
      }
    }
    return found !== null ? { kind: ResolvedKind.File, value: found } : { kind: ResolvedKind.Nothing };
  }

  resolve(this: Pinned<Resolvers>, file: File, specifier: Bytes, isRequire: boolean): Resolved {
    "use inline";
    const modules = modulesModules(file);
    if (modules !== null) return this.resolveFrom(modules, file.path, specifier, isRequire);
    return { kind: ResolvedKind.Nothing };
  }
}

/** The return value of `resolve`. */
export const enum ResolvedKind {
  /** `undefined` */
  Nothing,
  /** `null`: a Node.js builtin module. */
  Builtin,
  /** Uses `/` as the separator. Absolute, unless it was found through a relative entry of `paths`. */
  File,
}
export type Resolved =
  | { readonly kind: ResolvedKind.Nothing }
  | { readonly kind: ResolvedKind.Builtin }
  | { readonly kind: ResolvedKind.File; readonly value: Pinned<Buf> };

/** `resolve(..) || ..`: the path, if there is one. */
export function resolvedFile(self: Resolved): Bytes | null {
  "use inline";
  if (self.kind === ResolvedKind.File) return self.value.bytes();
  return null;
}

/** `resolve(..) !== undefined` */
export function resolvedIsFound(self: Resolved): boolean {
  return self.kind !== ResolvedKind.Nothing;
}

/** eslint-import-resolver-node's `opts`, interpreted the way `resolve` reads them. */
function opts(config: Json | null): Lookup {
  const it = config !== null ? jsonGet(config, letters("extensions")) : null;
  let extensions: Pinned<Vec<Bytes>>;
  if (it === null) {
    extensions = vecCopied(OPTS_TABLE, 64);
  } else if (it !== null && it.kind === JsonKind.Array) {
    const extensions2 = it.value;
    const all = extensions2.all();
    const vec = pinned(new Vec<Bytes>(64));
    for (const item of all) {
      const str = jsonAsStr(item);
      if (str === null) continue;
      vec.push(str);
    }
    extensions = vec;
  } else {
    if (it !== null && it.kind === JsonKind.String && it.value.length !== 0) {
      const units = it.value;
      // `extensions[i]`
      const count = Math.trunc((units.length + 1 - 1) / 1);
      const all = pinned(new Vec<Bytes>(64));
      all.reserve(count);
      for (let i = 0; i < count; i++) all.push(cut(units.room, i * 1, Math.min(i * 1 + 1, units.length)));
      extensions = all;
    } else if (it !== null && jsonIsTruthy(it)) {
      extensions = new Vec<Bytes>(64);
    } else {
      // `opts.extensions || ['.js']`
      extensions = vecOf([letters(".js")]);
    }
  }
  const json = config !== null ? jsonGet(config, letters("paths")) : null;
  const roots = json !== null && jsonIsTruthy(json) ? json : null;
  const json2 = config !== null ? jsonGet(config, letters("moduleDirectory")) : null;
  const directories = json2 !== null && jsonIsTruthy(json2) ? json2 : null;
  if ((roots ?? directories) === null) return { kind: LookupKind.Node, value: extensions };
  let roots2: Pinned<Vec<Bytes>> | null;
  if (roots !== null) {
    const items: Lasting<Json[]> = roots.kind === JsonKind.Array ? roots.value.all() : [roots];
    const all = pinned(new Vec<Bytes>(64));
    const found = items.every(item => {
      const str = jsonAsStr(item);
      if (str !== null) all.push(str);
      return str !== null;
    });
    roots2 = found ? all : null;
  } else {
    roots2 = new Vec<Bytes>(64);
  }
  let directories2: Pinned<Vec<Bytes>> | null;
  if (directories !== null) {
    const items: Lasting<Json[]> = directories.kind === JsonKind.Array ? directories.value.all() : [directories];
    const all = pinned(new Vec<Bytes>(64));
    const found = items.every(item => {
      const str = jsonAsStr(item);
      if (str !== null) all.push(str);
      return str !== null;
    });
    directories2 = found ? all : null;
  } else {
    directories2 = vecOf([letters("node_modules")]);
  }
  // `path.join` throws on a value that isn't a string before any lookup happens, so no package is found.
  const [roots3, moduleDirectories]: [Pinned<Vec<Bytes>>, Pinned<Vec<Bytes>>] =
    roots2 !== null && directories2 !== null ? [roots2, directories2] : [pinned(new Vec<Bytes>(64)), pinned(new Vec<Bytes>(64))];
  return { kind: LookupKind.NodeWith, extensions, paths: roots3, moduleDirectories };
}

/** `requireResolver`, combined with the resolver's config. `null` for an unsupported resolver. */
function requireResolver(name: Bytes, config: Json | null): Lookup | null {
  if (isText(name, "node") || isPackageOrFileInIt(name, letters("eslint-import-resolver-node"))) return opts(config);
  if (isText(name, "typescript") || isPackageOrFileInIt(name, letters("eslint-import-resolver-typescript"))) {
    const json = config !== null ? jsonGet(config, letters("tsconfig")) : null;
    const file = json !== null ? jsonGet(json, letters("configFile")) : null;
    const json2 = file ?? (config !== null ? jsonGet(config, letters("project")) : null);
    const projects = json2 !== null && jsonIsTruthy(json2) ? json2 : null;
    const all: Lasting<Json[]> = projects !== null ? [projects] : [];
    const vec = pinned(new Vec<Bytes>(64));
    for (const part of all) {
      const items: Lasting<Json[]> = part.kind === JsonKind.Array ? part.value.all() : [part];
      for (const item of items) {
        const str = jsonAsStr(item);
        if (str === null) continue;
        vec.push(str);
      }
    }
    return { kind: LookupKind.TypeScript, value: vec };
  }
  return null;
}
