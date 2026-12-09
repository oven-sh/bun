"use on demand";
"use among threads";
import { Buf, concat, makeAsciiLowercase } from "../../../rust/buf.ts";
import { type Bytes, cut, endsWithText, isText, startsWithText } from "../../../rust/bytes.ts";
import { type One, boxed, defined, oneOf } from "../../../rust/pointers.ts";
import { beginOnce, endOnce, makeOnce } from "../../../rust/threads.ts";
import { Vec, mappedList, only, pinned, vecOf } from "../../../rust/vec.ts";
import { addressOfElement, catchUp, letters, subarray } from "dough";
import { OfBuf } from "../../common/manuals.ts";
import { ThrownVecConfigError } from "../../common/records.ts";
import { SEARCH_TABLE } from "../../common/tables.ts";
import type { DynAny } from "../../model/core/any.ts";
import "../../model/rustc-hash.ts";
import {
  type Entry,
  EntryKind,
  type HashMap,
  type VacantEntry,
  hashMapHashMapVecU8ArcDynAnyFxBuildHasherDefault_Default,
  hashMapHashMapVecU8ArcOnceLockOptionArcOutlineProjectFxBuildHasherDefault_Default,
  hashMapHashMapVecU8ArcVecVecU8AndArcOnceLockOptionArcOutlineProjectFxBuildHasherDefault_Default,
  hashMapHashMapVecU8OptionVecU8AndJsonFxBuildHasherDefault_Default,
  hashMapHashMapVecU8OptionVecU8FxBuildHasherDefault_Default,
} from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  type Project as SemaConfigProject,
  type ProjectReference,
  type Roots,
  SplitFilePath,
  loadOverriding,
  resolveConfigFileNameOfProjectReference,
} from "../config.ts";
import { UncachedDisk, UncachedDiskAsHost, fromNative } from "./host.ts";
import { hasNoInstalledDependencies, installedTypescript, majorOfTypescriptAt } from "./index.ts";
import { type Json, jsonClone } from "../json.ts";
import { libsReferencedBy } from "../program.ts";
import { type DynHost, type Options, ancestors, containsPath, inside, isSamePath, join, parentDirectory } from "../resolve.ts";
import { Session } from "../session.ts";
import { GuardedBy } from "../../threading/guarded.ts";

export class Outline implements Value {
  constructor(
    /** In the checker's format. */
    readonly configPath: Inline<Pinned<Buf>>,
    /**
     * `lib`, or by default the libraries that `target` implies, as the `N` of each `lib.N.d.ts`. The libraries these
     * refer to aren't included.
     */
    readonly libs: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** The entries of `types`, with `*` expanded to the packages it matches, each with its location. */
    readonly types: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    /** `checkJs` */
    readonly checksJavascript: boolean,
  ) {}
}

export class Project implements Value {
  readonly outlineAt: Inline<Lasting<(Pinned<Outline> | null | undefined)[]>, 1>;

  get outline(): Pinned<Outline> | null | undefined {
    return this.outlineAt[0];
  }

  set outline(x: Pinned<Outline> | null | undefined) {
    this.outlineAt[0] = x;
  }

  readonly reachedAt: Inline<Lasting<(Pinned<Vec<Pinned<Project>>> | null)[]>, 1>;

  get reached(): Pinned<Vec<Pinned<Project>>> | null {
    return this.reachedAt[0];
  }

  set reached(x: Pinned<Vec<Pinned<Project>>> | null) {
    this.reachedAt[0] = x;
  }

  constructor(
    readonly roots: Inline<Pinned<Roots>>,
    /** The referenced projects' configuration files. */
    readonly references: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly options: Inline<Pinned<Options>>,
    /**
     * Built the first time a file of the project needs it. `null`: the project's dependencies aren't installed, so the
     * globals its files can use are unknown.
     */
    outline: Pinned<Outline> | null | undefined,
    /** `Outlines.reachedFrom`. `Outlines.projects` keeps them alive. */
    reached: Pinned<Vec<Pinned<Project>>> | null,
  ) {
    this.outlineAt = [outline];
    this.reachedAt = [reached];
  }
}

