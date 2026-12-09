"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWith, endsWithText, isSame, isText } from "../../../../rust/bytes.ts";
import { Ref, orNull } from "../../../../rust/core.ts";
import { orderOfOptions, u32OfFloat } from "../../../../rust/formatting.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, int, letters, u64 } from "dough";
import { TAILWIND, evaluateInput, versionTypeParseUtf8 } from "../../../ahead.ts";
import { isValidUtf8, split } from "../../../bun-core/string/immutable.ts";
import { jsonStringifyAlloc } from "../../../bun-core/string/index.ts";
import { sortSlice, sortSlice_U8s, sortSlice_VecU8 } from "../../../collections/index-sort.ts";
import { OfBuf } from "../../../common/manuals.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { ParserKind } from "../../../format/html/index.ts";
import type { FormatOptions } from "../../../format/options.ts";
import { Names, Orders, Oxc, Tailwind } from "../../../format/tailwind.ts";
import { writeAsShown } from "./config.ts";
import { type FilesKind, FilesKindKind } from "./files.ts";
import { isFile, read } from "../fs.ts";
import type { Environment } from "../run.ts";
import { parse } from "../../json.ts";
import { writeJson } from "../../linter/message.ts";
import { dirname, fromNative, join, resolve } from "../../paths.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashMap, Keys, Values } from "../../../model/std/collections/hash/map.ts";
import {
  type Json,
  JsonKind,
  jsonAsArray,
  jsonAsBool,
  jsonAsObject,
  jsonAsStr,
  jsonGet,
  jsonIntoObject,
  jsonIntoString,
} from "../../../sema/json.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { GuardedBy } from "../../../threading/guarded.ts";

const RUN_BUN_ADD: Bytes = letters("\n  Run bun add -d prettier-plugin-tailwindcss, which brings its own");

const DEPRECATED_USE_THE: Bytes = letters("Deprecated: Use the `tailwindStylesheet` option for v4 projects instead of `");

const FIND_TABLE: Lasting<Bytes[]> = [
  letters("node_modules/"),
  letters("node_modules/.pnpm/node_modules/"),
  letters("node_modules/.bun/node_modules/"),
];

/**
 * Default `functions` when `[fmt]` or the flag turns sorting on. These are the common class-name helpers. oxfmt and the
 * Prettier plugin default to an empty list.
 */
const FUNCTIONS: Lasting<Bytes[]> = [
  letters("clsx"),
  letters("cn"),
  letters("cva"),
  letters("cx"),
  letters("classNames"),
  letters("classnames"),
  letters("twMerge"),
  letters("twJoin"),
  letters("tv"),
];

const FUNCTIONS_AT_HAND: Inline<Lasting<Bytes[]>, 9> = FUNCTIONS.slice();

class GroupOrdersAsOrders extends Orders {
  constructor(readonly it: Gc<Ref<GroupOrders>>) {
    super();
  }

  ranksOf(a: Bytes): Pinned<Vec<u32 | null>> | null {
    return this.it.value.ranksOf(a);
  }

  hasTailwind(): boolean {
    return this.it.value.hasTailwind();
  }
}

/**
 * `prettier-plugin-tailwindcss` options and their names in `sortTailwindcss`: four strings, two string lists, two
 * booleans. [`plugin_option`] relies on that order.
 */
const PLUGIN_OPTIONS: Lasting<[Bytes, Bytes][]> = [
  [letters("tailwindConfig"), letters("config")],
  [letters("tailwindStylesheet"), letters("stylesheet")],
  [letters("tailwindEntryPoint"), letters("entryPoint")],
  [letters("tailwindPackageName"), letters("packageName")],
  [letters("tailwindFunctions"), letters("functions")],
  [letters("tailwindAttributes"), letters("attributes")],
  [letters("tailwindPreserveWhitespace"), letters("preserveWhitespace")],
  [letters("tailwindPreserveDuplicates"), letters("preserveDuplicates")],
];

const PLUGIN_OPTIONS_AT_HAND: Inline<Lasting<[Bytes, Bytes][]>, 8> = PLUGIN_OPTIONS.slice();

