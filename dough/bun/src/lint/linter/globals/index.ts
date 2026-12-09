"use on demand";
"use among threads";
import { Buf, orderOfBytes, orderOfTextAndBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isSame, isText, kept, lower } from "../../../../rust/bytes.ts";
import { isSomeAnd, unreachable } from "../../../../rust/core.ts";
import { divCeil } from "../../../../rust/integers.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { type One, oneOf } from "../../../../rust/pointers.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, filled, pinned, reversePart, roomy, searchBy, vecOf } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { slice } from "../../../ahead.ts";
import { indexOf } from "../../../bun-core/string/immutable.ts";
import { jsWhitespaceLen, jsWhitespaceLenBack } from "../../../bun-core/string/immutable/whitespace.ts";
import { mergeSortSliceBy, sortSliceByCachedKey } from "../../../collections/index-sort.ts";
import { vecU8CmpOrd } from "../../../common/answers.ts";
import { OfBytes2 } from "../../../common/manuals.ts";
import { Global, InferGlobals, type LanguageOptions, Parser, SourceType } from "../../language.ts";
import { inferredGlobals } from "./inferred.ts";
import {
  CHANGES_FOR_ESLINT_8,
  CHANGES_FOR_OXLINT,
  COMMONJS,
  ECMA_VERSIONS,
  ENTRIES,
  ENVIRONMENTS,
  LIBS,
  LIB_DEPENDENCIES,
  NAMES,
  NAME_ENDS,
} from "./tables.ts";
import { globalInComments, globalOfEnvironmentInComments, isExportedInComments } from "../per-file.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { isBuiltinGlobalOfOxlint } from "../../utils/ast-utils.ts";
import { hasModuleSyntax } from "../../utils/oxlint.ts";
import { type Cow, CowKind, OfCowU8s, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";

const WRITABLE: u16 = 1;

/** In a change to an environment: the name is removed from it. */
const REMOVED: u16 = 2;

export const TYPE: u8 = 1;
export const VALUE: u8 = 2;

export function nameAt(id: usize): Bytes {
  let x: u16 | null;
  if (id >= 1) {
    const at = id - 1;
    x = at < NAME_ENDS.length ? NAME_ENDS[at] : null;
  } else {
    x = null;
  }
  const start = x ?? 0;
  const end = id < NAME_ENDS.length ? NAME_ENDS[id] : start;
  return start <= end && end <= NAMES.length ? cut(NAMES, start, end) : NOTHING;
}

/** `name`'s index in the pool. */
export function idOf(name: Bytes): usize | null {
  let low: usize = 0;
  let high: usize = 2992;
  while (low < high) {
    const middle = low + Math.trunc((high - low) / 2);
    const order = orderOfBytes(nameAt(middle), name);
    if (order === 0) return middle;
    if (order < 0) low = middle + 1;
    else high = middle;
  }
  return null;
}

function entries(start: u16, len: u16): Lasting<u16[]> {
  "use inline";
  const to = start + len;
  return start <= to && to <= ENTRIES.length ? subarray(ENTRIES, start, to) : [];
}

function variable(entry: u16): [Bytes, Global] {
  "use inline";
  const setting = (entry & WRITABLE) !== 0 ? Global.Writable : Global.Readonly;
  return [nameAt(entry >> 2), setting];
}

/** Whose environment tables to use. */
export const enum Tables {
  /** The current `globals` package. */
  Today,
  /** The tables that ESLint 8.57.1 ships with. */
  Eslint8,
  /** The crate that oxlint is built with. */
  Oxlint,
}

/** The differences between its environments and `ENVIRONMENTS`. */
function tablesChanges(self: Tables): Lasting<[string, u16, u16][]> {
  "use inline";
  switch (self) {
    case Tables.Today:
      return [];
    case Tables.Eslint8:
      return CHANGES_FOR_ESLINT_8;
    default:
      return CHANGES_FOR_OXLINT;
  }
}

function entriesOf(rows: Lasting<[string, u16, u16][]>, name: Bytes): Lasting<u16[]> | null {
  const at = searchBy(rows, it => orderOfTextAndBytes(it[0], name));
  if (!!(at instanceof ThrownUsize)) return null;
  if (at < rows.length) {
    const it = rows[at];
    return entries(it[1], it[2]);
  }
  return null;
}

/** An environment's entries with the changes applied. Both lists are sorted by name. */
class Changed implements Value {
  constructor(
    public entries: Lasting<u16[]>,
    public changes: Lasting<u16[]>,
  ) {}

  next(this: Pinned<Changed>): u16 | null {
    for (;;) {
      if (this.changes.length === 0) {
        if (this.entries.length === 0) return null;
        const entry = this.entries[0];
        const rest = subarray(this.entries, 1);
        this.entries = rest;
        return entry;
      }
      const change = this.changes[0];
      const later = subarray(this.changes, 1);
      if (this.entries.length > 0) {
        const entry = this.entries[0];
        const rest = subarray(this.entries, 1);
        if (entry >> 2 <= change >> 2) {
          this.entries = rest;
          if (entry >> 2 < change >> 2) return entry;
        }
      }
      this.changes = later;
      if ((change & REMOVED) === 0) return change;
    }
  }
}

/**
 * An environment's variables: `browser`, `node`, `es2021`, `jest`, `shared-node-browser`, .. Sorted by name. `null` if
 * `envTables` has no such environment.
 */
export function environment(name: Bytes, envTables: Tables): Lasting<[Bytes, Global][]> | null {
  const known = entriesOf(ENVIRONMENTS, name);
  const changes = entriesOf(tablesChanges(envTables), name);
  if (known === null && changes === null) return null;
  const entries: Lasting<u16[]> = known !== null ? known : [];
  const changes2: Lasting<u16[]> = changes !== null ? changes : [];
  const iterator: Pinned<Changed> = new Changed(entries, changes2);
  const all = pinned(new Vec<[Bytes, Global]>());
  for (let next: u16 | null = iterator.next(); next !== null; next = iterator.next()) all.push(variable(next));
  return all.all();
}

/** The ECMAScript version whose variables are defined. ESLint 8 defines those of ES5 and leaves the rest to `env`. */
function globalsEcmaVersion(language: Pinned<LanguageOptions>): u32 {
  "use inline";
  if (language.eslint8 !== null) return 5;
  return language.ecmaVersion;
}

/**
 * ESLint's `configGlobals` in key order: what each ECMAScript version adds, what `sourceType: "commonjs"` defines,
 * then `languageOptions.globals`. An existing entry keeps its position and gets the later setting. The entries of
 * `languageOptions.globals` are sorted by name, because the config's order isn't kept.
 */
export function configGlobalsInOrder(language: Pinned<LanguageOptions>): Vec<[Cow<Bytes, Pinned<Buf>>, Global]> {
  const all = pinned(roomy<[Cow<Bytes, Pinned<Buf>>, Global]>(80 + language.globals.length));
  const edition = globalsEcmaVersion(language);
  if (ECMA_VERSIONS.some(x => x[0] === edition)) {
    for (const item of ECMA_VERSIONS) {
      if (item[0] > edition) continue;
      const [, start, len] = item;
      // ESLint's lists are sorted case-insensitively.
      const from = all.length;
      for (const item of entries(start, len)) {
        const variable2 = variable(item);
        all.push([{ kind: CowKind.Borrowed, value: variable2[0] }, variable2[1]]);
      }
      if (from <= all.length) {
        const added = subarray(all.room, from, all.length);
        const folded = (it: [Cow<Bytes, Pinned<Buf>>, Global]): Pinned<Buf> => mappedBytes(cowDeref_U8s(it[0]), lower);
        sortSliceByCachedKey<[Cow<Bytes, Pinned<Buf>>, Global], Pinned<Buf>>(added, folded, vecU8CmpOrd);
      }
    }
  }
  if (language.sourceType === SourceType.CommonJs && language.eslint8 === null) {
    const [start, len] = COMMONJS;
    const from = all.length;
    for (const item of entries(start, len)) {
      const variable2 = variable(item);
      all.push([{ kind: CowKind.Borrowed, value: variable2[0] }, variable2[1]]);
    }
    if (from <= all.length) {
      const added = subarray(all.room, from, all.length);
      const folded = (it: [Cow<Bytes, Pinned<Buf>>, Global]): Pinned<Buf> => mappedBytes(cowDeref_U8s(it[0]), lower);
      sortSliceByCachedKey<[Cow<Bytes, Pinned<Buf>>, Global], Pinned<Buf>>(added, folded, vecU8CmpOrd);
    }
  }
  const defined = all.length;
  const bytess = language.globals.all();
  for (const [name, setting] of bytess) {
    const cows = all.all();
    const count = Math.min(cows.length, defined);
    let existing: One<[Cow<Bytes, Pinned<Buf>>, Global]> | null = null;
    for (let i = 0; i < count; i++) {
      if (isSame(cowDeref_U8s(cows[i][0]), name)) {
        existing = oneOf(cows, i);
        break;
      }
    }
    if (existing !== null) existing[0] = [existing[0][0], setting];
    else all.push([{ kind: CowKind.Owned, value: pinned(Buf.of(name)) }, setting]);
  }
  return all.moved();
}

/** A config's settings for globals, computed once from its `LanguageOptions`. */
export class ConfigGlobals implements Value {
  constructor(
    /**
     * ESLint's `configGlobals`: what the ECMAScript version and `sourceType: "commonjs"` define, overridden by
     * `languageOptions.globals`. Sorted by name.
     */
    readonly settings: Pinned<Vec<[Cow<Bytes, Pinned<Buf>>, Global]>>,
    /** With an oxlint config: what `settings` would have for a variable if `globals` didn't turn it off. Sorted by name. */
    readonly shadowedByOff: Pinned<Vec<[Cow<Bytes, Pinned<Buf>>, Global]>>,
    /** Two bits for each name in the pool: whether TypeScript's libraries define it as a type, and as a value. */
    readonly libs: Bytes,
    /** The names that the libraries define, in typescript-eslint's order. */
    readonly libOrder: Lasting<u16[]>,
  ) {}

  clone(): ConfigGlobals {
    return new ConfigGlobals(
      vecOf(
        this.settings.all().map(x => {
          const cow = x[0];
          const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
            ? { kind: CowKind.Borrowed, value: cow.value }
            : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
          return [cow2, x[1]];
        }),
      ),
      vecOf(
        this.shadowedByOff.all().map(x => {
          const cow = x[0];
          const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
            ? { kind: CowKind.Borrowed, value: cow.value }
            : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
          return [cow2, x[1]];
        }),
      ),
      kept(this.libs),
      this.libOrder.slice(),
    );
  }

  static new(language: Pinned<LanguageOptions>): ConfigGlobals {
    const settings = pinned(roomy<[Cow<Bytes, Pinned<Buf>>, Global]>(80 + language.globals.length));
    // ESLint has no table for a version it doesn't know, and then defines nothing.
    const edition = globalsEcmaVersion(language);
    if (ECMA_VERSIONS.some(x => x[0] === edition)) {
      for (const item of ECMA_VERSIONS) {
        if (item[0] > edition) continue;
        const [, start, len] = item;
        for (const item of entries(start, len)) {
          const variable2 = variable(item);
          if (!(!language.isOxlint || isBuiltinGlobalOfOxlint(variable2[0]))) continue;
          settings.push([{ kind: CowKind.Borrowed, value: variable2[0] }, variable2[1]]);
        }
      }
    }
    if (language.sourceType === SourceType.CommonJs && language.eslint8 === null) {
      const [start, len] = COMMONJS;
      for (const item of entries(start, len)) {
        const variable2 = variable(item);
        settings.push([{ kind: CowKind.Borrowed, value: variable2[0] }, variable2[1]]);
      }
    }
    const all = language.shadowedEnvGlobals.all();
    const bytess = language.globals.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const [name, setting] = all[i];
      settings.push([{ kind: CowKind.Owned, value: pinned(Buf.of(name)) }, setting]);
    }
    for (const [name, setting] of bytess) settings.push([{ kind: CowKind.Owned, value: pinned(Buf.of(name)) }, setting]);
    // If two have the same name, the later one wins.
    reversePart(settings.room, 0, settings.length);
    mergeSortSliceBy<[Cow<Bytes, Pinned<Buf>>, Global]>(settings.all(), (a, b) => orderOfBytes(cowDeref_U8s(a[0]), cowDeref_U8s(b[0])));
    const shadowedByOff = pinned(new Vec<[Cow<Bytes, Pinned<Buf>>, Global]>());
    settings.dedupAt((i, k) => {
      const same = isSame(cowDeref_U8s(settings.room[i][0]), cowDeref_U8s(settings.room[k][0]));
      if (same && language.isOxlint && settings.room[k][1] === Global.Off) {
        const setting = settings.room[i];
        const cow = setting[0];
        const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: cow.value }
          : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
        shadowedByOff.push([cow2, setting[1]]);
      }
      return same;
    });
    shadowedByOff.dedupAt((i, k) => isSame(cowDeref_U8s(shadowedByOff.room[i][0]), cowDeref_U8s(shadowedByOff.room[k][0])));
    const [libs, libOrder] = ConfigGlobals.getLibs(language);
    return new ConfigGlobals(settings, shadowedByOff, libs, libOrder);
  }

  /** `populateGlobalsFromLib` in typescript-eslint's scope manager. */
  static getLibs(language: Pinned<LanguageOptions>): [Bytes, Lasting<u16[]>] {
    const buffer = pinned(Buf.filled(divCeil(2992, 4), 0));
    const flags = buffer.bytes();
    const order = pinned(new Vec<u16>());
    const libs = language.lib;
    let included: Pinned<Vec<usize>>;
    if (libs !== null) {
      const all = libs.all();
      const vec = pinned(new Vec<usize>());
      for (const item of all) {
        const result = searchBy(LIBS, it => orderOfTextAndBytes(it[0], item));
        if (!!(result instanceof ThrownUsize)) continue;
        vec.push(result);
      }
      included = vec;
    } else {
      const result = searchBy(LIBS, it => orderOfTextAndBytes(it[0], letters("esnext")));
      const all: Lasting<usize[]> = !(result instanceof ThrownUsize) ? [result] : [];
      included = vecOf(all);
    }
    const isIncluded = pinned(vecOf(filled(119, false)));
    included.retain(given => {
      const old = isIncluded.room[given];
      isIncluded.room[given] = true;
      return !old;
    });
    let next: usize = 0;
    for (;;) {
      if (next >= included.length) break;
      const lib = included.room[next];
      next++;
      const [, start, len, dependencies, count] = LIBS[lib];
      const to = dependencies + count;
      for (const dependency of dependencies <= to && to <= LIB_DEPENDENCIES.length ? cut(LIB_DEPENDENCIES, dependencies, to) : NOTHING) {
        const old = isIncluded.room[dependency];
        isIncluded.room[dependency] = true;
        if (!old) included.push(dependency);
      }
      for (const entry of entries(start, len)) {
        const id = entry >> 2;
        const shift = ((entry >> 2) % 4) * 2;
        if (((flags[Math.trunc(id / 4)] >> shift) & 3) === 0) order.push(entry >> 2);
        flags[Math.trunc(id / 4)] |= ((entry & 3 & 255) << shift) & 255;
      }
    }
    return [flags, order.all()];
  }

  setting(name: Bytes): Global | null {
    const at = searchBy(this.settings.all(), it => orderOfBytes(cowDeref_U8s(it[0]), name));
    if (!!(at instanceof ThrownUsize)) return null;
    return this.settings.room[at][1];
  }

  /** oxlint's `env_contains_var(name)`, for a variable that `globals` turns off. */
  withShadowedByOff(name: Bytes): Global | null {
    const at = searchBy(this.shadowedByOff.all(), it => orderOfBytes(cowDeref_U8s(it[0]), name));
    if (!!(at instanceof ThrownUsize)) return null;
    return this.shadowedByOff.room[at][1];
  }

  /** `TYPE`, `VALUE`, or 0 if no library defines `name`. */
  lib(name: Bytes): u8 {
    "use inline";
    // For `x as const`.
    if (isText(name, "const")) return TYPE;
    const id = idOf(name);
    return id !== null ? (this.libs[Math.trunc(id / 4)] >> ((id % 4) * 2)) & 3 : 0;
  }
}

