"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isAsciiAlphanumeric, isText, startsWithText } from "../../rust/bytes.ts";
import { Formatter, displayed } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import type { CStringList } from "../bun-core/c-str-list.ts";
import { handleOom, handleOom2 } from "../bun-core/global.ts";
import {
  contains,
  containsChar,
  immutableIndexOfChar,
  immutableLastIndexOfChar,
  indexOfAny,
  indexOfCharPos,
  indexOfCharUsize,
} from "../bun-core/string/immutable.ts";
import { zStrToZbox } from "../bun-core/util.ts";
import { EnvLoaderMap } from "../dotenv/env-loader.ts";
import { Repository } from "../install-types/resolver-hooks.ts";
import { fallbackPackageName, isScpLikePath } from "./dependency.ts";
import { hostProviderDomain, hostProviderFromDomain, hostProviderFromShortcut } from "./hosted-git-info.ts";
import { fmtStoreUrl } from "./resolution.ts";
import { type SemverStringBuf, fmtStorePath, stringFmtStorePath, stringIsEmpty, stringSlice } from "../semver/index.ts";
import { parsedFromUtf8 } from "../url/index.ts";
import { which } from "../which/index.ts";

const CONFIG_QUERY_TABLE: Lasting<Bytes[]> = [
  letters("--git-dir=/dev/null"),
  letters("config"),
  letters("--name-only"),
  letters("--get-regexp"),
  letters("^core\\.(askpass|sshcommand)$"),
];

/** The environment of every `git` process that `bun install` spawns. */
export class GitEnv implements Value {
  constructor(
    /** `KEY=VALUE\0` array for spawn. */
    readonly envp: CStringList,
    /** `git` resolved on the env's `PATH`. `null` when git is not installed. */
    readonly git: Bytes | null,
    /** False for the provisional environment that only `CONFIG_QUERY` itself runs in. */
    readonly isSettled: boolean,
  ) {}

  /** `configured` is the output of `CONFIG_QUERY`, or `null` for the environment that runs it. */
  static new(configured: Bytes | null): GitEnv {
    const map = handleOom<Pinned<EnvLoaderMap>>(EnvLoaderMap.forGitChild());
    // `bunx` sets these for its own install only. Git runs the user's hooks, which must not
    // inherit them.
    map.remove(letters("BUN_INTERNAL_BUNX_INSTALL"));
    map.remove(letters("BUN_INTERNAL_BUNX_HAS_COPY"));
    // Git ignores `refs/replace`, so a commit hash always gives the content that it names.
    map.put(letters("GIT_NO_REPLACE_OBJECTS"), letters("1"));
    handleOom2(true);
    if (configured !== null) {
      // Prompts are off by default, because the install's own output would hide them.
      if (map.get(letters("GIT_ASKPASS")) === null && !contains(configured, letters("core.askpass"))) {
        map.put(letters("GIT_ASKPASS"), letters("echo"));
        handleOom2(true);
      }
      // `GIT_SSH_COMMAND` overrides `core.sshCommand` and `GIT_SSH`, so it is only set when
      // the user has set neither.
      if (
        map.get(letters("GIT_SSH_COMMAND")) === null &&
        map.get(letters("GIT_SSH")) === null &&
        !contains(configured, letters("core.sshcommand"))
      ) {
        map.put(letters("GIT_SSH_COMMAND"), letters("ssh -oStrictHostKeyChecking=accept-new"));
        handleOom2(true);
      }
    }
    // The spawn does no `PATH` search; resolve `git` on the child's `PATH`.
    const genericPath = which(map.get(letters("PATH")) ?? NOTHING, NOTHING, letters("git"));
    const git = genericPath !== null ? zStrToZbox(genericPath.asSlice()) : null;
    return new GitEnv(map.toEnvp(), git, configured !== null);
  }
}

/**
 * Prints `core.askpass` and `core.sshcommand`, each only if a file, include, or variable that
 * git reads sets it. `--git-dir` excludes the project's own config, which no clone reads.
 */
export const GIT_ENV_CONFIG_QUERY: Lasting<Bytes[]> = CONFIG_QUERY_TABLE;

/**
 * Returns the domain of a shorthand host, e.g. `gitlab.com` for the `gitlab` in
 * `gitlab:user/repo`.
 */
function shorthandDomain(host: Bytes): Bytes | null {
  "use inline";
  const hostProvider = hostProviderFromShortcut(host, false);
  return hostProvider !== null ? hostProviderDomain(hostProvider) : null;
}

/**
 * Returns the `repo` to record in the lockfile for `host:path`. That's `ssh://host:path`, which is
 * what reading `git+ssh://host:path` from bun.lock gives back. A shorthand (`gitlab:user/repo`)
 * becomes a URL.
 */
export function lockedScpLike(repo: Bytes): Pinned<Buf> | null {
  if (!isScpLikePath(repo)) return null;
  const host = cut(repo, 0, indexOfCharUsize(repo, ch(":")) ?? 0);
  return shorthandDomain(host) !== null ? scpLikeToUrl(letters("ssh://git@"), repo) : concat(letters("ssh://"), repo);
}

