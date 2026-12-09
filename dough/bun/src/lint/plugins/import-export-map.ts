"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { orderOfOptions, saturatingAddUsize } from "../../../rust/formatting.ts";
import { ThrownUsize, lastPositionFrom } from "../../../rust/lists.ts";
import { type One, identityOf, oneOf } from "../../../rust/pointers.ts";
import { recordsOf, recordsOver } from "../../../rust/records.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, mappedList, pinned, searchBy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { addressOfElement, bitOf, catchUp, letters, subarray } from "dough";
import { sortIndicesUnstable } from "../../collections/index-sort.ts";
import {
  OfBuf,
  OfMaybeBytes,
  OfMaybeImportExportMapFactsAndBoolean,
  OfMaybeImportExportMapFactsAndBooleanAndMaybeB,
} from "../../common/manuals.ts";
import { settings } from "../ast/index.ts";
import { type LanguageOptions, Parser } from "../language.ts";
import { type Modules, Reader, modules } from "../modules.ts";
import { isAbsolute, resolve } from "../paths.ts";
import {
  type Dependency,
  type Doc,
  type Entry,
  type ExportRecord,
  type Reexport,
  When,
  mayBeModule,
  read,
} from "./import-export-record.ts";
import { ResolvedKind, Resolvers, resolvedFile } from "./import-resolve.ts";
import { DocStyle, Settings } from "./import-settings.ts";
import { Message } from "../rule.ts";
import type { File } from "../runner.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import { DynAny } from "../../model/core/any.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { jsonAsStr, jsonGet } from "../../sema/json.ts";

class ImportExportMapFactsAsAny extends DynAny {
  constructor(readonly it: Pinned<Facts>) {
    super();
  }
}

export function getValueOfGot(got: Got): Exported {
  switch (got.kind) {
    case GotKind.Meta:
      return got.value;
    default:
      unreachable();
  }
}

export function ptrImportExportMapFactsEq(self: Pinned<Facts> | null, other: Pinned<Facts> | null): boolean {
  return self === other;
}

export function ptrImportExportMapFactsHash(self: Pinned<Facts> | null, other: Pinned<FxHasher>): void {
  other.writeUsize(identityOf(self));
}

/** `reportErrors`. Reported at `declaration.source`, with `source.value` and `ExportMap.errorsText` as data. */
export const PARSE_ERRORS: Message = Message.new("", "Parse errors in imported module '{{source}}': {{errors}}");

const DEFAULT: Bytes = bytesOf("default");

/** How an `undefined` key is printed where a name is expected. */
const UNDEFINED: Bytes = bytesOf("undefined");

/** A `Map` reconstructed from the list of its `set` calls. It stores indices into that list. */
class Table implements Value {
  constructor(
    /** In the `Map`'s iteration order: each key's last `set`, at the position of its first. */
    readonly inOrder: Lasting<u32[]>,
    /** The same indices, sorted by key. */
    readonly byKey: Lasting<u32[]>,
  ) {}

  /**
   * `isSet` decides whether a `set` call is executed. Its second argument tells whether the `Map` already has the
   * key.
   */
  static new<U extends V, V extends { key(): Bytes | null }>(sets: Lasting<U[]>, isSet: (a: V, b: boolean) => boolean): Table {
    const indexOfKey = pinned(HashMap.default2<Bytes | null, usize, typeof OfMaybeBytes>(OfMaybeBytes));
    const inOrder = pinned(new Vec<u32>());
    for (let index = 0; index < sets.length; index++) {
      const it = sets[index];
      const result = it.key();
      const state = fxBuildHasherBuildHasher();
      state.writeIsize(bitOf(result !== null));
      if (result !== null) {
        state.writeUsize(result.length);
        state.write(result);
      }
      const x = indexOfKey.rows.places.find(state.finish(), i => {
        const key = indexOfKey.rows.keys.room[i];
        return key === null || result === null ? key === null && result === null : isSame(key, result);
      });
      const existing = x !== null ? indexOfKey.rows.values.room[x] : null;
      if (!isSet(it, existing !== null)) continue;
      if (existing === null) {
        indexOfKey.insert(it.key(), inOrder.length);
        inOrder.push(index >>> 0);
        continue;
      }
      if (existing < inOrder.length) inOrder.room[existing] = index >>> 0;
    }
    const byKey = pinned(inOrder.clone());
    sortIndicesUnstable(byKey.all(), (a, b) =>
      orderOfOptions(a < sets.length ? sets[a].key() : null, b < sets.length ? sets[b].key() : null, (x, y) => orderOfBytes(x, y)),
    );
    return new Table(inOrder.all(), byKey.all());
  }

