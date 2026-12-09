"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, cut, endsWithText, startsWithText } from "../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, int, letters, u64 } from "dough";
import { PathFormatOptions, PathSep, fmtPathU8 } from "../bun-core/fmt.ts";
import { zeroedUnchecked } from "../bun-core/index.ts";
import { immutableLastIndexOfChar, indexOfAny, indexOfCharUsize, withoutPrefixIfPossibleComptime } from "../bun-core/string/immutable.ts";
import { OfBridgeVecU8AsWrite_2, WriteWriteFmt, vecWriteAll, writeFmt_IoWriterCellU8s } from "../bun-core/util.ts";
import { OfU642 } from "../common/manuals.ts";
import {
  type DependencyVersion,
  DependencyVersionTag,
  DependencyVersionValueKind,
  Repository,
  ResolutionValue,
  VersionedURLType,
  loadResolutionValue,
  loadResolutionValueU64,
} from "../install-types/resolver-hooks.ts";
import { dependencyVersionTagInfer, isRemoteTarball } from "./dependency.ts";
import type { StringBuilder } from "./lockfile.ts";
import {
  isSafeResolvedTag,
  repositoryFmt,
  repositoryFmtStorePath,
  repositoryFormatAs,
  repositoryParseAppendGit,
  repositoryParseAppendGithub,
} from "./repository.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import type { Writer } from "../model/core/util/io.ts";
import { fromPortable, fromPortableRooted } from "../paths/portable.ts";
import {
  ExternalString,
  type SemverStringBuf,
  type SemverStringString,
  fmtStorePath,
  stringEql,
  stringFmtStorePath,
  stringOrder,
  stringSlice,
  stringSliced,
} from "../semver/index.ts";
import { Tag as SemverVersionTag, VersionType, versionTypeParse } from "../semver/version.ts";
import { hash } from "../wyhash/index.ts";

const TAG_TABLE: Inline<Bytes, 11> = new Uint8Array([0, 1, 2, 4, 8, 16, 32, 64, 72, 80, 100]);

export function loadResolutionType(from: Bytes, at: usize): ResolutionType<u32> {
  return new ResolutionType<u32>(from[at], loadResolutionValue(from, at + 8));
}

export function loadResolutionTypeU64(from: Bytes, at: usize): ResolutionType<u64> {
  return new ResolutionType<u64>(from[at], loadResolutionValueU64(from, at + 8));
}

export class ResolutionType<SemverInt> implements Value {
  constructor(
    public tag: Tag,
    readonly value: Inline<Pinned<ResolutionValue<SemverInt>>>,
  ) {}

  moved(): ResolutionType<SemverInt> {
    return new ResolutionType<SemverInt>(this.tag, this.value.copy());
  }

  become(this: Pinned<ResolutionType<SemverInt>>, other: ResolutionType<SemverInt>): void {
    this.tag = other.tag;
    this.value.become(other.value);
  }

  copy(): ResolutionType<SemverInt> {
    return new ResolutionType<SemverInt>(this.tag, this.value.copy());
  }

  store(this: Pinned<ResolutionType<u32>>, to: Bytes, at: usize): void {
    to[at] |= this.tag;
    this.value.store(to, at + 8);
  }

  storeU64(this: Pinned<ResolutionType<u64>>, to: Bytes, at: usize): void {
    to[at] |= this.tag;
    this.value.storeU64(to, at + 8);
  }

  /**
   * True when this resolution can satisfy `depVersion`: npm ranges by
   * semver, git/github by exact repo equality. Any other kind pairing
   * (workspace, folder, tarball, dist-tag, …) never satisfies. This is
   * the comparison the resolver's deferred-peer phase uses to bind peer
   * edges against already-resolved packages.
   */
  satisfiesDependencyVersion(
    this: Pinned<ResolutionType<u64>>,
    depVersion: DependencyVersion,
    depVersionBuf: Bytes,
    resolutionBuf: Bytes,
  ): boolean {
    if (this.tag === TAG_Npm) {
      const x = depVersion.value;
      if (x.kind === DependencyVersionValueKind.Npm) {
        const npm = x.value;
        return npm.version.satisfies(this.npm().version, depVersionBuf, resolutionBuf);
      }
    }
    if (this.tag === TAG_Git) {
      const x = depVersion.value;
      if (x.kind === DependencyVersionValueKind.Git) {
        const git = x.value;
        return this.git().eql(git, resolutionBuf, depVersionBuf);
      }
    }
    if (this.tag === TAG_Github) {
      const x = depVersion.value;
      if (x.kind === DependencyVersionValueKind.Github) {
        const github = x.value;
        return this.github().eql(github, resolutionBuf, depVersionBuf);
      }
    }
    return false;
  }

  /**
   * Returns which of a dependency's two names the entries of `trustedDependencies` are matched
   * against.
   */
  trustedName<T>(this: Pinned<ResolutionType<SemverInt>>, byAlias: T, byPkgName: T): T {
    "use inline";
    if (this.tag === TAG_Npm) return byPkgName;
    return byAlias;
  }

  static default(): ResolutionType<u64> {
    return new ResolutionType<u64>(
      TAG_Uninitialized,
      new ResolutionValue<u64>(
        /* uninitialized */ true,
        /* npm */ new VersionedURLType<u64>(
          [0n],
          new VersionType<u64>(
            /* major */ 0n,
            /* minor */ 0n,
            /* patch */ 0n,
            new SemverVersionTag(new ExternalString([0n], 0n), new ExternalString([0n], 0n)),
          ),
        ),
        /* folder */ [0n],
        /* github */ new Repository(/* owner */ [0n], /* repo */ [0n], /* committish */ [0n], /* resolved */ [0n], /* packageName */ [0n]),
      ),
    );
  }

