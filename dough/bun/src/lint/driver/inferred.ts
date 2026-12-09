"use on demand";
"use among threads";
import { Buf, orderOfBytes, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { defined } from "../../../rust/pointers.ts";
import { beginOnce, endOnce, makeOnce } from "../../../rust/threads.ts";
import { Vec, mappedList, only, pinned, roomy, sortPart } from "../../../rust/vec.ts";
import { addressOfElement, catchUp, letters } from "dough";
import { OfBuf } from "../../common/manuals.ts";
import type { Environment } from "./run.ts";
import { Global, LanguageOptions } from "../language.ts";
import { TYPE, Tables as LinterGlobalsTables, VALUE, environment, nameAt } from "../linter/globals/index.ts";
import { InferredGlobal, InferredGlobals, ProgramGlobals } from "../linter/globals/inferred.ts";
import { toNative as lintPathsToNative } from "../paths.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { HashMap, hashMapHashMapVecU8U32FxBuildHasherDefault_Default } from "../../model/std/collections/hash/map.ts";
import { Provided, fromNative, toNative as driverHostToNative } from "../../sema/driver/host.ts";
import { PlanOptions, Request, TaskSize, checkProvidedThen, parseCommandLine } from "../../sema/driver/index.ts";
import { type Outline, Outlines } from "../../sema/driver/outline.ts";
import type { GlobalName } from "../../sema/program.ts";
import { toPath } from "../../sema/resolve.ts";
import { AppendVec } from "../../sema/util/memory.ts";
import { GuardedBy } from "../../threading/guarded.ts";

export class InferredAsInferredGlobals extends InferredGlobals {
  constructor(readonly it: Pinned<Inferred>) {
    super();
  }

  of(a: Bytes): ProgramGlobals | null {
    return this.it.of(a);
  }

  chosen(a: Bytes): ProgramGlobals | null {
    return this.it.chosen(a);
  }
}

export class Inferred implements Value {
  readonly pathsAt: Inline<Lasting<(Pinned<Vec<Pinned<Buf>>> | null)[]>, 1>;

  get paths(): Pinned<Vec<Pinned<Buf>>> | null {
    return this.pathsAt[0];
  }

  set paths(x: Pinned<Vec<Pinned<Buf>>> | null) {
    this.pathsAt[0] = x;
  }

  readonly tablesAt: Inline<Lasting<(Tables | null)[]>, 1>;

  get tables(): Tables | null {
    return this.tablesAt[0];
  }

  set tables(x: Tables | null) {
    this.tablesAt[0] = x;
  }

  readonly searchedAt: Inline<Lasting<([Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] | null)[]>, 1>;

  get searched(): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] | null {
    return this.searchedAt[0];
  }

  set searched(x: [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] | null) {
    this.searchedAt[0] = x;
  }

  constructor(
    readonly environment: Pinned<Environment>,
    readonly threads: usize,
    /** The run's files that can look up globals, each spelled like `File.path`. */
    paths: Pinned<Vec<Pinned<Buf>>> | null,
    tables: Tables | null,
    /** `Inferred.searched` */
    searched: [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] | null,
    /** Built on the first lookup. */
    public byOptions: Lasting<(Pinned<ByOptions> | null)[]> | null,
  ) {
    this.pathsAt = [paths];
    this.tablesAt = [tables];
    this.searchedAt = [searched];
  }

  static new(environment: Pinned<Environment>, threads: usize, byOptions: boolean): Inferred {
    "use inline";
    return new Inferred(
      environment,
      threads,
      /* paths */ null,
      /* tables */ null,
      /* searched */ null,
      byOptions ? only<Pinned<ByOptions> | null>(null) : null,
    );
  }

  /**
   * Called once, before the first file is linted, and not from a pool thread. Without `ByOptions`, every file looks
   * up its globals in the types, so the request is made here, where it has the pool to itself.
   */
  files(this: Pinned<Inferred>, paths: Pinned<Vec<Pinned<Buf>>>): void {
    const loadsNow = this.byOptions === null && paths.length !== 0;
    let isSet = false;
    const turn = beginOnce(addressOfElement(this.pathsAt, 0));
    try {
      if (this.pathsAt[0] === null) {
        this.pathsAt[0] = paths;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
    if (loadsNow) {
      makeOnce(this.tablesAt, 0, () => this.loadAll());
      catchUp();
    }
  }

  /**
   * Called once, before the first file is linted. `from` holds the directories where the file search began. Every
   * directory between one of them and a found file has been listed. `configs` holds the `tsconfig.json` and
   * `jsconfig.json` files in those directories. All paths are spelled like `File.path`.
   */
  withSearched(this: Pinned<Inferred>, from: Pinned<Vec<Pinned<Buf>>>, configs: Pinned<Vec<Pinned<Buf>>>): void {
    const all = from.all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    vec.reserve(all.length);
    for (const item of all) vec.push(lintPathsToNative(item));
    const bufs = configs.all();
    const vec2 = pinned(new Vec<Pinned<Buf>>());
    vec2.reserve(bufs.length);
    for (const buf of bufs) vec2.push(lintPathsToNative(buf));
    const given: [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] = [vec, vec2];
    let isSet = false;
    const turn = beginOnce(addressOfElement(this.searchedAt, 0));
    try {
      if (this.searchedAt[0] === null) {
        this.searchedAt[0] = given;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
  }

  /**
   * Run by one thread while the others lint their first files. Otherwise they'd all do their first lookup at the
   * same time and wait for the one that reads the options. The cost is paid even if no file does a lookup. Does
   * nothing if no file can.
   */
  begin(this: Pinned<Inferred>): void {
    const bufs = this.pathsAt[0];
    const first = bufs !== null ? (bufs.length > 0 ? bufs.room[0] : null) : null;
    if (first !== null) this.program(first.bytes());
  }

  /** `path` is spelled like `File.path`. */
  program(this: Pinned<Inferred>, path: Bytes): Pinned<Program> | null {
    const byOptions2 = this.byOptions;
    if (byOptions2 === null) return null;
    makeOnce(byOptions2, 0, () => {
      const isSet = this.searchedAt[0] !== null;
      catchUp();
      let outlines: Pinned<Outlines>;
      if (isSet) {
        const from = this.searchedAt[0]![0];
        const configs = this.searchedAt[0]![1];
        outlines = Outlines.new(this.environment.cwd.bytes(), from.all(), configs.all());
      } else {
        outlines = Outlines.new(this.environment.cwd.bytes(), [], []);
      }
      return pinned(
        new ByOptions(
          outlines.moved(),
          AppendVec.new<Pinned<Program>, 4>(4),
          GuardedBy.default<Pinned<HashMap<Pinned<Buf>, u32, typeof OfBuf>>, HashMap<Pinned<Buf>, u32, typeof OfBuf>>(
            hashMapHashMapVecU8U32FxBuildHasherDefault_Default,
          ).moved(),
        ),
      );
    });
    const byOptions = byOptions2[0]!;
    const outline = byOptions.outlines.of(lintPathsToNative(Buf.of(path)).bytes());
    if (outline === null) return null;
    const known = byOptions.known.lock();
    let knownLives = true;
    try {
      const knownIsSame = known.unsynchronizedValue.lookUp(outline.configPath);
      let at: u32;
      if (knownIsSame !== undefined) {
        at = knownIsSame;
      } else {
        const config = pinned(outline.configPath.clone());
        const byOptionsAt = byOptions.programs.push(pinned(Program.new(outline, byOptions.outlines)));
        known.unsynchronizedValue.insert(config, byOptionsAt);
        at = byOptionsAt;
      }
      knownLives = false;
      known.drop();
      return byOptions.programs.get(at);
    } finally {
      if (knownLives) known.drop();
    }
  }

  loadAll(this: Pinned<Inferred>): Tables {
    const bufs = this.pathsAt[0];
    const all: Lasting<Pinned<Vec<Pinned<Buf>>>[]> = bufs !== null ? [bufs] : [];
    const paths = pinned(new Vec<Pinned<Buf>>());
    for (const part of all) {
      for (const item of part.all()) paths.push(lintPathsToNative(item.clone()));
    }
    return this.load(null, paths.all());
  }

  /** `project` and `paths` are native paths. */
  load(this: Pinned<Inferred>, project: Bytes | null, paths: Lasting<Pinned<Buf>[]>): Tables {
    const cwd = this.environment.cwd;
    const commandLine = pinned(parseCommandLine([letters("--skipLibCheck")], cwd.bytes()));
    // A script next to a project that doesn't include it wasn't written for that project's libraries.
    const request = pinned(
      new Request(
        cwd.bytes(),
        project,
        /* listedProjects */ null,
        /* build */ false,
        /* errors */ [],
        paths,
        /* areEntryPoints */ false,
        /* scriptKinds */ [],
        /* scriptKindsByExtension */ [],
        /* conditions */ [],
        commandLine.compilerOptions.all(),
        this.threads,
        this.environment.libs,
        /* progress */ null,
        /* order */ 1,
        new PlanOptions(
          TaskSize.ByCost,
          /* discardsFirstVisits */ false,
          /* afterFileOnlyForCheckedFiles */ false,
          /* checksOnlyRequestedPaths */ false,
          /* reportsOnlyRequestedPaths */ false,
          /* timesFiles */ false,
          /* takesDefaultsOfTsc */ false,
          /* typeRootOfLastResort */ null,
          /* declarationsOfLastResort */ null,
          /* takesAotSourcesLast */ false,
          /* readsSourcesOfReferences */ true,
          /* usesProjectDirectoryAsCwd */ true,
          /* skipsFileDiagnostics */ true,
          /* staysInsidePackage */ false,
          /* requiresIncludingProject */ true,
          /* projectIsFallback */ false,
          /* rejectsBrokenConfigurations */ false,
          /* prefersProjectTypescriptLibs */ true,
          /* sharesEveryFile */ true,
          /* onlyGlobals */ true,
          /* memory */ 0,
        ),
        /* stopsLikeTsc */ false,
        /* usesTypescriptWording */ false,
        /* afterFile */ null,
      ),
    );
    return checkProvidedThen<Tables>(request, Provided.default(), report => {
      const tables = new Tables(
        report.isCaseSensitive,
        HashMap.default2(OfBuf),
        roomy<[Pinned<Vec<InferredGlobal>>, boolean]>(report.globals.length),
      );
      for (const global of report.globals.all()) {
        const at = tables.lists.length;
        for (const file of global.files.all()) tables.listByFile.insert(file, at);
        const list = mappedList<GlobalName, InferredGlobal>(
          global.names.all(),
          item => new InferredGlobal(item.name, item.isValue, item.isType, item.isWritable),
        );
        tables.lists.push([list, global.checksJavascript]);
      }
      return tables;
    });
  }

  chosen(this: Pinned<Inferred>, path: Bytes): ProgramGlobals | null {
    "use inline";
    if (this.byOptions === null) return this.of(path);
    const program = this.program(path);
    if (program === null) return null;
    return new ProgramGlobals(program.chosen.all(), program.outline.checksJavascript);
  }

  of(this: Pinned<Inferred>, path: Bytes): ProgramGlobals | null {
    if (this.byOptions !== null) {
      const program = this.program(path);
      if (program === null) return null;
      if (program.declaredAt[0] === undefined) {
        const turn = beginOnce(addressOfElement(program.declaredAt, 0));
        try {
          if (program.declaredAt[0] === undefined) {
            program.declaredAt[0] = undefined as Pinned<Vec<InferredGlobal>> | null | undefined;
            const config = driverHostToNative(program.outline.configPath.bytes());
            const path2 = pinned(lintPathsToNative(Buf.of(path)));
            const tables = this.load(config, [path2]);
            const inferredGlobals = tables.lists.length > 0 ? tables.lists.pop() : null;
            program.declaredAt[0] = inferredGlobals !== null ? inferredGlobals[0] : null;
          }
        } finally {
          endOnce(turn);
        }
      }
      catchUp();
      const declared = defined(program.declaredAt[0]);
      if (declared === null) return null;
      return new ProgramGlobals(declared.all(), program.outline.checksJavascript);
    }
    makeOnce(this.tablesAt, 0, () => this.loadAll());
    catchUp();
    const tables = this.tablesAt[0]!;
    const path2 = pinned(fromNative(lintPathsToNative(Buf.of(path)).bytes()));
    const k = cowDeref_U8s(toPath(path2.bytes(), tables.isCaseSensitive));
    const at = tables.listByFile.lookUpBytes(k);
    if (at === undefined) return null;
    const [names, checksJavascript] = tables.lists.room[at];
    return new ProgramGlobals(names.all(), checksJavascript);
  }
}

/** `InferGlobals.ByOptions` */
class ByOptions implements Value {
  constructor(
    readonly outlines: Inline<Pinned<Outlines>>,
    readonly programs: Inline<Pinned<AppendVec<Pinned<Program>, 4>>>,
    /** Maps a config file to its index in `programs`. */
    readonly known: Inline<Pinned<GuardedBy<Pinned<HashMap<Pinned<Buf>, u32, typeof OfBuf>>, HashMap<Pinned<Buf>, u32, typeof OfBuf>>>>,
  ) {}
}

class Program implements Value {
  readonly declaredAt: Inline<Lasting<(Pinned<Vec<InferredGlobal>> | null | undefined)[]>, 1>;

  get declared(): Pinned<Vec<InferredGlobal>> | null | undefined {
    return this.declaredAt[0];
  }

  set declared(x: Pinned<Vec<InferredGlobal>> | null | undefined) {
    this.declaredAt[0] = x;
  }

  constructor(
    public outline: Pinned<Outline>,
    /** Sorted by name. */
    readonly chosen: Inline<Pinned<Vec<InferredGlobal>>>,
    /** The globals its types declare. `null` if it can't be loaded. */
    declared: Pinned<Vec<InferredGlobal>> | null | undefined,
  ) {
    this.declaredAt = [declared];
  }

  become(this: Pinned<Program>, other: Program): void {
    this.outline = other.outline;
    this.chosen.become(other.chosen);
    this.declared = other.declared;
  }

  static new(outline: Pinned<Outline>, outlines: Pinned<Outlines>): Program {
    // `node`'s types reference an edition themselves.
    const all = outline.types.all();
    const bufs = outline.libs.all();
    const libs2 = pinned(new Vec<Pinned<Buf>>());
    for (const buf of bufs) libs2.push(buf.clone());
    for (const part of all) {
      if (environmentOf(part[0].bytes()) === null) continue;
      for (const item of outlines.libsReferencedBy(part[1].bytes()).all()) libs2.push(item);
    }
    // typescript-eslint's table has each library, including parts of editions, with the libraries it references.
    const language = pinned(LanguageOptions.default());
    const bufs2 = libs2.all();
    const lib = pinned(new Vec<Bytes>());
    lib.reserve(bufs2.length);
    for (const item of bufs2) lib.push(item.length === 0 ? letters("lib") : kept(item.bytes()));
    language.lib = lib;
    const configGlobals = language.getConfigGlobals();
    const libs = configGlobals.libs;
    const libOrder = configGlobals.libOrder;
    const chosen = pinned(new Vec<InferredGlobal>());
    for (const item of libOrder) {
      const flags = (libs[Math.trunc(item / 4)] >> ((item % 4) * 2)) & 3;
      const name = nameAt(item);
      const isType = (flags & TYPE) !== 0;
      if ((flags & VALUE) === 0) continue;
      chosen.push(new InferredGlobal(kept(name), /* isValue */ true, isType, /* isWritable */ false));
    }
    for (const name of environments(libs2.all(), outline).all()) {
      const bytess = environment(name.bytes(), LinterGlobalsTables.Today);
      const bytess2: Lasting<Lasting<[Bytes, Global][]>[]> = bytess !== null ? [bytess] : [];
      for (const part of bytess2) {
        for (const item of part) {
          if (item[1] === Global.Off) continue;
          chosen.push(
            new InferredGlobal(/* name */ kept(item[0]), /* isValue */ true, /* isType */ true, (item[1] as Global) === Global.Writable),
          );
        }
      }
    }
    sortPart(chosen.room, 0, chosen.length, (x, y) => orderOfBytes(x.name, y.name));
    chosen.dedupAt((i, k) => isSame(chosen.room[i].name, chosen.room[k].name));
    return new Program(outline, chosen.moved(), undefined);
  }
}

/** Returns the environment that approximates a types package. */
function environmentOf(package_: Bytes): Bytes | null {
  // `bun` includes `node`.
  if (isText(package_, "node") || isText(package_, "bun") || isText(package_, "bun-types")) return letters("node");
  if (isText(package_, "jest") || isText(package_, "mocha") || isText(package_, "jasmine") || isText(package_, "jquery")) return package_;
  if (isText(package_, "vitest/globals")) return letters("vitest");
  return null;
}

/**
 * Returns the environments whose tables approximate a project's libraries and types packages. They include names that
 * are only values, like `window` and `parseInt`, which the library table lacks. Anything without an environment is
 * left to the types.
 */
function environments(libs: Lasting<Pinned<Buf>[]>, outline: Pinned<Outline>): Vec<Pinned<Buf>> {
  // An edition's table includes the earlier editions.
  const all = pinned(new Vec<Pinned<Buf>>());
  for (const lib of libs) {
    // The default library that `target` implies without `lib`: the edition plus a browser.
    let edition: Bytes;
    let isFull: boolean;
    if (lib.length === 0) {
      edition = letters("es5");
      isFull = true;
    } else if (isText(lib.bytes(), "es6")) {
      edition = letters("es2015");
      isFull = true;
    } else {
      const lib2 = lib.bytes();
      const edition2 = stripSuffix(lib2, ".full");
      if (edition2 !== null) {
        edition = edition2;
        isFull = true;
      } else {
        edition = lib2;
        isFull = false;
      }
    }
    if (isText(edition, "dom")) {
      if (!all.all().some(x => isText(x.bytes(), "browser"))) all.push(Buf.ofText("browser"));
    } else if (isText(edition, "webworker")) {
      if (!all.all().some(x => isText(x.bytes(), "worker"))) all.push(Buf.ofText("worker"));
    } else if (isText(edition, "esnext")) {
      if (!all.all().some(x => isText(x.bytes(), "es2026"))) all.push(Buf.ofText("es2026"));
    } else if (startsWithText(edition, "es")) {
      if (!all.all().some(x => isSame(x.bytes(), edition))) all.push(Buf.of(edition));
    }
    if (isFull && !all.all().some(x => isText(x.bytes(), "browser"))) all.push(Buf.ofText("browser"));
  }
  for (const package_ of outline.types.all()) {
    const name = environmentOf(package_[0].bytes());
    if (name !== null && !all.all().some(x => isSame(x.bytes(), name))) all.push(Buf.of(name));
  }
  return all.moved();
}

class Tables implements Value {
  constructor(
    readonly isCaseSensitive: boolean,
    /** Maps a `tspath.Path` to its program's index in `lists`. */
    readonly listByFile: Pinned<HashMap<Pinned<Buf>, usize, typeof OfBuf>>,
    /** Each list comes with its `ProgramGlobals.checksJavascript`. */
    readonly lists: Pinned<Vec<[Pinned<Vec<InferredGlobal>>, boolean]>>,
  ) {}
}