  get<U extends V, V extends { key(): Bytes | null }>(sets: Lasting<U[]>, key: Bytes | null): V | null {
    const found = searchBy(this.byKey, given =>
      orderOfOptions(given < sets.length ? sets[given].key() : null, key, (x, y) => orderOfBytes(x, y)),
    );
    const result = found instanceof ThrownUsize ? null : found;
    if (result === null) return null;
    if (result >= this.byKey.length) return null;
    const at = this.byKey[result];
    return at < sets.length ? sets[at] : null;
  }

  len(): usize {
    return this.inOrder.length;
  }
}

/** The cached data for one file. */
export class Facts implements Value {
  constructor(
    readonly record: Inline<Pinned<ExportRecord>>,
    /** `namespace`, without `esModuleInterop` and with it. */
    readonly namespace: Inline<Lasting<(Table | null)[]>, 2>,
    readonly reexports: Table,
  ) {}
}

function readBoxed(file: File): DynAny {
  "use inline";
  const record = pinned(read(file));
  const reexports = Table.new(record.reexports.all(), (given: Reexport, given2: boolean): boolean => true);
  return new ImportExportMapFactsAsAny(new Facts(record.moved(), [null, null], reexports));
}

const READER: Reader = new Reader(mayBeModule, readBoxed);

/** An `ExportMap`. */
export class ExportMap implements Value {
  constructor(
    readonly facts: Pinned<Facts>,
    /**
     * True if the resolver returned a path relative to the working directory. Upstream keeps a separate map for that
     * `path`.
     */
    readonly isRelative: boolean,
  ) {}

  /** `errors.length > 0` */
  hasErrors(): boolean {
    return this.facts.record.errors.length !== 0;
  }

  /** `msg` in `reportErrors` */
  errorsText(): Buf {
    const msg = pinned(new Buf());
    const all = this.facts.record.errors.all();
    for (let index = 0; index < all.length; index++) {
      const e = all[index];
      if (index > 0) msg.addShort(0x202cn, 2);
      msg.add(e.message);
      if (e.line === 0) {
        msg.addText(" (undefined:undefined)");
      } else {
        const line = e.line;
        msg.addText(` (${line}:${e.column})`);
      }
    }
    return msg.moved();
  }

  /** `parseGoal === 'ambiguous'` */
  isAmbiguous(): boolean {
    return !this.facts.record.isModule;
  }

  id(): [Pinned<Facts> | null, boolean] {
    return [this.facts, this.isRelative];
  }

  /** `path === other.path` */
  is(other: ExportMap): boolean {
    const id = this.id();
    const otherId = other.id();
    return id[0] === otherId[0] && id[1] === otherId[1];
  }

