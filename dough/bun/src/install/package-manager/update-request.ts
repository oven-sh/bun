"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, startsWithText } from "../../../rust/bytes.ts";
import { formatted } from "../../../rust/formatting.ts";
import { addAsUtf8 } from "../../../rust/highway.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import type { EString } from "../../ast/e.ts";
import { LOC_EMPTY, type Log, type Source } from "../../ast/index.ts";
import { trim } from "../../bun-alloc/index.ts";
import { escapeControlCharsFmt_RedactedBStr, forTerminal } from "../../bun-core/fmt.ts";
import { crash } from "../../bun-core/global.ts";
import { replaceOwned } from "../../bun-core/index.ts";
import { errGeneric } from "../../bun-core/output.ts";
import { containsChar, immutableIndexOfChar, isNpmPackageName } from "../../bun-core/string/immutable.ts";
import {
  type IdentityContext,
  OfIdentityContextU64,
  identityContextCtxEql_U64,
  identityContextCtxHash_U64,
} from "../../collections/identity-context.ts";
import { HashMap } from "../../collections/zig-hash-map.ts";
import {
  type Dependency,
  type DependencyVersion,
  DependencyVersionTag,
  DependencyVersionValueKind,
  INVALID_PACKAGE_ID,
} from "../../install-types/resolver-hooks.ts";
import { dependencyDependencyExtIsTarball, dependencyParseWithOptionalTag, namelessNpmAlias } from "../dependency.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError } from "../error.ts";
import type { Lockfile } from "../lockfile.ts";
import { multiArrayListItemsName, multiArrayListItemsResolutions } from "../lockfile/package.ts";
import { Subcommand } from "../package-manager.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import { toPortableInPlace } from "../../paths/portable.ts";
import { SlicedString, builderStringHash, stringEql, stringFrom, stringInit, stringSlice } from "../../semver/index.ts";

export class UpdateRequest implements Value {
  constructor(
    public name: Bytes,
    public nameHash: u64,
    public version: DependencyVersion,
    /**
     * Backing buffer for `version.literal` (and friends) — either a leaked
     * CLI positional (truly process-lifetime) or the active lockfile's
     * `buffers.stringBytes`. Stored as a raw fat pointer because the
     * lockfile buffer's lifetime cannot be expressed as `'static` without UB
     * lifetime extension (PORTING.md §Forbidden patterns), and threading a
     * real `<'a>` through every `&mut [UpdateRequest]` in the install
     * pipeline is a larger reshape. ARENA-class field per the PORTING.md
     * type map: `[]const u8` struct-field, never freed, points into a buffer
     * owned elsewhere → `RawSlice<u8>` (centralises the outlives-holder
     * invariant; see `versionBuf()`).
     */
    public versionBuf: Bytes,
    public packageId: u32,
    public isAliased: boolean,
    public failed: boolean,
    /**
     * This must be cloned to handle when the AST store resets.
     * ARENA-owned (AST `Expr.Data` store);
     * only valid while the store that allocated it is alive.
     */
    public eString: Pinned<EString> | null,
  ) {}

  /**
   * Borrow the backing string buffer.
   *
   * SAFETY for callers: the buffer this points into (leaked CLI input, or
   * `lockfile.buffers.stringBytes` after `cleanWithLogger`) must outlive
   * the returned slice and must not be reallocated while the borrow is
   * live. Both invariants hold on every call path today — `stringBytes`
   * is finalized before assignment in `cleanWithLogger`, and the lockfile
   * is threaded alongside `updates` everywhere they are read.
   */
  getVersionBuf(this: Pinned<UpdateRequest>): Bytes {
    "use inline";
    // See fn doc. `RawSlice` encapsulates the deref under the
    // outlives-holder invariant; `Default` seeds it as `EMPTY` and every
    // assignment is `RawSlice::new(&[u8])`.
    return this.versionBuf;
  }

  matches(this: Pinned<UpdateRequest>, dependency: Pinned<Dependency>, stringBuf: Bytes): boolean {
    "use inline";
    return (
      this.nameHash ===
      (this.name.length === 0 ? builderStringHash(stringSlice(dependency.version.literal, stringBuf)) : dependency.nameHash)
    );
  }

  /**
   * `matches` only compares hashes. This also compares the bytes, for a caller that replaces the
   * dependency it finds.
   */
  matchesExactly(this: Pinned<UpdateRequest>, dependency: Pinned<Dependency>, stringBuf: Bytes): boolean {
    return (
      this.matches(dependency, stringBuf) &&
      (this.name.length === 0
        ? isSame(stringSlice(this.version.literal, this.getVersionBuf()), stringSlice(dependency.version.literal, stringBuf))
        : isSame(this.name, stringSlice(dependency.name, stringBuf)))
    );
  }