/** The outlines of a run's projects. Each is built the first time one of its files is queried. */
export class Outlines implements Value {
  constructor(
    readonly host: UncachedDisk,
    /** `Host.extendedConfig` */
    readonly extended: Inline<
      Pinned<GuardedBy<Pinned<HashMap<Pinned<Buf>, DynAny, typeof OfBuf>>, HashMap<Pinned<Buf>, DynAny, typeof OfBuf>>>
    >,
    /** `majorOfTypescriptAt`, by the directory of an installed TypeScript. */
    readonly majors: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashMap<Pinned<Buf>, [Pinned<Buf>, Json] | null, typeof OfBuf>>,
          HashMap<Pinned<Buf>, [Pinned<Buf>, Json] | null, typeof OfBuf>
        >
      >
    >,
    readonly cwd: Inline<Pinned<Buf>>,
    /**
     * The caller has listed every directory below one of these that contains a queried file, and the directories in
     * between.
     */
    readonly listedBelow: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** The configuration files found in those listings. */
    readonly listed: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    /** By directory. */
    readonly nearest: Inline<
      Pinned<
        GuardedBy<Pinned<HashMap<Pinned<Buf>, Pinned<Buf> | null, typeof OfBuf>>, HashMap<Pinned<Buf>, Pinned<Buf> | null, typeof OfBuf>>
      >
    >,
    /** By directory: `Outlines.above`. */
    readonly above: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashMap<Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, Lasting<(Pinned<Project> | null | undefined)[]>]>>, typeof OfBuf>>,
          HashMap<Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, Lasting<(Pinned<Project> | null | undefined)[]>]>>, typeof OfBuf>
        >
      >
    >,
    /** By configuration file. */
    readonly projects: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashMap<Pinned<Buf>, Lasting<(Pinned<Project> | null | undefined)[]>, typeof OfBuf>>,
          HashMap<Pinned<Buf>, Lasting<(Pinned<Project> | null | undefined)[]>, typeof OfBuf>
        >
      >
    >,
  ) {}

  moved(): Outlines {
    return new Outlines(
      this.host,
      this.extended.moved(),
      this.majors.moved(),
      this.cwd.moved(),
      this.listedBelow.moved(),
      this.listed.moved(),
      this.nearest.moved(),
      this.above.moved(),
      this.projects.moved(),
    );
  }

  /**
   * All paths are native. `listedBelow`, `listed`: a caller that has already searched these directories for the
   * files it queries passes the `tsconfig.json` and `jsconfig.json` files it saw, so the system isn't queried for
   * them again.
   */
  static new(cwd: Bytes, listedBelow: Lasting<Pinned<Buf>[]>, listed: Lasting<Pinned<Buf>[]>): Outlines {
    const cwd2 = pinned(fromNative(cwd));
    const host = UncachedDisk.new(cwd2.bytes());
    const x = GuardedBy.default<Pinned<HashMap<Pinned<Buf>, DynAny, typeof OfBuf>>, HashMap<Pinned<Buf>, DynAny, typeof OfBuf>>(
      hashMapHashMapVecU8ArcDynAnyFxBuildHasherDefault_Default,
    );
    const x2 = GuardedBy.default<
      Pinned<HashMap<Pinned<Buf>, [Pinned<Buf>, Json] | null, typeof OfBuf>>,
      HashMap<Pinned<Buf>, [Pinned<Buf>, Json] | null, typeof OfBuf>
    >(hashMapHashMapVecU8OptionVecU8AndJsonFxBuildHasherDefault_Default);
    const all = pinned(new Vec<Pinned<Buf>>());
    all.reserve(listedBelow.length);
    for (const item of listedBelow) all.push(fromNative(item.bytes()));
    const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (const item of listed) {
      // On a case-insensitive file system, `Tsconfig.json` counts too.
      const path = pinned(fromNative(item.bytes()));
      const name = Math.max(path.length - 13, 0);
      if (!host.isCaseSensitive) makeAsciiLowercase(cut(path.room, name, path.length));
      set.insert(path);
    }
    return new Outlines(
      host,
      /* extended */ x.moved(),
      /* majors */ x2.moved(),
      cwd2.moved(),
      /* listedBelow */ all.moved(),
      /* listed */ set.moved(),
      /* nearest */ GuardedBy.default<
        Pinned<HashMap<Pinned<Buf>, Pinned<Buf> | null, typeof OfBuf>>,
        HashMap<Pinned<Buf>, Pinned<Buf> | null, typeof OfBuf>
      >(hashMapHashMapVecU8OptionVecU8FxBuildHasherDefault_Default).moved(),
      /* above */ GuardedBy.default<
        Pinned<HashMap<Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, Lasting<(Pinned<Project> | null | undefined)[]>]>>, typeof OfBuf>>,
        HashMap<Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, Lasting<(Pinned<Project> | null | undefined)[]>]>>, typeof OfBuf>
      >(hashMapHashMapVecU8ArcVecVecU8AndArcOnceLockOptionArcOutlineProjectFxBuildHasherDefault_Default).moved(),
      /* projects */ GuardedBy.default<
        Pinned<HashMap<Pinned<Buf>, Lasting<(Pinned<Project> | null | undefined)[]>, typeof OfBuf>>,
        HashMap<Pinned<Buf>, Lasting<(Pinned<Project> | null | undefined)[]>, typeof OfBuf>
      >(hashMapHashMapVecU8ArcOnceLockOptionArcOutlineProjectFxBuildHasherDefault_Default).moved(),
    );
  }

  /**
   * Returns the outline of the project that includes the file at `path`, a native path. `null`: there's no such
   * project, or see `Project.outline`.
   */
  of(this: Pinned<Outlines>, path: Bytes): Pinned<Outline> | null {
    const path2 = pinned(fromNative(path));
    const host = this.uncachedHost(false);
    const file = SplitFilePath.new(path2.bytes());
    for (const item of this.withAbove(parentDirectory(path2.bytes())).all()) {
      const [config, projectSlot] = item;
      const project = this.readInto(projectSlot, config.bytes());
      if (project === null) continue;
      // Its references are only read if it doesn't include the file itself.
      const has = project.roots.has(file, path => host.isFile(path));
      let owner: Pinned<Project> | null;
      if (has) {
        owner = project;
      } else {
        makeOnce(project.reachedAt, 0, () => pinned(this.reachedFrom(project)));
        const reached = project.reachedAt[0]!;
        owner = reached.all().find(item => item.roots.has(file, path => host.isFile(path))) ?? null;
      }
      if (owner !== null) {
        const owner2 = owner;
        const outline = (): Pinned<Outline> | null => this.outline(owner2.options);
        if (owner2.outlineAt[0] === undefined) {
          const turn = beginOnce(addressOfElement(owner2.outlineAt, 0));
          try {
            if (owner2.outlineAt[0] === undefined) {
              owner2.outlineAt[0] = undefined as Pinned<Outline> | null | undefined;
              owner2.outlineAt[0] = outline();
            }
          } finally {
            endOnce(turn);
          }
        }
        catchUp();
        return defined(owner2.outlineAt[0]);
      }
    }
    return null;
  }

  /**
   * Returns the configuration files to try for a file in `directory`, in order: the nearest, then
   * `getAncestorConfigFileName`. Doesn't read any of them.
   */
  withAbove(this: Pinned<Outlines>, directory: Bytes): Pinned<Vec<[Pinned<Buf>, Lasting<(Pinned<Project> | null | undefined)[]>]>> {
    const made = this.above.lock();
    try {
      const known = made.unsynchronizedValue.lookUpBytes(directory);
      if (known !== undefined) {
        return known;
      }
    } finally {
      made.drop();
    }
    const all = pinned(new Vec<[Pinned<Buf>, Lasting<(Pinned<Project> | null | undefined)[]>]>());
    let next: Pinned<Buf> | null = this.nearestTo(directory) ?? this.nearestTo(this.cwd.bytes());
    for (;;) {
      const config = next;
      if (config === null) break;
      const iterator = pinned(ancestors(parentDirectory(config.bytes())));
      let parent: Bytes | null = null;
      let count = 0;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (!(count++ >= 1)) continue;
        parent = next;
        break;
      }
      next = parent !== null ? this.nearestTo(parent) : null;
      const projects = this.projects.lock();
      let projectSlot: Lasting<(Pinned<Project> | null | undefined)[]>;
      try {
        const known = projects.unsynchronizedValue.lookUp(config);
        if (known !== undefined) {
          projectSlot = known;
        } else {
          const entry: Entry<
            Pinned<Buf>,
            Lasting<(Pinned<Project> | null | undefined)[]>,
            VacantEntry<Pinned<Buf>, Lasting<(Pinned<Project> | null | undefined)[]>>
          > = projects.unsynchronizedValue.entry(Buf.of(config.bytes()));
          let ones: One<Lasting<(Pinned<Project> | null | undefined)[]>>;
          if (entry.kind === EntryKind.Occupied) {
            const it = entry.value;
            const at = it.at;
            ones = oneOf(it.rows.values.room, at);
          } else {
            const it = entry.value;
            const hash = it.hash;
            const value: Lasting<(Pinned<Project> | null | undefined)[]> = only(undefined);
            it.rows.keys.push(it.key);
            it.rows.values.push(value);
            const at = it.rows.places.add(hash);
            ones = oneOf(it.rows.values.room, at);
          }
          projectSlot = ones[0];
        }
      } finally {
        projects.drop();
      }
      all.push([config, projectSlot]);
    }
    using above = this.above.lock();
    above.unsynchronizedValue.insert(Buf.of(directory), all);
    return all;
  }

  /**
   * Returns the `N` of each `/// <reference lib="N" />` in the `index.d.ts` of the package at `path`, which comes
   * from `Outline.types`.
   */
  libsReferencedBy(this: Pinned<Outlines>, path: Bytes): Vec<Pinned<Buf>> {
    "use inline";
    return libsReferencedBy(new UncachedDiskAsHost(boxed(this.host)), inside(path, letters("index.d.ts")).bytes());
  }

  uncachedHost(this: Pinned<Outlines>, lists: boolean): UncachedDisk {
    return new UncachedDisk(this.extended, this.host.isCaseSensitive, lists);
  }

  /** `config::findConfig` */
  nearestTo(this: Pinned<Outlines>, directory: Bytes): Pinned<Buf> | null {
    const host = this.uncachedHost(false);
    const visited = pinned(new Vec<Bytes>());
    let found: Pinned<Buf> | null = null;
    const iterator = pinned(ancestors(directory));
    for (;;) {
      const directory = iterator.iteratorNext();
      if (directory === null) break;
      const made = this.nearest.lock();
      try {
        const known = made.unsynchronizedValue.lookUpBytes(directory);
        if (known !== undefined) {
          found = known !== null ? known.clone() : null;
          break;
        }
      } finally {
        made.drop();
      }
      visited.push(directory);
      const isCaseSensitive = host.isCaseSensitive;
      const isListed = this.listedBelow.all().some(x => containsPath(x.bytes(), directory, isCaseSensitive));
      let left = SEARCH_TABLE;
      let buf: Pinned<Buf> | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const it = pinned(inside(directory, left2[0]));
        const holds: boolean = isListed ? this.listed.has(it) : host.isFile(it.bytes());
        if (holds) {
          buf = it;
          break;
        }
      }
      found = buf;
      if (found !== null || endsWithText(directory, "/node_modules")) break;
    }
    if (visited.length === 0) return found;
    using nearest = this.nearest.lock();
    for (const directory of visited.all()) nearest.unsynchronizedValue.insert_2(Buf.of(directory), found !== null ? found.clone() : null);
    return found;
  }

  /**
   * Returns the projects that `project` references, directly or indirectly, in the order in which
   * `Projects.findProjectWith` searches them for a file.
   */
  reachedFrom(this: Pinned<Outlines>, project: Pinned<Project>): Vec<Pinned<Project>> {
    const isCaseSensitive = this.host.isCaseSensitive;
    const all = pinned(new Vec<Pinned<Project>>());
    const seen = pinned(vecOf<Pinned<Buf>>([project.options.configPath.clone()]));
    // The configuration files still to visit, next one last.
    const bufs = project.references.all();
    const pending = pinned(new Vec<Pinned<Buf>>());
    pending.reserve(bufs.length);
    for (let i = bufs.length - 1; i >= 0; i--) pending.push(bufs[i].clone());
    while (pending.length > 0) {
      const config = pending.pop();
      if (seen.all().some(x => isSamePath(x.bytes(), config.bytes(), isCaseSensitive))) continue;
      const projects = this.projects.lock();
      let projectSlot: Lasting<(Pinned<Project> | null | undefined)[]>;
      try {
        const known = projects.unsynchronizedValue.lookUp(config);
        if (known !== undefined) {
          projectSlot = known;
        } else {
          const entry: Entry<
            Pinned<Buf>,
            Lasting<(Pinned<Project> | null | undefined)[]>,
            VacantEntry<Pinned<Buf>, Lasting<(Pinned<Project> | null | undefined)[]>>
          > = projects.unsynchronizedValue.entry(Buf.of(config.bytes()));
          let ones: One<Lasting<(Pinned<Project> | null | undefined)[]>>;
          if (entry.kind === EntryKind.Occupied) {
            const it = entry.value;
            const at = it.at;
            ones = oneOf(it.rows.values.room, at);
          } else {
            const it = entry.value;
            const hash = it.hash;
            const value: Lasting<(Pinned<Project> | null | undefined)[]> = only(undefined);
            it.rows.keys.push(it.key);
            it.rows.values.push(value);
            const at = it.rows.places.add(hash);
            ones = oneOf(it.rows.values.room, at);
          }
          projectSlot = ones[0];
        }
      } finally {
        projects.drop();
      }
      const project = this.readInto(projectSlot, config.bytes());
      if (project !== null) {
        const bufs = project.references.all();
        for (let i = bufs.length - 1; i >= 0; i--) pending.push(bufs[i].clone());
        all.push(project);
      }
      seen.push(config);
    }
    return all.moved();
  }

  /** One thread reads it. The others wait, because they have nothing to lint until they know. */
  readInto(this: Pinned<Outlines>, projectSlot: Lasting<(Pinned<Project> | null | undefined)[]>, config: Bytes): Pinned<Project> | null {
    const read = (): Pinned<Project> | null => {
      return this.read(config);
    };
    if (projectSlot[0] === undefined) {
      const turn = beginOnce(addressOfElement(projectSlot, 0));
      try {
        if (projectSlot[0] === undefined) {
          projectSlot[0] = undefined as Pinned<Project> | null | undefined;
          projectSlot[0] = read();
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return defined(projectSlot[0]);
  }

  read(this: Pinned<Outlines>, config: Bytes): Pinned<Project> | null {
    const host = this.uncachedHost(false);
    const typescript = installedTypescript(new UncachedDiskAsHost(boxed(host)), config);
    let buf: [Pinned<Buf>, Json] | null;
    if (typescript !== null) {
      const f = (package_: Pinned<Buf>): [Pinned<Buf>, Json] | null => {
        const made = this.majors.lock();
        try {
          const known = made.unsynchronizedValue.lookUp(package_);
          if (known !== undefined) {
            return known !== null ? [known[0].clone(), jsonClone(known[1])] : null;
          }
        } finally {
          made.drop();
        }
        const major = majorOfTypescriptAt(new UncachedDiskAsHost(boxed(host)), package_.bytes());
        using made2 = this.majors.lock();
        made2.unsynchronizedValue.insert_2(package_, major !== null ? [major[0].clone(), jsonClone(major[1])] : null);
        return major;
      };
      buf = f(typescript);
    } else {
      buf = null;
    }
    const major = buf;
    const overrides = (given: boolean): Pinned<Vec<[Pinned<Buf>, Json]>> => {
      const buf: [Pinned<Buf>, Json] | null = major !== null ? [major[0].clone(), jsonClone(major[1])] : null;
      const all: Lasting<[Pinned<Buf>, Json][]> = buf !== null ? [buf] : [];
      return vecOf<[Pinned<Buf>, Json]>(all);
    };
    let kept: Pinned<Session> | null = null;
    let project: Pinned<SemaConfigProject>;
    try {
      let result: Pinned<SemaConfigProject> | null;
      try {
        const uncachedDiskAsHost: DynHost = new UncachedDiskAsHost(boxed(host));
        const session = pinned(Session.new());
        kept = session;
        result = loadOverriding(uncachedDiskAsHost, session, config, overrides);
      } catch (e) {
        if (!(e instanceof ThrownVecConfigError)) throw e;
        result = null;
      }
      if (result === null) return null;
      project = result;
    } finally {
      if (kept !== null) kept.drop();
    }
    const roots = pinned(project.roots(new UncachedDiskAsHost(boxed(host))));
    const list = mappedList<ProjectReference, Pinned<Buf>>(project.references.all(), item =>
      resolveConfigFileNameOfProjectReference(item.path.bytes()),
    );
    return new Project(roots.moved(), /* references */ list.moved(), project.options.moved(), /* outline */ undefined, /* reached */ null);
  }

  outline(this: Pinned<Outlines>, options: Pinned<Options>): Pinned<Outline> | null {
    if (hasNoInstalledDependencies(new UncachedDiskAsHost(boxed(this.uncachedHost(false))), options.configPath.bytes())) return null;
    const x = pinned(options.configPath.clone());
    const x2 = pinned(vecOf(options.libs.all().map(x => pinned(x.clone()))));
    const typesOf = this.typesOf(options);
    if (typesOf === null) return null;
    return new Outline(/* configPath */ x.moved(), /* libs */ x2.moved(), typesOf.moved(), /* checksJavascript */ options.checkJs === true);
  }

  /**
   * `Outline.types`. Returns `null` if an entry of `types` isn't installed (2688). This only checks that a
   * directory or a declaration file with that name exists where `ResolveTypeReferenceDirective` looks for it. The
   * program finds out what's in it if it's ever loaded.
   */
  typesOf(this: Pinned<Outlines>, options: Pinned<Options>): Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>> | null {
    const host = this.uncachedHost(true);
    const types = options.types;
    const names: Lasting<Pinned<Buf>[]> = types !== null ? types.all() : [];
    const roots = names.length === 0 ? pinned(new Vec<Pinned<Buf>>()) : pinned(options.effectiveTypeRoots());
    const all = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
    for (const name of names) {
      if (isText(name.bytes(), "*")) {
        for (const root of roots.all()) {
          for (const item of host.listDir(root.bytes()).all()) {
            if (!!startsWithText(item.bytes(), ".")) continue;
            all.push([item.clone(), inside(root.bytes(), item.bytes())]);
          }
        }
        continue;
      }
      const bufs = roots.all();
      const iterator = pinned(ancestors(options.baseDir.bytes()));
      const relativeToBase2: Pinned<Buf> | null = startsWithText(name.bytes(), ".") ? join(options.baseDir.bytes(), name.bytes()) : null;
      const bufs2: Lasting<Pinned<Buf>[]> = relativeToBase2 !== null ? [relativeToBase2] : [];
      let found: Pinned<Buf> | null = null;
      outer2: {
        for (const buf of bufs) {
          const path = pinned(join(buf.bytes(), name.bytes()));
          if (host.isDir(path.bytes()) || host.isFile(concat(path.bytes(), letters(".d.ts")).bytes())) {
            found = path;
            break outer2;
          }
        }
        for (const item of bufs2) {
          if (host.isDir(item.bytes()) || host.isFile(concat(item.bytes(), letters(".d.ts")).bytes())) {
            found = item;
            break outer2;
          }
        }
        for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
          const packages = pinned(inside(next, letters("node_modules")));
          const bufs: Lasting<Pinned<Buf>[]> = [
            join(packages.bytes(), name.bytes()),
            join(inside(packages.bytes(), letters("@types")).bytes(), name.bytes()),
          ];
          for (const buf of bufs) {
            if (host.isDir(buf.bytes()) || host.isFile(concat(buf.bytes(), letters(".d.ts")).bytes())) {
              found = buf;
              break outer2;
            }
          }
        }
      }
      if (found === null) return null;
      all.push([name.clone(), found]);
    }
    return all;
  }
}
