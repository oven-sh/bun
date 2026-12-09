"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, kept, startsWithText } from "../../../../rust/bytes.ts";
import { caught, orNull, unreachable } from "../../../../rust/core.ts";
import { type Aim, ToPlace, aim, aimed, defined } from "../../../../rust/pointers.ts";
import { beginOnce, endOnce, makeOnce } from "../../../../rust/threads.ts";
import { Vec, madeTimes, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { addressOfElement, catchUp, ch, letters } from "dough";
import { indexOfCharUsize, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { OfBytes2 } from "../../../common/manuals.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { ImportSpec } from "../../ast/decl.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { parse } from "../../linter/json-v8.ts";
import { type Modules, modules as modulesModules } from "../../modules.ts";
import { objectBoolOr, objectGet, objectStrings, optionsObject } from "../../options.ts";
import { dirname, join, portable, resolve } from "../../paths.ts";
import { GlobsFromCwd } from "../import-minimatch.ts";
import { filePackageName, pkgUp } from "../import-package-path.ts";
import { resolvedFile } from "../import-resolve.ts";
import { ImportType, ImportTypes } from "../import-type.ts";
import { Systems, Visitor } from "../module-visitor.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Position } from "../../span.ts";
import { type Cow, CowKind, cowDeref2, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../../model/std/collections/hash/map.ts";
import { type Json, JsonKind, jsonAsBool, jsonAsObject, jsonAsStr, jsonGet, jsonIsTruthy } from "../../../sema/json.ts";

/** Forbid the use of extraneous packages. */
export class NoExtraneousDependencies implements Value {
  readonly inPackageDirAt: Inline<Lasting<([Pinned<DepFields>, [Message, Pinned<Buf>] | null] | null)[]>, 1>;

  get inPackageDir(): [Pinned<DepFields>, [Message, Pinned<Buf>] | null] | null {
    return this.inPackageDirAt[0];
  }

  set inPackageDir(x: [Pinned<DepFields>, [Message, Pinned<Buf>] | null] | null) {
    this.inPackageDirAt[0] = x;
  }

  constructor(
    /** `devDependencies`, `optionalDependencies`, `peerDependencies`, `bundledDependencies`, each with its field's bit. */
    readonly configs: [[Config, u8], [Config, u8], [Config, u8], [Config, u8]],
    /** `null`: use the closest `package.json`. */
    readonly packageDir: Pinned<Vec<Bytes>> | null,
    readonly includeInternal: boolean,
    readonly includeTypes: boolean,
    readonly visitor: Inline<Pinned<Visitor>>,
    /** `getDependencies` with `packageDir`. Every file in a run has the same working directory. */
    inPackageDir: [Pinned<DepFields>, [Message, Pinned<Buf>] | null] | null,
    /** `depFieldCache`, keyed by the `package.json`'s path. Once it's full, further files aren't cached. */
    readonly closest: Inline<Lasting<([Bytes, Pinned<DepFields>] | null)[]>, 32>,
  ) {
    this.inPackageDirAt = [inPackageDir];
  }

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-extraneous-dependencies", Kind.Problem).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  /** `getDependencies` without `packageDir`. */
  closestTo(this: Pinned<NoExtraneousDependencies>, filename: Bytes, modules: Modules): Cow<Pinned<DepFields>, Pinned<DepFields>> {
    const packageJsonPath = pkgUp(modules, filename);
    if (packageJsonPath === null) return { kind: CowKind.Owned, value: pinned(DepFields.new([])) };
    for (let i = 0; i < 32; i++) {
      if (this.closest[i] === null) {
        const turn = beginOnce(addressOfElement(this.closest, i));
        try {
          if (this.closest[i] === null) {
            this.closest[i] = null;
            const bytes = kept(packageJsonPath.bytes());
            const result: Json | null = orNull(() => readJson(modules, packageJsonPath.bytes()), ThrownOptionRuleMessageAndVecU8);
            const all: Lasting<Json[]> = result !== null ? [result] : [];
            this.closest[i] = [bytes, pinned(DepFields.new(all))];
          }
        } finally {
          endOnce(turn);
        }
      }
      catchUp();
      const [path, fields] = this.closest[i]!;
      if (isSame(path, packageJsonPath.bytes())) return { kind: CowKind.Borrowed, value: fields };
    }
    const result: Json | null = orNull(() => readJson(modules, packageJsonPath.bytes()), ThrownOptionRuleMessageAndVecU8);
    return { kind: CowKind.Owned, value: pinned(DepFields.new(result !== null ? [result] : [])) };
  }

  static new(options: Lasting<Json[]>): NoExtraneousDependencies {
    const options2 = optionsObject(options, 0);
    const config = newConfig(options2, "devDependencies");
    const config2 = newConfig(options2, "optionalDependencies");
    const config3 = newConfig(options2, "peerDependencies");
    const config4 = newConfig(options2, "bundledDependencies");
    const json = objectGet(options2, "packageDir");
    let packageDir: Pinned<Vec<Bytes>> | null;
    if (json !== null && json.kind === JsonKind.String && json.value.length !== 0) {
      const dir = json.value;
      packageDir = vecOf([kept(dir.bytes())]);
    } else if (json !== null && json.kind === JsonKind.Array && json.value.length !== 0) {
      const dirs = json.value;
      // `path.resolve` throws if an entry isn't a string, which leaves no dependencies.
      const all = dirs.all();
      const vec = pinned(new Vec<Bytes>());
      const found = all.every(item => {
        const str = jsonAsStr(item);
        if (str !== null) vec.push(kept(str));
        return str !== null;
      });
      const dirs2 = found ? vec : null;
      packageDir = dirs2 ?? pinned(new Vec<Bytes>());
    } else {
      packageDir = null;
    }
    return new NoExtraneousDependencies(
      [
        [config, IN_DEV_DEPS],
        [config2, IN_OPT_DEPS],
        [config3, IN_PEER_DEPS],
        [config4, IN_BUNDLED_DEPS],
      ],
      packageDir,
      /* includeInternal */ objectBoolOr(options2, "includeInternal", false),
      /* includeTypes */ objectBoolOr(options2, "includeTypes", false),
      Visitor.of(pinned(new Systems(true, true, false))),
      /* inPackageDir */ null,
      /* closest */ madeTimes<[Bytes, Pinned<DepFields>] | null>(32, (): [Bytes, Pinned<DepFields>] | null => null).slice(),
    );
  }

  start(this: Pinned<NoExtraneousDependencies>, file: File): true | null {
    "use inline";
    // A problem with `packageDir` is reported in every file.
    return this.packageDir !== null || this.visitor.mayVisit(file) || null;
  }

  finish(this: Pinned<NoExtraneousDependencies>, cx: Pinned<Cx<Pinned<NoExtraneousDependencies>>>): void {
    const file = cx.base.file;
    const modules = modulesModules(file);
    if (modules === null) return;
    const cwd = modules.cwd();
    const filename = pinned(portable(file.path, file.path));
    const directories = this.packageDir;
    let deps: Cow<Pinned<DepFields>, Pinned<DepFields>>;
    if (directories !== null) {
      makeOnce(this.inPackageDirAt, 0, () => DepFields.inDirectories(directories.all(), modules));
      catchUp();
      const read = this.inPackageDirAt[0]!;
      const x = read[1];
      if (x !== null) {
        const [message, error] = x;
        cx.reportAt(0, message).startAt(new Position(0, 0)).data<Pinned<Buf>>("message", error.clone()).drop();
      }
      deps = { kind: CowKind.Borrowed, value: read[0] };
    } else {
      deps = this.closestTo(filename.bytes(), modules);
    }
    const all: Lasting<[Config, u8][]> = [this.configs[0], this.configs[1], this.configs[2], this.configs[3]];
    let sum: u8 = IN_DEPS;
    for (const item of all) {
      if (!configAllows(item[0], cwd, filename.bytes())) continue;
      sum |= item[1];
    }
    let types: Pinned<ImportTypes> | null | undefined = undefined;
    for (const visited of this.visitor.visit(file).all()) {
      if (!this.includeTypes && isTypeImport(visited.importer)) continue;
      const { specifier: name, isRequire } = visited;
      // Check the declared names first, because resolving a name is the most expensive step.
      const importPackageName = getModuleOriginalName(name);
      let declarationStatus: u8 = cowDeref2<Pinned<DepFields>>(deps).checkDependencyDeclaration(cowDeref_U8s(importPackageName), 0);
      if ((declarationStatus & sum) !== 0) continue;
      if (types === undefined) types = ImportTypes.of(file);
      const types2 = defined(types);
      if (types2 === null) return;
      const ofName = types2.ofName(name, isRequire);
      if (ofName !== ImportType.External) {
        if (!(ofName === ImportType.Internal && this.includeInternal)) continue;
      }
      const resolved = types2.resolvers.resolve(file, name, isRequire);
      const resolved2 = resolvedFile(resolved);
      if (resolved2 === null) continue;
      // `getModuleRealName`
      const realPackageName = filePackageName(modules, resolved2);
      const bytes: Bytes | null =
        realPackageName !== null
          ? !isSame(realPackageName.bytes(), cowDeref_U8s(importPackageName))
            ? realPackageName.bytes()
            : null
          : null;
      if (bytes !== null) {
        declarationStatus = cowDeref2<Pinned<DepFields>>(deps).checkDependencyDeclaration(bytes, declarationStatus);
        if ((declarationStatus & sum) !== 0) continue;
      }
      const status = declarationStatus & (~sum & 255);
      const message = (status & IN_DEV_DEPS) !== 0 ? DEV_DEP : (status & IN_OPT_DEPS) !== 0 ? OPT_DEP : MISSING;
      let packageName: Pinned<Buf>;
      if (realPackageName !== null) {
        packageName = realPackageName;
      } else {
        const buf: Pinned<Buf> = importPackageName.kind === CowKind.Borrowed ? Buf.of(importPackageName.value) : importPackageName.value;
        packageName = buf;
      }
      cx.report<Node>(visited.importer, message).data<Pinned<Buf>>("packageName", packageName).drop();
    }
  }
}

const MISSING: Message = Message.new(
  "",
  "'{{packageName}}' should be listed in the project's dependencies. Run 'npm i -S {{packageName}}' to add it",
);

const DEV_DEP: Message = Message.new("", "'{{packageName}}' should be listed in the project's dependencies, not devDependencies.");

const OPT_DEP: Message = Message.new("", "'{{packageName}}' should be listed in the project's dependencies, not optionalDependencies.");

const NOT_FOUND: Message = Message.new("", "The package.json file could not be found.");

const NOT_PARSED: Message = Message.new("", "The package.json file could not be parsed: {{message}}");

/** `declarationStatus` */
const IN_DEPS: u8 = 1 << 0;

const IN_DEV_DEPS: u8 = 1 << 1;

const IN_OPT_DEPS: u8 = 1 << 2;

const IN_PEER_DEPS: u8 = 1 << 3;

const IN_BUNDLED_DEPS: u8 = 1 << 4;

/** The fields whose values are objects. */
const OBJECTS: [[Bytes, u8], [Bytes, u8], [Bytes, u8], [Bytes, u8]] = [
  [letters("dependencies"), IN_DEPS],
  [letters("devDependencies"), IN_DEV_DEPS],
  [letters("optionalDependencies"), IN_OPT_DEPS],
  [letters("peerDependencies"), IN_PEER_DEPS],
];

/** The names for which `object[name] !== undefined` is true in every object. */
export const INHERITED: Lasting<Bytes[]> = [
  letters("__defineGetter__"),
  letters("__defineSetter__"),
  letters("__lookupGetter__"),
  letters("__lookupSetter__"),
  letters("__proto__"),
  letters("constructor"),
  letters("hasOwnProperty"),
  letters("isPrototypeOf"),
  letters("propertyIsEnumerable"),
  letters("toLocaleString"),
  letters("toString"),
  letters("valueOf"),
];

/** An option that decides in which files a field counts. */
const enum ConfigKind {
  Is,
  Globs,
}
type Config =
  { readonly kind: ConfigKind.Is; readonly value: boolean } | { readonly kind: ConfigKind.Globs; readonly value: Pinned<GlobsFromCwd> };

function newConfig(options: Lasting<[Pinned<Buf>, Json][]>, key: string): Config {
  const config = objectGet(options, key);
  if (config !== null && config.kind === JsonKind.Array) {
    return { kind: ConfigKind.Globs, value: pinned(GlobsFromCwd.new(objectStrings(options, key).all())) };
  }
  return { kind: ConfigKind.Is, value: (config !== null ? jsonAsBool(config) : null) !== false };
}

/** `testConfig(config, filename) !== false` */
function configAllows(self: Config, cwd: Bytes, filename: Bytes): boolean {
  "use inline";
  if (self.kind === ConfigKind.Is) return self.value;
  return self.value.matches(cwd, filename);
}

/** `readJSON`. `Err` is what it throws. */
function readJson(modules: Modules, jsonPath: Bytes): Json {
  const content = modules.read(jsonPath);
  if (content !== null) {
    try {
      return parse(cowDeref_U8s(content));
    } catch (e) {
      if (!(e instanceof ThrownVecU8)) throw e;
      throw new ThrownOptionRuleMessageAndVecU8([NOT_PARSED, e.error]);
    }
  }
  // `ENOENT`, as opposed to `EISDIR` or `ENOTDIR`, means that the longest existing prefix of the path is a directory
  // and isn't the whole path.
  let next: Bytes | null = jsonPath;
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  let found: Bytes | null = null;
  for (let item = next2(); item !== null; item = next2()) {
    if (modules.exists(item)) {
      found = item;
      break;
    }
  }
  const isMissing = found === null || (found.length < jsonPath.length && modules.read(found) === null);
  throw new ThrownOptionRuleMessageAndVecU8(isMissing ? [NOT_FOUND, new Buf()] : null);
}

/** `packageContent` */
class DepFields implements Value {
  constructor(
    /** The bits of the fields that list each name. */
    readonly fields: Inline<Pinned<HashMap<Bytes, u8, typeof OfBytes2, Buf>>>,
    /** The length of the longest name. */
    public longest: usize,
  ) {}

  moved(): DepFields {
    return new DepFields(this.fields.moved(), this.longest);
  }

  static default(): DepFields {
    return new DepFields(HashMap.default2_3(OfBytes2), 0);
  }

  add(this: Pinned<DepFields>, name: Bytes, field: u8): void {
    const entry = this.fields.entry(kept(name));
    let x: Aim<u8>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      x = new ToPlace<u8>(
        () => it.rows.values.room[at],
        x2 => {
          it.rows.values.room[at] = x2;
        },
      );
    } else {
      const it = entry.value;
      const at = it.rows.add(it.hash, it.key, 0);
      x = new ToPlace<u8>(
        () => it.rows.values.room[at],
        x2 => {
          it.rows.values.room[at] = x2;
        },
      );
    }
    aim<u8>(x, aimed<u8>(x) | field);
    this.longest = Math.max(this.longest, name.length);
  }

  /** `extractDepFields` of each of `packages`, merged into one object in that order. */
  static new(packages: Lasting<Json[]>): DepFields {
    const all = pinned(DepFields.default());
    for (const name of INHERITED) all.add(name, IN_DEPS | IN_DEV_DEPS | IN_OPT_DEPS | IN_PEER_DEPS);
    let bundled: Pinned<Vec<Bytes | null>> = new Vec<Bytes | null>();
    for (const pkg of packages) {
      for (const [key, field] of [OBJECTS[0], OBJECTS[1], OBJECTS[2], OBJECTS[3]] as const) {
        const json = jsonGet(pkg, key);
        const bufs = json !== null ? jsonAsObject(json) : null;
        const bufs2: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
        for (const [name] of bufs2) all.add(name.bytes(), field);
      }
      const json = jsonGet(pkg, letters("bundleDependencies"));
      const bundle = json !== null && jsonIsTruthy(json) ? json : null;
      // `arrayOrKeys`
      const json2 = bundle ?? jsonGet(pkg, letters("bundledDependencies"));
      let names: Pinned<Vec<Bytes | null>>;
      if (json2 !== null && json2.kind === JsonKind.Array) {
        const names2 = json2.value;
        names = mappedList<Json, Bytes | null>(names2.all(), item => jsonAsStr(item));
      } else if (json2 !== null && json2.kind === JsonKind.Object) {
        const entries = json2.value;
        const bufs = entries.all();
        const vec = pinned(new Vec<Bytes | null>());
        vec.reserve(bufs.length);
        for (const buf of bufs) vec.push(buf[0].bytes());
        names = vec;
      } else {
        names = new Vec<Bytes | null>();
      }
      // `Object.assign` of an array onto an array overwrites by index.
      const x = Math.min(names.length, bundled.length);
      const tail = pinned(bundled.splitOff(x));
      bundled = names;
      bundled.add(tail.all());
    }
    for (const name of bundled.all()) {
      if (name === null) continue;
      all.add(name, IN_BUNDLED_DEPS);
    }
    return all.moved();
  }

  /** `getDependencies` for the directories of `packageDir`. */
  static inDirectories(directories: Lasting<Bytes[]>, modules: Modules): [Pinned<DepFields>, [Message, Pinned<Buf>] | null] {
    const packages = pinned(new Vec<Json>());
    for (const dir of directories) {
      const packageJsonPath = pinned(join(resolve(modules.cwd(), dir).bytes(), letters("package.json")));
      const pkg = caught(() => readJson(modules, packageJsonPath.bytes()), ThrownOptionRuleMessageAndVecU8);
      if (!(pkg instanceof ThrownOptionRuleMessageAndVecU8)) {
        // `throwAtRead`
        packages.push(pkg);
      } else if (pkg instanceof ThrownOptionRuleMessageAndVecU8) {
        const failure = pkg.error;
        if (directories.length === 1) return [DepFields.new([]), failure];
      }
    }
    return [DepFields.new(packages.all()), null];
  }

  checkDependencyDeclaration(this: Pinned<DepFields>, packageName: Bytes, declarationStatus: u8): u8 {
    let status: u8 = declarationStatus;
    let start: usize = 0;
    while (start <= packageName.length) {
      cut(packageName, start);
      const rest: Bytes | null = packageName.length !== 0 ? cut(packageName, start) : null;
      if (rest === null) break;
      const end = start + (indexOfCharUsize(rest, ch("/")) ?? rest.length);
      if (end > this.longest) break;
      if (!startsWithText(rest, "@")) {
        const ancestor = end <= packageName.length ? cut(packageName, 0, end) : NOTHING;
        const isSame2 = this.fields.find(ancestor);
        status |= isSame2 !== null ? this.fields.rows.values.room[isSame2] : 0;
      }
      start = end + 1;
    }
    return status;
  }
}

function getModuleOriginalName(name: Bytes): Cow<Bytes, Pinned<Buf>> {
  const isScoped = startsWithText(name, "@");
  const parts = splitOnceChar(name, ch("/"));
  if (parts === null && isScoped) {
    // `second` is `undefined`.
    return { kind: CowKind.Owned, value: pinned(concat(name, letters("/undefined"))) };
  }
  if (parts === null) return { kind: CowKind.Borrowed, value: name };
  if (parts !== null) {
    const [first, rest] = parts;
    if (isScoped) {
      const second = indexOfCharUsize(rest, ch("/")) ?? rest.length;
      return { kind: CowKind.Borrowed, value: cut(name, 0, first.length + 1 + second) };
    }
  }
  if (parts === null) unreachable();
  const first = parts[0];
  return { kind: CowKind.Borrowed, value: first };
}

/** True if `node` imports or exports only types. */
function isTypeImport(node: Node): boolean {
  if (node.kind !== NodeKind.Stmt) return false;
  const node2 = node.value;
  const kind = node2.kind();
  switch (kind.kind) {
    case StmtKindTag.Import: {
      const import_ = kind.value;
      if (import_.isTypeOnly()) return true;
      const import2 = kind.value;
      const specifiers = import2.named();
      const hasOthers = import2.default() !== null || import2.namespace() !== null;
      return !hasOthers && !specifiers.isEmpty(ImportSpec) && specifiers.every(ImportSpec, specifier => !!specifier.isTypeOnly());
    }
    case StmtKindTag.ExportNamed:
      return kind.value.isTypeOnly();
    case StmtKindTag.ExportStar:
      return kind.typeOnly;
    default:
      return false;
  }
}

class ThrownOptionRuleMessageAndVecU8 {
  constructor(readonly error: [Message, Pinned<Buf>] | null) {}
}