/** A variable that the file's `/* global * /` comments define or turn off. */
export class CommentGlobal implements Value {
  constructor(
    public name: Bytes,
    /** The last comment's setting. */
    public setting: Global,
    /** The comments that list it, in order. */
    readonly comments: Inline<Pinned<Vec<Span>>>,
  ) {}

  moved(): CommentGlobal {
    return new CommentGlobal(this.name, this.setting, this.comments.moved());
  }

  become(this: Pinned<CommentGlobal>, other: CommentGlobal): void {
    this.name = other.name;
    this.setting = other.setting;
    this.comments.become(other.comments);
  }
}

/** The variable settings in a file's comments. */
export class CommentVariables implements Value {
  constructor(
    /** In the order they're first listed. */
    readonly globals: Inline<Pinned<Records<CommentGlobal>>>,
    /** Each one's index in `globals`. */
    readonly globalByName: Inline<Pinned<HashMap<Bytes, u32, typeof OfBytes2>>>,
    /** The variables of the environments listed in `/* eslint-env * /` comments. */
    readonly envCommentGlobals: Inline<Pinned<HashMap<Cow<Bytes, Pinned<Buf>>, Global, typeof OfCowU8s>>>,
    /** The names in `/* exported * /` comments. */
    readonly exported: Inline<Pinned<Vec<Bytes>>>,
    readonly isExported: Inline<Pinned<HashSet<Bytes, typeof OfBytes2>>>,
  ) {}