  /** Construct from a tagged value, e.g. `Resolution.init(TaggedValue.Npm(...))`. */
  static init(value: TaggedValue): ResolutionType<u64> {
    "use inline";
    return new ResolutionType<u64>(taggedValueTag(value), valueInit(value));
  }

  /** Convenience constructor for a root resolution. */
  static initRoot(): ResolutionType<u64> {
    return ResolutionType.init({ kind: TaggedValueKind.Root });
  }

  /** Convenience constructor for a symlink resolution. */
  static initSymlink(s: SemverStringString): ResolutionType<u64> {
    return ResolutionType.init({ kind: TaggedValueKind.Symlink, value: s });
  }

  /** `git` or `github` payload — they share the `Repository` shape. */
  repository(this: Pinned<ResolutionType<SemverInt>>): Repository {
    return this.value.github;
  }

  /** `localTarball` is as package.json spells it. */
  localTarballPath(this: Pinned<ResolutionType<SemverInt>>, buf: Bytes): Cow<Bytes, Pinned<Buf>> {
    return fromPortableRooted(stringSlice(this.localTarball(), buf));
  }

  canEnqueueInstallTask(this: Pinned<ResolutionType<SemverInt>>): boolean {
    return tagCanEnqueueInstallTask(this.tag);
  }

  static fromTextLockfile(resStr: Bytes, stringBuf: Pinned<SemverStringBuf>): ResolutionType<u64> {
    if (startsWithText(resStr, "root:")) return ResolutionType.init({ kind: TaggedValueKind.Root });
    const link = withoutPrefixIfPossibleComptime(resStr, letters("link:"));
    if (link !== null) {
      const stringBufLink = stringBuf.append(link);
      return ResolutionType.init({ kind: TaggedValueKind.Symlink, value: stringBufLink });
    }
    const workspace = withoutPrefixIfPossibleComptime(resStr, letters("workspace:"));
    if (workspace !== null) {
      const stringBufWorkspace = stringBuf.append(workspace);
      return ResolutionType.init({ kind: TaggedValueKind.Workspace, value: stringBufWorkspace });
    }
    const folder = withoutPrefixIfPossibleComptime(resStr, letters("file:"));
    if (folder !== null) {
      const stringBufFolder = stringBuf.append(folder);
      return ResolutionType.init({ kind: TaggedValueKind.Folder, value: stringBufFolder });
    }
    switch (dependencyVersionTagInfer(resStr)) {
      case DependencyVersionTag.Git:
        return ResolutionType.init({ kind: TaggedValueKind.Git, value: repositoryParseAppendGit(resStr, stringBuf) });
      case DependencyVersionTag.Github:
        return ResolutionType.init({ kind: TaggedValueKind.Github, value: repositoryParseAppendGithub(resStr, stringBuf) });
      case DependencyVersionTag.Tarball:
        if (isRemoteTarball(resStr)) return ResolutionType.init({ kind: TaggedValueKind.RemoteTarball, value: stringBuf.append(resStr) });
        return ResolutionType.init({ kind: TaggedValueKind.LocalTarball, value: stringBuf.append(resStr) });
      case DependencyVersionTag.Npm: {
        const versionLiteral = stringBuf.append(resStr);
        const parsed = pinned(versionTypeParse(stringSliced(versionLiteral, stringBuf.bytes.bytes())));
        if (!parsed.valid) throw new ThrownFromTextLockfileError(FromTextLockfileError.UnexpectedResolution);
        if (parsed.version.major === null || parsed.version.minor === null || parsed.version.patch === null)
          throw new ThrownFromTextLockfileError(FromTextLockfileError.UnexpectedResolution);
        // will fill this later
        return new ResolutionType<u64>(
          TAG_Npm,
          new ResolutionValue<u64>(
            /* uninitialized */ true,
            /* npm */ new VersionedURLType<u64>([0n], parsed.version.min()),
            /* folder */ [0n],
            /* github */ new Repository(
              /* owner */ [0n],
              /* repo */ [0n],
              /* committish */ [0n],
              /* resolved */ [0n],
              /* packageName */ [0n],
            ),
          ),
        );
      }
      case DependencyVersionTag.Workspace:
        // covered above
        // even though it's a dependency type, it's not
        // possible for 'catalog:' to be written to the
        // lockfile for any resolution because the install
        // will fail it it's not successfully replaced by
        // a version
        // should not happen
        throw new ThrownFromTextLockfileError(FromTextLockfileError.UnexpectedResolution);
      case DependencyVersionTag.Symlink:
      case DependencyVersionTag.Folder:
      case DependencyVersionTag.Catalog:
      case DependencyVersionTag.DistTag:
        throw new ThrownFromTextLockfileError(FromTextLockfileError.UnexpectedResolution);
      default:
        throw new ThrownFromTextLockfileError(FromTextLockfileError.UnexpectedResolution);
    }
  }