  namespace(interop: boolean): Table {
    const facts = this.facts;
    const table = interop ? subarray(facts.namespace, 1, 2) : subarray(facts.namespace, 0, 1);
    if (table[0] === null) {
      const turn = beginOnce(addressOfElement(table, 0));
      try {
        if (table[0] === null) {
          table[0] = null;
          table[0] = Table.new(facts.record.namespace.all(), (it: Pinned<Entry>, has: boolean): boolean => {
            switch (it.when) {
              case When.Always:
                return true;
              case When.WithInterop:
                return interop;
              default:
                return interop && !has;
            }
          });
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return table[0]!;
  }

  /** `namespace.get(name)` */
  entry(interop: boolean, name: Bytes | null): Pinned<Entry> | null {
    "use inline";
    return this.namespace(interop).get<Entry, Pinned<Entry>>(this.facts.record.namespace.all(), name);
  }

  /** `reexports.get(name)` */
  reexport(name: Bytes | null): Reexport | null {
    "use inline";
    return this.facts.reexports.get<Reexport, Reexport>(this.facts.record.reexports.all(), name);
  }

  /** `namespace.size + reexports.size` */
  ownSize(interop: boolean): usize {
    "use inline";
    return this.namespace(interop).len() + this.facts.reexports.len();
  }
}

/** A value of `namespace`. */
export class Exported implements Value {
  constructor(
    /** The map whose `namespace` contains it. */
    readonly map: ExportMap,
    readonly entry: Pinned<Entry>,
  ) {}
}

/** An entry of `reexports`. */
class Reexported implements Value {
  constructor(
    /** `null` is `undefined`, here and in `local`. */
    readonly name: Bytes | null,
    readonly local: Bytes | null,
    /** `getImport()` */
    readonly import_: ExportMap | null,
  ) {}
}

/** The return value of `get`. */
export const enum GotKind {
  Undefined,
  /** It's re-exported from an ignored module. */
  Null,
  Meta,
}
export type Got =
  { readonly kind: GotKind.Undefined } | { readonly kind: GotKind.Null } | { readonly kind: GotKind.Meta; readonly value: Exported };

/** The dependencies that a call hasn't visited yet. */
class Rest implements Value {
  constructor(
    public dependencies: Pinned<Rc<Lasting<(ExportMap | null)[]>, Lasting<(ExportMap | null)[]>>>,
    public nextIndex: usize,
  ) {}

  moved(): Rest {
    return new Rest(this.dependencies, this.nextIndex);
  }

  become(this: Pinned<Rest>, other: Rest): void {
    this.dependencies = other.dependencies;
    this.nextIndex = other.nextIndex;
  }

  static default(): Rest {
    return new Rest(Rc.default2<ExportMap | null>(), 0);
  }

  next(this: Pinned<Rest>): ExportMap | null | undefined {
    "use inline";
    const at = this.nextIndex;
    const dep = at < this.dependencies.it.value.length ? this.dependencies.it.value[at] : undefined;
    this.nextIndex++;
    return dep;
  }
}

/** A stack frame of `hasDeep`. */
class HasDeep implements Value {
  constructor(
    readonly this_: ExportMap,
    readonly name: Bytes | null,
    /** `null` if this call returns whatever `imported.hasDeep` returns. */
    readonly rest: Pinned<Rest> | null,
  ) {}

  withRest(value: Pinned<Rest> | null): HasDeep {
    "use inline";
    return new HasDeep(this.this_, this.name, value);
  }

  /** The `path` that's returned when the last frame of `running` returns. */
  static pathOf(running: Lasting<HasDeep[]>): Vec<ExportMap> {
    "use inline";
    return mappedList<HasDeep, ExportMap>(running, item => item.this_).moved();
  }
}

/** A stack frame of `size`. */
class Size implements Value {
  constructor(
    public this_: ExportMap,
    readonly rest: Inline<Pinned<Rest>>,
    public size: usize,
  ) {}

  moved(): Size {
    return new Size(this.this_, this.rest.moved(), this.size);
  }

  become(this: Pinned<Size>, other: Size): void {
    this.this_ = other.this_;
    this.rest.become(other.rest);
    this.size = other.size;
  }
}

/** The `ExportMapBuilder` for one linted file. Plays the role of upstream's `context`. */
export class ExportMaps implements Value {
  constructor(
    readonly file: File,
    readonly modules: Modules,
    readonly settings: Inline<Pinned<Settings>>,
    readonly resolvers: Inline<Pinned<Resolvers>>,
    /** `isEsModuleInterop` */
    public interop: boolean | null,
    /**
     * `file`'s language options with the parser set to espree and to `@typescript-eslint/parser`, for
     * `import/parsers`.
     */
    readonly languages: Inline<Lasting<(Pinned<LanguageOptions> | null)[]>, 2>,
    readonly dependencies: Inline<
      Pinned<
        HashMap<
          [Pinned<Facts> | null, boolean],
          Pinned<Rc<Lasting<(ExportMap | null)[]>, Lasting<(ExportMap | null)[]>>>,
          typeof OfMaybeImportExportMapFactsAndBoolean
        >
      >
    >,
  ) {}

  moved(): ExportMaps {
    return new ExportMaps(
      this.file,
      this.modules,
      this.settings.moved(),
      this.resolvers.moved(),
      this.interop,
      this.languages.slice(),
      this.dependencies.moved(),
    );
  }

  /** `null` if there's nothing to report because there's no module graph, or a configured resolver isn't supported. */
  static of(file: File): Pinned<ExportMaps> | null {
    const fileModules = modules(file);
    if (fileModules === null) return null;
    const settings2 = pinned(Settings.new(settings(file)));
    const settings3 = Resolvers.of(settings(file));
    if (settings3 === null) return null;
    return new ExportMaps(
      file,
      fileModules,
      settings2.moved(),
      /* resolvers */ settings3.moved(),
      /* interop */ null,
      /* languages */ [null, null],
      /* dependencies */ HashMap.default2(OfMaybeImportExportMapFactsAndBoolean),
    );
  }

  isEsModuleInterop(this: Pinned<ExportMaps>): boolean {
    if (this.interop === null) {
      const root = jsonGet(this.file.language.parserOptions, letters("tsconfigRootDir"));
      const cwd = this.modules.cwd();
      const root2 = root !== null ? jsonAsStr(root) : null;
      this.interop =
        root2 !== null && root2.length !== 0
          ? this.modules.esModuleInterop(resolve(cwd, root2).bytes())
          : this.modules.esModuleInterop(cwd);
    }
    return this.interop;
  }

  /** The language options that `parse` uses for the file at `path`. `null` for an unsupported parser. */
  languageOf(this: Pinned<ExportMaps>, path: Bytes): Pinned<LanguageOptions> | null {
    const own = this.file.configuredLanguage;
    const other = this.settings.parserFor(path);
    if (!(other !== null && other !== own.parser)) return own;
    let language2: One<Pinned<LanguageOptions> | null>;
    switch (other) {
      case Parser.Espree:
        language2 = oneOf(this.languages, 0);
        break;
      case Parser.TypeScript:
        language2 = oneOf(this.languages, 1);
        break;
      default:
        return null;
    }
    if (language2[0] === null) {
      language2[0] = null;
      language2[0] = own.withParser(other);
    }
    const language = language2[0]!;
    return language;
  }

  /** `ExportMapBuilder.get(source, context)` */
  get(this: Pinned<ExportMaps>, source: Bytes): ExportMap | null {
    const path = this.resolvers.resolve(this.file, source, false);
    const pathFile = resolvedFile(path);
    if (pathFile === null) return null;
    return this.at(pathFile);
  }

  /** `ExportMapBuilder.for(childContext(path, context))` */
  at(this: Pinned<ExportMaps>, path: Bytes): ExportMap | null {
    // Upstream checks `hasValidExtension` first.
    if (this.settings.isIgnored(path)) return null;
    const modules = this.modules;
    const language = this.languageOf(path);
    if (language === null) return null;
    const isRelative = !isAbsolute(path);
    const path2: Cow<Bytes, Pinned<Buf>> = isRelative
      ? { kind: CowKind.Owned, value: pinned(resolve(modules.cwd(), path)) }
      : { kind: CowKind.Borrowed, value: path };
    const modulesFacts: DynAny | null = modules.facts(cowDeref_U8s(path2), language, READER);
    if (modulesFacts === null) return null;
    if (!(modulesFacts instanceof ImportExportMapFactsAsAny)) return null;
    const facts = modulesFacts.it;
    // "ambiguous modules return null"
    return !facts.record.isNull ? new ExportMap(facts, isRelative) : null;
  }

  /** `RemotePath.resolve`, in `map`. `null` is `null` or `undefined`. */
  remotePath(this: Pinned<ExportMaps>, map: ExportMap, value: Bytes): Pinned<Buf> | null {
    "use inline";
    const from = map.facts.record.path;
    const resolved = this.resolvers.resolveFrom(this.modules, from, value, false);
    if (resolved.kind === ResolvedKind.File) return resolved.value;
    return null;
  }

  /** `Namespace.resolveImport`, in `map`. */
  resolveImport(this: Pinned<ExportMaps>, map: ExportMap, value: Bytes): ExportMap | null {
    const remotePath = this.remotePath(map, value);
    if (remotePath === null) return null;
    return this.at(remotePath.bytes());
  }

  /** There's one getter per path, because `captureDependency` returns the one that's already in `imports`. */
  dependenciesOf(this: Pinned<ExportMaps>, map: ExportMap): Pinned<Rc<Lasting<(ExportMap | null)[]>, Lasting<(ExportMap | null)[]>>> {
    const starExports = map.facts.record.starExports;
    if (starExports.length === 0) return Rc.default2<ExportMap | null>();
    const result = map.id();
    const x = this.dependencies.lookUp(result);
    if (x !== undefined) {
      const known = x;
      return Rc.another(known.it);
    }
    const seen = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    const dependencies = pinned(new Vec<ExportMap | null>());
    for (const source of starExports.all()) {
      const p = this.remotePath(map, source);
      if (p !== null && seen.insert(p.clone())) dependencies.push(this.at(p.bytes()));
    }
    const dependencies2 = Rc.of<Lasting<(ExportMap | null)[]>, Lasting<(ExportMap | null)[]>>(dependencies.all());
    const known = Rc.another(dependencies2.it);
    this.dependencies.insert(map.id(), known);
    return dependencies2;
  }

  restOf(this: Pinned<ExportMaps>, map: ExportMap): Rest {
    return new Rest(this.dependenciesOf(map), 0);
  }

  /** `size`. A module that re-exports all of itself, directly or transitively, is counted once. */
  size(this: Pinned<ExportMaps>, map: ExportMap): usize {
    const interop = this.isEsModuleInterop();
    if (map.facts.record.starExports.length === 0) return map.ownSize(interop);
    // The results of finished calls. A call that's still running has 0.
    const known = pinned(
      HashMap.default2<[Pinned<Facts> | null, boolean], usize, typeof OfMaybeImportExportMapFactsAndBoolean>(
        OfMaybeImportExportMapFactsAndBoolean,
      ),
    );
    known.insert(map.id(), 0);
    const running = pinned(recordsOver<Size>(recordsOf<Size>([new Size(map, this.restOf(map), map.ownSize(interop))])));
    let returned: usize = 0;
    for (;;) {
      const last = running.length - 1;
      if (running.length === 0) break;
      const top = running.room[last];
      const topSize = top.size;
      const old = returned;
      returned = 0;
      top.size = saturatingAddUsize(topSize, old);
      const d = top.rest.next();
      if (!(d !== undefined && d === null)) {
        if (d !== undefined && d !== null) {
          // "CJS / ignored dependencies won't exist (#717)"
          const result = d.id();
          const size = known.lookUp(result);
          if (size !== undefined) {
            returned = size;
          } else {
            known.insert(d.id(), 0);
            running.push(new Size(d, this.restOf(d), d.ownSize(interop)));
          }
        } else {
          returned = top.size;
          known.insert(top.this_.id(), returned);
          running.length > 0 ? pinned(running.pop()) : null;
        }
      }
    }
    return returned;
  }

  has(this: Pinned<ExportMaps>, map: ExportMap, name: Bytes): boolean {
    const interop = this.isEsModuleInterop();
    const name2: Bytes | null = name;
    const pending = pinned(new Vec<ExportMap>(96));
    pending.push(map);
    // A stack of pending calls, with the next one on top.
    const visited = pinned(
      HashSet.default2<[Pinned<Facts> | null, boolean], typeof OfMaybeImportExportMapFactsAndBoolean>(
        OfMaybeImportExportMapFactsAndBoolean,
      ),
    );
    while (pending.length > 0) {
      const this_ = pending.pop();
      if (this_.entry(interop, name2) !== null || this_.reexport(name2) !== null) return true;
      // "default exports must be explicitly re-exported (#328)"
      if (!(name2 !== null && isSame(name2, DEFAULT)) && visited.insert(this_.id())) {
        const dependencies = this.dependenciesOf(this_);
        const all = dependencies.it.value;
        for (let i = all.length - 1; i >= 0; i--) {
          const item = all[i];
          if (item === null) continue;
          pending.push(item);
        }
      }
    }
    return false;
  }

  /** `namespace.has(name)` */
  namespaceHas(this: Pinned<ExportMaps>, map: ExportMap, name: Bytes): boolean {
    "use inline";
    const interop = this.isEsModuleInterop();
    return map.entry(interop, name) !== null;
  }

  /**
   * `hasDeep`. Returns `found` and `path`. A query that recurs while it's still running counts as not found, where
   * upstream overflows the stack.
   */
  hasDeep(this: Pinned<ExportMaps>, map: ExportMap, name: Bytes): [boolean, Pinned<Vec<ExportMap>>] {
    const interop = this.isEsModuleInterop();
    const running = pinned(new Vec<HasDeep>());
    const visited = pinned(
      HashSet.default2<[[Pinned<Facts> | null, boolean], Bytes | null], typeof OfMaybeImportExportMapFactsAndBooleanAndMaybeB>(
        OfMaybeImportExportMapFactsAndBooleanAndMaybeB,
      ),
    );
    let call: [ExportMap, Bytes | null] | null = [map, name];
    for (;;) {
      const old: [ExportMap, Bytes | null] | null = call;
      call = null;
      if (old !== null) {
        const this_: ExportMap = old[0];
        const name = old[1];
        const rest: Pinned<Rest> | null = null as Pinned<Rest> | null;
        running.push(new HasDeep(this_, name, rest));
        if (this_.entry(interop, name) !== null) return [true, HasDeep.pathOf(running.all())];
        const isNew = visited.insert([this_.id(), name]);
        const reexports: Reexport | null = this_.reexport(name);
        if (reexports !== null) {
          // "if import is ignored, return explicit 'null'"
          const imported = this.resolveImport(this_, reexports.source);
          if (imported === null) return [true, HasDeep.pathOf(running.all())];
          const reexportsLocal: Bytes | null = reexports.local;
          const local: Bytes | null = reexportsLocal !== null ? reexportsLocal : null;
          // "safeguard against cycles, only if name matches"
          if (isNew && !(imported.is(this_) && (local === null || name === null ? local === null && name === null : isSame(local, name)))) {
            call = [imported, local];
            continue;
          }
        } else {
          const last = running.length - 1;
          if (running.length > 0) {
            // "default exports must be explicitly re-exported (#328)"
            const hasRest = isNew && !(name !== null && isSame(name, DEFAULT));
            const next = hasRest ? pinned(this.restOf(this_)) : pinned(Rest.default());
            running.room[last] = running.room[last].withRest(next);
          }
        }
      }
      if (running.length === 0) return [false, new Vec<ExportMap>()];
      const callers = subarray(running.room, 0, running.length - 1);
      const rest = running.room[running.length - 1].rest;
      const innerMap = rest !== null ? rest.next() : undefined;
      if (innerMap !== undefined && innerMap === null) return [true, HasDeep.pathOf(running.all())];
      if (!(innerMap !== undefined && innerMap !== null && innerMap.is(running.room[running.length - 1].this_))) {
        if (innerMap !== undefined && innerMap !== null) {
          // "safeguard against cycles"
          call = [innerMap, running.room[running.length - 1].name];
        } else {
          // This call didn't find it, and neither did the callers that just return its result.
          const caller = lastPositionFrom(0, callers.length, i => callers[i].rest !== null);
          if (caller !== null) running.truncate(caller + 1);
          else return [false, HasDeep.pathOf(running.all())];
        }
      }
    }
  }

  /** `get` */
  getExport(this: Pinned<ExportMaps>, map: ExportMap, name: Bytes): Got {
    return this.getKey(map, name);
  }

  /** A query that recurs while it's still running returns `undefined`, where upstream overflows the stack. */
  getKey(this: Pinned<ExportMaps>, map: ExportMap, name: Bytes | null): Got {
    const interop = this.isEsModuleInterop();
    const pending = pinned(new Vec<[ExportMap, Bytes | null]>(256));
    pending.push([map, name]);
    // A stack of pending calls, with the next one on top. The result is the first one that isn't `undefined`.
    const visited = pinned(
      HashSet.default2<[[Pinned<Facts> | null, boolean], Bytes | null], typeof OfMaybeImportExportMapFactsAndBooleanAndMaybeB>(
        OfMaybeImportExportMapFactsAndBooleanAndMaybeB,
      ),
    );
    while (pending.length > 0) {
      const [this_, name] = pending.pop();
      const entry = this_.entry(interop, name);
      if (entry !== null) return { kind: GotKind.Meta, value: new Exported(this_, entry) };
      if (!visited.insert([this_.id(), name])) continue;
      const reexports = this_.reexport(name);
      if (reexports !== null) {
        // "if import is ignored, return explicit 'null'"
        const imported = this.resolveImport(this_, reexports.source);
        if (imported === null) return { kind: GotKind.Null };
        const local = reexports.local;
        // "safeguard against cycles, only if name matches"
        if (!(imported.is(this_) && (local === null || name === null ? local === null && name === null : isSame(local, name)))) {
          pending.push([imported, local]);
        }
      } else if (!(name !== null && isSame(name, DEFAULT))) {
        // "default exports must be explicitly re-exported (#328)"
        const dependencies = this.dependenciesOf(this_);
        const all = dependencies.it.value;
        // "safeguard against cycles"
        for (let i = all.length - 1; i >= 0; i--) {
          const item = all[i];
          if (item === null) continue;
          if (item.is(this_)) continue;
          pending.push([item, name]);
        }
      }
    }
    return { kind: GotKind.Undefined };
  }

  /** `hasDefault`: "stronger than this.has" */
  hasDefault(this: Pinned<ExportMaps>, map: ExportMap): boolean {
    "use inline";
    if (this.getKey(map, DEFAULT).kind === GotKind.Meta) return true;
    return false;
  }

  /**
   * `forEach`. The callback gets the value (`null` for `null` and `undefined`) and the name. A module that's
   * reachable in two ways is visited once, where upstream repeats its entries.
   */
  forEach(this: Pinned<ExportMaps>, map: ExportMap, callback: (a: Exported | null, b: Bytes) => void): void {
    const interop = this.isEsModuleInterop();
    const pending = pinned(new Vec<ExportMap>(96));
    pending.push(map);
    // A stack of pending calls, with the next one on top.
    const visited = pinned(
      HashSet.default2<[Pinned<Facts> | null, boolean], typeof OfMaybeImportExportMapFactsAndBoolean>(
        OfMaybeImportExportMapFactsAndBoolean,
      ),
    );
    while (pending.length > 0) {
      const this_ = pending.pop();
      if (!visited.insert(this_.id())) continue;
      // For a dependency, upstream checks `n !== 'default'`.
      for (const entry of this_.namespace(interop).inOrder) {
        if (entry >= this_.facts.record.namespace.length) continue;
        const entry2 = this_.facts.record.namespace.room[entry];
        if (!this_.is(map)) {
          const key = entry2.key();
          if (!!(key !== null && isSame(key, DEFAULT))) continue;
        }
        const v: Exported = new Exported(this_, entry2);
        callback(v, entry2.key() ?? UNDEFINED);
      }
      for (const reexports of this_.facts.reexports.inOrder) {
        if (reexports >= this_.facts.record.reexports.length) continue;
        const reexports2 = this_.facts.record.reexports.room[reexports];
        if (!this_.is(map)) {
          const key = reexports2.key();
          if (!!(key !== null && isSame(key, DEFAULT))) continue;
        }
        // "can't look up meta for ignored re-exports (#348)"
        const reexported = this.resolveImport(this_, reexports2.source);
        const got = reexported !== null ? this.getKey(reexported, reexports2.local) : null;
        const v = got !== null && got.kind === GotKind.Meta ? got.value : null;
        callback(v, reexports2.key() ?? UNDEFINED);
      }
      const dependencies = this.dependenciesOf(this_);
      const exportMaps = dependencies.it.value;
      for (let i = exportMaps.length - 1; i >= 0; i--) {
        const exportMap = exportMaps[i];
        if (exportMap === null) continue;
        pending.push(exportMap);
      }
    }
  }

  /** `meta.namespace` */
  namespaceOf(this: Pinned<ExportMaps>, exported: Exported): ExportMap | null {
    "use inline";
    const exportedNamespaceOf = exported.entry.namespaceOf;
    if (exportedNamespaceOf === null) return null;
    return this.resolveImport(exported.map, exportedNamespaceOf);
  }

  /** `reexports.get(name)`. Returns `local` and `getImport()`. */
  reexport(this: Pinned<ExportMaps>, map: ExportMap, name: Bytes): [Bytes, ExportMap | null] | null {
    const reexports = map.reexport(name);
    if (reexports === null) return null;
    const local = reexports.local ?? UNDEFINED;
    return [local, this.resolveImport(map, reexports.source)];
  }

  /** `reexports`, in iteration order. */
  reexports(this: Pinned<ExportMaps>, map: ExportMap): Vec<Reexported> {
    const all = map.facts.reexports.inOrder;
    const vec = pinned(new Vec<Reexported>());
    for (const item of all) {
      if (item >= map.facts.record.reexports.length) continue;
      const it = map.facts.record.reexports.room[item];
      const local = it.local;
      vec.push(new Reexported(it.key(), local, this.resolveImport(map, it.source)));
    }
    return vec.moved();
  }

  /** The description of `meta.doc.tags.find((t) => t.title === 'deprecated')`. */
  deprecation(this: Pinned<ExportMaps>, exported: Exported): Bytes | null | undefined {
    const docs = exported.entry.doc;
    const styles = pinned(this.settings.docstyle());
    // `captureDoc` keeps the last parser's result.
    const all = styles.all();
    let found: Doc | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const style = all[i];
      const doc = style === DocStyle.Jsdoc ? docs.jsdoc : docs.tomdoc;
      if (doc !== null) {
        found = doc;
        break;
      }
    }
    if (found === null) return undefined;
    const deprecated = found.deprecated;
    return deprecated !== undefined ? (deprecated !== null ? deprecated : null) : undefined;
  }

  /** The same for `map.doc`. */
  moduleDeprecation(this: Pinned<ExportMaps>, map: ExportMap): Bytes | null | undefined {
    "use inline";
    const doc = map.facts.record.doc;
    if (doc === null) return undefined;
    const deprecated = doc.deprecated;
    return deprecated !== undefined ? (deprecated !== null ? deprecated : null) : undefined;
  }

  /** The keys of `namespace`. */
  namespaceNames(this: Pinned<ExportMaps>, map: ExportMap): Vec<Bytes> {
    const all = map.namespace(this.isEsModuleInterop()).inOrder;
    const vec = pinned(new Vec<Bytes>());
    for (const item of all) {
      if (item >= map.facts.record.namespace.length) continue;
      vec.push(map.facts.record.namespace.room[item].key() ?? UNDEFINED);
    }
    return vec.moved();
  }

  /** The results of calling each of `dependencies`. */
  withDependencies(this: Pinned<ExportMaps>, map: ExportMap): Vec<ExportMap | null> {
    "use inline";
    const rc = this.dependenciesOf(map);
    return vecCopied<ExportMap | null>(rc.it.value);
  }

  /** `imports`: each path as the resolver returns it, with its `declarations`. */
  imports(this: Pinned<ExportMaps>, map: ExportMap): Vec<[Pinned<Buf>, Pinned<Vec<Dependency>>]> {
    const indexOfPath = pinned(HashMap.default2<Pinned<Buf>, usize, typeof OfBuf>(OfBuf));
    const imports = pinned(new Vec<[Pinned<Buf>, Pinned<Vec<Dependency>>]>());
    for (const declaration of map.facts.record.imports.all()) {
      const p = this.remotePath(map, declaration.specifier);
      if (p === null) continue;
      const indexOfPathIsSame = indexOfPath.find(p);
      if (indexOfPathIsSame === null) {
        indexOfPath.insert(p.clone(), imports.length);
        imports.push([p, vecOf([declaration])]);
        continue;
      }
      const existing = indexOfPath.rows.values.room[indexOfPathIsSame];
      if (existing < imports.length) {
        const declarations = imports.room[existing][1];
        if (declaration.isDynamic) declarations.length = 0;
        declarations.push(declaration);
      }
    }
    return imports.moved();
  }
}