  moved(): CommentVariables {
    return new CommentVariables(
      this.globals.moved(),
      this.globalByName.moved(),
      this.envCommentGlobals.moved(),
      this.exported.moved(),
      this.isExported.moved(),
    );
  }

  static default(): CommentVariables {
    "use inline";
    return new CommentVariables(
      /* globals */ new Records<CommentGlobal>(),
      /* globalByName */ HashMap.default2(OfBytes2),
      /* envCommentGlobals */ HashMap.default2(OfCowU8s),
      /* exported */ new Vec<Bytes>(),
      /* isExported */ HashSet.default2(OfBytes2),
    );
  }
}

/** A global-scope variable that the file doesn't declare. */
export class GlobalVariable implements Value {
  constructor(
    /** ESLint's `variable.writeable`. */
    readonly isWritable: boolean,
    /**
     * ESLint's `variable.eslintImplicitGlobalSetting`: its setting without the file's comments. `null` if only a
     * comment defines it.
     */
    readonly implicitSetting: Global | null,
    /** ESLint's `variable.eslintExplicitGlobalComments`: the `/* global * /` comments that list it. */
    readonly comments: Lasting<Span[]>,
    /** typescript-eslint's `variable.isTypeVariable`. */
    readonly isType: boolean,
    /** typescript-eslint's `variable.isValueVariable`. */
    readonly isValue: boolean,
    /**
     * A TypeScript library defines it, whether or not anything else does: typescript-eslint's
     * `variable instanceof ImplicitLibVariable`.
     */
    readonly isInLib: boolean,
    /**
     * Only a TypeScript library defines it. A reference then only resolves to it if the reference's kind (type or
     * value) matches the variable's.
     */
    readonly isOnlyInLib: boolean,
    /**
     * Only the types of the file's program define it: `File.inferredGlobals`. References resolve as for
     * `isOnlyInLib`.
     */
    readonly isInferred: boolean,
    /** ESLint's `variable.eslintExported`, which also sets `variable.eslintUsed`: an `/* exported * /` comment lists it. */
    readonly isExported: boolean,
  ) {}