  static fromPnpmLockfile(resStr: Bytes, stringBuf: Pinned<SemverStringBuf>): ResolutionType<u64> {
    const userRepoTarCommittish = withoutPrefixIfPossibleComptime(resStr, letters("https://codeload.github.com/"));
    if (userRepoTarCommittish !== null) {
      const userEnd = indexOfCharUsize(userRepoTarCommittish, ch("/"));
      if (userEnd === null) throw new ThrownResolutionFromPnpmLockfileError(FromPnpmLockfileError.InvalidPnpmLockfile);
      const user = cut(userRepoTarCommittish, 0, userEnd);
      const repoTarCommittish = cut(userRepoTarCommittish, userEnd + 1);
      const repoEnd = indexOfCharUsize(repoTarCommittish, ch("/"));
      if (repoEnd === null) throw new ThrownResolutionFromPnpmLockfileError(FromPnpmLockfileError.InvalidPnpmLockfile);
      const repo = cut(repoTarCommittish, 0, repoEnd);
      const tarCommittish = cut(repoTarCommittish, repoEnd + 1);
      const tarEnd = indexOfCharUsize(tarCommittish, ch("/"));
      if (tarEnd === null) throw new ThrownResolutionFromPnpmLockfileError(FromPnpmLockfileError.InvalidPnpmLockfile);
      const committish = cut(tarCommittish, tarEnd + 1);
      if (!isSafeResolvedTag(committish)) throw new ThrownResolutionFromPnpmLockfileError(FromPnpmLockfileError.InvalidPnpmLockfile);
      const stringBufCommittish = stringBuf.append(committish);
      // `resolved` names the cache folder. As in the package-lock.json migration, it is
      // the full commit hash.
      const owner = stringBuf.append(user);
      const stringBufRepo = stringBuf.append(repo);
      // set afterwards
      return ResolutionType.init({
        kind: TaggedValueKind.Github,
        value: new Repository(owner, stringBufRepo, stringBufCommittish, /* resolved */ stringBufCommittish, /* packageName */ [0n]),
      });
    }
    const path = withoutPrefixIfPossibleComptime(resStr, letters("file:"));
    if (path !== null) {
      if (endsWithText(resStr, ".tgz")) return ResolutionType.init({ kind: TaggedValueKind.LocalTarball, value: stringBuf.append(path) });
      return ResolutionType.init({ kind: TaggedValueKind.Folder, value: stringBuf.append(cowDeref_U8s(fromPortable(path))) });
    }
    switch (dependencyVersionTagInfer(resStr)) {
      case DependencyVersionTag.Git:
        return ResolutionType.init({ kind: TaggedValueKind.Git, value: repositoryParseAppendGit(resStr, stringBuf) });
      case DependencyVersionTag.Github:
        return ResolutionType.init({ kind: TaggedValueKind.Github, value: repositoryParseAppendGithub(resStr, stringBuf) });
      case DependencyVersionTag.Tarball:
        if (isRemoteTarball(resStr)) return ResolutionType.init({ kind: TaggedValueKind.RemoteTarball, value: stringBuf.append(resStr) });
        return ResolutionType.init({ kind: TaggedValueKind.LocalTarball, value: stringBuf.append(resStr) });
      case DependencyVersionTag.Npm: {
        const versionLiteral = stringBuf.append(resStr);
        // This fn returns `Resolution` (= `ResolutionType<u64>`),
        // not `Self`, so parse at `u64` regardless of the impl's SemverInt.
        const parsed = pinned(versionTypeParse(stringSliced(versionLiteral, stringBuf.bytes.bytes())));
        if (!parsed.valid) throw new ThrownResolutionFromPnpmLockfileError(FromPnpmLockfileError.InvalidPnpmLockfile);
        if (parsed.version.major === null || parsed.version.minor === null || parsed.version.patch === null)
          throw new ThrownResolutionFromPnpmLockfileError(FromPnpmLockfileError.InvalidPnpmLockfile);
        return ResolutionType.init({ kind: TaggedValueKind.Npm, value: new VersionedURLType<u64>([0n], parsed.version.min()) });
      }
      case DependencyVersionTag.Workspace:
      case DependencyVersionTag.Symlink:
      case DependencyVersionTag.Folder:
      case DependencyVersionTag.Catalog:
      case DependencyVersionTag.DistTag:
        throw new ThrownResolutionFromPnpmLockfileError(FromPnpmLockfileError.InvalidPnpmLockfile);
      default:
        throw new ThrownResolutionFromPnpmLockfileError(FromPnpmLockfileError.InvalidPnpmLockfile);
    }
  }

  order(this: Pinned<ResolutionType<u64>>, rhs: Pinned<ResolutionType<u64>>, lhsBuf: Bytes, rhsBuf: Bytes): int {
    if (this.tag !== rhs.tag) return orderOf(this.tag, rhs.tag);
    if (this.tag === TAG_Npm) return this.npm().order(rhs.npm(), lhsBuf, rhsBuf);
    if (this.tag === TAG_LocalTarball) return stringOrder(this.localTarball(), rhs.localTarball(), lhsBuf, rhsBuf);
    if (this.tag === TAG_Folder) return stringOrder(this.folder(), rhs.folder(), lhsBuf, rhsBuf);
    if (this.tag === TAG_RemoteTarball) return stringOrder(this.remoteTarball(), rhs.remoteTarball(), lhsBuf, rhsBuf);
    if (this.tag === TAG_Workspace) return stringOrder(this.workspace(), rhs.workspace(), lhsBuf, rhsBuf);
    if (this.tag === TAG_Symlink) return stringOrder(this.symlink(), rhs.symlink(), lhsBuf, rhsBuf);
    if (this.tag === TAG_SingleFileModule) return stringOrder(this.singleFileModule(), rhs.singleFileModule(), lhsBuf, rhsBuf);
    if (this.tag === TAG_Git) return this.git().order(rhs.git(), lhsBuf, rhsBuf);
    if (this.tag === TAG_Github) return this.github().order(rhs.github(), lhsBuf, rhsBuf);
    return 0;
  }

