"use on demand";
"use among threads";
import { listed, orderOfBytes } from "../../rust/buf.ts";
import { type Bytes, cut, isSame, isText } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { pinned } from "../../rust/vec.ts";
import { bitOf, ch, int, isArm64, letters, load32, load64, store32, store64, subarray, u64 } from "dough";
import { OfU642, loadVersionType, loadVersionTypeU64, stringEql, stringIsEmpty, stringOrder, stringSlice } from "../ahead.ts";
import type { Log } from "../ast/index.ts";
import type { CoreError } from "../bun-core/error.ts";
import {
  architectureEq,
  behaviorEq,
  columnFlagsNe,
  u16Bitand,
  u16Bitor,
  u16Default,
  u16Not,
  u8Bitand,
  u8Bitor,
  u8Default,
  u8NePartialEq,
  u8Not,
} from "../common/answers.ts";
import type { StringBuilder } from "../install/lockfile.ts";
import type { PackageVersion } from "../install/npm.ts";
import type { Write } from "../model/core/fmt.ts";
import type { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import type { ExternalString, SemverStringString, SlicedString } from "../semver/index.ts";
import type { Group } from "../semver/intersects.ts";
import type { VersionType } from "../semver/version.ts";

export abstract class AutoInstaller {
  abstract lockfilePackageDependencies(a: u32): ExternalSlice<Pinned<Dependency>>;
  abstract lockfilePackageResolutions(a: u32): ExternalSlice<u32>;
  abstract lockfilePackageResolution(a: u32): Pinned<Resolution>;
  abstract lockfileDependenciesBuf(): Lasting<Pinned<Dependency>[]>;
  abstract lockfileResolutionsBuf(): Lasting<u32[]>;
  abstract lockfileStringBytes(): Bytes;
  abstract lockfileResolve(a: Bytes, b: DependencyVersion, c: Bytes): u32 | null;
  abstract projectFolder(a: Bytes, b: DependencyVersion, c: Bytes, d: Bytes | null): Pinned<GenericPath<Pinned<HeapBackend>>> | null;
  abstract pathForResolution(a: u32, b: Pinned<Resolution>): Pinned<GenericPath<Pinned<HeapBackend>>>;
  abstract getPreinstallState(a: u32): PreinstallState;
  abstract enqueueDependencyToRoot(a: Bytes, b: DependencyVersion, c: Bytes, d: Bytes | null, e: u8): EnqueueResult;
  abstract parseDependency(a: [u64], b: u64 | null, c: Bytes, d: SlicedString, e: Log | null): DependencyVersion | null;
  abstract parseDependencyWithTag(
    a: [u64],
    b: u64,
    c: Bytes,
    d: DependencyVersionTag,
    e: SlicedString,
    f: Log | null,
  ): DependencyVersion | null;
  abstract inferDependencyTag(a: Bytes): DependencyVersionTag;
}

const ARCHITECTURE_ARM: u16 = 1 << 1;

const ARCHITECTURE_PPC: u16 = 1 << 6;

const ARCHITECTURE_X32: u16 = 1 << 10;

const ARCHITECTURE_X64: u16 = 1 << 11;

const ARCHITECTURE_IA32: u16 = 1 << 3;

const ARCHITECTURE_MIPS: u16 = 1 << 4;

const ARCHITECTURE_S390: u16 = 1 << 8;

const ARCHITECTURE_ARM64: u16 = 1 << 2;

const ARCHITECTURE_PPC64: u16 = 1 << 7;

const ARCHITECTURE_S390X: u16 = 1 << 9;

const ARCHITECTURE_MIPSEL: u16 = 1 << 5;

const OPERATING_SYSTEM_AIX: u16 = 1 << 1;

const OPERATING_SYSTEM_LINUX: u16 = 1 << 4;

const OPERATING_SYSTEM_SUNOS: u16 = 1 << 6;

const OPERATING_SYSTEM_WIN32: u16 = 1 << 7;

const OPERATING_SYSTEM_DARWIN: u16 = 1 << 2;

const OPERATING_SYSTEM_ANDROID: u16 = 1 << 8;

const OPERATING_SYSTEM_FREEBSD: u16 = 1 << 3;

const OPERATING_SYSTEM_OPENBSD: u16 = 1 << 5;

const LIBC_MUSL: u8 = 1 << 2;

const LIBC_GLIBC: u8 = 1 << 1;

const VALUES_LIBC_NAMES_TABLE: Bytes = listed([LIBC_MUSL, LIBC_GLIBC]);

function cloneDependencyVersionValue(dependencyVersionValue: DependencyVersionValue): DependencyVersionValue {
  switch (dependencyVersionValue.kind) {
    case DependencyVersionValueKind.Uninitialized:
      return { kind: DependencyVersionValueKind.Uninitialized };
    case DependencyVersionValueKind.Npm:
      return { kind: DependencyVersionValueKind.Npm, value: pinned(dependencyVersionValue.value.clone()) };
    case DependencyVersionValueKind.DistTag:
      return { kind: DependencyVersionValueKind.DistTag, value: dependencyVersionValue.value };
    case DependencyVersionValueKind.Tarball:
      return { kind: DependencyVersionValueKind.Tarball, value: dependencyVersionValue.value };
    case DependencyVersionValueKind.Folder:
      return { kind: DependencyVersionValueKind.Folder, value: dependencyVersionValue.value };
    case DependencyVersionValueKind.Symlink:
      return { kind: DependencyVersionValueKind.Symlink, value: dependencyVersionValue.value };
    case DependencyVersionValueKind.Workspace:
      return { kind: DependencyVersionValueKind.Workspace, value: dependencyVersionValue.value };
    case DependencyVersionValueKind.Git:
      return { kind: DependencyVersionValueKind.Git, value: dependencyVersionValue.value };
    case DependencyVersionValueKind.Github:
      return { kind: DependencyVersionValueKind.Github, value: dependencyVersionValue.value };
    case DependencyVersionValueKind.Catalog:
      return { kind: DependencyVersionValueKind.Catalog, value: dependencyVersionValue.value };
  }
}

function getValueOfURI(x: URI): [u64] {
  switch (x.kind) {
    case URIKind.Local:
    case URIKind.Remote:
      return x.value;
  }
}

export function loadExternalSlice<U>(from: Bytes, at: usize): ExternalSlice<U> {
  return new ExternalSlice<U>(load32(from, at), load32(from, at + 4));
}

export function loadExternalSliceU64(from: Bytes, at: usize): ExternalSliceU64 {
  return new ExternalSliceU64(load32(from, at), load32(from, at + 4));
}

export function loadExternalStringMap(from: Bytes, at: usize): ExternalStringMap {
  return new ExternalStringMap(loadExternalSlice(from, at), loadExternalSlice(from, at + 8));
}

function loadRepository(from: Bytes, at: usize): Repository {
  return new Repository(
    /* owner */ [load64(from, at)],
    /* repo */ [load64(from, at + 8)],
    /* committish */ [load64(from, at + 16)],
    /* resolved */ [load64(from, at + 24)],
    /* packageName */ [load64(from, at + 32)],
  );
}

export function loadResolutionValue(from: Bytes, at: usize): ResolutionValue<u32> {
  return new ResolutionValue<u32>(
    /* uninitialized */ true,
    /* npm */ loadVersionedURLType(from, at),
    /* folder */ [load64(from, at)],
    /* github */ loadRepository(from, at),
  );
}

export function loadResolutionValueU64(from: Bytes, at: usize): ResolutionValue<u64> {
  return new ResolutionValue<u64>(
    /* uninitialized */ true,
    /* npm */ loadVersionedURLTypeU64(from, at),
    /* folder */ [load64(from, at)],
    /* github */ loadRepository(from, at),
  );
}

function loadVersionedURLType(from: Bytes, at: usize): VersionedURLType<u32> {
  return new VersionedURLType<u32>([load64(from, at)], loadVersionType(from, at + 8));
}

function loadVersionedURLTypeU64(from: Bytes, at: usize): VersionedURLType<u64> {
  return new VersionedURLType<u64>([load64(from, at)], loadVersionTypeU64(from, at + 8));
}

export function architectureALL(): 4094 {
  return 4094;
}

export function architectureALLVALUE(): 4094 {
  return 4094;
}

export function architectureNONE(): 0 {
  return 0;
}

function architectureToRaw(self: Architecture): u16 {
  return self;
}

function libcALL(): 6 {
  return 6;
}

function libcALLVALUE(): 6 {
  return 6;
}

export function libcNONE(): 0 {
  return 0;
}

function libcToRaw(self: Libc): u8 {
  return self;
}

export function operatingSystemALL(): 510 {
  return 510;
}

export function operatingSystemALLVALUE(): 510 {
  return 510;
}

/**
 * Bit 0 and
 * bit 7 are reserved so the on-disk
 * lockfile encoding stays byte-compatible.
 */
export type Behavior = u8;

export const INVALID_PACKAGE_ID: u32 = 0xffffffff;

export const INVALID_DEPENDENCY_ID: u32 = 0xffffffff;

export class ExternalSlice<T> implements Value {
  constructor(
    readonly off: u32,
    readonly len: u32,
  ) {}

  withOff(value: u32): ExternalSlice<T> {
    "use inline";
    return new ExternalSlice<T>(value, this.len);
  }

  withLen(value: u32): ExternalSlice<T> {
    "use inline";
    return new ExternalSlice<T>(this.off, value);
  }

  static default(): ExternalSlice<ExternalString> {
    return ExternalSlice.default2();
  }

  store(to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.off) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.len) >>> 0);
  }

  static default2<T>(): ExternalSlice<T> {
    return new ExternalSlice<T>(0, 0);
  }

  static default2_2(): ExternalSlice<Pinned<PackageVersion>> {
    return new ExternalSlice<Pinned<PackageVersion>>(0, 0);
  }

  static new<T>(off: u32, len: u32): ExternalSlice<T> {
    return new ExternalSlice<T>(off, len);
  }

  static newPackageVersion(off: u32, len: u32): ExternalSlice<Pinned<PackageVersion>> {
    return new ExternalSlice<Pinned<PackageVersion>>(off, len);
  }

  contains(id: u32): boolean {
    "use inline";
    return id >= this.off && u64(id) < u64(this.len) + u64(this.off);
  }

  /** Checks an offset and length that were read from a file. Call it before calling `get`. */
  isWithin<U>(in_: Lasting<U[]>): boolean {
    return this.off + this.len <= in_.length;
  }

  get<U>(in_: Lasting<U[]>): Lasting<U[]> {
    "use inline";
    // Compute the sum in usize so
    // the release-mode clamp applies instead of a debug u32-overflow panic.
    const end = Math.min(in_.length, this.off + this.len);
    return subarray(in_, this.off, end);
  }

  mut(in_: Lasting<T[]>): Lasting<T[]> {
    "use inline";
    const end = Math.min(in_.length, this.off + this.len);
    return subarray(in_, this.off, end);
  }

  end(): u32 {
    return (this.off + this.len) >>> 0;
  }
}

