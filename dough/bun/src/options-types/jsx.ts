"use on demand";
import { Buf, twoBytes } from "../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, isText, kept } from "../../rust/bytes.ts";
import { Vec, isSameList, pinned } from "../../rust/vec.ts";
import { bitOf, letters } from "dough";
import { isNonEmptyField, split } from "../bun-core/string/immutable.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { type Jsx, JsxRuntime } from "./schema.ts";
import type { Wyhash } from "../wyhash/index.ts";

const FACTORY_TABLE: Lasting<Bytes[]> = [letters("React"), letters("createElement")];
const FRAGMENT_TABLE: Lasting<Bytes[]> = [letters("React"), letters("Fragment")];

export function cloneMemberList(memberList: MemberList): MemberList {
  switch (memberList.kind) {
    case MemberListKind.Static:
      return { kind: MemberListKind.Static, value: memberList.value };
    case MemberListKind.Owned:
      return { kind: MemberListKind.Owned, value: memberList.value.map(x => kept(x)) };
  }
}

/**
 * 3-state including `_None` so `Pragma.runtime` preserves the zero value
 * when an `api.Jsx` arrives with `runtime == _none`. `#[default]` is
 * `Automatic`.
 */
export const enum Runtime {
  _None,
  Automatic,
  Classic,
}

export function runtimeFrom(r: JsxRuntime): Runtime {
  "use inline";
  switch (r) {
    case JsxRuntime._none:
      return Runtime._None;
    case JsxRuntime.Classic:
      return Runtime.Classic;
    default:
      return Runtime.Automatic;
  }
}

/** Port of `options.JSX.RuntimeDevelopmentPair`. */
export class RuntimeDevelopmentPair implements Value {
  constructor(
    readonly runtime: Runtime,
    readonly development: boolean | null,
  ) {}
}

/**
 * Member-expression list for `Pragma.{factory,fragment}`.
 *
 * Boxing every element (`Box<[Box<[u8]>]>`) made `Pragma.default()` /
 * `Clone` cost ~10 heap allocations and dominated mimalloc samples in the
 * resolver hot path.
 *
 * `MemberList` keeps default+clone cheap: the overwhelmingly-common case
 * (`Static`) borrows a `&'static [&'static [u8]]` so default+clone are a
 * pointer copy; only an explicit override (`/** @jsx foo * /`, tsconfig
 * `jsxFactory`, …) materialises an `Owned` boxed slice.
 *
 * Never empty: the parser reads `factory[0]` without a check.
 */
export const enum MemberListKind {
  Static,
  Owned,
}
export type MemberList =
  | { readonly kind: MemberListKind.Static; readonly value: Lasting<Bytes[]> }
  | { readonly kind: MemberListKind.Owned; readonly value: Lasting<Bytes[]> };

export function memberListFrom(v: Lasting<Bytes[]>): MemberList {
  return { kind: MemberListKind.Owned, value: v };
}

function memberListGet(self: MemberList, i: usize): Bytes | null {
  "use inline";
  if (self.kind === MemberListKind.Static) {
    const s = self.value;
    return i < s.length ? s[i] : null;
  }
  const o = self.value;
  return i < o.length ? o[i] : null;
}

export function memberListFirst(self: MemberList): Bytes | null {
  "use inline";
  return memberListGet(self, 0);
}

export function memberListIter(self: MemberList): Pinned<MemberListIter> {
  return new MemberListIter(self, 0);
}

export class MemberListIter implements Value {
  constructor(
    readonly list: MemberList,
    public i: usize,
  ) {}

  next(this: Pinned<MemberListIter>): Bytes | null {
    "use inline";
    const bytes = memberListGet(this.list, this.i);
    if (bytes === null) return null;
    this.i++;
    return bytes;
  }
}

const VALUES_RUNTIME_MAP: [
  RuntimeDevelopmentPair,
  RuntimeDevelopmentPair,
  RuntimeDevelopmentPair,
  RuntimeDevelopmentPair,
  RuntimeDevelopmentPair,
] = [
  new RuntimeDevelopmentPair(Runtime.Classic, null),
  new RuntimeDevelopmentPair(Runtime.Automatic, null),
  new RuntimeDevelopmentPair(Runtime.Classic, null),
  new RuntimeDevelopmentPair(Runtime.Automatic, false),
  new RuntimeDevelopmentPair(Runtime.Automatic, true),
];