  /**
   * Named `cloneInto` (not `clone`) to avoid shadowing `Clone.clone` now
   * that `ResolutionType: Clone + Copy`.
   */
  cloneInto(this: Pinned<ResolutionType<u64>>, buf: Bytes, builder: Pinned<StringBuilder>): ResolutionType<u64> {
    let value: Pinned<ResolutionValue<u64>>;
    if (this.tag === TAG_Npm) {
      value = valueInit({ kind: TaggedValueKind.Npm, value: this.npm().clone(buf, builder) });
    } else if (this.tag === TAG_LocalTarball) {
      value = valueInit({
        kind: TaggedValueKind.LocalTarball,
        value: builder.append<SemverStringString, typeof OfU642>(stringSlice(this.localTarball(), buf), OfU642),
      });
    } else if (this.tag === TAG_Folder) {
      value = valueInit({
        kind: TaggedValueKind.Folder,
        value: builder.append<SemverStringString, typeof OfU642>(stringSlice(this.folder(), buf), OfU642),
      });
    } else if (this.tag === TAG_RemoteTarball) {
      value = valueInit({
        kind: TaggedValueKind.RemoteTarball,
        value: builder.append<SemverStringString, typeof OfU642>(stringSlice(this.remoteTarball(), buf), OfU642),
      });
    } else if (this.tag === TAG_Workspace) {
      value = valueInit({
        kind: TaggedValueKind.Workspace,
        value: builder.append<SemverStringString, typeof OfU642>(stringSlice(this.workspace(), buf), OfU642),
      });
    } else if (this.tag === TAG_Symlink) {
      value = valueInit({
        kind: TaggedValueKind.Symlink,
        value: builder.append<SemverStringString, typeof OfU642>(stringSlice(this.symlink(), buf), OfU642),
      });
    } else if (this.tag === TAG_SingleFileModule) {
      value = valueInit({
        kind: TaggedValueKind.SingleFileModule,
        value: builder.append<SemverStringString, typeof OfU642>(stringSlice(this.singleFileModule(), buf), OfU642),
      });
    } else if (this.tag === TAG_Git) {
      value = valueInit({ kind: TaggedValueKind.Git, value: this.git().clone(buf, builder) });
    } else if (this.tag === TAG_Github) {
      value = valueInit({ kind: TaggedValueKind.Github, value: this.github().clone(buf, builder) });
    } else if (this.tag === TAG_Root) {
      value = valueInit({ kind: TaggedValueKind.Root });
    } else if (this.tag === TAG_Uninitialized) {
      value = valueInit({ kind: TaggedValueKind.Uninitialized });
    } else {
      unreachable();
    }
    return new ResolutionType<u64>(this.tag, value.copy());
  }

  getCopy(this: Pinned<ResolutionType<u64>>): ResolutionType<u64> {
    if (this.tag === TAG_Npm) return ResolutionType.init({ kind: TaggedValueKind.Npm, value: this.npm() });
    if (this.tag === TAG_LocalTarball) return ResolutionType.init({ kind: TaggedValueKind.LocalTarball, value: this.localTarball() });
    if (this.tag === TAG_Folder) return ResolutionType.init({ kind: TaggedValueKind.Folder, value: this.folder() });
    if (this.tag === TAG_RemoteTarball) return ResolutionType.init({ kind: TaggedValueKind.RemoteTarball, value: this.remoteTarball() });
    if (this.tag === TAG_Workspace) return ResolutionType.init({ kind: TaggedValueKind.Workspace, value: this.workspace() });
    if (this.tag === TAG_Symlink) return ResolutionType.init({ kind: TaggedValueKind.Symlink, value: this.symlink() });
    if (this.tag === TAG_SingleFileModule) {
      return ResolutionType.init({ kind: TaggedValueKind.SingleFileModule, value: this.singleFileModule() });
    }
    if (this.tag === TAG_Git) return ResolutionType.init({ kind: TaggedValueKind.Git, value: this.git() });
    if (this.tag === TAG_Github) return ResolutionType.init({ kind: TaggedValueKind.Github, value: this.github() });
    if (this.tag === TAG_Root) return ResolutionType.init({ kind: TaggedValueKind.Root });
    if (this.tag === TAG_Uninitialized) return ResolutionType.init({ kind: TaggedValueKind.Uninitialized });
    unreachable();
  }

  fmt(this: Pinned<ResolutionType<u64>>, stringBytes: Bytes, pathSep: PathSep): ResolutionFormatterU64 {
    return new ResolutionFormatterU64(this, stringBytes, pathSep);
  }

  fmtStorePath(this: Pinned<ResolutionType<u64>>, stringBuf: Bytes): StorePathFormatter {
    return new StorePathFormatter(this, stringBuf);
  }

  fmtUrl(this: Pinned<ResolutionType<u64>>, stringBytes: Bytes): URLFormatter {
    return new URLFormatter(this, stringBytes);
  }

  eql(this: Pinned<ResolutionType<u64>>, rhs: Pinned<ResolutionType<u64>>, lhsStringBuf: Bytes, rhsStringBuf: Bytes): boolean {
    if (this.tag !== rhs.tag) return false;
    if (this.tag === TAG_Root) return true;
    if (this.tag === TAG_Npm) return this.npm().eql(rhs.npm());
    if (this.tag === TAG_LocalTarball) return stringEql(this.localTarball(), rhs.localTarball(), lhsStringBuf, rhsStringBuf);
    if (this.tag === TAG_Folder) return stringEql(this.folder(), rhs.folder(), lhsStringBuf, rhsStringBuf);
    if (this.tag === TAG_RemoteTarball) return stringEql(this.remoteTarball(), rhs.remoteTarball(), lhsStringBuf, rhsStringBuf);
    if (this.tag === TAG_Workspace) return stringEql(this.workspace(), rhs.workspace(), lhsStringBuf, rhsStringBuf);
    if (this.tag === TAG_Symlink) return stringEql(this.symlink(), rhs.symlink(), lhsStringBuf, rhsStringBuf);
    if (this.tag === TAG_SingleFileModule) return stringEql(this.singleFileModule(), rhs.singleFileModule(), lhsStringBuf, rhsStringBuf);
    if (this.tag === TAG_Git) return this.git().eql(rhs.git(), lhsStringBuf, rhsStringBuf);
    if (this.tag === TAG_Github) return this.github().eql(rhs.github(), lhsStringBuf, rhsStringBuf);
    unreachable();
  }

  folder(this: Pinned<ResolutionType<SemverInt>>): SemverStringString {
    return this.value.folder;
  }