/** The tag becomes part of a cache folder name that must fit in a path buffer. */
export const MAX_RESOLVED_TAG_LEN: usize = 0x100;

/**
 * `resolved` is the `.bun-tag` value persisted to the lockfile (a commit SHA for
 * `git`, or `<owner>-<repo>-<sha>` for `github`). It is concatenated into a cache
 * directory name and passed to `git checkout`, so it must be a single safe path
 * component: no separators, no NUL, and no leading `-` that git would parse as an
 * option.
 */
export function isSafeResolvedTag(resolved: Bytes): boolean {
  "use inline";
  return (
    resolved.length !== 0 &&
    resolved.length <= MAX_RESOLVED_TAG_LEN &&
    resolved[0] !== ch("-") &&
    !isText(resolved, ".") &&
    !isText(resolved, "..") &&
    resolved.every(x => isAsciiAlphanumeric(x) || x === 45 || x === 95 || x === 46)
  );
}

/**
 * The name of the root folder in GitHub's tarball of `commit`. A fresh install records that name
 * as `resolved`.
 */
export function githubTarballTag(owner: Bytes, repo: Bytes, commit: Bytes): Pinned<Buf> | null {
  const tag = pinned(concat(owner, letters("-"), repo, letters("-"), cut(commit, 0, Math.min(commit.length, 7))));
  return isSafeResolvedTag(tag.bytes()) ? tag : null;
}

export function repositoryParseAppendGit(input: Bytes, buf: Pinned<SemverStringBuf>): Repository {
  let remain = input;
  if (startsWithText(remain, "git+")) remain = cut(remain, 4);
  const hash = immutableLastIndexOfChar(remain, ch("#"));
  if (hash !== null) {
    const repo = buf.append(cut(remain, 0, hash));
    const committish = buf.append(cut(remain, hash + 1));
    return new Repository(/* owner */ [0n], repo, committish, /* resolved */ [0n], /* packageName */ [0n]);
  }
  const repo = buf.append(remain);
  return new Repository(/* owner */ [0n], repo, /* committish */ [0n], /* resolved */ [0n], /* packageName */ [0n]);
}

export function repositoryParseAppendGithub(input: Bytes, buf: Pinned<SemverStringBuf>): Repository {
  let remain = input;
  if (startsWithText(remain, "github:")) remain = cut(remain, 7);
  const hash = immutableLastIndexOfChar(remain, ch("#"));
  let beforeHash: Bytes;
  let committish: Bytes | null;
  if (hash !== null) {
    beforeHash = cut(remain, 0, hash);
    committish = cut(remain, hash + 1);
  } else {
    beforeHash = remain;
    committish = null;
  }
  const slash = immutableLastIndexOfChar(beforeHash, ch("/"));
  let owner: Bytes;
  let repo: Bytes;
  if (slash !== null) {
    owner = cut(beforeHash, 0, slash);
    repo = cut(beforeHash, slash + 1);
  } else {
    owner = cut(remain, 0, 0);
    repo = beforeHash;
  }
  const bufOwner = buf.append(owner);
  const bufRepo = buf.append(repo);
  let result: Repository = new Repository(bufOwner, bufRepo, /* committish */ [0n], /* resolved */ [0n], /* packageName */ [0n]);
  if (committish !== null) {
    const next = buf.append(committish);
    result = result.withCommittish(next);
  }
  return result;
}

export function repositoryFallbackPackageName(self: Repository, stringBuf: Bytes): Bytes {
  let repo = stringSlice(self.repo, stringBuf);
  const hashIndex = immutableIndexOfChar(repo, ch("#"));
  if (hashIndex !== null) repo = cut(repo, 0, hashIndex);
  return fallbackPackageName(repo);
}

export function repositoryFormatAs(self: Repository, label: string, buf: Bytes, writer: Formatter): true | null {
  "use inline";
  const formatter = new RepositoryRealFormatter(label, buf, self);
  writer.add(displayed(formatter));
  return true;
}

export function repositoryFmtStorePath(self: Repository, label: string, stringBuf: Bytes): StorePathFormatter {
  return new StorePathFormatter(self, label, stringBuf);
}

export function repositoryFmt(self: Repository, label: string, buf: Bytes): RepositoryRealFormatter {
  return new RepositoryRealFormatter(label, buf, self);
}

export function repositoryResolvedCommit(self: Repository, buf: Bytes): Bytes {
  "use inline";
  const resolved = stringSlice(self.resolved, buf);
  const i = immutableLastIndexOfChar(resolved, ch("-"));
  if (i !== null) return cut(resolved, i + 1);
  return resolved;
}