export function runtimemapGet(key: Bytes): RuntimeDevelopmentPair | null {
  const all: Lasting<RuntimeDevelopmentPair[]> = [
    VALUES_RUNTIME_MAP[0],
    VALUES_RUNTIME_MAP[1],
    VALUES_RUNTIME_MAP[2],
    VALUES_RUNTIME_MAP[3],
    VALUES_RUNTIME_MAP[4],
  ];
  const at = runtimemapKeyIndex(key);
  return at < 5 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function runtimemapKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 5:
      if (isText(key, "react")) return 2;
      return 0xffffffff;
    case 7:
      if (isText(key, "classic")) return 0;
      return 0xffffffff;
    case 9:
      if (isText(key, "automatic")) return 1;
      if (isText(key, "react-jsx")) return 3;
      return 0xffffffff;
    case 12:
      if (isText(key, "react-jsxdev")) return 4;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

/**
 * `Cow.Borrowed` keeps the default/clone path zero-alloc (borrowing
 * `defaults::IMPORT_SOURCE_DEV`/`IMPORT_SOURCE`); `Cow.Owned` covers
 * the `setImportSource()` override path.
 */
export class ImportSource implements Value {
  constructor(
    public development: Cow<Bytes, Pinned<Buf>>,
    public production: Cow<Bytes, Pinned<Buf>>,
  ) {}

  become(this: Pinned<ImportSource>, other: ImportSource): void {
    this.development = other.development;
    this.production = other.production;
  }

  moved(): ImportSource {
    return new ImportSource(this.development, this.production);
  }

  clone(this: Pinned<ImportSource>): ImportSource {
    const development = this.development;
    const cow: Cow<Bytes, Pinned<Buf>> = development.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: development.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(development.value.bytes())) };
    const production = this.production;
    const productionCow: Cow<Bytes, Pinned<Buf>> = production.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: production.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(production.value.bytes())) };
    return new ImportSource(cow, productionCow);
  }

  static default(): Pinned<ImportSource> {
    "use inline";
    return new ImportSource({ kind: CowKind.Borrowed, value: IMPORT_SOURCE_DEV }, { kind: CowKind.Borrowed, value: IMPORT_SOURCE });
  }
}

/**
 * All string fields default to borrowed `'static` data
 * (the `defaults::*` slices), so `Pragma.default()` and the derived
 * `Clone` perform **zero** heap allocations in the common case. Hot callers
 * — `RuntimeTranspilerStore` (per transpiled module) and `Resolver`
 * (per resolve) — clone this struct on every operation.
 */
export class Pragma implements Value {
  constructor(
    public factory: MemberList,
    public fragment: MemberList,
    public runtime: Runtime,
    readonly importSource: Inline<Pinned<ImportSource>>,
    /**
     * Facilitates automatic JSX importing
     * Set on a per file basis like this:
     * /** @jsxImportSource @emotion/core * /
     */
    public classicImportSource: Cow<Bytes, Pinned<Buf>>,
    public packageName: Cow<Bytes, Pinned<Buf>>,
    /**
     * Configuration Priority:
     * - `--define=process.env.NODE_ENV=...`
     * - `NODE_ENV=...`
     * - tsconfig.json's `compilerOptions.jsx` (`react-jsx` or `react-jsxdev`)
     */
    public development: boolean,
    public parse: boolean,
    public sideEffects: boolean,
  ) {}

  become(this: Pinned<Pragma>, other: Pragma): void {
    this.factory = other.factory;
    this.fragment = other.fragment;
    this.runtime = other.runtime;
    this.importSource.become(other.importSource);
    this.classicImportSource = other.classicImportSource;
    this.packageName = other.packageName;
    this.development = other.development;
    this.parse = other.parse;
    this.sideEffects = other.sideEffects;
  }

  moved(): Pragma {
    return new Pragma(
      this.factory,
      this.fragment,
      this.runtime,
      this.importSource.moved(),
      this.classicImportSource,
      this.packageName,
      this.development,
      this.parse,
      this.sideEffects,
    );
  }