  git(this: Pinned<ResolutionType<SemverInt>>): Repository {
    return this.value.github;
  }

  github(this: Pinned<ResolutionType<SemverInt>>): Repository {
    return this.value.github;
  }

  localTarball(this: Pinned<ResolutionType<SemverInt>>): SemverStringString {
    return this.value.folder;
  }

  npm(this: Pinned<ResolutionType<SemverInt>>): VersionedURLType<SemverInt> {
    return this.value.npm;
  }

  remoteTarball(this: Pinned<ResolutionType<SemverInt>>): SemverStringString {
    return this.value.folder;
  }

  singleFileModule(this: Pinned<ResolutionType<SemverInt>>): SemverStringString {
    return this.value.folder;
  }

  symlink(this: Pinned<ResolutionType<SemverInt>>): SemverStringString {
    return this.value.folder;
  }

  workspace(this: Pinned<ResolutionType<SemverInt>>): SemverStringString {
    return this.value.folder;
  }
}

/** Data → discriminant projection. */
function taggedValueTag(self: TaggedValue): Tag {
  return TAG_TABLE[self.kind];
}

/**
 * Rust-side equivalent of `bun.meta.Tagged(Value, Tag)` — a tagged view of `Value`
 * used by `ResolutionType.init` / `valueInit` to construct a zero-padded union.
 */
export const enum TaggedValueKind {
  Uninitialized,
  Root,
  Npm,
  Folder,
  LocalTarball,
  Github,
  Git,
  Symlink,
  Workspace,
  RemoteTarball,
  SingleFileModule,
}
export type TaggedValue =
  | { readonly kind: TaggedValueKind.Uninitialized }
  | { readonly kind: TaggedValueKind.Root }
  | { readonly kind: TaggedValueKind.Npm; readonly value: VersionedURLType<u64> }
  | { readonly kind: TaggedValueKind.Folder; readonly value: SemverStringString }
  | { readonly kind: TaggedValueKind.LocalTarball; readonly value: SemverStringString }
  | { readonly kind: TaggedValueKind.Github; readonly value: Repository }
  | { readonly kind: TaggedValueKind.Git; readonly value: Repository }
  | { readonly kind: TaggedValueKind.Symlink; readonly value: SemverStringString }
  | { readonly kind: TaggedValueKind.Workspace; readonly value: SemverStringString }
  | { readonly kind: TaggedValueKind.RemoteTarball; readonly value: SemverStringString }
  | { readonly kind: TaggedValueKind.SingleFileModule; readonly value: SemverStringString };

class StorePathFormatter implements Value {
  constructor(
    readonly res: Pinned<ResolutionType<u64>>,
    readonly stringBuf: Bytes,
  ) {}

  fmt(writer: Formatter): true | null {
    const { stringBuf, res } = this;
    if (res.tag === TAG_Root) {
      writer.add("root");
      return true;
    }
    if (res.tag === TAG_Npm) {
      writer.add(formatted(f => res.npm().version.fmt(stringBuf).fmt(f)));
      return true;
    }
    if (res.tag === TAG_LocalTarball) {
      writer.add(displayed(stringFmtStorePath(res.localTarball(), stringBuf)));
      return true;
    }
    if (res.tag === TAG_RemoteTarball) {
      writer.add(displayed(fmtStoreUrl(stringSlice(res.remoteTarball(), stringBuf))));
      return true;
    }
    if (res.tag === TAG_Folder) {
      writer.add(displayed(stringFmtStorePath(res.folder(), stringBuf)));
      return true;
    }
    if (res.tag === TAG_Git) {
      writer.add(displayed(repositoryFmtStorePath(res.git(), "git+", stringBuf)));
      return true;
    }
    if (res.tag === TAG_Github) {
      writer.add(displayed(repositoryFmtStorePath(res.github(), "github+", stringBuf)));
      return true;
    }
    if (res.tag === TAG_Workspace) {
      writer.add(displayed(stringFmtStorePath(res.workspace(), stringBuf)));
      return true;
    }
    if (res.tag === TAG_Symlink) {
      writer.add(displayed(stringFmtStorePath(res.symlink(), stringBuf)));
      return true;
    }
    if (res.tag === TAG_SingleFileModule) {
      writer.add(displayed(stringFmtStorePath(res.singleFileModule(), stringBuf)));
      return true;
    }
    return true;
  }
}

/**
 * Store path of a tarball or repository URL. The store path becomes a
 * directory name (realpaths, stack traces, `bun pm` output), so the userinfo
 * and the query string, which is where credentials go, are left out of it;
 * when either was present, the hash of the complete URL takes their place so
 * that URLs differing only in those parts still get separate entries:
 * `https://user:token@host/pkg.tgz?token=x` becomes
 * `https+++host+pkg.tgz+<16 hex>`. A URL without either part is spelled out
 * unchanged.
 */
class StoreURLFormatter implements Value {
  constructor(readonly url: Bytes) {}

  fmt(writer: Formatter): true | null {
    const url = this.url;
    const [authorityStart, hostStart, queryStart]: [usize, usize, usize] = urlCredentialOffsets(url);
    writer.add(`${displayed(fmtStorePath(cut(url, 0, authorityStart)))}${displayed(fmtStorePath(cut(url, hostStart, queryStart)))}`);
    if (hostStart !== authorityStart || queryStart !== url.length) {
      const how = Formatter.with(1761607712, 16, null);
      writer.add(`+${how.number(hash(url).toString(16), "0x")}`);
    }
    return true;
  }
}

export function fmtStoreUrl(url: Bytes): StoreURLFormatter {
  return new StoreURLFormatter(url);
}

/**
 * Returns `(authorityStart, hostStart, queryStart)`. The userinfo is
 * `authorityStart..hostStart`.
 */