  /** True if a reference resolves to it. `isType` tells whether the reference is in a type. */
  accepts(isType: boolean): boolean {
    "use inline";
    const checksReferenceKind = this.isOnlyInLib || this.isInferred;
    return !checksReferenceKind || (isType ? this.isType : this.isValue);
  }
}

/**
 * True if ESLint would parse the file with `@typescript-eslint/parser`: either it's configured, or no parser is
 * configured and the file is TypeScript.
 */
export function usesTypescriptParser(self: File): boolean {
  "use inline";
  switch (self.language.parser) {
    case Parser.TypeScript:
      return true;
    case Parser.Espree:
      return !self.isJs;
    default:
      return false;
  }
}

/**
 * The global-scope variable `name`, if something other than the file's code defines it: the ECMAScript version,
 * `sourceType: "commonjs"`, `languageOptions.globals`, a `/* global * /` comment, and with
 * `@typescript-eslint/parser` TypeScript's libraries. Where [globals are inferred](InferGlobals), the types of its
 * program count too. `null` if nothing defines it, or if it's `"off"`.
 *
 * If the file is a script that declares `name` at its top level, ESLint treats both as the same variable.
 */
export function global(self: File, name: Bytes): GlobalVariable | null {
  const config = self.language.getConfigGlobals();
  // The program's libraries replace the tables.
  const onlyOwnGlobals =
    self.language.infersGlobals !== InferGlobals.Besides &&
    isSomeAnd(inferredGlobals(self), inferredGlobals2 => inferredGlobals2.checksJavascript || !self.isJs);
  // TypeScript knows these in JavaScript without a declaration.
  // In oxlint, "off" only cancels an entry of `globals`. What an `env` defines stays defined.
  const setting = config.setting(name);
  const configSetting = setting !== null && setting === Global.Off ? (config.withShadowedByOff(name) ?? Global.Off) : setting;
  const global2 =
    configSetting !== null &&
    (!onlyOwnGlobals ||
      configSetting === Global.Off ||
      self.language.isEnabledOwnGlobal(name) ||
      ((isText(name, "require") || isText(name, "module") || isText(name, "exports")) && self.isJs && !hasModuleSyntax(self)))
      ? configSetting
      : null;
  const implicit = global2 ?? globalOfEnvironmentInComments(self, name);
  const comment = globalInComments(self, name);
  const lib = usesTypescriptParser(self) ? config.lib(name) : 0;
  const isExported = isExportedInComments(self, name);
  const setting2 = comment !== null ? comment.setting : implicit;
  if (setting2 === null) {
    const globals = inferredGlobals(self);
    if (globals !== null) {
      const all = globals.names;
      const at = searchBy(all, it => orderOfBytes(it.name, name));
      if (!(at instanceof ThrownUsize)) {
        const found = all[at];
        return new GlobalVariable(
          found.isWritable,
          /* implicitSetting */ found.isWritable ? Global.Writable : Global.Readonly,
          /* comments */ [],
          found.isType,
          found.isValue,
          /* isInLib */ false,
          /* isOnlyInLib */ false,
          /* isInferred */ true,
          isExported,
        );
      }
    }
  }
  // oxlint has no libraries, so `Temporal` isn't defined.
  if ((setting2 === null || (setting2 !== null && setting2 === Global.Off)) && lib === 0) return null;
  if (setting2 === null || (setting2 !== null && setting2 === Global.Off))
    return new GlobalVariable(
      /* isWritable */ false,
      /* implicitSetting */ Global.Readonly,
      /* comments */ [],
      /* isType */ (lib & TYPE) !== 0,
      /* isValue */ (lib & VALUE) !== 0 && !self.language.isOxlint,
      /* isInLib */ true,
      /* isOnlyInLib */ true,
      /* isInferred */ false,
      isExported,
    );
  if (setting2 === null) unreachable();
  return new GlobalVariable(
    (setting2 as Global) === Global.Writable,
    implicit,
    comment !== null ? comment.comments.all() : [],
    /* isType */ lib === 0 || (lib & TYPE) !== 0,
    /* isValue */ lib === 0 || (lib & VALUE) !== 0,
    lib !== 0,
    /* isOnlyInLib */ false,
    /* isInferred */ false,
    isExported,
  );
}