  getName(this: Pinned<UpdateRequest>): Bytes {
    "use inline";
    if (this.isAliased) return this.name;
    return stringSlice(this.version.literal, this.getVersionBuf());
  }

  /** If `this.packageId` is not `invalid_package_id`, it must be less than `lockfile.packages.len`. */
  getNameInLockfile(this: Pinned<UpdateRequest>, lockfile: Lockfile): Bytes | null {
    "use inline";
    if (this.packageId === INVALID_PACKAGE_ID) return null;
    return stringSlice(multiArrayListItemsName(lockfile.packages)[this.packageId], this.getVersionBuf());
  }

  /**
   * It is incorrect to call this function before Lockfile.cleanWithLogger() because
   * resolved_name should be populated if possible.
   *
   * `self` needs to be a pointer! If `self` is a copy and the name returned from
   * resolved_name is inlined, you will return a pointer to stack memory.
   */
  getResolvedName(this: Pinned<UpdateRequest>, lockfile: Lockfile): Bytes {
    if (this.isAliased) return this.name;
    const name = this.getNameInLockfile(lockfile);
    if (name !== null) return name;
    return stringSlice(this.version.literal, this.getVersionBuf());
  }

  static parse(
    pm: PackageManager | null,
    log: Log,
    positionals: Lasting<Bytes[]>,
    updateRequests: Pinned<Vec<Pinned<UpdateRequest>>>,
    subcommand: Subcommand,
  ): Lasting<Pinned<UpdateRequest>[]> {
    const withError = UpdateRequest.parseWithError(pm, log, positionals, updateRequests, subcommand, true);
    if (withError instanceof ThrownInstallErrorError) crash();
    return withError;
  }

  static parseWithError(
    pm: PackageManager | null,
    log: Log,
    positionals: Lasting<Bytes[]>,
    updateRequests: Pinned<Vec<Pinned<UpdateRequest>>>,
    subcommand: Subcommand,
    fatal: boolean,
  ): Lasting<Pinned<UpdateRequest>[]> | ThrownInstallErrorError {
    // first one is always either:
    // add
    // remove
    outer: for (const positional of positionals) {
      let input: Pinned<Buf> = Buf.of(trim(positional, letters(" \n\r\t")));
      if (!startsWithText(input.bytes(), "/")) input = replaceOwned(input.bytes(), letters("\\\\"), letters("/"));
      toPortableInPlace(input.bytes());
      if (subcommand === Subcommand.Link || subcommand === Subcommand.Unlink) {
        if (!startsWithText(input.bytes(), "link:")) {
          const buf = pinned(new Buf(input.length * 2 + 6));
          addAsUtf8(buf, input.bytes());
          buf.addShort(0x3a6b6e696c40n, 6);
          addAsUtf8(buf, input.bytes());
          input = buf;
        }
      }
      // CLI-lifetime allocation: `versionBuf` is later reassigned to
      // point at lockfile buffers, so the field is a raw `*const [u8]`
      // rather than `Box<[u8]>`. Park the bytes in a process-lifetime
      // static so LSan sees them as reachable instead of `Vec.leak`.
      const input2 = input.bytes();
      let dependency = input2;
      let alias: Bytes | null = null;
      if (!dependencyDependencyExtIsTarball(input2) && isNpmPackageName(input2)) {
        alias = input2;
        dependency = cut(input2, input2.length);
      } else if (input2.length > 1) {
        const at = immutableIndexOfChar(cut(input2, 1), ch("@"));
        if (at !== null) {
          const name = cut(input2, 0, at + 1);
          if (isNpmPackageName(name)) {
            alias = name;
            dependency = cut(input2, at + 2);
          }
        }
      }
      const placeholder = stringFrom(letters("@@@"));
      const dependencyVersion = dependencyParseWithOptionalTag(
        alias !== null ? stringInit(input2, alias) : placeholder,
        alias !== null ? builderStringHash(alias) : null,
        dependency,
        null,
        SlicedString.init(input2, dependency),
        log,
        pm,
      );
      if (!(dependencyVersion !== null && namelessNpmAlias(dependency) === null))
        return new ThrownInstallErrorError(unrecognisedFormat(log, positional, fatal));
      let version = dependencyVersion;
      // scp-style `user@host:path/repo`, where `user` was split off as the alias
      if (alias !== null && !containsChar(alias, ch("/")) && version.tag() === DependencyVersionTag.Git) {
        const ver = dependencyParseWithOptionalTag(placeholder, null, input2, null, SlicedString.init(input2, input2), log, pm);
        if (ver !== null) {
          const tag = ver.tag();
          const dependencyVersion = tag === DependencyVersionTag.Git || tag === DependencyVersionTag.Github ? ver : null;
          if (dependencyVersion !== null) {
            alias = null;
            version = dependencyVersion;
          }
        }
      }
      const x = version.value;
      const holds =
        x.kind === DependencyVersionValueKind.DistTag
          ? stringEql(x.value.name, placeholder, input2, input2)
          : x.kind === DependencyVersionValueKind.Npm
            ? stringEql(x.value.name, placeholder, input2, input2)
            : false;
      if (holds) return new ThrownInstallErrorError(unrecognisedFormat(log, positional, fatal));
      const request = pinned(
        new UpdateRequest(
          /* name */ NOTHING,
          /* nameHash */ 0n,
          version,
          /* versionBuf */ input2,
          INVALID_PACKAGE_ID,
          /* isAliased */ false,
          /* failed */ false,
          /* eString */ null,
        ),
      );
      if (alias !== null) {
        request.isAliased = true;
        const buffer = pinned(Buf.of(alias));
        request.name = buffer.bytes();
        request.nameHash = builderStringHash(alias);
      } else {
        request.nameHash = builderStringHash(stringSlice(request.version.literal, input2));
      }
      for (const prev of updateRequests.all()) {
        if (prev.nameHash === request.nameHash && request.name.length === prev.name.length) continue outer;
      }
      updateRequests.push(request);
    }
    return updateRequests.all();
  }
}