function urlCredentialOffsets(url: Bytes): [usize, usize, usize] {
  // RFC 3986: the authority ends at the first `/`, `?` or `#`, and the userinfo ends at the
  // authority's last `@`.
  const colon = indexOfCharUsize(url, ch(":"));
  const authorityStart = colon !== null && startsWithText(cut(url, colon + 1), "//") ? colon + 3 : 0;
  const index = indexOfAny(cut(url, authorityStart), letters("/?#"));
  const authorityEnd = index !== null ? authorityStart + index : url.length;
  const lastIndex = immutableLastIndexOfChar(cut(url, authorityStart, authorityEnd), ch("@"));
  const hostStart = lastIndex !== null ? authorityStart + lastIndex + 1 : authorityStart;
  const indexOfCharUsize2 = indexOfCharUsize(cut(url, hostStart), ch("?"));
  const queryStart = indexOfCharUsize2 !== null ? hostStart + indexOfCharUsize2 : url.length;
  return [authorityStart, hostStart, queryStart];
}

/** Appends a `scheme://` URL without its userinfo and query string. The `#fragment` is kept. */
export function appendWithoutUrlCredentials(out: Pinned<Buf>, specifier: Bytes): void {
  const [authorityStart, hostStart, queryStart]: [usize, usize, usize] = urlCredentialOffsets(specifier);
  if (authorityStart === 0) {
    out.add(specifier);
    return;
  }
  out.add(cut(specifier, 0, authorityStart));
  out.add(cut(specifier, hostStart, queryStart));
  const query = cut(specifier, queryStart);
  const fragment = indexOfCharUsize(query, ch("#"));
  if (fragment !== null) out.add(cut(query, fragment));
}

/** Keeps the query string, because a registry may sign its tarball URLs. */
export function appendWithoutUrlUserinfo(out: Pinned<Buf>, url: Bytes): void {
  "use inline";
  const [authorityStart, hostStart]: [usize, usize, usize] = urlCredentialOffsets(url);
  out.add(cut(url, 0, authorityStart));
  out.add(cut(url, authorityStart === 0 ? 0 : hostStart));
}

export class URLFormatter implements Value {
  constructor(
    readonly resolution: Pinned<ResolutionType<u64>>,
    readonly buf: Bytes,
  ) {}

  /**
   * Prefer this over the `Display` impl whenever the output is persisted to
   * disk (yarn.lock, lockfile JSON): `core::fmt::Display` routes through
   * `&str` and the `BStr` adapter is *lossy* on non-UTF-8 bytes (a Linux
   * folder/tarball path under a Latin-1 directory would emit U+FFFD instead
   * of the original byte). `writeTo` pushes the lockfile string-buffer
   * bytes through unchanged.
   */
  writeTo(writer: Pinned<Buf>): void {
    const { buf, resolution: res } = this;
    if (res.tag === TAG_Npm) {
      vecWriteAll(writer, stringSlice(res.npm().url, buf));
      return;
    }
    if (res.tag === TAG_LocalTarball) {
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        writer,
        displayed(fmtPathU8(cowDeref_U8s(res.localTarballPath(buf)), new PathFormatOptions(PathSep.Posix, false))),
        OfBridgeVecU8AsWrite_2,
      );
      return;
    }
    if (res.tag === TAG_Folder) {
      vecWriteAll(writer, stringSlice(res.folder(), buf));
      return;
    }
    if (res.tag === TAG_RemoteTarball) {
      vecWriteAll(writer, stringSlice(res.remoteTarball(), buf));
      return;
    }
    if (res.tag === TAG_Git) {
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        writer,
        displayed(repositoryFmt(res.git(), "git+", buf)),
        OfBridgeVecU8AsWrite_2,
      );
      return;
    }
    if (res.tag === TAG_Github) {
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        writer,
        displayed(repositoryFmt(res.github(), "github:", buf)),
        OfBridgeVecU8AsWrite_2,
      );
      return;
    }
    if (res.tag === TAG_Workspace) {
      // `Repository.formatAs` still goes through `fmt::Write`
      // (and uses `BStr` internally); git/github URLs are ASCII in
      // practice so byte-exactness is preserved. A follow-up shard owns
      // `repository.rs` if that ever needs a byte-level path too.
      vecWriteAll(writer, letters("workspace:"));
      vecWriteAll(writer, stringSlice(res.workspace(), buf));
      return;
    }
    if (res.tag === TAG_Symlink) {
      vecWriteAll(writer, letters("link:"));
      vecWriteAll(writer, stringSlice(res.symlink(), buf));
      return;
    }
    if (res.tag === TAG_SingleFileModule) {
      vecWriteAll(writer, letters("module:"));
      vecWriteAll(writer, stringSlice(res.singleFileModule(), buf));
    }
  }

  fmt(writer: Formatter): true | null {
    const { buf, resolution: res } = this;
    if (res.tag === TAG_Npm) {
      writer.add(asUtf8(stringSlice(res.npm().url, buf)));
      return true;
    }
    if (res.tag === TAG_LocalTarball)
      return fmtPathU8(cowDeref_U8s(res.localTarballPath(buf)), new PathFormatOptions(PathSep.Posix, false)).fmt(writer);
    if (res.tag === TAG_Folder) {
      writer.add(asUtf8(stringSlice(res.folder(), buf)));
      return true;
    }
    if (res.tag === TAG_RemoteTarball) {
      writer.add(asUtf8(stringSlice(res.remoteTarball(), buf)));
      return true;
    }
    if (res.tag === TAG_Git) return repositoryFormatAs(res.git(), "git+", buf, writer);
    if (res.tag === TAG_Github) return repositoryFormatAs(res.github(), "github:", buf, writer);
    if (res.tag === TAG_Workspace) {
      writer.add(`workspace:${asUtf8(stringSlice(res.workspace(), buf))}`);
      return true;
    }
    if (res.tag === TAG_Symlink) {
      writer.add(`link:${asUtf8(stringSlice(res.symlink(), buf))}`);
      return true;
    }
    if (res.tag === TAG_SingleFileModule) {
      writer.add(`module:${asUtf8(stringSlice(res.singleFileModule(), buf))}`);
      return true;
    }
    return true;
  }
}