/**
 * ESLint's `getNameLocationInGlobalDirectiveComment`: the span of `name` in the `/* global * /` comment at
 * `comment`.
 */
export function nameInGlobalComment(self: File, comment: Span, name: Bytes): Span {
  const self_ = slice(self, comment.shrink(2, 2));
  // `[\s,]name(?:$|[\s,:])`, searched from after the first "global".
  const index = indexOf(self_, letters("global"));
  const floor = index !== null ? index + 6 : 5;
  let from: usize = floor;
  while (from <= self_.length) {
    const rest = cut(self_, from);
    const index = indexOf(rest, name);
    if (index === null) break;
    const at = from + index;
    from = at + 1;
    const before = cut(self_, 0, at);
    const after = cut(self_, at + name.length);
    const separator = endsWithText(before, ",") ? 1 : jsWhitespaceLenBack(before);
    const isSeparated = separator > 0 && at - separator >= floor;
    if (isSeparated && (after.length === 0 || after[0] === 44 || after[0] === 58 || jsWhitespaceLen(after) > 0)) {
      const start = (((comment.start + 2) >>> 0) + (at >>> 0)) >>> 0;
      return Span.new(start, (start + (name.length >>> 0)) >>> 0);
    }
  }
  return Span.new((comment.start + 2) >>> 0, (comment.start + 3) >>> 0);
}