function tailwindIdCmp(self: TailwindId, other: TailwindId): int {
  "use inline";
  const cmp = orderOfBytes(self.root.bytes(), other.root.bytes());
  if (cmp === 0) {
    const cmp2 = orderOfOptions(self.config, other.config, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
    if (cmp2 === 0) {
      const cmp3 = orderOfOptions(self.stylesheet, other.stylesheet, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
      if (cmp3 === 0) return bitOf(self.isBundled) - bitOf(other.isBundled);
      return cmp3;
    }
    return cmp2;
  }
  return cmp;
}

/** Identifies a Tailwind to ask: the package in the directory `root`, loaded with one of these files. */
class TailwindId implements Value {
  constructor(
    readonly root: Pinned<Buf>,
    readonly config: Pinned<Buf> | null,
    readonly stylesheet: Pinned<Buf> | null,
    /** `root` is `prettier-plugin-tailwindcss`, and the Tailwind bundled with it is asked. */
    readonly isBundled: boolean,
  ) {}

  clone(): TailwindId {
    const config = this.config;
    const stylesheet = this.stylesheet;
    return new TailwindId(
      this.root.clone(),
      config !== null ? config.clone() : null,
      stylesheet !== null ? stylesheet.clone() : null,
      this.isBundled,
    );
  }

  equals(tailwindId: TailwindId): boolean {
    return (
      isSame(this.root.bytes(), tailwindId.root.bytes()) &&
      (this.config === null || tailwindId.config === null
        ? this.config === null && tailwindId.config === null
        : isSame(this.config.bytes(), tailwindId.config.bytes())) &&
      (this.stylesheet === null || tailwindId.stylesheet === null
        ? this.stylesheet === null && tailwindId.stylesheet === null
        : isSame(this.stylesheet.bytes(), tailwindId.stylesheet.bytes())) &&
      this.isBundled === tailwindId.isBundled
    );
  }

  eq(other: TailwindId): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(state: Pinned<FxHasher>): void {
    state.writeUsize(this.root.length);
    state.write(this.root.bytes());
    const config = this.config;
    state.writeIsize(bitOf(config !== null));
    if (config !== null) {
      state.writeUsize(config.length);
      state.write(config.bytes());
    }
    const stylesheet = this.stylesheet;
    state.writeIsize(bitOf(stylesheet !== null));
    if (stylesheet !== null) {
      state.writeUsize(stylesheet.length);
      state.write(stylesheet.bytes());
    }
    state.writeU8(bitOf(this.isBundled));
  }

  entries(): Vec<[Pinned<Buf>, Json]> {
    const config = this.config;
    const buf: Pinned<Buf> | null = config !== null ? config.clone() : null;
    const stylesheet = this.stylesheet;
    const buf2: Pinned<Buf> | null = stylesheet !== null ? stylesheet.clone() : null;
    return vecOf<[Pinned<Buf>, Json]>([
      [Buf.ofText("root"), { kind: JsonKind.String, value: pinned(this.root.clone()) }],
      [Buf.ofText("config"), buf !== null ? { kind: JsonKind.String, value: buf } : { kind: JsonKind.Null }],
      [Buf.ofText("stylesheet"), buf2 !== null ? { kind: JsonKind.String, value: buf2 } : { kind: JsonKind.Null }],
      [Buf.ofText("isBundled"), { kind: JsonKind.Bool, value: this.isBundled }],
    ]);
  }

  /** True if JavaScript, where a path is a string, can represent these paths. */
  isUtf8(): boolean {
    const config = this.config;
    const all: Lasting<Pinned<Buf>[]> = config !== null ? [config] : [];
    const stylesheet = this.stylesheet;
    const bufs: Lasting<Pinned<Buf>[]> = stylesheet !== null ? [stylesheet] : [];
    const bufs2: Lasting<Pinned<Buf>[]> = [this.root];
    let found: boolean = true;
    outer: {
      for (const item of all) {
        if (!isValidUtf8(item.bytes())) {
          found = false;
          break outer;
        }
      }
      for (const buf of bufs) {
        if (!isValidUtf8(buf.bytes())) {
          found = false;
          break outer;
        }
      }
      for (const item of bufs2) {
        if (!isValidUtf8(item.bytes())) {
          found = false;
          break outer;
        }
      }
    }
    return found;
  }
}

/** The result of searching upwards from a directory. */
export class Found implements Value {
  constructor(
    /** The `tailwindcss` package's directory. */
    readonly root: Pinned<Buf>,
    readonly isVersion4: boolean,
    /** The nearest `tailwind.config.*`. Always `None` for version 4. */
    readonly config: Pinned<Buf> | null,
  ) {}

  clone(): Found {
    const config = this.config;
    return new Found(this.root.clone(), this.isVersion4, config !== null ? config.clone() : null);
  }
}

/** `package` is the name Tailwind CSS is installed under. */
function find(directory: Bytes, package_: Bytes): Found | null {
  // Maybe only another workspace package depends on it. pnpm and Bun's isolated linker still link every installed
  // package into one shared directory.
  let root: Pinned<Buf> | null = null;
  for (const item of FIND_TABLE) {
    let next: Bytes | null = directory;
    const next2 = (): Bytes | null => {
      const current = next;
      if (current === null) return null;
      const parent = dirname(current);
      next = parent.length < current.length ? parent : null;
      return current;
    };
    let buf: Pinned<Buf> | null = null;
    for (let item2 = next2(); item2 !== null; item2 = next2()) {
      const join2 = pinned(join(item2, concat(item, package_).bytes()));
      if (isFile(join(join2.bytes(), letters("package.json")).bytes())) {
        buf = join2;
        break;
      }
    }
    if (buf !== null) {
      root = buf;
      break;
    }
  }
  if (root === null) return null;
  const isVersion = isFile(join(root.bytes(), letters("theme.css")).bytes());
  let config: Pinned<Buf> | null;
  if (isVersion) {
    config = null;
  } else {
    let next: Bytes | null = directory;
    const next2 = (): Bytes | null => {
      const current = next;
      if (current === null) return null;
      const parent = dirname(current);
      next = parent.length < current.length ? parent : null;
      return current;
    };
    let buf: Pinned<Buf> | null = null;
    outer: for (let it = next2(); it !== null; it = next2()) {
      const all: Lasting<Pinned<Buf>[]> = [
        join(it, letters("tailwind.config.js")),
        join(it, letters("tailwind.config.cjs")),
        join(it, letters("tailwind.config.mjs")),
        join(it, letters("tailwind.config.ts")),
      ];
      for (const item of all) {
        if (isFile(item.bytes())) {
          buf = item;
          break outer;
        }
      }
    }
    config = buf;
  }
  return new Found(root, isVersion, config);
}

/** Returns the version of the package `name` as resolved from `directory`. */
export function versionOfPackage(name: Bytes, directory: Bytes): Lasting<u64[]> | null {
  const file = pinned(concat(letters("node_modules/"), name, letters("/package.json")));
  let next: Bytes | null = directory;
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  let package_: Pinned<Buf> | null = null;
  for (;;) {
    const directory = next2();
    if (directory === null) break;
    const result: Pinned<Buf> | null = orNull(() => read(join(directory, file.bytes()).bytes()), ThrownSysErrorError);
    if (result !== null) {
      package_ = result;
      break;
    }
  }
  if (package_ === null) return null;
  const json = parse(package_.bytes());
  if (json === null) return null;
  return versionIn(json);
}

/** Parses `version` from a `package.json`. */
export function versionIn(package_: Json): Lasting<u64[]> | null {
  const json = jsonGet(package_, letters("version"));
  if (json === null) return null;
  const slice = jsonAsStr(json);
  if (slice === null) return null;
  const parsed = pinned(versionTypeParseUtf8(slice));
  const version = parsed.version.min();
  return parsed.valid ? [version.major, version.minor, version.patch] : null;
}

/** The classes from all files that use the same Tailwind, each normalized by [`key_of`]. */
class Group implements Value {
  constructor(
    /** Each rank is relative to all the classes in the group. */
    readonly known: Inline<Pinned<HashMap<Pinned<Buf>, u32 | null, typeof OfBuf>>>,
    /** Looked up but not known yet. */
    readonly missing: Inline<Pinned<Vec<Pinned<Buf>>>>,
  ) {}

  moved(): Group {
    return new Group(this.known.moved(), this.missing.moved());
  }

  become(this: Pinned<Group>, other: Group): void {
    this.known.become(other.known);
    this.missing.become(other.missing);
  }

  swapWith(this: Pinned<Group>, other: Pinned<Group>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  static default(): Group {
    "use inline";
    return new Group(HashMap.default2(OfBuf), new Vec<Pinned<Buf>>());
  }
}

/**
 * Returns `class` as the script sees it and echoes it in its answer. The request is JSON, where invalid UTF-8 becomes
 * U+FFFD.
 */
function keyOf(class_: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (isValidUtf8(class_)) {
    return { kind: CowKind.Borrowed, value: class_ };
  }
  const json = parse(jsonStringifyAlloc(class_).bytes());
  const key = json !== null ? jsonIntoString(json) : null;
  if (key !== null) {
    return { kind: CowKind.Owned, value: key };
  }
  return { kind: CowKind.Borrowed, value: class_ };
}

class Known implements Value {
  constructor(
    /** For a package not named `tailwindcss`, the key is the directory, a NUL, and the package name. */
    readonly byDirectory: Inline<Pinned<HashMap<Pinned<Buf>, Found | null, typeof OfBuf>>>,
    readonly groups: Inline<Pinned<HashMap<TailwindId, Pinned<Group>, typeof OfTailwindId, Records<Group>>>>,
    /** The package that's missing for files with the option on. If there are several, the first in sort order. */
    public notInstalled: Pinned<Buf> | null,
    /** Why the Tailwind for files with classes can't be asked. If there are several reasons, the first in sort order. */
    public versionMismatch: Pinned<Buf> | null,
  ) {}

  moved(): Known {
    return new Known(this.byDirectory.moved(), this.groups.moved(), this.notInstalled, this.versionMismatch);
  }

  static default(): Pinned<Known> {
    return Known.default2();
  }

  static default2(): Known {
    "use inline";
    return new Known(
      /* byDirectory */ HashMap.default2(OfBuf),
      /* groups */ HashMap.default2_2(OfTailwindId),
      /* notInstalled */ null,
      /* versionMismatch */ null,
    );
  }

  /**
   * Stores the script's answers, which are in the same order as `asked`. Returns the error for each Tailwind that
   * failed to load and still has unknown classes.
   */
  storeAnswers(this: Pinned<Known>, asked: Pinned<Vec<TailwindId>>, answer: Json): Vec<Pinned<Buf>> {
    const failures = pinned(new Vec<Pinned<Buf>>());
    const json = jsonGet(answer, letters("groups"));
    const jsons = json !== null ? jsonAsArray(json) : null;
    const answers: Lasting<Json[]> = jsons !== null ? jsons : [];
    const all = asked.all();
    const count = Math.min(all.length, answers.length);
    for (let i = 0; i < count; i++) {
      const which = all[i];
      const answer = answers[i];
      const json = jsonGet(answer, letters("error"));
      const error = json !== null ? jsonAsStr(json) : null;
      if (error !== null) {
        // Drop the group, so it isn't asked again unless another file needs it.
        const i = this.groups.find(which);
        const group: Pinned<Group> | null = i !== null ? this.groups.rows.remove_4<Pinned<Group>, Records<Group>, Group>(i) : null;
        if (group !== null && group.missing.length !== 0) {
          const whichError = which.isUtf8() ? error : letters("cannot load Tailwind CSS from a path that is not UTF-8");
          const loaded = which.config ?? which.stylesheet ?? which.root;
          failures.push(concat(loaded.bytes(), letters(": "), whichError));
        }
        continue;
      }
      const group = this.groups.getOrInsertWith(which, () => Group.default());
      group.missing.length = 0;
      group.known.clear();
      const json2 = jsonGet(answer, letters("ranks"));
      const bufs = json2 !== null ? jsonAsObject(json2) : null;
      const bufs2: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
      for (const [class_, rank] of bufs2) {
        const rank2 = rank.kind === JsonKind.Number ? u32OfFloat(rank.value) : null;
        group.known.insert_2(class_.clone(), rank2);
      }
    }
    // Sorted, so the output doesn't depend on the order of the answers.
    sortSlice_VecU8(failures.all());
    return failures.moved();
  }
}

/** Everything a run has learned about class order. */
export class Classes implements Value {
  constructor(readonly known: Inline<Pinned<GuardedBy<Pinned<Known>, Known>>>) {}

  static default(): Classes {
    "use inline";
    return new Classes(GuardedBy.default<Pinned<Known>, Known>(Known.default).moved());
  }

  /** True if some files use the Tailwind bundled with the plugin. */
  usesBundledTailwind(this: Pinned<Classes>): boolean {
    using known = this.known.lock();
    const left = pinned(known.unsynchronizedValue.byDirectory.iter<Found | null, Found | null>());
    let found: boolean = false;
    for (let next = left.next(); next !== null; next = left.next()) {
      if (next[1] === null) continue;
      if (endsWith(next[0].bytes(), PLUGIN)) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** The `--doctor` note that some files' classes aren't sorted. */
  note(this: Pinned<Classes>): Pinned<Buf> | null {
    using known = this.known.lock();
    const notInstalled = known.unsynchronizedValue.notInstalled;
    if (notInstalled === null) return null;
    const package_ = notInstalled.bytes();
    const room = pinned(
      new Values<Pinned<Buf>, Found | null, Found | null>(known.unsynchronizedValue.byDirectory.iter<Found | null, Found | null>()),
    );
    let found: boolean = false;
    for (let next = room.next_2(); next !== undefined; next = room.next_2()) {
      if (next !== null) {
        found = true;
        break;
      }
    }
    let inSomeDirectories: Bytes;
    let there: Bytes;
    if (found) {
      inSomeDirectories = letters(" in some directories");
      there = letters(" there");
    } else {
      inSomeDirectories = NOTHING;
      there = NOTHING;
    }
    return concat(
      letters("Tailwind CSS classes are not sorted"),
      inSomeDirectories,
      letters(" ("),
      package_,
      letters(" is not installed"),
      there,
      letters(")"),
    );
  }

  /**
   * Asks Tailwind about the unknown classes. `Err` is the message to print when Tailwind can't be asked for some
   * files. The answers for the other files are still stored.
   */
  ask(this: Pinned<Classes>, environment: Pinned<Environment>): void {
    const known = this.known.lock();
    let knownLives = true;
    try {
      const versionMismatch = known.unsynchronizedValue.versionMismatch;
      let versionMismatch2: Pinned<Buf> | null;
      if (versionMismatch !== null) {
        const why = versionMismatch.bytes();
        versionMismatch2 = concat(letters("sortTailwindcss: "), why);
      } else {
        versionMismatch2 = null;
      }
      const room = pinned(
        new Values<TailwindId, Pinned<Group>, Group>(known.unsynchronizedValue.groups.iter<Pinned<Group>, Group, Records<Group>>()),
      );
      const iterator = room;
      let found: boolean = false;
      for (;;) {
        const next = iterator.next<Pinned<Group>, Group>();
        if (next === null) break;
        if (next.missing.length !== 0) {
          found = true;
          break;
        }
      }
      if (!found) {
        if (versionMismatch2 !== null) throw new ThrownVecU8(versionMismatch2);
        return;
      }
      // Ranks are relative to all the classes in one request, so the known classes are sent again. Sorted, so the
      // request is the same on every machine.
      const keys: Pinned<Keys<TailwindId, Pinned<Group>, Group>> = new Keys<TailwindId, Pinned<Group>, Group>(
        known.unsynchronizedValue.groups.iter<Pinned<Group>, Group, Records<Group>>(),
      );
      const asked = pinned(new Vec<TailwindId>());
      for (let next = keys.next(); next !== null; next = keys.next()) {
        asked.push(next.clone());
      }
      sortSlice(asked.all(), tailwindIdCmp);
      const tailwindIds = asked.all();
      const text = pinned(new Buf());
      const ofText = pinned(Buf.ofText("groups"));
      const vec = pinned(new Vec<Json>());
      vec.reserve(tailwindIds.length);
      for (const tailwindId of tailwindIds) {
        const group = known.unsynchronizedValue.groups.get(tailwindId);
        const groups: Lasting<Pinned<Group>[]> = group !== null ? [group] : [];
        const classes = pinned(new Vec<Bytes>());
        for (const part of groups) {
          const iterator: Pinned<Keys<Pinned<Buf>, u32 | null, u32 | null>> = new Keys<Pinned<Buf>, u32 | null, u32 | null>(
            part.known.iter<u32 | null, u32 | null>(),
          );
          const bufs = part.missing.all();
          for (let next = iterator.next(); next !== null; next = iterator.next()) {
            classes.push(next.bytes());
          }
          for (const buf of bufs) {
            classes.push(buf.bytes());
          }
        }
        sortSlice_U8s(classes.all());
        classes.dedup((x, y) => isSame(x, y));
        const bytess = classes.all();
        const entries = pinned(tailwindId.entries());
        entries.push([
          pinned(Buf.ofText("classes")),
          {
            kind: JsonKind.Array,
            value: mappedList<Bytes, Json>(bytess, item => ({ kind: JsonKind.String, value: pinned(Buf.of(item)) })),
          },
        ]);
        vec.push({ kind: JsonKind.Object, value: entries });
      }
      writeJson(text, {
        kind: JsonKind.Object,
        value: pinned(vecOf([[ofText, { kind: JsonKind.Array, value: vec }]])),
      });
      let answer: Json;
      try {
        answer = evaluateInput(environment, TAILWIND, environment.cwd.bytes(), text.bytes());
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        const why = e.error.bytes();
        throw new ThrownVecU8(concat(letters("sortTailwindcss: "), why));
      }
      const bufs: Lasting<Pinned<Buf>[]> = versionMismatch2 !== null ? [versionMismatch2] : [];
      const storeAnswers = known.unsynchronizedValue.storeAnswers(asked, answer).all();
      const failures = pinned(new Vec<Pinned<Buf>>());
      failures.add(bufs);
      for (const storeAnswer of storeAnswers) {
        const why = storeAnswer.bytes();
        failures.push(concat(letters("sortTailwindcss: "), why));
      }
      if (failures.length === 0) return;
      const error = pinned(new Buf());
      let isFirst = true;
      for (const failure of failures.all()) {
        if (!isFirst) error.push(ch("\n"));
        isFirst = false;
        error.add(failure.bytes());
      }
      throw new ThrownVecU8(error);
    } finally {
      if (knownLives) known.drop();
    }
  }
}

/** A view of [`Classes`] for the files in one directory. */
class GroupOrders implements Value {
  constructor(
    readonly classes: Pinned<Classes>,
    /** `Err` holds the reason it can't be asked. */
    readonly which: TailwindId | ThrownVecU8,
  ) {}

  hasTailwind(): boolean {
    return !(this.which instanceof ThrownVecU8);
  }

  ranksOf(classes: Bytes): Pinned<Vec<u32 | null>> | null {
    const known = this.classes.known.lock();
    try {
      const which = this.which;
      if (which instanceof ThrownVecU8) {
        const why = which.error;
        const versionMismatch = known.unsynchronizedValue.versionMismatch;
        if (versionMismatch === null || orderOfBytes(why.bytes(), versionMismatch.bytes()) < 0)
          known.unsynchronizedValue.versionMismatch = why.clone();
        return null;
      }
      if (!known.unsynchronizedValue.groups.has(which)) known.unsynchronizedValue.groups.insertRecords(which.clone(), Group.default());
      const group = known.unsynchronizedValue.groups.lookUp(which);
      if (group === undefined) return null;
      const ranks = pinned(new Vec<u32 | null>());
      let isKnown: boolean = true;
      const iterator = split(classes, letters(" "));
      for (let class_ = iterator.iteratorNext(); class_ !== null; class_ = iterator.iteratorNext()) {
        const key = keyOf(class_);
        const all = cowDeref_U8s(key);
        const groupIsSame = group.known.findBytes(all);
        if (class_.length === 0) {
          ranks.push(null);
        } else if (groupIsSame !== null) {
          const rank = group.known.rows.values.room[groupIsSame];
          ranks.push(rank);
        } else {
          const buf: Pinned<Buf> = key.kind === CowKind.Borrowed ? Buf.of(key.value) : key.value;
          group.missing.push(buf);
          isKnown = false;
        }
      }
      return isKnown ? ranks : null;
    } finally {
      known.drop();
    }
  }
}

/** The source that turned sorting on. */
export const enum SetByKind {
  /**
   * `[fmt]` or the flag. Only `[fmt]` can have paths, and they're relative to this directory, which contains
   * bunfig.toml.
   */
  Bun,
  /** An oxfmt config in this directory. Paths are relative to it. */
  Oxfmt,
  /** `prettier-plugin-tailwindcss` in a Prettier config. Paths are relative to this directory. */
  Plugin,
}
export type SetBy =
  | { readonly kind: SetByKind.Bun; readonly value: Bytes }
  | { readonly kind: SetByKind.Oxfmt; readonly value: Bytes }
  | { readonly kind: SetByKind.Plugin; readonly value: Bytes };

function setByBase(self: SetBy): Bytes {
  return self.value;
}

/**
 * Returns `value`, which is `sortTailwindcss` as JSON, with its paths made absolute. Needed before merging it into a
 * value from another source, whose paths have a different base.
 */
export function withAbsolutePaths(value: Bytes, setBy: SetBy): Buf {
  const json = parse(value);
  const entries = json !== null ? jsonIntoObject(json) : null;
  if (entries === null) return Buf.of(value);
  const all = entries.all();
  for (let i = 0; i < all.length; i++) {
    const name = all[i][0];
    const x = all[i][1];
    if (x.kind === JsonKind.String) {
      const path = x.value;
      if ((isText(name.bytes(), "config") || isText(name.bytes(), "stylesheet") || isText(name.bytes(), "entryPoint")) && path.length !== 0)
        path.become(resolve(setByBase(setBy), fromNative(path.bytes()).bytes()));
    }
  }
  const text = pinned(new Buf());
  writeJson(text, { kind: JsonKind.Object, value: entries });
  return text.moved();
}

const PLUGIN: Bytes = bytesOf("prettier-plugin-tailwindcss");

/**
 * Converts the Prettier config option `name`, set to the JSON `value`, to a `sortTailwindcss` entry. `None` if it
 * isn't one of the plugin's options. `Err` is Prettier's message for a value of the wrong type.
 */
export function pluginOption(name: Bytes, value: Bytes): [Pinned<Buf>, Json] | ThrownVecU8 | null {
  const at = positionFrom(0, 8, i => isSame(PLUGIN_OPTIONS_AT_HAND[i][0], name));
  if (at === null) return null;
  const value2 = parse(value);
  if (value2 === null) return null;
  let isRight: boolean;
  let expected: Bytes;
  switch (at) {
    case 0:
    case 1:
    case 2:
    case 3:
      isRight = value2.kind === JsonKind.String;
      expected = letters("a string");
      break;
    case 4:
    case 5: {
      const it = jsonAsArray(value2);
      isRight = it !== null && it.every(x => x.kind === JsonKind.String);
      expected = letters("an array of a string");
      break;
    }
    default:
      isRight = value2.kind === JsonKind.Bool;
      expected = letters("true or false");
  }
  if (isRight) return [Buf.of(PLUGIN_OPTIONS_AT_HAND[at][1]), value2];
  const message = pinned(concat(letters("Invalid "), name, letters(" value. Expected "), expected));
  message.addText(", but received ");
  writeAsShown(message, value2);
  message.push(ch("."));
  return new ThrownVecU8(message);
}

/** Returns the plugin's warning about its options, given as `sortTailwindcss` `entries`. */
export function pluginWarning(entries: Lasting<[Pinned<Buf>, Json][]>): Pinned<Buf> | null {
  const f = (key: Bytes): Bytes | null => {
    const result = entries.find(item => isSame(item[0].bytes(), key)) ?? null;
    if (result === null) return null;
    const path = jsonAsStr(result[1]);
    if (path === null) return null;
    return path.length !== 0 ? path : null;
  };
  const f2 = f(letters("stylesheet"));
  const f22 = (key: Bytes): Bytes | null => {
    const result = entries.find(item => isSame(item[0].bytes(), key)) ?? null;
    if (result === null) return null;
    const path = jsonAsStr(result[1]);
    if (path === null) return null;
    return path.length !== 0 ? path : null;
  };
  const f222 = f22(letters("entryPoint"));
  const f3 = (key: Bytes): Bytes | null => {
    const result = entries.find(item => isSame(item[0].bytes(), key)) ?? null;
    if (result === null) return null;
    const path = jsonAsStr(result[1]);
    if (path === null) return null;
    return path.length !== 0 ? path : null;
  };
  const config = f3(letters("config"));
  if (f2 !== null && config !== null && !endsWithText(config, ".css"))
    return Buf.ofText(
      "You have specified a Tailwind CSS stylesheet and a Tailwind CSS config at the same time. Use stylesheetPath unless you are using v3. Preferring the stylesheet.",
    );
  if (f222 !== null && config !== null && !endsWithText(config, ".css"))
    return Buf.ofText(
      "You have specified a Tailwind CSS stylesheet and a Tailwind CSS config at the same time. Use stylesheetPath unless you are using v3. Preferring the stylesheet.",
    );
  let old: Bytes;
  if (f2 === null && f222 !== null) {
    old = letters("tailwindEntryPoint");
  } else if (f2 === null && f222 === null && config !== null && endsWithText(config, ".css")) {
    old = letters("tailwindConfig");
  } else {
    return null;
  }
  return concat(DEPRECATED_USE_THE, old, letters("`."));
}

/**
 * Resolves `sortTailwindcss` for a file in `directory`. `value` is the option as JSON, and it isn't `false`. `null` if
 * the package isn't installed, so classes aren't sorted. That isn't an error, because a shared config can turn the
 * option on for projects without Tailwind.
 */
export function forFile(classes: Pinned<Classes>, value: Bytes, given: [SetBy, Bytes]): Pinned<Tailwind> | null {
  const [setBy, directory] = given;
  const base = setByBase(setBy);
  // `true` has no keys.
  const json = parse(value);
  const f = (key: Bytes): Json | null => {
    if (json === null) return null;
    return jsonGet(json, key);
  };
  const f2 = f(letters("packageName"));
  const bytes = f2 !== null ? jsonAsStr(f2) : null;
  const package_ = bytes ?? letters("tailwindcss");
  const key: Cow<Bytes, Pinned<Buf>> = isText(package_, "tailwindcss")
    ? { kind: CowKind.Borrowed, value: directory }
    : { kind: CowKind.Owned, value: pinned(concat(directory, letters("\u0000"), package_)) };
  const known = classes.known.lock();
  let found: Found | null;
  try {
    const all = cowDeref_U8s(key);
    if (!known.unsynchronizedValue.byDirectory.hasBytes(all))
      known.unsynchronizedValue.byDirectory.insert_2(Buf.of(cowDeref_U8s(key)), find(directory, package_));
    const all2 = cowDeref_U8s(key);
    const value = known.unsynchronizedValue.byDirectory.lookUpBytes(all2);
    let found2: Found | null | undefined;
    if (value !== undefined) {
      found2 = value !== null ? value.clone() : null;
    } else {
      found2 = undefined;
    }
    found = found2 !== undefined ? found2 : null;
  } finally {
    known.drop();
  }
  // The plugin's `getTailwindConfig`.
  const f22 = (key: Bytes): Pinned<Buf> | null => {
    const f2 = (key: Bytes): Json | null => {
      if (json === null) return null;
      return jsonGet(json, key);
    };
    const f23 = f2(key);
    if (f23 === null) return null;
    const path = jsonAsStr(f23);
    if (!(path !== null && path.length !== 0)) return null;
    return resolve(base, fromNative(path).bytes());
  };
  const buf = f22(letters("config"));
  const bufs: Lasting<Pinned<Buf>[]> = buf !== null ? [buf] : [];
  const yes = pinned(new Vec<Pinned<Buf>>());
  const no = pinned(new Vec<Pinned<Buf>>());
  for (const buf of bufs) {
    if (endsWithText(buf.bytes(), ".css")) yes.push(buf);
    else no.push(buf);
  }
  const f3 = (key: Bytes): Pinned<Buf> | null => {
    const f33 = (key: Bytes): Json | null => {
      if (json === null) return null;
      return jsonGet(json, key);
    };
    const f332 = f33(key);
    if (f332 === null) return null;
    const path = jsonAsStr(f332);
    if (!(path !== null && path.length !== 0)) return null;
    return resolve(base, fromNative(path).bytes());
  };
  const f33 = f3(letters("stylesheet"));
  let buf2: Pinned<Buf> | null;
  if (f33 !== null) {
    buf2 = f33;
  } else {
    const f4 = (key: Bytes): Pinned<Buf> | null => {
      // The plugin treats an empty path as unset.
      const f42 = (key: Bytes): Json | null => {
        if (json === null) return null;
        return jsonGet(json, key);
      };
      const f422 = f42(key);
      if (f422 === null) return null;
      const path = jsonAsStr(f422);
      if (!(path !== null && path.length !== 0)) return null;
      return resolve(base, fromNative(path).bytes());
    };
    buf2 = f4(letters("entryPoint"));
  }
  let stylesheet: Pinned<Buf> | null;
  if (buf2 !== null) {
    stylesheet = buf2;
  } else {
    yes.all();
    const yesBufs = yes.all();
    stylesheet = 0 < yesBufs.length ? yesBufs[0] : null;
  }
  no.all();
  const bufs2 = no.all();
  const config: Pinned<Buf> | null = 0 < bufs2.length ? bufs2[0] : null;
  const followsPlugin = setBy.kind === SetByKind.Plugin;
  // The plugin bundles versions 3 and 4, for projects without the package and for options meant for the other
  // version.
  let versionMismatch: Bytes | null;
  if (found !== null && found.isVersion4 && config !== null && stylesheet === null) {
    versionMismatch = letters("tailwindConfig is for Tailwind CSS 3");
  } else if (found !== null && !found.isVersion4 && stylesheet !== null) {
    versionMismatch = letters("tailwindStylesheet is for Tailwind CSS 4");
  } else {
    versionMismatch = null;
  }
  const x = followsPlugin && (found === null || versionMismatch !== null);
  let bundled: Found | null;
  if (x) {
    const package2 = PLUGIN;
    const key: Cow<Bytes, Pinned<Buf>> = isText(package2, "tailwindcss")
      ? { kind: CowKind.Borrowed, value: directory }
      : { kind: CowKind.Owned, value: pinned(concat(directory, letters("\u0000"), package2)) };
    const known = classes.known.lock();
    try {
      const all = cowDeref_U8s(key);
      if (!known.unsynchronizedValue.byDirectory.hasBytes(all))
        known.unsynchronizedValue.byDirectory.insert_2(Buf.of(cowDeref_U8s(key)), find(directory, package2));
      const all2 = cowDeref_U8s(key);
      const value = known.unsynchronizedValue.byDirectory.lookUpBytes(all2);
      let found: Found | null | undefined;
      if (value !== undefined) {
        found = value !== null ? value.clone() : null;
      } else {
        found = undefined;
      }
      bundled = found !== undefined ? found : null;
    } finally {
      known.drop();
    }
  } else {
    bundled = null;
  }
  const isBundled = bundled !== null;
  const found2 = bundled ?? found;
  let which: TailwindId | ThrownVecU8;
  if (found2 !== null && versionMismatch !== null && followsPlugin && !isBundled) {
    which = new ThrownVecU8(concat(versionMismatch, letters(", and another version is in "), found2.root.bytes(), RUN_BUN_ADD));
  } else if (found2 !== null) {
    which = new TailwindId(
      found2.root,
      config ?? (found2.config !== null && stylesheet === null ? found2.config : null),
      stylesheet,
      isBundled,
    );
  } else {
    using known = classes.known.lock();
    const notInstalled = known.unsynchronizedValue.notInstalled;
    if (notInstalled === null || orderOfBytes(package_, notInstalled.bytes()) < 0)
      known.unsynchronizedValue.notInstalled = Buf.of(package_);
    return null;
  }
  const f4 = (key: Bytes): Json | null => {
    if (json === null) return null;
    return jsonGet(json, key);
  };
  const f42 = f4(letters("functions"));
  let bufs3: Pinned<Vec<Pinned<Buf>>>;
  if (setBy.kind === SetByKind.Bun && f42 === null) {
    const vec = pinned(new Vec<Pinned<Buf>>());
    vec.reserve(9);
    for (let i = 0; i < 9; i++) vec.push(Buf.of(FUNCTIONS_AT_HAND[i]));
    bufs3 = vecOf(vec.all().map(x => pinned(x.clone())));
  } else {
    const f5 = (key: Bytes): Json | null => {
      if (json === null) return null;
      return jsonGet(json, key);
    };
    const f52 = f5(letters("functions"));
    const jsons = f52 !== null ? jsonAsArray(f52) : null;
    const jsons2: Lasting<Json[]> = jsons !== null ? jsons : [];
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const item of jsons2) {
      const str = jsonAsStr(item);
      if (str === null) continue;
      vec.push(Buf.of(str));
    }
    bufs3 = vec;
  }
  const functions = Names.new(bufs3);
  const f5 = (key: Bytes): Json | null => {
    if (json === null) return null;
    return jsonGet(json, key);
  };
  const f52 = f5(letters("attributes"));
  const jsons = f52 !== null ? jsonAsArray(f52) : null;
  const jsons2: Lasting<Json[]> = jsons !== null ? jsons : [];
  const vec = pinned(new Vec<Pinned<Buf>>());
  for (const item of jsons2) {
    const str = jsonAsStr(item);
    if (str === null) continue;
    vec.push(Buf.of(str));
  }
  const attributes = Names.new(vec);
  const f6 = (key: Bytes): Json | null => {
    if (json === null) return null;
    return jsonGet(json, key);
  };
  const f62 = f6(letters("preserveWhitespace"));
  const preservesWhitespace = (f62 !== null ? jsonAsBool(f62) : null) === true;
  const f7 = (key: Bytes): Json | null => {
    if (json === null) return null;
    return jsonGet(json, key);
  };
  const f72 = f7(letters("preserveDuplicates"));
  return new Tailwind(
    functions,
    attributes,
    preservesWhitespace,
    /* preservesDuplicates */ (f72 !== null ? jsonAsBool(f72) : null) === true,
    followsPlugin,
    Oxc.Absent,
    new GroupOrdersAsOrders(boxed(new GroupOrders(classes, which))),
    /* hasMissed */ false,
  );
}

/**
 * Removes `sortTailwindcss` from `options` if oxfmt doesn't sort classes in files of this `kind`. The Prettier plugin
 * also sorts in LWC and MDX.
 */
export function onlyWhereSorted(options: Pinned<FormatOptions>, kind: FilesKind | null): void {
  let isSorted: boolean;
  if (
    kind === null ||
    (kind !== null &&
      (kind.kind === FilesKindKind.Script ||
        kind.kind === FilesKindKind.Css ||
        kind.kind === FilesKindKind.Markdown ||
        kind.kind === FilesKindKind.Handlebars ||
        kind.kind === FilesKindKind.Svelte ||
        (kind.kind === FilesKindKind.Html &&
          (kind.value.kind === ParserKind.Html || kind.value.kind === ParserKind.Vue || kind.value.kind === ParserKind.Angular))))
  ) {
    isSorted = true;
  } else if (
    kind !== null &&
    ((kind.kind === FilesKindKind.Html && kind.value.kind === ParserKind.Lwc) || kind.kind === FilesKindKind.Mdx)
  ) {
    const tailwind = options.tailwind;
    isSorted = tailwind !== null && tailwind.followsPlugin;
  } else {
    isSorted = false;
  }
  if (!isSorted) options.tailwind = null;
}

class OfTailwindId {
  static hashOne(self: TailwindId): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: TailwindId, other: TailwindId): boolean {
    "use inline";
    return self.eq(other);
  }
}