export class ResolutionFormatterU64 implements Value {
  constructor(
    readonly resolution: Pinned<ResolutionType<u64>>,
    readonly buf: Bytes,
    readonly pathSep: PathSep,
  ) {}

  localTarball(): Cow<Bytes, Pinned<Buf>> {
    "use inline";
    if (this.pathSep === PathSep.Any) return { kind: CowKind.Borrowed, value: stringSlice(this.resolution.localTarball(), this.buf) };
    return this.resolution.localTarballPath(this.buf);
  }

  /**
   * See `URLFormatter.writeTo` for rationale — `Display` is lossy on
   * non-UTF-8 path bytes; this writes the lockfile string-buffer slices
   * verbatim via `writeAll`.
   */
  writeTo(writer: Gc<Ref<Pinned<Writer>>>): void {
    const { buf, resolution: res } = this;
    if (res.tag === TAG_Npm) {
      writeFmt_IoWriterCellU8s(
        writer,
        formatted(f => res.npm().version.fmt(buf).fmt(f)),
      );
      return;
    }
    if (res.tag === TAG_LocalTarball) {
      writeFmt_IoWriterCellU8s(writer, displayed(fmtPathU8(cowDeref_U8s(this.localTarball()), new PathFormatOptions(this.pathSep, false))));
      return;
    }
    if (res.tag === TAG_Folder) {
      writeFmt_IoWriterCellU8s(writer, displayed(fmtPathU8(stringSlice(res.folder(), buf), new PathFormatOptions(this.pathSep, false))));
      return;
    }
    if (res.tag === TAG_RemoteTarball) {
      writer.value.writeAll(stringSlice(res.remoteTarball(), buf));
      return;
    }
    if (res.tag === TAG_Git) {
      writeFmt_IoWriterCellU8s(writer, displayed(repositoryFmt(res.git(), "git+", buf)));
      return;
    }
    if (res.tag === TAG_Github) {
      writeFmt_IoWriterCellU8s(writer, displayed(repositoryFmt(res.github(), "github:", buf)));
      return;
    }
    if (res.tag === TAG_Workspace) {
      writer.value.writeAll(letters("workspace:"));
      writeFmt_IoWriterCellU8s(writer, displayed(fmtPathU8(stringSlice(res.workspace(), buf), new PathFormatOptions(this.pathSep, false))));
      return;
    }
    if (res.tag === TAG_Symlink) {
      writer.value.writeAll(letters("link:"));
      writeFmt_IoWriterCellU8s(writer, displayed(fmtPathU8(stringSlice(res.symlink(), buf), new PathFormatOptions(this.pathSep, false))));
      return;
    }
    if (res.tag === TAG_SingleFileModule) {
      writer.value.writeAll(letters("module:"));
      writer.value.writeAll(stringSlice(res.singleFileModule(), buf));
    }
  }

  /**
   * See `URLFormatter.writeTo` for rationale — `Display` is lossy on
   * non-UTF-8 path bytes; this writes the lockfile string-buffer slices
   * verbatim via `writeAll`.
   */
  writeToBuf(writer: Pinned<Buf>): void {
    const { buf, resolution: res } = this;
    if (res.tag === TAG_Npm) {
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        writer,
        formatted(f => res.npm().version.fmt(buf).fmt(f)),
        OfBridgeVecU8AsWrite_2,
      );
      return;
    }
    if (res.tag === TAG_LocalTarball) {
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        writer,
        displayed(fmtPathU8(cowDeref_U8s(this.localTarball()), new PathFormatOptions(this.pathSep, false))),
        OfBridgeVecU8AsWrite_2,
      );
      return;
    }
    if (res.tag === TAG_Folder) {
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        writer,
        displayed(fmtPathU8(stringSlice(res.folder(), buf), new PathFormatOptions(this.pathSep, false))),
        OfBridgeVecU8AsWrite_2,
      );
      return;
    }
    if (res.tag === TAG_RemoteTarball) {
      vecWriteAll(writer, stringSlice(res.remoteTarball(), buf));
      return;
    }
    if (res.tag === TAG_Git) {
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        writer,
        displayed(repositoryFmt(res.git(), "git+", buf)),
        OfBridgeVecU8AsWrite_2,
      );
      return;
    }
    if (res.tag === TAG_Github) {
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        writer,
        displayed(repositoryFmt(res.github(), "github:", buf)),
        OfBridgeVecU8AsWrite_2,
      );
      return;
    }
    if (res.tag === TAG_Workspace) {
      vecWriteAll(writer, letters("workspace:"));
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        writer,
        displayed(fmtPathU8(stringSlice(res.workspace(), buf), new PathFormatOptions(this.pathSep, false))),
        OfBridgeVecU8AsWrite_2,
      );
      return;
    }
    if (res.tag === TAG_Symlink) {
      vecWriteAll(writer, letters("link:"));
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        writer,
        displayed(fmtPathU8(stringSlice(res.symlink(), buf), new PathFormatOptions(this.pathSep, false))),
        OfBridgeVecU8AsWrite_2,
      );
      return;
    }
    if (res.tag === TAG_SingleFileModule) {
      vecWriteAll(writer, letters("module:"));
      vecWriteAll(writer, stringSlice(res.singleFileModule(), buf));
    }
  }

  fmt(writer: Formatter): true | null {
    const { buf, resolution: res } = this;
    if (res.tag === TAG_Npm) return res.npm().version.fmt(buf).fmt(writer);
    if (res.tag === TAG_LocalTarball)
      return fmtPathU8(cowDeref_U8s(this.localTarball()), new PathFormatOptions(this.pathSep, false)).fmt(writer);
    if (res.tag === TAG_Folder) return fmtPathU8(stringSlice(res.folder(), buf), new PathFormatOptions(this.pathSep, false)).fmt(writer);
    if (res.tag === TAG_RemoteTarball) {
      writer.add(asUtf8(stringSlice(res.remoteTarball(), buf)));
      return true;
    }
    if (res.tag === TAG_Git) return repositoryFormatAs(res.git(), "git+", buf, writer);
    if (res.tag === TAG_Github) return repositoryFormatAs(res.github(), "github:", buf, writer);
    if (res.tag === TAG_Workspace) {
      writer.add(`workspace:${displayed(fmtPathU8(stringSlice(res.workspace(), buf), new PathFormatOptions(this.pathSep, false)))}`);
      return true;
    }
    if (res.tag === TAG_Symlink) {
      writer.add(`link:${displayed(fmtPathU8(stringSlice(res.symlink(), buf), new PathFormatOptions(this.pathSep, false)))}`);
      return true;
    }
    if (res.tag === TAG_SingleFileModule) {
      writer.add(`module:${asUtf8(stringSlice(res.singleFileModule(), buf))}`);
      return true;
    }
    return true;
  }
}