  clone(this: Pinned<Pragma>): Pragma {
    const classicImportSource = this.classicImportSource;
    const cow: Cow<Bytes, Pinned<Buf>> = classicImportSource.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: classicImportSource.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(classicImportSource.value.bytes())) };
    const packageName = this.packageName;
    const packageNameCow: Cow<Bytes, Pinned<Buf>> = packageName.kind === CowKind.Borrowed
      ? { kind: CowKind.Borrowed, value: packageName.value }
      : { kind: CowKind.Owned, value: pinned(Buf.of(packageName.value.bytes())) };
    return new Pragma(
      cloneMemberList(this.factory),
      cloneMemberList(this.fragment),
      this.runtime,
      this.importSource.clone(),
      /* classicImportSource */ cow,
      packageNameCow,
      this.development,
      this.parse,
      this.sideEffects,
    );
  }

  static default(): Pinned<Pragma> {
    "use inline";
    return new Pragma(
      { kind: MemberListKind.Static, value: FACTORY },
      { kind: MemberListKind.Static, value: FRAGMENT },
      Runtime.Automatic,
      ImportSource.default().moved(),
      /* classicImportSource */ { kind: CowKind.Borrowed, value: letters("react") },
      /* packageName */ { kind: CowKind.Borrowed, value: letters("react") },
      /* development */ true,
      /* parse */ true,
      /* sideEffects */ false,
    );
  }

  hashForRuntimeTranspiler(this: Pinned<Pragma>, hasher: Pinned<Wyhash>): void {
    // Uses `Wyhash` (the algorithm behind `bun.hash`) — distinct
    // from `Wyhash11`, which would yield a different cache key.
    const iterator = memberListIter(this.factory);
    for (let factory = iterator.next(); factory !== null; factory = iterator.next()) hasher.update(factory);
    const iterator2 = memberListIter(this.fragment);
    for (let fragment = iterator2.next(); fragment !== null; fragment = iterator2.next()) hasher.update(fragment);
    hasher.update(cowDeref_U8s(this.importSource.development));
    hasher.update(cowDeref_U8s(this.importSource.production));
    hasher.update(cowDeref_U8s(this.classicImportSource));
    hasher.update(cowDeref_U8s(this.packageName));
    // `runtime` selects classic vs automatic emission; `development`
    // selects `jsx` vs `jsxDEV`. Both shape transpiled output.
    hasher.update(twoBytes(this.runtime, bitOf(this.development)));
  }

  getImportSource(this: Pinned<Pragma>): Bytes {
    if (this.development) return cowDeref_U8s(this.importSource.development);
    return cowDeref_U8s(this.importSource.production);
  }

  /**
   * When `packageName` is the default `"react"`, this borrows the
   * interned `defaults::IMPORT_SOURCE*` with zero allocations.
   */
  setImportSource(this: Pinned<Pragma>): void {
    this.importSource.development = Pragma.concatOrInterned(cowDeref_U8s(this.packageName), letters("/jsx-dev-runtime"), IMPORT_SOURCE_DEV);
    this.importSource.production = Pragma.concatOrInterned(cowDeref_U8s(this.packageName), letters("/jsx-runtime"), IMPORT_SOURCE);
  }

  static concatOrInterned(pkg: Bytes, suffix: Bytes, interned: Bytes): Cow<Bytes, Pinned<Buf>> {
    "use inline";
    if (
      pkg.length + suffix.length === interned.length &&
      isSame(interned.subarray(0, pkg.length), pkg) &&
      isSame(interned.subarray(pkg.length), suffix)
    ) {
      return { kind: CowKind.Borrowed, value: interned };
    }
    const out = pinned(new Buf(pkg.length + suffix.length));
    out.add(pkg);
    out.add(suffix);
    return { kind: CowKind.Owned, value: out };
  }

  /**
   * `"React.createElement"` => `["React", "createElement"]`, or a copy of
   * `original` (no allocation for `Static`) when `new` names the same
   * members. `null` when `new` has no members, for example `"."`.
   */
  static memberListToComponentsIfDifferent(original: MemberList, new_: Bytes): MemberList | null {
    const iterator = split(new_, letters("."));
    const iterator2 = split(new_, letters("."));
    let found: Bytes | null = null;
    for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) {
      if (!isNonEmptyField(next)) continue;
      found = next;
      break;
    }
    if (found === null) return null;
    const iterator3 = split(new_, letters("."));
    const iterator4 = memberListIter(original);
    const all = pinned(new Vec<Bytes>());
    for (let next = iterator3.iteratorNext(); next !== null; next = iterator3.iteratorNext()) {
      if (!isNonEmptyField(next)) continue;
      all.push(next);
    }
    const vec = pinned(new Vec<Bytes>());
    for (let next = iterator4.next(); next !== null; next = iterator4.next()) vec.push(next);
    if (isSameList(all.all(), vec.all(), (x, y) => isSame(x, y))) return cloneMemberList(original);
    const iterator5 = split(new_, letters("."));
    const vec2 = pinned(new Vec<Bytes>());
    for (let next = iterator5.iteratorNext(); next !== null; next = iterator5.iteratorNext()) {
      if (!isNonEmptyField(next)) continue;
      vec2.push(kept(next));
    }
    return { kind: MemberListKind.Owned, value: vec2.all() };
  }

  static fromApi(jsx: Pinned<Jsx>): Pinned<Pragma> {
    const pragma = Pragma.default();
    const fragment = Pragma.memberListToComponentsIfDifferent(pragma.fragment, jsx.fragment);
    if (fragment !== null) pragma.fragment = fragment;
    const factory = Pragma.memberListToComponentsIfDifferent(pragma.factory, jsx.factory);
    if (factory !== null) pragma.factory = factory;
    pragma.runtime = runtimeFrom(jsx.runtime);
    pragma.sideEffects = jsx.sideEffects;
    if (jsx.importSource.length !== 0) {
      pragma.packageName = { kind: CowKind.Owned, value: pinned(Buf.of(jsx.importSource)) } as Cow<Bytes, Pinned<Buf>>;
      pragma.setImportSource();
      const x = pragma.packageName;
      const cow: Cow<Bytes, Pinned<Buf>> = x.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: x.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(x.value.bytes())) };
      pragma.classicImportSource = cow;
    }
    pragma.development = jsx.development;
    pragma.parse = true;
    return pragma;
  }
}

export const FACTORY: Lasting<Bytes[]> = FACTORY_TABLE;
export const FRAGMENT: Lasting<Bytes[]> = FRAGMENT_TABLE;
export const IMPORT_SOURCE_DEV: Bytes = bytesOf("react/jsx-dev-runtime");
export const IMPORT_SOURCE: Bytes = bytesOf("react/jsx-runtime");