function unrecognisedFormat(log: Log, positional: Bytes, fatal: boolean): InstallErrorError {
  "use cold";
  const positional2 = forTerminal(positional);
  if (fatal) {
    errGeneric("unrecognised dependency format: {}", [formatted(f => escapeControlCharsFmt_RedactedBStr(positional2, f))]);
  } else {
    log.addErrorFmt<Pinned<Source> | null>(
      null,
      LOC_EMPTY,
      `unrecognised dependency format: ${formatted(f => escapeControlCharsFmt_RedactedBStr(positional2, f))}`,
    );
  }
  return { kind: ErrorKind.UnrecognizedDependencyFormat };
}

export function setUpdateRequests(self: PackageManager, updates: Pinned<Vec<Pinned<UpdateRequest>>>): void {
  const index = pinned(HashMap.default2<u64, u32, IdentityContext<u64>, typeof OfIdentityContextU64>(OfIdentityContextU64));
  const all = updates.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const r = all[i];
    index.insert_2(r.nameHash, i >>> 0, identityContextCtxEql_U64);
  }
  self.updateRequestIndex.become(index);
  self.updateRequests = updates.all();
}

export function indexOfUpdateRequest(self: PackageManager, nameHash: u64, name: Bytes): usize | null {
  const first = self.updateRequestIndex.get(nameHash, identityContextCtxHash_U64, identityContextCtxEql_U64);
  if (first === null) return null;
  const r = self.updateRequests[first];
  if (r.name.length === 0 || isSame(r.name, name)) return first;
  const all = self.updateRequests;
  const from = first + 1;
  const x = positionFrom(from, all.length, i => {
    const r = all[i];
    return r.nameHash === nameHash && (r.name.length === 0 || isSame(r.name, name));
  });
  return x !== null ? first + 1 + x : null;
}

/** For callers that only have the name; lockfile-driven callers pass the hash they already hold. */
export function indexOfUpdateRequestNamed(self: PackageManager, name: Bytes): usize | null {
  return indexOfUpdateRequest(self, builderStringHash(name), name);
}

export function isUpdateRequest(self: PackageManager, nameHash: u64, name: Bytes): boolean {
  return indexOfUpdateRequest(self, nameHash, name) !== null;
}

/** Named on the command line, or a direct dependency of the global package.json just installed. */
export function linksBinsGlobally(self: PackageManager, packageId: u32, installed: boolean): boolean {
  if (!self.options.global) return false;
  if (self.updateRequests.some(x => x.packageId === packageId)) return true;
  if (!installed) return false;
  const resolutions = multiArrayListItemsResolutions(self.lockfile.packages);
  return resolutions.length > 0 && resolutions[0].get<u32>(self.lockfile.buffers.resolutions.all()).includes(packageId);
}