function valueZero(): ResolutionValue<u64> {
  return zeroedUnchecked().moved();
}

/** To avoid undefined memory between union values, we must zero initialize the union first. */
function valueInit(field: TaggedValue): ResolutionValue<u64> {
  const value = pinned(valueZero());
  switch (field.kind) {
    case TaggedValueKind.Uninitialized:
    case TaggedValueKind.Root:
      break;
    case TaggedValueKind.Npm:
      value.npm = field.value;
      break;
    case TaggedValueKind.Folder:
      value.folder = field.value;
      break;
    case TaggedValueKind.LocalTarball:
      value.folder = field.value;
      break;
    case TaggedValueKind.Github:
      value.github = field.value;
      break;
    case TaggedValueKind.Git:
      value.github = field.value;
      break;
    case TaggedValueKind.Symlink:
      value.folder = field.value;
      break;
    case TaggedValueKind.Workspace:
      value.folder = field.value;
      break;
    case TaggedValueKind.RemoteTarball:
      value.folder = field.value;
      break;
    case TaggedValueKind.SingleFileModule:
      value.folder = field.value;
      break;
  }
  return value.copy();
}

export type Tag = u8;

export const TAG_Uninitialized: Tag = 0;
export const TAG_Root: Tag = 1;
export const TAG_Npm: Tag = 2;
export const TAG_Folder: Tag = 4;
export const TAG_LocalTarball: Tag = 8;
export const TAG_Github: Tag = 16;
export const TAG_Git: Tag = 32;
export const TAG_Symlink: Tag = 64;
export const TAG_Workspace: Tag = 72;
export const TAG_RemoteTarball: Tag = 80;
export const TAG_SingleFileModule: Tag = 100;

export function tagIsGit(self: Tag): boolean {
  "use inline";
  return self === TAG_Git || self === TAG_Github;
}

/**
 * The root, a workspace, or a `file:` folder package: a package.json on
 * disk rather than content fetched from a registry, git host, or tarball.
 * These get `localPackageFeatures`.
 */
export function tagIsLocalPackage(self: Tag): boolean {
  "use inline";
  return self === TAG_Root || self === TAG_Workspace || self === TAG_Folder;
}

/**
 * The path or URL can serve different bytes tomorrow, so it's cached under the integrity that
 * bun.lock records.
 */
export function tagIsTarball(self: Tag): boolean {
  "use inline";
  return self === TAG_LocalTarball || self === TAG_RemoteTarball;
}

/**
 * `Uninitialized` only exists before a package is appended, and nothing produces
 * `SingleFileModule`.
 */
export function tagBelongsInLockfile(self: Tag): boolean {
  "use inline";
  if (
    self === TAG_Root ||
    self === TAG_Npm ||
    self === TAG_Folder ||
    self === TAG_LocalTarball ||
    self === TAG_Github ||
    self === TAG_Git ||
    self === TAG_Symlink ||
    self === TAG_Workspace ||
    self === TAG_RemoteTarball
  )
    return true;
  return false;
}

export function tagCanEnqueueInstallTask(self: Tag): boolean {
  "use inline";
  return self === TAG_Npm || self === TAG_LocalTarball || self === TAG_RemoteTarball || self === TAG_Git || self === TAG_Github;
}

/**
 * Returns the snake_case tag name, or `null` for an unnamed
 * (non-exhaustive) value.
 */
export function tagName(self: Tag): string | null {
  if (self === TAG_Uninitialized) return "uninitialized";
  if (self === TAG_Root) return "root";
  if (self === TAG_Npm) return "npm";
  if (self === TAG_Folder) return "folder";
  if (self === TAG_LocalTarball) return "local_tarball";
  if (self === TAG_Github) return "github";
  if (self === TAG_Git) return "git";
  if (self === TAG_Symlink) return "symlink";
  if (self === TAG_Workspace) return "workspace";
  if (self === TAG_RemoteTarball) return "remote_tarball";
  if (self === TAG_SingleFileModule) return "single_file_module";
  return null;
}

export const enum FromTextLockfileError {
  OutOfMemory,
  UnexpectedResolution,
}

export const enum FromPnpmLockfileError {
  OutOfMemory,
  InvalidPnpmLockfile,
}

export class ThrownFromTextLockfileError {
  constructor(readonly error: FromTextLockfileError) {}
}

export class ThrownResolutionFromPnpmLockfileError {
  constructor(readonly error: FromPnpmLockfileError) {}
}