export function repositoryTrySsh(url: Bytes): Pinned<Buf> | null {
  // Do not cast explicit http(s) URLs to SSH
  if (startsWithText(url, "http")) return null;
  // `git@host:path`. git reads `git@host/path` as a path on this machine.
  if (startsWithText(url, "git@")) {
    const index = indexOfAny(url, letters(":/"));
    if (index !== null && url[index] === ch(":")) return Buf.of(url);
  }
  const path = scpLikePath(url);
  if (path !== null) {
    const hostEnd = indexOfAny(path, letters(":/")) ?? path.length;
    // A user that looks like a command-line option is kept behind `git@`.
    const hasUser = path[0] !== ch("-") && containsChar(cut(path, 0, hostEnd), ch("@"));
    const prefix = hasUser ? letters("ssh://") : letters("ssh://git@");
    return scpLikeToUrl(prefix, path);
  }
  return startsWithText(url, "ssh://") ? Buf.of(url) : null;
}

export function repositoryTryHttps(url: Bytes): Pinned<Buf> | null {
  if (startsWithText(url, "http")) return Buf.of(url);
  const path = scpLikePath(url);
  if (path !== null) return scpLikeToUrl(letters("https://"), path);
  const rest = stripPrefix(url, "ssh://");
  if (rest === null) return null;
  // On the hosts that have a shorthand, `git@` is only the ssh account, so https drops it.
  const hosted = stripPrefix(rest, "git@");
  let hosted2: Bytes | null;
  if (hosted !== null) {
    const hostEnd = indexOfCharUsize(hosted, ch("/")) ?? hosted.length;
    hosted2 = hostProviderFromDomain(cut(hosted, 0, hostEnd)) !== null ? hosted : null;
  } else {
    hosted2 = null;
  }
  return concat(letters("https://"), hosted2 ?? rest);
}

/**
 * Returns the `host:path` in `url`, which bun.lock writes as `ssh://host:path`. An `ssh://` URL
 * that parses is a real URL instead: its colon comes before a port.
 */
function scpLikePath(url: Bytes): Bytes | null {
  "use inline";
  const path2 = stripPrefix(url, "ssh://");
  if (path2 !== null && parsedFromUtf8(url) !== null) return null;
  const path = path2 ?? url;
  return isScpLikePath(path) ? path : null;
}

/** Turns `host:path` into `<prefix>host/path`. A shorthand host like `github` becomes its domain. */
function scpLikeToUrl(prefix: Bytes, url: Bytes): Buf {
  // The colons inside a bracketed host (`git@[::1]:path`) are part of the host.
  const at = indexOfAny(url, letters("[:"));
  const bracket = at !== null && url[at] === ch("[") ? (indexOfCharUsize(url, ch("]")) ?? 0) : 0;
  const colon = indexOfCharPos(url, ch(":"), bracket);
  if (colon === null) return concat(prefix, url);
  const host = cut(url, 0, colon);
  const path = cut(url, colon + 1);
  return concat(prefix, shorthandDomain(host) ?? host, letters("/"), path);
}

class StorePathFormatter implements Value {
  constructor(
    readonly repo: Repository,
    readonly label: string,
    readonly stringBuf: Bytes,
  ) {}

  fmt(writer: Formatter): true | null {
    writer.add(displayed(fmtStorePath(bytesNear(this.label))));
    if (!stringIsEmpty(this.repo.owner)) {
      writer.add(displayed(stringFmtStorePath(this.repo.owner, this.stringBuf)));
      // try writer.writeByte(if (this.opts.replace_slashes) '+' else '/');
      writer.add("+");
    } else if (isScpLikePath(stringSlice(this.repo.repo, this.stringBuf))) {
      // try writer.print("ssh:{s}", .{if (this.opts.replace_slashes) "++" else "//"});
      writer.add("ssh++");
    }
    writer.add(displayed(fmtStoreUrl(stringSlice(this.repo.repo, this.stringBuf))));
    if (!stringIsEmpty(this.repo.resolved)) {
      // this would be '#' but it's not valid on windows
      writer.add("+");
      const resolved = repositoryResolvedCommit(this.repo, this.stringBuf);
      writer.add(displayed(fmtStorePath(resolved)));
    } else if (!stringIsEmpty(this.repo.committish)) {
      // this would be '#' but it's not valid on windows
      writer.add("+");
      writer.add(displayed(stringFmtStorePath(this.repo.committish, this.stringBuf)));
    }
    return true;
  }
}

class RepositoryRealFormatter implements Value {
  constructor(
    readonly label: string,
    readonly buf: Bytes,
    readonly repository: Repository,
  ) {}

  fmt(writer: Formatter): true | null {
    writer.add(this.label);
    const repo = stringSlice(this.repository.repo, this.buf);
    if (!stringIsEmpty(this.repository.owner)) {
      writer.add(asUtf8(stringSlice(this.repository.owner, this.buf)));
      writer.add("/");
    } else if (isScpLikePath(repo)) {
      writer.add("ssh://");
    }
    writer.add(asUtf8(repo));
    if (!stringIsEmpty(this.repository.resolved)) {
      writer.add("#");
      const resolved = repositoryResolvedCommit(this.repository, this.buf);
      writer.add(asUtf8(resolved));
    } else if (!stringIsEmpty(this.repository.committish)) {
      writer.add("#");
      writer.add(asUtf8(stringSlice(this.repository.committish, this.buf)));
    }
    return true;
  }
}