export class ExternalSliceU64 implements Value {
  constructor(
    public off: u32,
    public len: u32,
  ) {}

  copy(): ExternalSliceU64 {
    return new ExternalSliceU64(this.off, this.len);
  }

  become(this: Pinned<ExternalSliceU64>, other: ExternalSliceU64): void {
    this.off = other.off;
    this.len = other.len;
  }

  store(this: Pinned<ExternalSliceU64>, to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.off) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.len) >>> 0);
  }

  static default2(): ExternalSliceU64 {
    return new ExternalSliceU64(0, 0);
  }

  static new(off: u32, len: u32): ExternalSliceU64 {
    return new ExternalSliceU64(off, len);
  }

  isInvalid(this: Pinned<ExternalSliceU64>): boolean {
    "use inline";
    return this.off === 0xffffffff && this.len === 0xffffffff;
  }

  /** Checks an offset and length that were read from a file. Call it before calling `get`. */
  isWithin(this: Pinned<ExternalSliceU64>, in_: Lasting<u64[]>): boolean {
    return this.off + this.len <= in_.length;
  }

  get(this: Pinned<ExternalSliceU64>, in_: Lasting<u64[]>): Lasting<u64[]> {
    "use inline";
    // Compute the sum in usize so
    // the release-mode clamp applies instead of a debug u32-overflow panic.
    const end = Math.min(in_.length, this.off + this.len);
    return subarray(in_, this.off, end);
  }
}

export function internalBitFlagsDefault(): u8 {
  return 0;
}

export const EXTERNAL_SLICE_INVALID_U64: Pinned<ExternalSliceU64> = new ExternalSliceU64(0xffffffff, 0xffffffff);

const VALUES_LIBC_NAMES: Bytes = VALUES_LIBC_NAMES_TABLE;

function libcnamesGet(key: Bytes): u8 | null {
  "use inline";
  const at = libcnamesKeyIndex(key);
  return at < 2 ? VALUES_LIBC_NAMES[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function libcnamesKeyIndex(key: Bytes): u32 {
  "use inline";
  const x = key.length;
  if (x === 4) {
    if (isText(key, "musl")) return 0;
    return 0xffffffff;
  }
  if (x === 5) {
    if (isText(key, "glibc")) return 1;
    return 0xffffffff;
  }
  return 0xffffffff;
}

function architecturenamesGet(key: Bytes): u16 | null {
  switch (key.length) {
    case 3:
      if (isText(key, "arm")) return ARCHITECTURE_ARM;
      if (isText(key, "ppc")) return ARCHITECTURE_PPC;
      if (isText(key, "x32")) return ARCHITECTURE_X32;
      if (isText(key, "x64")) return ARCHITECTURE_X64;
      break;
    case 4:
      if (isText(key, "ia32")) return ARCHITECTURE_IA32;
      if (isText(key, "mips")) return ARCHITECTURE_MIPS;
      if (isText(key, "s390")) return ARCHITECTURE_S390;
      break;
    case 5:
      if (isText(key, "arm64")) return ARCHITECTURE_ARM64;
      if (isText(key, "ppc64")) return ARCHITECTURE_PPC64;
      if (isText(key, "s390x")) return ARCHITECTURE_S390X;
      break;
    case 6:
      if (isText(key, "mipsel")) return ARCHITECTURE_MIPSEL;
      break;
  }
  return null;
}

function operatingsystemnamesGet(key: Bytes): u16 | null {
  switch (key.length) {
    case 3:
      if (isText(key, "aix")) return OPERATING_SYSTEM_AIX;
      break;
    case 5:
      if (isText(key, "linux")) return OPERATING_SYSTEM_LINUX;
      if (isText(key, "sunos")) return OPERATING_SYSTEM_SUNOS;
      if (isText(key, "win32")) return OPERATING_SYSTEM_WIN32;
      break;
    case 6:
      if (isText(key, "darwin")) return OPERATING_SYSTEM_DARWIN;
      break;
    case 7:
      if (isText(key, "android")) return OPERATING_SYSTEM_ANDROID;
      if (isText(key, "freebsd")) return OPERATING_SYSTEM_FREEBSD;
      if (isText(key, "openbsd")) return OPERATING_SYSTEM_OPENBSD;
      break;
  }
  return null;
}

export class ExternalStringMap implements Value {
  constructor(
    readonly name: ExternalSlice<ExternalString>,
    readonly value: ExternalSlice<ExternalString>,
  ) {}

  store(to: Bytes, at: usize): void {
    this.name.store(to, at);
    this.value.store(to, at + 8);
  }

  static default(): ExternalStringMap {
    "use inline";
    return new ExternalStringMap(ExternalSlice.default2(), ExternalSlice.default2());
  }
}

/**
 * (name, getter) table over the named flag bits (skipping the reserved
 * bit-0 and bit-7 padding bits). Used by debug JSON serialization in
 * place of field reflection.
 */
export const BEHAVIOR_NAMED_FLAGS: Lasting<[string, (a: Behavior) => boolean][]> = [
  ["prod", b => (b & BEHAVIOR_PROD) === BEHAVIOR_PROD],
  ["optional", b => (b & BEHAVIOR_OPTIONAL) === BEHAVIOR_OPTIONAL],
  ["dev", b => (b & BEHAVIOR_DEV) === BEHAVIOR_DEV],
  ["peer", b => (b & BEHAVIOR_PEER) === BEHAVIOR_PEER],
  ["workspace", b => (b & BEHAVIOR_WORKSPACE) === BEHAVIOR_WORKSPACE],
  ["bundled", b => (b & BEHAVIOR_BUNDLED) === BEHAVIOR_BUNDLED],
];

export function behaviorIsProd(self: Behavior): boolean {
  return (self & BEHAVIOR_PROD) !== 0;
}

/** Peer-optionals are reported separately. */
export function behaviorIsOptional(self: Behavior): boolean {
  "use inline";
  return (self & BEHAVIOR_OPTIONAL) === BEHAVIOR_OPTIONAL && (self & BEHAVIOR_PEER) !== BEHAVIOR_PEER;
}

export function behaviorIsOptionalPeer(self: Behavior): boolean {
  "use inline";
  return (self & BEHAVIOR_OPTIONAL) === BEHAVIOR_OPTIONAL && (self & BEHAVIOR_PEER) !== 0;
}

export function behaviorIsDev(self: Behavior): boolean {
  return (self & BEHAVIOR_DEV) !== 0;
}

export function behaviorIsPeer(self: Behavior): boolean {
  return (self & BEHAVIOR_PEER) !== 0;
}

export function behaviorIsWorkspace(self: Behavior): boolean {
  return (self & BEHAVIOR_WORKSPACE) !== 0;
}

export function behaviorIsBundled(self: Behavior): boolean {
  return (self & BEHAVIOR_BUNDLED) !== 0;
}

export function behaviorIncludes(self: Behavior, rhs: Behavior): boolean {
  return (self & rhs) !== 0;
}

export function behaviorIsRequired(self: Behavior): boolean {
  return !behaviorIsOptional(self);
}

export function behaviorAdd(self: Behavior, kind: Behavior): Behavior {
  return self | kind;
}

/** Named `with` so it doesn't collide with `bitflags::Flags.set`. */
export function behaviorWith(self: Behavior, kind: Behavior, value: boolean): Behavior {
  "use inline";
  let new_: Behavior = self;
  if (value) new_ |= kind;
  else new_ &= ~kind & 255;
  return new_;
}

/** Toggles the OPTIONAL bit in place. */
export function behaviorSetOptional(self: Behavior, value: boolean): Behavior {
  "use inline";
  if (value) self |= BEHAVIOR_OPTIONAL;
  else self &= ~BEHAVIOR_OPTIONAL & 255;
  return self;
}

export function behaviorIsEnabled(self: Behavior, features: Features): boolean {
  return (
    behaviorIsProd(self) ||
    (features.optionalDependencies && behaviorIsOptional(self)) ||
    (features.devDependencies && behaviorIsDev(self)) ||
    (features.peerDependencies && behaviorIsPeer(self)) ||
    (features.workspaces && behaviorIsWorkspace(self))
  );
}

/** False when the installers filter the dependency, and with it everything below. */
export function behaviorIsPlaced(self: Behavior, features: Features): boolean {
  "use inline";
  return !behaviorIsBundled(self) && behaviorIsEnabled(self, features);
}

export function behaviorCmp(self: Behavior, rhs: Behavior): int {
  if (self === rhs) return 0;
  // ensure workspaces are placed at the beginning
  if (behaviorIsWorkspace(self) !== behaviorIsWorkspace(rhs)) {
    if (behaviorIsWorkspace(self)) return -1;
    return 1;
  }
  if (behaviorIsDev(self) !== behaviorIsDev(rhs)) {
    if (behaviorIsDev(self)) return -1;
    return 1;
  }
  if (behaviorIsOptional(self) !== behaviorIsOptional(rhs)) {
    if (behaviorIsOptional(self)) return -1;
    return 1;
  }
  if (behaviorIsProd(self) !== behaviorIsProd(rhs)) {
    if (behaviorIsProd(self)) return -1;
    return 1;
  }
  if (behaviorIsPeer(self) !== behaviorIsPeer(rhs)) {
    if (behaviorIsPeer(self)) return -1;
    return 1;
  }
  return 0;
}

export function FromFrom(dependencyVersionTag: DependencyVersionTag): string {
  switch (dependencyVersionTag) {
    case DependencyVersionTag.Uninitialized:
      return "uninitialized";
    case DependencyVersionTag.Npm:
      return "npm";
    case DependencyVersionTag.DistTag:
      return "dist_tag";
    case DependencyVersionTag.Tarball:
      return "tarball";
    case DependencyVersionTag.Folder:
      return "folder";
    case DependencyVersionTag.Symlink:
      return "symlink";
    case DependencyVersionTag.Workspace:
      return "workspace";
    case DependencyVersionTag.Git:
      return "git";
    case DependencyVersionTag.Github:
      return "github";
    default:
      return "catalog";
  }
}

export const enum DependencyVersionTag {
  Uninitialized,
  /** Semver range */
  Npm,
  /** NPM dist tag, e.g. "latest" */
  DistTag,
  /** URI to a .tgz or .tar.gz */
  Tarball,
  /** Local folder */
  Folder,
  /** link:path */
  Symlink,
  /** Local path specified under `workspaces` */
  Workspace,
  /** Git Repository (via `git` CLI) */
  Git,
  /** GitHub Repository (via REST API) */
  Github,
  Catalog,
}

export const enum URIKind {
  Local,
  Remote,
}
export type URI =
  | { readonly kind: URIKind.Local; readonly value: SemverStringString }
  | { readonly kind: URIKind.Remote; readonly value: SemverStringString };

function uriEql(lhs: URI, rhs: URI, lhsBuf: Bytes, rhsBuf: Bytes): boolean {
  if ((lhs.kind === URIKind.Local && rhs.kind === URIKind.Local) || (lhs.kind === URIKind.Remote && rhs.kind === URIKind.Remote)) {
    const l = getValueOfURI(lhs);
    const r = getValueOfURI(rhs);
    return isSame(stringSlice(l, lhsBuf), stringSlice(r, rhsBuf));
  }
  return false;
}

export class NpmInfo implements Value {
  constructor(
    public name: SemverStringString,
    readonly version: Inline<Pinned<Group>>,
    public isAlias: boolean,
  ) {}

  moved(): NpmInfo {
    return new NpmInfo(this.name, this.version.moved(), this.isAlias);
  }

  become(this: Pinned<NpmInfo>, other: NpmInfo): void {
    this.name = other.name;
    this.version.become(other.version);
    this.isAlias = other.isAlias;
  }

  clone(this: Pinned<NpmInfo>): NpmInfo {
    return new NpmInfo(this.name, this.version.clone(), this.isAlias);
  }

  eql(this: Pinned<NpmInfo>, that: Pinned<NpmInfo>, thisBuf: Bytes, thatBuf: Bytes): boolean {
    "use inline";
    return stringEql(this.name, that.name, thisBuf, thatBuf) && this.version.eql(that.version);
  }
}

export class TagInfo implements Value {
  constructor(
    readonly name: SemverStringString,
    readonly tag: SemverStringString,
  ) {}
}

export class TarballInfo implements Value {
  constructor(
    readonly uri: URI,
    readonly packageName: SemverStringString,
  ) {}

  withPackageName(value: SemverStringString): TarballInfo {
    "use inline";
    return new TarballInfo(this.uri, value);
  }

  eql(that: TarballInfo, thisBuf: Bytes, thatBuf: Bytes): boolean {
    return uriEql(this.uri, that.uri, thisBuf, thatBuf);
  }
}

function dependencyVersionValueDefault(): DependencyVersionValue {
  return { kind: DependencyVersionValueKind.Uninitialized };
}

/** Data → discriminant projection. */
function dependencyVersionValueTag(self: DependencyVersionValue): DependencyVersionTag {
  return self.kind as int;
}

/** In the order of `DependencyVersionTag`. */
export const enum DependencyVersionValueKind {
  Uninitialized,
  Npm,
  DistTag,
  Tarball,
  Folder,
  /** Equivalent to npm link */
  Symlink,
  Workspace,
  Git,
  Github,
  /** dep version without 'catalog:' protocol — empty string == default catalog */
  Catalog,
}
export type DependencyVersionValue =
  | { readonly kind: DependencyVersionValueKind.Uninitialized }
  | { readonly kind: DependencyVersionValueKind.Npm; readonly value: Pinned<NpmInfo> }
  | { readonly kind: DependencyVersionValueKind.DistTag; readonly value: TagInfo }
  | { readonly kind: DependencyVersionValueKind.Tarball; readonly value: TarballInfo }
  | { readonly kind: DependencyVersionValueKind.Folder; readonly value: SemverStringString }
  | { readonly kind: DependencyVersionValueKind.Symlink; readonly value: SemverStringString }
  | { readonly kind: DependencyVersionValueKind.Workspace; readonly value: SemverStringString }
  | { readonly kind: DependencyVersionValueKind.Git; readonly value: Repository }
  | { readonly kind: DependencyVersionValueKind.Github; readonly value: Repository }
  | { readonly kind: DependencyVersionValueKind.Catalog; readonly value: SemverStringString };

export class DependencyVersion implements Value {
  constructor(
    readonly literal: SemverStringString,
    readonly value: DependencyVersionValue,
  ) {}

  withValue(value: DependencyVersionValue): DependencyVersion {
    "use inline";
    return new DependencyVersion(this.literal, value);
  }

  withLiteral(value: SemverStringString): DependencyVersion {
    "use inline";
    return new DependencyVersion(value, this.value);
  }

  clone(): DependencyVersion {
    return new DependencyVersion(this.literal, cloneDependencyVersionValue(this.value));
  }

  static default(): DependencyVersion {
    return new DependencyVersion([0n], dependencyVersionValueDefault());
  }

  tag(): DependencyVersionTag {
    return dependencyVersionValueTag(this.value);
  }

  tryNpm(): Pinned<NpmInfo> | null {
    "use inline";
    const x = this.value;
    if (x.kind === DependencyVersionValueKind.Npm) return x.value;
    return null;
  }

  isNpmAlias(): boolean {
    "use inline";
    const npm = this.tryNpm();
    return npm !== null && npm.isAlias;
  }

  /** Returns false for non-npm tags. */
  isExactNpm(): boolean {
    "use inline";
    return this.tryNpm()?.version.isExact() === true;
  }
}

export class Dependency implements Value {
  constructor(
    public nameHash: u64,
    public name: SemverStringString,
    public version: DependencyVersion,
    public behavior: Behavior,
  ) {}

  moved(): Dependency {
    return new Dependency(this.nameHash, this.name, this.version, this.behavior);
  }

  become(this: Pinned<Dependency>, other: Dependency): void {
    this.nameHash = other.nameHash;
    this.name = other.name;
    this.version = other.version;
    this.behavior = other.behavior;
  }

  clone(this: Pinned<Dependency>): Dependency {
    return new Dependency(this.nameHash, this.name, this.version.clone(), this.behavior);
  }

  static default(): Pinned<Dependency> {
    return Dependency.default2();
  }

  static default2(): Dependency {
    "use inline";
    return new Dependency(/* nameHash */ 0n, /* name */ [0n], DependencyVersion.default(), internalBitFlagsDefault());
  }

  /**
   * Sorting order for dependencies is:
   * 1. [`workspaces`, `devDependencies`, `optionalDependencies`, `dependencies`, `peerDependencies`]
   * 2. name ASC
   * "name" must be ASC so that later, when we rebuild the lockfile, we
   * insert it back in reverse order without an extra sorting pass.
   *
   * Lives here so the lockfile
   * stringifier (`bun.lock.rs`) can sort `&[Dependency]` without an upward
   * `bunInstall` edge or an extension trait.
   */
  static cmp(stringBuf: Bytes, lhs: Pinned<Dependency>, rhs: Pinned<Dependency>): int {
    "use inline";
    const behavior = behaviorCmp(lhs.behavior, rhs.behavior);
    if (behavior !== 0) return behavior;
    return orderOfBytes(stringSlice(lhs.name, stringBuf), stringSlice(rhs.name, stringBuf));
  }
}

/**
 * Accumulates an `os`/`cpu`/`libc`
 * allowlist+blocklist from package.json string arrays, then collapses to a
 * single bitset via `combine`.
 */
export class Negatable<T extends number> implements Value {
  constructor(
    public added: T,
    public removed: T,
    public hadWildcard: boolean,
    public hadUnrecognizedValues: boolean,
  ) {}

  become(this: Pinned<Negatable<T>>, other: Negatable<T>): void {
    this.added = other.added;
    this.removed = other.removed;
    this.hadWildcard = other.hadWildcard;
    this.hadUnrecognizedValues = other.hadUnrecognizedValues;
  }

  static default(): Negatable<u16> {
    "use inline";
    return new Negatable<u16>(
      /* added */ architectureNONE(),
      /* removed */ architectureNONE(),
      /* hadWildcard */ false,
      /* hadUnrecognizedValues */ false,
    );
  }

  combine<U extends number>(this: Pinned<Negatable<u16>>, allValue: () => U, all: () => U): u16 {
    const added = this.hadWildcard ? allValue() : architectureToRaw(this.added);
    const removed = architectureToRaw(this.removed);
    const zero = u16Default();
    // If none were added or removed, all are allowed
    if (architectureEq(added, zero) && architectureEq(removed, zero)) {
      if (this.hadUnrecognizedValues) return architectureNONE();
      // []
      return all();
    }
    // If none were added, but some were removed, return the inverse of the removed
    if (architectureEq(added, zero) && columnFlagsNe(removed, zero)) return architectureFromRaw(u16Bitand(allValue(), u16Not(removed)));
    // ["linux", "darwin"]
    if (architectureEq(removed, zero)) return architectureFromRaw(added);
    // ["!linux", "!darwin"]
    // - ["linux", "!darwin"]
    return architectureFromRaw(u16Bitand(added, u16Not(removed)));
  }

  withApply(this: Pinned<Negatable<u16>>, str: Bytes, lookupName: (key: Bytes) => u16 | null): void {
    if (str.length === 0) return;
    if (isText(str, "any")) {
      this.hadWildcard = true;
      return;
    }
    if (isText(str, "none")) {
      this.hadUnrecognizedValues = true;
      return;
    }
    const isNot = str[0] === ch("!");
    const offset = bitOf(isNot);
    const field = lookupName(cut(str, offset));
    if (field === null) {
      if (!isNot) this.hadUnrecognizedValues = true;
      return;
    }
    // Applying a recognised token resets `hadWildcard` /
    // `hadUnrecognizedValues` to their defaults, so `["any","linux"]`
    // collapses to LINUX (wildcard cleared).
    if (isNot) {
      const added = this.added;
      const removed = architectureFromRaw(u16Bitor(architectureToRaw(this.removed), field));
      this.become(new Negatable<u16>(added, removed, /* hadWildcard */ false, /* hadUnrecognizedValues */ false));
      return;
    }
    const added = architectureFromRaw(u16Bitor(architectureToRaw(this.added), field));
    const removed = this.removed;
    this.become(new Negatable<u16>(added, removed, /* hadWildcard */ false, /* hadUnrecognizedValues */ false));
  }
}

/**
 * Accumulates an `os`/`cpu`/`libc`
 * allowlist+blocklist from package.json string arrays, then collapses to a
 * single bitset via `combine`.
 */
export class NegatableResolverHooksLibc implements Value {
  constructor(
    readonly added: Libc,
    readonly removed: Libc,
    readonly hadWildcard: boolean,
    readonly hadUnrecognizedValues: boolean,
  ) {}

  withHadWildcard(value: boolean): NegatableResolverHooksLibc {
    "use inline";
    return new NegatableResolverHooksLibc(this.added, this.removed, /* hadWildcard */ value, this.hadUnrecognizedValues);
  }

  withHadUnrecognizedValues(value: boolean): NegatableResolverHooksLibc {
    "use inline";
    return new NegatableResolverHooksLibc(this.added, this.removed, this.hadWildcard, value);
  }

  static default(): NegatableResolverHooksLibc {
    return new NegatableResolverHooksLibc(
      /* added */ libcNONE(),
      /* removed */ libcNONE(),
      /* hadWildcard */ false,
      /* hadUnrecognizedValues */ false,
    );
  }

  combine(): Libc {
    const added = this.hadWildcard ? libcALLVALUE() : libcToRaw(this.added);
    const removed = libcToRaw(this.removed);
    const zero = u8Default();
    // If none were added or removed, all are allowed
    if (behaviorEq(added, zero) && behaviorEq(removed, zero)) {
      if (this.hadUnrecognizedValues) return libcNONE();
      // []
      return libcALL();
    }
    // If none were added, but some were removed, return the inverse of the removed
    // ["!linux", "!darwin"]
    if (behaviorEq(added, zero) && u8NePartialEq(removed, zero)) return libcFromRaw(u8Bitand(libcALLVALUE(), u8Not(removed)));
    // ["linux", "darwin"]
    if (behaviorEq(removed, zero)) return libcFromRaw(added);
    // - ["linux", "!darwin"]
    return libcFromRaw(u8Bitand(added, u8Not(removed)));
  }
}

/** Is not set for transitive bundled dependencies */
export const BEHAVIOR_BUNDLED: Behavior = 1 << 6;

export const BEHAVIOR_DEV: Behavior = 1 << 3;

export const BEHAVIOR_OPTIONAL: Behavior = 1 << 2;

export const BEHAVIOR_PEER: Behavior = 1 << 4;

export const BEHAVIOR_PROD: Behavior = 1 << 1;

export const BEHAVIOR_WORKSPACE: Behavior = 1 << 5;

export function negatableApply(self: Ref<NegatableResolverHooksLibc>, str: Bytes): void {
  if (str.length === 0) return;
  if (isText(str, "any")) {
    self.value = self.value.withHadWildcard(true);
    return;
  }
  if (isText(str, "none")) {
    self.value = self.value.withHadUnrecognizedValues(true);
    return;
  }
  const isNot = str[0] === ch("!");
  const offset = bitOf(isNot);
  const field = libcLookupName(cut(str, offset));
  if (field === null) {
    if (!isNot) self.value = self.value.withHadUnrecognizedValues(true);
    return;
  }
  // Applying a recognised token resets `hadWildcard` /
  // `hadUnrecognizedValues` to their defaults, so `["any","linux"]`
  // collapses to LINUX (wildcard cleared).
  if (isNot) {
    const added = self.value.added;
    const removed = libcFromRaw(u8Bitor(libcToRaw(self.value.removed), field));
    self.value = new NegatableResolverHooksLibc(added, removed, /* hadWildcard */ false, /* hadUnrecognizedValues */ false);
    return;
  }
  const added = libcFromRaw(u8Bitor(libcToRaw(self.value.added), field));
  const removed = self.value.removed;
  self.value = new NegatableResolverHooksLibc(added, removed, /* hadWildcard */ false, /* hadUnrecognizedValues */ false);
}

/** writes to a one line json array with a trailing comma and space, or writes a string */
export function negatableToJson<T extends number>(
  field: T,
  writer: Write,
  nameMapKvs: () => Lasting<[Bytes, u16][]>,
  hasT_: (resolverHooksArchitecture: T, other: u16) => boolean,
): true | null {
  // [] means everything, so unrecognized value
  if (architectureEq(field, architectureNONE())) return writer.writeStr('"none"');
  const kvs = nameMapKvs();
  let removed: u8 = 0;
  for (const kv of kvs) if (!hasT_(field, kv[1])) removed = (removed + 1) & 255;
  const included = kvs.length - removed;
  const printIncluded = removed > kvs.length - removed;
  const one = (printIncluded && included === 1) || (!printIncluded && removed === 1);
  if (!one) {
    if (writer.writeStr("[ ") === null) return null;
  }
  for (const kv of kvs) {
    const has = hasT_(field, kv[1]);
    if (has && printIncluded) {
      if (writer.writeFmt(`"${asUtf8(kv[0])}"`) === null) return null;
      if (one) return true;
      if (writer.writeStr(", ") === null) return null;
    } else if (!has && !printIncluded) {
      if (writer.writeFmt(`"!${asUtf8(kv[0])}"`) === null) return null;
      if (one) return true;
      if (writer.writeStr(", ") === null) return null;
    }
  }
  return writer.writeChar(ch("]"));
}

export function negatable(self: u16): Negatable<u16> {
  return new Negatable<u16>(/* added */ self, /* removed */ architectureNONE(), /* hadWildcard */ false, /* hadUnrecognizedValues */ false);
}

export function negatable_ResolverHooksLibc(self: Libc): NegatableResolverHooksLibc {
  return new NegatableResolverHooksLibc(
    /* added */ self,
    /* removed */ libcNONE(),
    /* hadWildcard */ false,
    /* hadUnrecognizedValues */ false,
  );
}

export const ARCHITECTURE_NAME_MAP_KVS: Lasting<[Bytes, u16][]> = [
  [letters("arm"), ARCHITECTURE_ARM],
  [letters("ppc"), ARCHITECTURE_PPC],
  [letters("x32"), ARCHITECTURE_X32],
  [letters("x64"), ARCHITECTURE_X64],
  [letters("ia32"), ARCHITECTURE_IA32],
  [letters("mips"), ARCHITECTURE_MIPS],
  [letters("s390"), ARCHITECTURE_S390],
  [letters("arm64"), ARCHITECTURE_ARM64],
  [letters("ppc64"), ARCHITECTURE_PPC64],
  [letters("s390x"), ARCHITECTURE_S390X],
  [letters("mipsel"), ARCHITECTURE_MIPSEL],
];

const LIBC_NAME_MAP_KVS: Lasting<[Bytes, u8][]> = [
  [letters("musl"), LIBC_MUSL],
  [letters("glibc"), LIBC_GLIBC],
];

export const OPERATING_SYSTEM_NAME_MAP_KVS: Lasting<[Bytes, u16][]> = [
  [letters("aix"), OPERATING_SYSTEM_AIX],
  [letters("linux"), OPERATING_SYSTEM_LINUX],
  [letters("sunos"), OPERATING_SYSTEM_SUNOS],
  [letters("win32"), OPERATING_SYSTEM_WIN32],
  [letters("darwin"), OPERATING_SYSTEM_DARWIN],
  [letters("android"), OPERATING_SYSTEM_ANDROID],
  [letters("freebsd"), OPERATING_SYSTEM_FREEBSD],
  [letters("openbsd"), OPERATING_SYSTEM_OPENBSD],
];

export const ARCHITECTURE_NONE: Architecture = 0;

export const LIBC_NONE: Libc = 0;

export const OPERATING_SYSTEM_NONE: OperatingSystem = 0;

export const ARCHITECTURE_ALL_VALUE: u16 =
  ARCHITECTURE_ARM |
  ARCHITECTURE_ARM64 |
  ARCHITECTURE_IA32 |
  ARCHITECTURE_MIPS |
  ARCHITECTURE_MIPSEL |
  ARCHITECTURE_PPC |
  ARCHITECTURE_PPC64 |
  ARCHITECTURE_S390 |
  ARCHITECTURE_S390X |
  ARCHITECTURE_X32 |
  ARCHITECTURE_X64;

export const ARCHITECTURE_ALL: Architecture = ARCHITECTURE_ALL_VALUE;

const LIBC_ALL_VALUE: u8 = LIBC_GLIBC | LIBC_MUSL;

const LIBC_ALL: Libc = LIBC_ALL_VALUE;

export const OPERATING_SYSTEM_ALL_VALUE: u16 =
  OPERATING_SYSTEM_AIX |
  OPERATING_SYSTEM_DARWIN |
  OPERATING_SYSTEM_FREEBSD |
  OPERATING_SYSTEM_LINUX |
  OPERATING_SYSTEM_OPENBSD |
  OPERATING_SYSTEM_SUNOS |
  OPERATING_SYSTEM_WIN32 |
  OPERATING_SYSTEM_ANDROID;

export const OPERATING_SYSTEM_ALL: OperatingSystem = OPERATING_SYSTEM_ALL_VALUE;

export function architectureLookupName(key: Bytes): u16 | null {
  return architecturenamesGet(key);
}

export function libcLookupName(key: Bytes): u8 | null {
  "use inline";
  return libcnamesGet(key);
}

export function operatingSystemLookupName(key: Bytes): u16 | null {
  return operatingsystemnamesGet(key);
}

export function architectureNameMapKvs(): Lasting<[Bytes, u16][]> {
  return ARCHITECTURE_NAME_MAP_KVS;
}

export function operatingSystemNameMapKvs(): Lasting<[Bytes, u16][]> {
  return OPERATING_SYSTEM_NAME_MAP_KVS;
}

export function architectureNegatableEnumHas(self: Architecture, other: u16): boolean {
  return architectureHas(self, other);
}

export function operatingSystemNegatableEnumHas(self: OperatingSystem, other: u16): boolean {
  return operatingSystemHas(self, other);
}

function architectureFromRaw(n: u16): Architecture {
  return n;
}

function libcFromRaw(n: u8): Libc {
  return n;
}

/** https://nodejs.org/api/os.html#osplatform */
export type OperatingSystem = u16;

export const OPERATING_SYSTEM_CURRENT: OperatingSystem = OPERATING_SYSTEM_LINUX;

export function operatingSystemIsMatch(self: OperatingSystem, target: OperatingSystem): boolean {
  return (self & target) !== 0;
}

export function operatingSystemHas(self: OperatingSystem, other: u16): boolean {
  return (self & other) !== 0;
}

export function operatingSystemNegatable(self: OperatingSystem): Negatable<OperatingSystem> {
  return negatable(self);
}

/** Unlike `os`/`cpu`, zero is "not declared": such a package installs on every libc. */
export type Libc = u8;

export const LIBC_CURRENT: Libc = LIBC_GLIBC;

/** `self` is the package's declaration, `target` the libc being installed for. */
export function libcIsMatch(self: Libc, target: Libc): boolean {
  "use inline";
  return self === 0 || (self & target) !== 0;
}

/** `self` is the target libc (`--libc`), which filters only optional dependencies. */
export function libcForDependency(self: Libc, behavior: Behavior): Libc {
  "use inline";
  if (behaviorIsOptional(behavior)) return self;
  return LIBC_ALL;
}

/** `"glibc"` / `"musl"` when the package is restricted to exactly one. */
export function libcSingleName(self: Libc): Bytes | null {
  let found: [Bytes, u8] | null = null;
  for (const item of LIBC_NAME_MAP_KVS) {
    const bit = item[1];
    if (bit === self) {
      found = item;
      break;
    }
  }
  const bytes = found !== null ? found[0] : null;
  return bytes;
}

/**
 * https://docs.npmjs.com/cli/v8/configuring-npm/package-json#cpu
 * https://nodejs.org/api/os.html#osarch
 */
export type Architecture = u16;

export const ARCHITECTURE_CURRENT: Architecture = isArm64() ? ARCHITECTURE_ARM64 : ARCHITECTURE_X64;

export function architectureIsMatch(self: Architecture, target: Architecture): boolean {
  return (self & target) !== 0;
}

export function architectureHas(self: Architecture, other: u16): boolean {
  return (self & other) !== 0;
}

export function architectureNegatable(self: Architecture): Negatable<Architecture> {
  return negatable(self);
}

export class Repository implements Value {
  constructor(
    readonly owner: SemverStringString,
    readonly repo: SemverStringString,
    readonly committish: SemverStringString,
    readonly resolved: SemverStringString,
    readonly packageName: SemverStringString,
  ) {}

  withResolved(value: SemverStringString): Repository {
    "use inline";
    return new Repository(this.owner, this.repo, this.committish, /* resolved */ value, this.packageName);
  }

  withPackageName(value: SemverStringString): Repository {
    "use inline";
    return new Repository(this.owner, this.repo, this.committish, this.resolved, /* packageName */ value);
  }

  withRepo(value: SemverStringString): Repository {
    "use inline";
    return new Repository(this.owner, /* repo */ value, this.committish, this.resolved, this.packageName);
  }

  withCommittish(value: SemverStringString): Repository {
    "use inline";
    return new Repository(this.owner, this.repo, /* committish */ value, this.resolved, this.packageName);
  }

  store(to: Bytes, at: usize): void {
    store64(to, at, load64(to, at) | this.owner[0]);
    store64(to, at + 8, load64(to, at + 8) | this.repo[0]);
    store64(to, at + 16, load64(to, at + 16) | this.committish[0]);
    store64(to, at + 24, load64(to, at + 24) | this.resolved[0]);
    store64(to, at + 32, load64(to, at + 32) | this.packageName[0]);
  }

  order(rhs: Repository, lhsBuf: Bytes, rhsBuf: Bytes): int {
    const ownerOrder = stringOrder(this.owner, rhs.owner, lhsBuf, rhsBuf);
    if (ownerOrder !== 0) return ownerOrder;
    const repoOrder = stringOrder(this.repo, rhs.repo, lhsBuf, rhsBuf);
    if (repoOrder !== 0) return repoOrder;
    const committishOrder = stringOrder(this.committish, rhs.committish, lhsBuf, rhsBuf);
    if (committishOrder !== 0) return committishOrder;
    // Unconditional so the order stays transitive; an empty `resolved` is
    // an ordinary value here, not a wildcard like in `eql`.
    return stringOrder(this.resolved, rhs.resolved, lhsBuf, rhsBuf);
  }

  /**
   * Re-interns each field
   * into `builder`. Named `clone` so existing `repo.clone(buf, builder)`
   * call sites resolve; bitwise copy goes through `Copy`/`*repo`.
   */
  clone(buf: Bytes, builder: Pinned<StringBuilder>): Repository {
    return new Repository(
      builder.append<SemverStringString, typeof OfU642>(stringSlice(this.owner, buf), OfU642),
      builder.append<SemverStringString, typeof OfU642>(stringSlice(this.repo, buf), OfU642),
      builder.append<SemverStringString, typeof OfU642>(stringSlice(this.committish, buf), OfU642),
      builder.append<SemverStringString, typeof OfU642>(stringSlice(this.resolved, buf), OfU642),
      builder.append<SemverStringString, typeof OfU642>(stringSlice(this.packageName, buf), OfU642),
    );
  }

  eql(rhs: Repository, lhsBuf: Bytes, rhsBuf: Bytes): boolean {
    if (!stringEql(this.owner, rhs.owner, lhsBuf, rhsBuf)) return false;
    if (!stringEql(this.repo, rhs.repo, lhsBuf, rhsBuf)) return false;
    if (stringIsEmpty(this.resolved) || stringIsEmpty(rhs.resolved)) return stringEql(this.committish, rhs.committish, lhsBuf, rhsBuf);
    return stringEql(this.resolved, rhs.resolved, lhsBuf, rhsBuf);
  }
}

export class VersionedURLType<SemverInt> implements Value {
  constructor(
    readonly url: SemverStringString,
    readonly version: VersionType<SemverInt>,
  ) {}

  withUrl(value: SemverStringString): VersionedURLType<SemverInt> {
    "use inline";
    return new VersionedURLType<SemverInt>(value, this.version);
  }

  store(this: VersionedURLType<u32>, to: Bytes, at: usize): void {
    store64(to, at, load64(to, at) | this.url[0]);
    this.version.store(to, at + 8);
  }

  storeU64(this: VersionedURLType<u64>, to: Bytes, at: usize): void {
    store64(to, at, load64(to, at) | this.url[0]);
    this.version.storeU64(to, at + 8);
  }

  eql(this: VersionedURLType<u64>, other: VersionedURLType<u64>): boolean {
    return this.version.eql(other.version);
  }

  order(this: VersionedURLType<u64>, other: VersionedURLType<u64>, lhsBuf: Bytes, rhsBuf: Bytes): int {
    "use inline";
    return this.version.order(other.version, lhsBuf, rhsBuf);
  }

  clone(buf: Bytes, builder: Pinned<StringBuilder>): VersionedURLType<SemverInt> {
    const version = this.version.append(buf, builder);
    const url = builder.append<SemverStringString, typeof OfU642>(stringSlice(this.url, buf), OfU642);
    return new VersionedURLType<SemverInt>(url, version);
  }

  migrate(this: VersionedURLType<u32>): VersionedURLType<u64> {
    return new VersionedURLType<u64>(this.url, this.version.migrate());
  }
}

export const enum ResolutionTag {
  Uninitialized,
  Root,
  Npm,
  Folder = 4,
  LocalTarball = 8,
  Github = 16,
  Git = 32,
  Symlink = 64,
  Workspace = 72,
  RemoteTarball = 80,
  SingleFileModule = 100,
}

/**
 * Every
 * payload is `()`, a `Semver.String` handle, a `Repository`, or a
 * `VersionedURLType` — all lower-tier `bun_semver` data, so the real union
 * lives here (not an opaque `[u64; N]`). `bunInstall::resolution` re-exports
 * this and wraps it with constructors/formatters.
 */
export class ResolutionValue<I> implements Value {
  constructor(
    public uninitialized: true,
    public npm: VersionedURLType<I>,
    public folder: SemverStringString,
    public github: Repository,
  ) {}

  copy(): ResolutionValue<I> {
    return new ResolutionValue<I>(this.uninitialized, this.npm, this.folder, this.github);
  }

  become(this: Pinned<ResolutionValue<I>>, other: ResolutionValue<I>): void {
    this.uninitialized = other.uninitialized;
    this.npm = other.npm;
    this.folder = other.folder;
    this.github = other.github;
  }

  moved(): ResolutionValue<I> {
    return new ResolutionValue<I>(this.uninitialized, this.npm, this.folder, this.github);
  }

  store(this: Pinned<ResolutionValue<u32>>, to: Bytes, at: usize): void {
    this.npm.store(to, at);
    store64(to, at, load64(to, at) | this.folder[0]);
    this.github.store(to, at);
  }

  storeU64(this: Pinned<ResolutionValue<u64>>, to: Bytes, at: usize): void {
    this.npm.storeU64(to, at);
    store64(to, at, load64(to, at) | this.folder[0]);
    this.github.store(to, at);
  }
}

/**
 * Layout is `{ tag: u8, _pad: [7]u8, value: Value }` so the on-disk lockfile
 * encoding stays byte-compatible.
 */
export class Resolution implements Value {
  constructor(
    readonly tag: ResolutionTag,
    readonly value: Inline<Pinned<ResolutionValue<u64>>>,
  ) {}
}

export const enum PreinstallState {
  Unknown,
  Done,
  Extract,
  Extracting,
  CalcPatchHash,
  CalcingPatchHash,
  ApplyPatch,
  ApplyingPatch,
}

export class Features implements Value {
  constructor(
    readonly dependencies: boolean,
    readonly devDependencies: boolean,
    readonly isMain: boolean,
    readonly isWorkspace: boolean,
    readonly isFolder: boolean,
    readonly optionalDependencies: boolean,
    readonly peerDependencies: boolean,
    readonly trustedDependencies: boolean,
    readonly workspaces: boolean,
    readonly patchedDependencies: boolean,
    readonly checkForDuplicateDependencies: boolean,
    /** The members' versions are not known to this parse, so a `workspace:` range counts as satisfied. */
    readonly uncheckedWorkspaceRanges: boolean,
  ) {}

  withDevDependencies(value: boolean): Features {
    "use inline";
    return new Features(
      this.dependencies,
      /* devDependencies */ value,
      this.isMain,
      this.isWorkspace,
      this.isFolder,
      this.optionalDependencies,
      this.peerDependencies,
      this.trustedDependencies,
      this.workspaces,
      this.patchedDependencies,
      this.checkForDuplicateDependencies,
      this.uncheckedWorkspaceRanges,
    );
  }

  withOptionalDependencies(value: boolean): Features {
    "use inline";
    return new Features(
      this.dependencies,
      this.devDependencies,
      this.isMain,
      this.isWorkspace,
      this.isFolder,
      /* optionalDependencies */ value,
      this.peerDependencies,
      this.trustedDependencies,
      this.workspaces,
      this.patchedDependencies,
      this.checkForDuplicateDependencies,
      this.uncheckedWorkspaceRanges,
    );
  }

  withPeerDependencies(value: boolean): Features {
    "use inline";
    return new Features(
      this.dependencies,
      this.devDependencies,
      this.isMain,
      this.isWorkspace,
      this.isFolder,
      this.optionalDependencies,
      /* peerDependencies */ value,
      this.trustedDependencies,
      this.workspaces,
      this.patchedDependencies,
      this.checkForDuplicateDependencies,
      this.uncheckedWorkspaceRanges,
    );
  }

  equals(features: Features): boolean {
    return (
      this.dependencies === features.dependencies &&
      this.devDependencies === features.devDependencies &&
      this.isMain === features.isMain &&
      this.isWorkspace === features.isWorkspace &&
      this.isFolder === features.isFolder &&
      this.optionalDependencies === features.optionalDependencies &&
      this.peerDependencies === features.peerDependencies &&
      this.trustedDependencies === features.trustedDependencies &&
      this.workspaces === features.workspaces &&
      this.patchedDependencies === features.patchedDependencies &&
      this.checkForDuplicateDependencies === features.checkForDuplicateDependencies &&
      this.uncheckedWorkspaceRanges === features.uncheckedWorkspaceRanges
    );
  }

  static main(): Features {
    return FEATURES_MAIN;
  }
}

const FEATURES_MAIN: Features = new Features(
  /* dependencies */ true,
  /* devDependencies */ true,
  /* isMain */ true,
  /* isWorkspace */ false,
  /* isFolder */ false,
  /* optionalDependencies */ true,
  /* peerDependencies */ true,
  /* trustedDependencies */ true,
  /* workspaces */ true,
  /* patchedDependencies */ true,
  /* checkForDuplicateDependencies */ true,
  /* uncheckedWorkspaceRanges */ false,
);

export const FEATURES_FOLDER: Features = new Features(
  /* dependencies */ true,
  /* devDependencies */ true,
  /* isMain */ false,
  /* isWorkspace */ false,
  /* isFolder */ true,
  /* optionalDependencies */ true,
  /* peerDependencies */ true,
  /* trustedDependencies */ false,
  /* workspaces */ false,
  /* patchedDependencies */ false,
  /* checkForDuplicateDependencies */ false,
  /* uncheckedWorkspaceRanges */ false,
);

export const FEATURES_WORKSPACE: Features = new Features(
  /* dependencies */ true,
  /* devDependencies */ true,
  /* isMain */ false,
  /* isWorkspace */ true,
  /* isFolder */ false,
  /* optionalDependencies */ true,
  /* peerDependencies */ true,
  /* trustedDependencies */ true,
  /* workspaces */ false,
  /* patchedDependencies */ false,
  /* checkForDuplicateDependencies */ false,
  /* uncheckedWorkspaceRanges */ false,
);

export const FEATURES_LINK: Features = new Features(
  /* dependencies */ false,
  /* devDependencies */ false,
  /* isMain */ false,
  /* isWorkspace */ false,
  /* isFolder */ false,
  /* optionalDependencies */ false,
  /* peerDependencies */ false,
  /* trustedDependencies */ false,
  /* workspaces */ false,
  /* patchedDependencies */ false,
  /* checkForDuplicateDependencies */ false,
  /* uncheckedWorkspaceRanges */ false,
);

export const FEATURES_NPM: Features = new Features(
  /* dependencies */ true,
  /* devDependencies */ false,
  /* isMain */ false,
  /* isWorkspace */ false,
  /* isFolder */ false,
  /* optionalDependencies */ true,
  /* peerDependencies */ true,
  /* trustedDependencies */ false,
  /* workspaces */ false,
  /* patchedDependencies */ false,
  /* checkForDuplicateDependencies */ false,
  /* uncheckedWorkspaceRanges */ false,
);

export class DependencyGroup implements Value {
  constructor(
    readonly prop: Bytes,
    readonly field: Bytes,
    readonly behavior: Behavior,
  ) {}

  static default(): DependencyGroup {
    return DEPENDENCY_GROUP_DEPENDENCIES;
  }

  /**
   * Reverse map a `Behavior` back to the package.json section key. Tests
   * dev → optional → peer → prod; falls through to `"dependencies"` for
   * PROD/WORKSPACE/BUNDLED/empty.
   */
  static propForBehavior(b: Behavior): Bytes {
    "use inline";
    if (behaviorIsDev(b)) return DEPENDENCY_GROUP_DEV.prop;
    if (behaviorIsOptional(b)) return DEPENDENCY_GROUP_OPTIONAL.prop;
    if (behaviorIsPeer(b)) return DEPENDENCY_GROUP_PEER.prop;
    return DEPENDENCY_GROUP_DEPENDENCIES.prop;
  }

  /** Exact-match a package.json section key back to its group. */
  static fromProp(prop: Bytes): DependencyGroup | null {
    "use inline";
    if (isText(prop, "dependencies")) return DEPENDENCY_GROUP_DEPENDENCIES;
    if (isText(prop, "devDependencies")) return DEPENDENCY_GROUP_DEV;
    if (isText(prop, "optionalDependencies")) return DEPENDENCY_GROUP_OPTIONAL;
    if (isText(prop, "peerDependencies")) return DEPENDENCY_GROUP_PEER;
    return null;
  }
}

export const DEPENDENCY_GROUP_DEPENDENCIES: DependencyGroup = new DependencyGroup(
  letters("dependencies"),
  letters("dependencies"),
  BEHAVIOR_PROD,
);

export const DEPENDENCY_GROUP_DEV: DependencyGroup = new DependencyGroup(
  letters("devDependencies"),
  letters("dev_dependencies"),
  BEHAVIOR_DEV,
);

export const DEPENDENCY_GROUP_OPTIONAL: DependencyGroup = new DependencyGroup(
  letters("optionalDependencies"),
  letters("optional_dependencies"),
  BEHAVIOR_OPTIONAL,
);

export const DEPENDENCY_GROUP_PEER: DependencyGroup = new DependencyGroup(
  letters("peerDependencies"),
  letters("peer_dependencies"),
  BEHAVIOR_PEER,
);

export const DEPENDENCY_GROUP_WORKSPACES: DependencyGroup = new DependencyGroup(
  letters("workspaces"),
  letters("workspaces"),
  BEHAVIOR_WORKSPACE,
);

/**
 * Unordered set of the four package.json dependency sections. Use the
 * named constants and build your own ordered array when iteration order
 * matters (it usually does — see module comment).
 */
export const DEPENDENCY_GROUP_FOUR: [DependencyGroup, DependencyGroup, DependencyGroup, DependencyGroup] = [
  DEPENDENCY_GROUP_DEPENDENCIES,
  DEPENDENCY_GROUP_DEV,
  DEPENDENCY_GROUP_OPTIONAL,
  DEPENDENCY_GROUP_PEER,
];

export const enum EnqueueResultKind {
  Resolution,
  NotFound,
  Failure,
}
export type EnqueueResult =
  | { readonly kind: EnqueueResultKind.Resolution; readonly packageId: u32; readonly resolution: Pinned<Resolution> }
  | { readonly kind: EnqueueResultKind.NotFound }
  | { readonly kind: EnqueueResultKind.Failure; readonly value: CoreError };

export function externalSliceDefault_ExternalString(): ExternalSlice<ExternalString> {
  return ExternalSlice.default2<ExternalString>();
}
