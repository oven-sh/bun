"use on demand";
"use among threads";
import { zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { at5 } from "../../rust/lists.ts";
import { makeOnce } from "../../rust/threads.ts";
import { only, pinned } from "../../rust/vec.ts";
import type { Url } from "../../url/url.ts";
import { catchUp, ch, letters } from "dough";
import {
  immutableConcat,
  immutableIndexOfChar,
  immutableLastIndexOfChar,
  indexOf,
  lastIndexBeforeChar,
  split,
  substring,
  trimPrefix,
  trimSuffix,
  withoutPrefix,
} from "../bun-core/string/immutable.ts";
import { type Utf8Bytes, encodedSliceToOwnedSlice, encodedSliceToUtf8, utf8BytesSlice } from "../bun-core/string/index.ts";
import { StringBuilder } from "../bun-core/string/string-builder.ts";
import {
  ThrownDecodeError,
  parsedFromUtf8,
  percentEncodingDecodeInto,
  urlFragmentIdentifier,
  urlHostname,
  urlPathname,
  urlProtocol,
} from "../url/index.ts";

const DEFAULT_REPRESENTATION_TABLE: Inline<Lasting<Representation[]>, 15> = [3, 3, 3, 1, 2, 3, 1, 4, 2, 1, 0, 0, 0, 0, 0];

function cloneUrlProtocolPairUrl(urlProtocolPairUrl: UrlProtocolPairUrl): UrlProtocolPairUrl {
  switch (urlProtocolPairUrl.kind) {
    case UrlProtocolPairUrlKind.Managed:
      return { kind: UrlProtocolPairUrlKind.Managed, value: kept(urlProtocolPairUrl.value) };
    case UrlProtocolPairUrlKind.Unmanaged:
      return { kind: UrlProtocolPairUrlKind.Unmanaged, value: urlProtocolPairUrl.value };
  }
}

export function strFromHostedGitInfoError(hostedGitInfoError: HostedGitInfoError): string {
  "use inline";
  if (hostedGitInfoError === HostedGitInfoError.OutOfMemory) return "OutOfMemory";
  return "InvalidURL";
}

const enum HostedGitInfoError {
  OutOfMemory,
  InvalidURL,
}

export function strFromParseUrlError(parseUrlError: ParseUrlError): string {
  "use inline";
  if (parseUrlError === ParseUrlError.InvalidGitUrl) return "InvalidGitUrl";
  return "OutOfMemory";
}

const enum ParseUrlError {
  InvalidGitUrl,
  OutOfMemory,
}

export function strFromRepresentation(representation: Representation): string {
  "use inline";
  switch (representation) {
    case Representation.Shortcut:
      return "shortcut";
    case Representation.Sshurl:
      return "sshurl";
    case Representation.Https:
      return "https";
    case Representation.Git:
      return "git";
    default:
      return "http";
  }
}

/**
 * Represents how a URL should be reported when formatting it as a string.
 *
 * Input strings may be given in any format and they may be formatted in any format. If you wish
 * to format a URL in a specific format, you can use its `format*` methods. However, each input
 * string has a "default" representation which is used when calling `toString()`. Depending on the
 * input, the default representation may be different.
 */
export const enum Representation {
  /** foo/bar */
  Shortcut,
  /** git+ssh://git@domain/user/project.git#committish */
  Sshurl,
  /** https://domain/user/project.git#committish */
  Https,
  /** git://domain/user/project.git#committish */
  Git,
  /** http://domain/user/project.git#committish */
  Http,
}

export class HostedGitInfo implements Value {
  constructor(
    readonly committish: [usize, usize] | null,
    readonly project: [usize, usize],
    readonly user: [usize, usize] | null,
    readonly hostProvider: HostProvider,
    readonly defaultRepresentation: Representation,
    public _memoryBuffer: Bytes,
  ) {}

  getCommittish(this: Pinned<HostedGitInfo>): Bytes | null {
    "use inline";
    const committish2 = this.committish;
    return committish2 !== null ? cut(this._memoryBuffer, committish2[0], committish2[1]) : null;
  }

  getProject(this: Pinned<HostedGitInfo>): Bytes {
    "use inline";
    return cut(this._memoryBuffer, this.project[0], this.project[1]);
  }

  getUser(this: Pinned<HostedGitInfo>): Bytes | null {
    "use inline";
    const user2 = this.user;
    return user2 !== null ? cut(this._memoryBuffer, user2[0], user2[1]) : null;
  }

  /**
   * Helper function to decode a percent-encoded string and append it to a StringBuilder.
   * Returns the decoded slice and updates the StringBuilder's length.
   *
   * The reason we need to do this is because we get URLs like github:user%20name/repo and we
   * need to decode them to 'user name/repo'. It would be nice if we could get all the
   * functionality of jsc.URL WITHOUT the percent-encoding, but alas, we cannot. And we need the
   * jsc.URL functionality for parsing, validating and punycode-decoding the URL.
   *
   * Therefore, we use this function to first take a URL string, encode it into a *jsc.URL and
   * then decode it back to a normal string. Kind of a lot of work, but it works.
   *
   * Returns a `Range<usize>` into the StringBuilder's allocated buffer
   * instead of a borrowed slice (see struct-level note).
   */
  static decodeAndAppend(sb: Pinned<StringBuilder>, input: Bytes): [usize, usize] | ThrownHostedGitInfoError {
    const start = sb.len;
    const writable = sb.writable();
    let decodedLen: u32;
    try {
      decodedLen = percentEncodingDecodeInto(writable, input);
    } catch (e) {
      if (!(e instanceof ThrownDecodeError)) throw e;
      return new ThrownHostedGitInfoError(HostedGitInfoError.InvalidURL);
    }
    sb.len += decodedLen;
    return [start, start + decodedLen];
  }

  static copyFrom(
    committish: Bytes | null,
    project: Bytes,
    user: Bytes | null,
    hostProvider: HostProvider,
    defaultRepresentation: Representation,
  ): Pinned<HostedGitInfo> | ThrownHostedGitInfoError {
    const sb = StringBuilder.default();
    if (user !== null) sb.count(user);
    sb.count(project);
    if (committish !== null) sb.count(committish);
    sb.allocate();
    // Decode user, project, committish while copying
    let userPart: [usize, usize] | null;
    if (user !== null) {
      const result = HostedGitInfo.decodeAndAppend(sb, user);
      if (result instanceof ThrownHostedGitInfoError) return result;
      userPart = result;
    } else {
      userPart = null;
    }
    const projectPart = HostedGitInfo.decodeAndAppend(sb, project);
    if (projectPart instanceof ThrownHostedGitInfoError) return projectPart;
    let committishPart: [usize, usize] | null;
    if (committish !== null) {
      const decodeAndAppend = HostedGitInfo.decodeAndAppend(sb, committish);
      if (decodeAndAppend instanceof ThrownHostedGitInfoError) return decodeAndAppend;
      committishPart = decodeAndAppend;
    } else {
      committishPart = null;
    }
    const ownedBuffer = sb.moveToSlice();
    return new HostedGitInfo(committishPart, projectPart, userPart, hostProvider, defaultRepresentation, /* _memoryBuffer */ ownedBuffer);
  }

  /**
   * Initialize a HostedGitInfo from an extracted structure.
   * Takes ownership of the extracted structure.
   */
  static moveFromExtracted(
    extracted: Pinned<ExtractResult>,
    hostProvider: HostProvider,
    defaultRepresentation: Representation,
  ): HostedGitInfo {
    const moved = extracted.moveOut();
    return new HostedGitInfo(
      extracted.committish,
      extracted.project,
      extracted.user,
      hostProvider,
      defaultRepresentation,
      /* _memoryBuffer */ moved,
    );
  }

  /**
   * Given a URL-like (including shortcuts) string, parses it into a HostedGitInfo structure.
   * The HostedGitInfo is valid only for as long as `gitUrl` is valid.
   */
  static fromUrl(gitUrl: Bytes): Pinned<HostedGitInfo> | null | ThrownHostedGitInfoError {
    // git_url_mut may carry two ownership semantics:
    //  - It aliases `gitUrl`, in which case it must not be freed.
    //  - It actually points to a new allocation, in which case it must be freed.
    // Modeled as a Cow-like local; Drop handles the owned case.
    let gitUrlMut = gitUrl;
    let gitUrlOwned: Bytes | null;
    if (isGithubShorthand(gitUrl)) {
      // In this case we have to prefix the url with `github:`.
      //
      // NOTE(markovejnovic): I don't exactly understand why this is treated specially.
      //
      // TODO(markovejnovic): Perhaps we can avoid this allocation...
      // This one seems quite easy to get rid of.
      const concatenated = immutableConcat([letters("github:"), gitUrl]);
      gitUrlOwned = concatenated;
      const bytes: Bytes | null = gitUrlOwned;
      if (bytes === null) unreachable();
      gitUrlMut = bytes;
    } else {
      gitUrlOwned = null;
    }
    const parsed = parseUrl(gitUrlMut);
    if (!!(parsed instanceof ThrownParseUrlError)) return null;
    const proto = parsed.proto;
    let hostProvider: HostProvider | null;
    switch (proto.kind) {
      case UrlProtocolKind.WellFormed:
        hostProvider = wellDefinedProtocolHostProvider(proto.value) ?? hostProviderFromUrlDomain(parsed.url);
        break;
      case UrlProtocolKind.Unknown:
        hostProvider = hostProviderFromUrlDomain(parsed.url);
        break;
      case UrlProtocolKind.Custom:
        hostProvider = hostProviderFromUrl(parsed.url);
        break;
    }
    if (hostProvider === null) return null;
    const parsedProto = parsed.proto;
    const isShortcut = parsedProto.kind === UrlProtocolKind.WellFormed && wellDefinedProtocolIsShortcut(parsedProto.value);
    if (!isShortcut) {
      const extracted = hostProviderExtract(hostProvider, parsed.url);
      if (extracted instanceof ThrownHostedGitInfoError) return extracted;
      if (extracted === null) return null;
      return HostedGitInfo.moveFromExtracted(extracted, hostProvider, urlProtocolDefaultRepresentation(parsed.proto));
    }
    // Shortcut path: github:user/repo, gitlab:user/repo, etc. (from-url.js line 68-96)
    const pathnameOwned = pinned(encodedSliceToOwnedSlice(urlPathname(parsed.url)));
    // Drop handles `defer allocator.free(pathnameOwned)`.
    // Strip leading / (from-url.js line 69)
    let pathname = trimPrefix(pathnameOwned.bytes(), letters("/"));
    // Strip auth (from-url.js line 70-74)
    const firstAt = immutableIndexOfChar(pathname, ch("@"));
    if (firstAt !== null) pathname = cut(pathname, firstAt + 1);
    // extract user and project from pathname (from-url.js line 76-86)
    let userPart: Bytes | null = null;
    const lastSlash = immutableLastIndexOfChar(pathname, ch("/"));
    let projectPart: Bytes;
    if (lastSlash !== null) {
      const userStr = cut(pathname, 0, lastSlash);
      // We want nulls only, never empty strings (from-url.js line 79-82)
      if (userStr.length !== 0) userPart = userStr;
      projectPart = cut(pathname, lastSlash + 1);
    } else {
      projectPart = pathname;
    }
    // Strip .git suffix (from-url.js line 88-90)
    const projectTrimmed = trimSuffix(projectPart, letters(".git"));
    // Get committish from URL fragment (from-url.js line 92-94)
    const fragment = pinned(encodedSliceToOwnedSlice(urlFragmentIdentifier(parsed.url)));
    const committish = fragment.length !== 0 ? fragment.bytes() : null;
    // copy_from will URL-decode user, project, and committish
    // Shortcuts always use shortcut representation
    const copyFrom = HostedGitInfo.copyFrom(committish, projectTrimmed, userPart, hostProvider, Representation.Shortcut);
    if (copyFrom instanceof ThrownHostedGitInfoError) return copyFrom;
    return copyFrom;
  }
}

function protocolstringsGet(key: Bytes): WellDefinedProtocol | null {
  switch (key.length) {
    case 3:
      if (isText(key, "git")) return WellDefinedProtocol.Git;
      if (isText(key, "ssh")) return WellDefinedProtocol.Ssh;
      return null;
    case 4:
      if (isText(key, "gist")) return WellDefinedProtocol.Gist;
      if (isText(key, "http")) return WellDefinedProtocol.Http;
      return null;
    case 5:
      if (isText(key, "https")) return WellDefinedProtocol.Https;
      return null;
    case 6:
      if (isText(key, "github")) return WellDefinedProtocol.Github;
      if (isText(key, "gitlab")) return WellDefinedProtocol.Gitlab;
      return null;
    case 7:
      if (isText(key, "git+ftp")) return WellDefinedProtocol.GitPlusFtp;
      if (isText(key, "git+ssh")) return WellDefinedProtocol.GitPlusSsh;
      return null;
    case 8:
      if (isText(key, "git+file")) return WellDefinedProtocol.GitPlusFile;
      if (isText(key, "git+http")) return WellDefinedProtocol.GitPlusHttp;
      return null;
    case 9:
      if (isText(key, "bitbucket")) return WellDefinedProtocol.Bitbucket;
      if (isText(key, "git+https")) return WellDefinedProtocol.GitPlusHttps;
      if (isText(key, "git+rsync")) return WellDefinedProtocol.GitPlusRsync;
      if (isText(key, "sourcehut")) return WellDefinedProtocol.Sourcehut;
      return null;
    default:
      return null;
  }
}

export class ParsedUrl implements Value {
  constructor(
    readonly url: Url,
    readonly proto: UrlProtocol,
  ) {}
}

/**
 * Handles input like git:github.com:user/repo and inserting the // after the first : if necessary
 *
 * May error with `error.InvalidGitUrl` if the URL is not valid.
 *
 * Note that this may or may not allocate but it manages its own memory.
 */
export function parseUrl(npaStr: Bytes): ParsedUrl | ThrownParseUrlError {
  // Certain users can provide values like user:password@github.com:foo/bar and we want to
  // "correct" the protocol to be git+ssh://user:password@github.com:foo/bar
  const protoPair = normalizeProtocol(npaStr);
  // Drop handles `defer protoPair.deinit()`.
  // TODO(markovejnovic): We might be able to avoid this allocation if we rework how jsc.URL
  //                      accepts strings.
  const maybeUrl = protoPair.toUrl();
  if (maybeUrl !== null) return new ParsedUrl(maybeUrl, protoPair.protocol);
  // Now that may fail, if the URL is not nicely formatted. In that case, we try to correct the
  // URL and parse it.
  const corrected = correctUrl(protoPair);
  const correctedUrl = corrected.toUrl();
  if (correctedUrl !== null) return new ParsedUrl(correctedUrl, corrected.protocol);
  // Otherwise, we complain.
  return new ThrownParseUrlError(ParseUrlError.InvalidGitUrl);
}

/** Enumeration of possible URL protocols. */
const enum WellDefinedProtocol {
  Git,
  GitPlusFile,
  GitPlusFtp,
  GitPlusHttp,
  GitPlusHttps,
  GitPlusRsync,
  GitPlusSsh,
  Http,
  Https,
  Ssh,
  Github,
  Bitbucket,
  Gitlab,
  Gist,
  Sourcehut,
}

function wellDefinedProtocolProtocolStr(self: WellDefinedProtocol): Bytes {
  switch (self) {
    case WellDefinedProtocol.Bitbucket:
      return letters("bitbucket");
    case WellDefinedProtocol.Gist:
      return letters("gist");
    case WellDefinedProtocol.GitPlusFile:
      return letters("git+file");
    case WellDefinedProtocol.GitPlusFtp:
      return letters("git+ftp");
    case WellDefinedProtocol.GitPlusHttp:
      return letters("git+http");
    case WellDefinedProtocol.GitPlusHttps:
      return letters("git+https");
    case WellDefinedProtocol.GitPlusRsync:
      return letters("git+rsync");
    case WellDefinedProtocol.GitPlusSsh:
      return letters("git+ssh");
    case WellDefinedProtocol.Git:
      return letters("git");
    case WellDefinedProtocol.Github:
      return letters("github");
    case WellDefinedProtocol.Gitlab:
      return letters("gitlab");
    case WellDefinedProtocol.Http:
      return letters("http");
    case WellDefinedProtocol.Https:
      return letters("https");
    case WellDefinedProtocol.Sourcehut:
      return letters("sourcehut");
    default:
      return letters("ssh");
  }
}

/**
 * Look up a protocol from a string that includes the trailing colon (e.g., "https:").
 * This method strips the colon before looking up in the strings map.
 */
function wellDefinedProtocolFromStringWithColon(protocolWithColon: Bytes): WellDefinedProtocol | null {
  if (protocolWithColon.length === 0) return null;
  return protocolstringsGet(trimSuffix(protocolWithColon, letters(":")));
}

/**
 * Get the protocol string with colon (e.g., "https:") for a given protocol enum.
 * Takes a buffer pointer to hold the result.
 * Returns a slice into that buffer containing the protocol string with colon.
 */
function wellDefinedProtocolToStringWithColon(self: WellDefinedProtocol, buf: Bytes): Bytes {
  "use inline";
  // Look up the protocol string (without colon) from the map
  const protocolStr = wellDefinedProtocolProtocolStr(self);
  // Copy to buffer and append colon
  buf.set(protocolStr);
  buf[protocolStr.length] = ch(":");
  return cut(buf, 0, protocolStr.length + 1);
}

/**
 * The set of characters that must appear between <protocol><resource-identifier>.
 * For example, in `git+ssh://user@host:repo`, the `//` is the magic string. Some protocols
 * don't support this, for example `github:user/repo` is valid.
 *
 * Kind of arbitrary and implemented to match hosted-git-info's behavior.
 */
function wellDefinedProtocolProtocolResourceIdentifierConcatenationToken(self: WellDefinedProtocol): Bytes {
  switch (self) {
    case WellDefinedProtocol.Git:
    case WellDefinedProtocol.GitPlusFile:
    case WellDefinedProtocol.GitPlusFtp:
    case WellDefinedProtocol.GitPlusHttp:
    case WellDefinedProtocol.GitPlusHttps:
    case WellDefinedProtocol.GitPlusRsync:
    case WellDefinedProtocol.GitPlusSsh:
    case WellDefinedProtocol.Http:
    case WellDefinedProtocol.Https:
    case WellDefinedProtocol.Ssh:
      return letters("//");
    default:
      return NOTHING;
  }
}

/**
 * Determine the default representation for this protocol.
 * Mirrors the logic in from-url.js line 110.
 */
function wellDefinedProtocolDefaultRepresentation(self: WellDefinedProtocol): Representation {
  return DEFAULT_REPRESENTATION_TABLE[self];
}

/**
 * Certain protocols will have associated host providers. This method returns the associated
 * host provider, if one exists.
 */
function wellDefinedProtocolHostProvider(self: WellDefinedProtocol): HostProvider | null {
  switch (self) {
    case WellDefinedProtocol.Github:
      return HostProvider.Github;
    case WellDefinedProtocol.Bitbucket:
      return HostProvider.Bitbucket;
    case WellDefinedProtocol.Gitlab:
      return HostProvider.Gitlab;
    case WellDefinedProtocol.Gist:
      return HostProvider.Gist;
    case WellDefinedProtocol.Sourcehut:
      return HostProvider.Sourcehut;
    default:
      return null;
  }
}

function wellDefinedProtocolIsShortcut(self: WellDefinedProtocol): boolean {
  "use inline";
  switch (self) {
    case WellDefinedProtocol.Github:
    case WellDefinedProtocol.Bitbucket:
    case WellDefinedProtocol.Gitlab:
    case WellDefinedProtocol.Gist:
    case WellDefinedProtocol.Sourcehut:
      return true;
    default:
      return false;
  }
}

/**
 * Test whether the given node-package-arg string is a GitHub shorthand.
 *
 * This mirrors the implementation of hosted-git-info, though it is significantly faster.
 */
export function isGithubShorthand(npaStr: Bytes): boolean {
  // The implementation in hosted-git-info is a multi-pass algorithm. We've opted to implement a
  // single-pass algorithm for better performance.
  //
  // This could be even faster with SIMD but this is probably good enough for now.
  if (npaStr.length === 0) return false;
  // Implements doesNotStartWithDot
  if (npaStr[0] === ch(".") || npaStr[0] === ch("/")) return false;
  let poundIdx: usize | null = null;
  let seenSlash: boolean = false;
  for (let i = 0; i < npaStr.length; i++) {
    const c = npaStr[i];
    switch (c) {
      case ch(":"):
      case ch("@"):
        // Implement atOnlyAfterHash and colonOnlyAfterHash
        if (poundIdx === null) return false;
        break;
      case ch("#"):
        poundIdx = i as usize | null;
        break;
      case ch("/"):
        // Implements secondSlashOnlyAfterHash
        if (seenSlash && poundIdx === null) return false;
        seenSlash = true;
        break;
      default: {
        // Implement spaceOnlyAfterHash
        // The whitespace set deliberately includes VT 0x0B and FF 0x0C;
        // Rust's `u8::is_ascii_whitespace` excludes VT, so spell it out.
        let holds: boolean;
        switch (c) {
          case 32:
          case 9:
          case 10:
          case 13:
          case 11:
          case 12:
            holds = true;
            break;
          default:
            holds = false;
        }
        if (holds && poundIdx === null) return false;
      }
    }
  }
  // Implements doesNotEndWithSlash
  const doesNotEndWithSlash =
    poundIdx !== null ? poundIdx === 0 || npaStr[poundIdx - 1] !== ch("/") : npaStr.length !== 0 && npaStr[npaStr.length - 1] !== ch("/");
  // Implement hasSlash
  return seenSlash && doesNotEndWithSlash;
}

const enum UrlProtocolKind {
  WellFormed,
  /**
   * A protocol which is not known by the library. Includes the : character, but not the
   * double-slash, so `foo://bar` would yield `foo:`.
   */
  Custom,
  /** Either no protocol was specified or the library couldn't figure it out. */
  Unknown,
}
type UrlProtocol =
  | { readonly kind: UrlProtocolKind.WellFormed; readonly value: WellDefinedProtocol }
  | { readonly kind: UrlProtocolKind.Custom; readonly value: Bytes }
  | { readonly kind: UrlProtocolKind.Unknown };

/** Deduces the default representation for this protocol. */
function urlProtocolDefaultRepresentation(self: UrlProtocol): Representation {
  "use inline";
  if (self.kind === UrlProtocolKind.WellFormed) return wellDefinedProtocolDefaultRepresentation(self.value);
  // Unknown/custom protocols default to sshurl
  return Representation.Sshurl;
}

const enum UrlProtocolPairUrlKind {
  Managed,
  Unmanaged,
}
type UrlProtocolPairUrl =
  | { readonly kind: UrlProtocolPairUrlKind.Managed; readonly value: Bytes }
  | { readonly kind: UrlProtocolPairUrlKind.Unmanaged; readonly value: Bytes };

class UrlProtocolPair implements Value {
  constructor(
    readonly url: UrlProtocolPairUrl,
    readonly protocol: UrlProtocol,
  ) {}

  urlSlice(): Bytes {
    "use inline";
    const url = this.url;
    if (url.kind === UrlProtocolPairUrlKind.Managed) return url.value;
    return url.value;
  }

  /** Given a protocol pair, create a jsc.URL if possible. May allocate, but owns its memory. */
  toUrl(): Url | null {
    const protocolBuf = zeros(10);
    const protocol = this.protocol;
    switch (protocol.kind) {
      case UrlProtocolKind.Unknown:
        // If we have no protocol, we can assume it is git+ssh.
        return UrlProtocolPair.concatPartsToUrl([letters("git+ssh://"), this.urlSlice()]);
      case UrlProtocolKind.Custom: {
        const protoStr = protocol.value;
        return UrlProtocolPair.concatPartsToUrl([protoStr, letters("//"), this.urlSlice()]);
      }
      case UrlProtocolKind.WellFormed: {
        const protoTag = protocol.value;
        // This feels counter-intuitive but is correct. It's not github://foo/bar, it's
        // github:foo/bar.
        // Wordy name for a double-slash or empty string. github:foo/bar is valid, but
        // git+ssh://foo/bar is also valid.
        return UrlProtocolPair.concatPartsToUrl([
          wellDefinedProtocolToStringWithColon(protoTag, protocolBuf),
          wellDefinedProtocolProtocolResourceIdentifierConcatenationToken(protoTag),
          this.urlSlice(),
        ]);
      }
    }
  }

  static concatPartsToUrl(parts: Lasting<Bytes[]>): Url | null {
    "use inline";
    // TODO(markovejnovic): There is a sad unnecessary allocation here that I don't know how to
    // get rid of -- in theory, the URL layer could allocate once.
    const newStr = immutableConcat(parts);
    // Drop handles `defer allocator.free(newStr)`.
    return parsedFromUtf8(newStr);
  }
}

/**
 * Given a loose string that may or may not be a valid URL, attempt to normalize it.
 *
 * Returns a struct containing the URL string with the `protocol://` part removed and a tagged
 * enumeration. If the protocol is known, it is returned as a WellDefinedProtocol. If the protocol
 * is specified in the URL, it is given as a slice and if it is not specified, the `unknown` field
 * is returned. The result is a view into `npaStr` which must, consequently, remain stable.
 *
 * This mirrors the `correctProtocol` function in `hosted-git-info/parse-url.js`.
 */
function normalizeProtocol(npaStr: Bytes): UrlProtocolPair {
  let firstColonIdx: i32 = -1;
  const idx = immutableIndexOfChar(npaStr, ch(":"));
  if (idx !== null) firstColonIdx = idx;
  // The cast here is safe -- first_colon_idx is guaranteed to be [-1, infty)
  const protoSlice = cut(npaStr, 0, (firstColonIdx + 1) | 0);
  const urlProtocol = wellDefinedProtocolFromStringWithColon(protoSlice);
  if (urlProtocol !== null) {
    // We need to slice off the protocol from the string. Note there are two very annoying
    // cases -- one where the protocol string is foo://bar and one where it is foo:bar.
    const postColon = substring(npaStr, (firstColonIdx + 1) | 0, null);
    return new UrlProtocolPair(
      { kind: UrlProtocolPairUrlKind.Unmanaged, value: startsWithText(postColon, "//") ? cut(postColon, 2) : postColon },
      { kind: UrlProtocolKind.WellFormed, value: urlProtocol },
    );
  }
  // Now we search for the @ character to see if we have a user@host:path GIT+SSH style URL.
  const firstAtIdx = immutableIndexOfChar(npaStr, ch("@"));
  if (firstAtIdx !== null) {
    // We have an @ in the string
    if (firstColonIdx !== -1) {
      // We have a : in the string.
      if (firstAtIdx > firstColonIdx) {
        // The @ is after the :, so we have something like user:pass@host which is a valid
        // URL. and should be promoted to git_plus_ssh. It's guaranteed that the issue is
        // not that we have proto://user@host:path because we would've caught that above.
        // Otherwise we have something like user@host:path which is also a valid URL.
        // Things are, however, different, since we don't really know what the protocol is.
        // Remember, we would've hit the proto://user@host:path above.
        // NOTE(markovejnovic): I don't, at this moment, understand how exactly
        // hosted-git-info and npm-package-arg handle this "unknown" protocol as of now.
        // We can't really guess either -- there's no :// which comes before @
        // Something like user@host which is also a valid URL. Since no :, that means that the
        // URL is as good as it gets. No need to slice.
        return new UrlProtocolPair(
          { kind: UrlProtocolPairUrlKind.Unmanaged, value: npaStr },
          { kind: UrlProtocolKind.WellFormed, value: WellDefinedProtocol.GitPlusSsh },
        );
      }
      return new UrlProtocolPair({ kind: UrlProtocolPairUrlKind.Unmanaged, value: npaStr }, { kind: UrlProtocolKind.Unknown });
    }
    return new UrlProtocolPair(
      { kind: UrlProtocolPairUrlKind.Unmanaged, value: npaStr },
      { kind: UrlProtocolKind.WellFormed, value: WellDefinedProtocol.GitPlusSsh },
    );
  }
  // The next thing we can try is to search for the double slash and treat this protocol as a
  // custom one.
  //
  // NOTE(markovejnovic): I also think this is wrong in parse-url.js.
  // They:
  // 1. Test the protocol against known protocols (which is fine)
  // 2. Then, if not found, they go through that hoop of checking for @ and : guessing if it is a
  //    git+ssh URL or not
  // 3. And finally, they search for ://.
  //
  // The last two steps feel like they should happen in reverse order:
  //
  // If I have a foobar://user:host@path URL (and foobar is not given as a known protocol), their
  // implementation will not report this as a foobar protocol, but rather as
  // git+ssh://foobar://user:host@path which, I think, is wrong.
  //
  // I even tested it: https://tinyurl.com/5y4e6zrw
  //
  // Our goal is to be bug-for-bug compatible, at least for now, so this is how I re-implemented
  // it.
  const maybeDupSlashIdx = indexOf(npaStr, letters("//"));
  if (maybeDupSlashIdx !== null) {
    if (maybeDupSlashIdx === ((firstColonIdx + 1) | 0)) {
      return new UrlProtocolPair(
        { kind: UrlProtocolPairUrlKind.Unmanaged, value: substring(npaStr, maybeDupSlashIdx + 2, null) },
        { kind: UrlProtocolKind.Custom, value: cut(npaStr, 0, maybeDupSlashIdx) },
      );
    }
  }
  // Well, otherwise we have to split the original URL into two pieces,
  // right at the colon.
  if (firstColonIdx !== -1) {
    const start = (firstColonIdx + 1) | 0;
    const x = (firstColonIdx + 1) | 0;
    // Well we couldn't figure out anything.
    return new UrlProtocolPair(
      { kind: UrlProtocolPairUrlKind.Unmanaged, value: substring(npaStr, start, null) },
      { kind: UrlProtocolKind.Custom, value: cut(npaStr, 0, x) },
    );
  }
  return new UrlProtocolPair({ kind: UrlProtocolPairUrlKind.Unmanaged, value: npaStr }, { kind: UrlProtocolKind.Unknown });
}

/**
 * Attempt to correct an scp-style URL into a proper URL, parsable with jsc.URL.
 *
 * This function assumes that the input is an scp-style URL.
 */
function correctUrl(urlProtoPair: UrlProtocolPair): UrlProtocolPair {
  const atIdx = lastIndexBeforeChar(urlProtoPair.urlSlice(), ch("@"), ch("#")) ?? -1;
  const colIdx = lastIndexBeforeChar(urlProtoPair.urlSlice(), ch(":"), ch("#")) ?? -1;
  if (colIdx > atIdx) {
    const duped = kept(urlProtoPair.urlSlice());
    duped[colIdx] = ch("/");
    return new UrlProtocolPair(
      { kind: UrlProtocolPairUrlKind.Managed, value: duped },
      { kind: UrlProtocolKind.WellFormed, value: WellDefinedProtocol.GitPlusSsh },
    );
  }
  const protocol: UrlProtocol =
    colIdx === -1 && urlProtoPair.protocol.kind === UrlProtocolKind.Unknown
      ? { kind: UrlProtocolKind.WellFormed, value: WellDefinedProtocol.GitPlusSsh }
      : urlProtoPair.protocol;
  return new UrlProtocolPair(cloneUrlProtocolPairUrl(urlProtoPair.url), protocol);
}

function strFromHostProvider(hostProvider: HostProvider): string {
  "use inline";
  switch (hostProvider) {
    case HostProvider.Bitbucket:
      return "bitbucket";
    case HostProvider.Gist:
      return "gist";
    case HostProvider.Github:
      return "github";
    case HostProvider.Gitlab:
      return "gitlab";
    default:
      return "sourcehut";
  }
}

/**
 * This enumeration encapsulates all known host providers and their configurations.
 *
 * Providers each have different configuration fields and, on top of that, have different
 * mechanisms for formatting URLs. For example, GitHub will format SSH URLs as
 * `git+ssh://git@${domain}/${user}/${project}.git${maybeJoin('#', committish)}`, while `gist`
 * will format URLs as `git+ssh://git@${domain}/${project}.git${maybeJoin('#', committish)}`. This
 * structure encapsulates the differences between providers and how they handle all of that.
 *
 * Effectively, this enumeration acts as a registry of all known providers and a vtable for
 * jumping between different behavior for different providers.
 */
export const enum HostProvider {
  Bitbucket,
  Gist,
  Github,
  Gitlab,
  Sourcehut,
}

const HOST_PROVIDER_ALL: [HostProvider, HostProvider, HostProvider, HostProvider, HostProvider] = [
  HostProvider.Bitbucket,
  HostProvider.Gist,
  HostProvider.Github,
  HostProvider.Gitlab,
  HostProvider.Sourcehut,
];

function hostProviderExtract(self: HostProvider, url: Url): Pinned<ExtractResult> | null | ThrownHostedGitInfoError {
  "use inline";
  const result = at5(configs(), self).formatExtract(url);
  if (result instanceof ThrownHostedGitInfoError) return result;
  return result;
}

/** Return the string representation of the provider. */
export function hostProviderTypeStr(self: HostProvider): string {
  "use inline";
  return strFromHostProvider(self);
}

function hostProviderShortcut(self: HostProvider): Bytes {
  return at5(configs(), self).shortcut;
}

export function hostProviderDomain(self: HostProvider): Bytes {
  return at5(configs(), self).domain;
}

function hostProviderShortcutWithoutColon(self: HostProvider): Bytes {
  "use inline";
  const shct = hostProviderShortcut(self);
  return cut(shct, 0, shct.length - 1);
}

/**
 * Find the appropriate host provider by its shortcut (e.g. "github:").
 *
 * The second parameter allows you to declare whether the given string includes the protocol:
 * colon or not.
 */
export function hostProviderFromShortcut(shortcutStr: Bytes, withColon: boolean): HostProvider | null {
  const all: Lasting<HostProvider[]> = [
    HOST_PROVIDER_ALL[0],
    HOST_PROVIDER_ALL[1],
    HOST_PROVIDER_ALL[2],
    HOST_PROVIDER_ALL[3],
    HOST_PROVIDER_ALL[4],
  ];
  for (const provider of all) {
    const shortcutMatches = withColon
      ? isSame(hostProviderShortcut(provider), shortcutStr)
      : isSame(hostProviderShortcutWithoutColon(provider), shortcutStr);
    if (shortcutMatches) return provider;
  }
  return null;
}

/** Find the appropriate host provider by its domain (e.g. "github.com"). */
export function hostProviderFromDomain(domainStr: Bytes): HostProvider | null {
  let found: HostProvider | null = null;
  for (const item of [
    HOST_PROVIDER_ALL[0],
    HOST_PROVIDER_ALL[1],
    HOST_PROVIDER_ALL[2],
    HOST_PROVIDER_ALL[3],
    HOST_PROVIDER_ALL[4],
  ] as const) {
    if (isSame(hostProviderDomain(item), domainStr)) {
      found = item;
      break;
    }
  }
  return found;
}

/** Parse a URL and return the appropriate host provider, if any. */
function hostProviderFromUrl(url: Url): HostProvider | null {
  const protoStr = urlProtocol(url);
  // Try shortcut first (github:, gitlab:, etc.)
  const provider = hostProviderFromShortcut(protoStr.byteSlice(), false);
  if (provider !== null) return provider;
  return hostProviderFromUrlDomain(url);
}

/** Given a URL, use the domain in the URL to find the appropriate host provider. */
function hostProviderFromUrlDomain(url: Url): HostProvider | null {
  const hostnameStr = urlHostname(url);
  const hostnameUtf8 = hostnameStr.toUtf8();
  const hostname = withoutPrefix(utf8BytesSlice(hostnameUtf8), letters("www."));
  return hostProviderFromDomain(hostname);
}

class Config implements Value {
  constructor(
    readonly domain: Bytes,
    readonly shortcut: Bytes,
    readonly formatExtract: (a: Url) => Pinned<ExtractResult> | null | ThrownHostedGitInfoError,
  ) {}
}

class ExtractResult implements Value {
  constructor(
    readonly user: [usize, usize] | null,
    readonly project: [usize, usize],
    readonly committish: [usize, usize] | null,
    public _ownedBuffer: Bytes | null,
  ) {}

  /**
   * Return the buffer which owns this Result and the allocator responsible for
   * freeing it.
   *
   * Same semantics as C++ STL. Safe-to-deinit Result after this, not safe to
   * use it.
   */
  moveOut(this: Pinned<ExtractResult>): Bytes {
    "use inline";
    const buffer = this._ownedBuffer;
    this._ownedBuffer = null;
    if (buffer === null) unreachable();
    return buffer;
  }
}

/** Percent-decodes the parts into one owned buffer. */
function buildResult(user: Bytes | null, project: Bytes, committish: Bytes | null): Pinned<ExtractResult> | ThrownHostedGitInfoError {
  const sb = StringBuilder.default();
  if (user !== null) sb.count(user);
  sb.count(project);
  if (committish !== null) sb.count(committish);
  sb.allocate();
  let userSlice: [usize, usize] | null;
  if (user !== null) {
    const result = HostedGitInfo.decodeAndAppend(sb, user);
    if (result instanceof ThrownHostedGitInfoError) return result;
    userSlice = result;
  } else {
    userSlice = null;
  }
  const projectSlice = HostedGitInfo.decodeAndAppend(sb, project);
  if (projectSlice instanceof ThrownHostedGitInfoError) return projectSlice;
  let committishSlice: [usize, usize] | null;
  if (committish !== null) {
    const decodeAndAppend = HostedGitInfo.decodeAndAppend(sb, committish);
    if (decodeAndAppend instanceof ThrownHostedGitInfoError) return decodeAndAppend;
    committishSlice = decodeAndAppend;
  } else {
    committishSlice = null;
  }
  return new ExtractResult(userSlice, projectSlice, committishSlice, /* _ownedBuffer */ sb.moveToSlice());
}

/** `/user/project[.git][/aux]` with the committish in the fragment. */
function userProjectCommittish(
  url: Url,
  rejectAux: Bytes,
  userOptional: boolean,
  errorAsNone: boolean,
): Pinned<ExtractResult> | null | ThrownHostedGitInfoError {
  const pathnameOwned = pinned(encodedSliceToOwnedSlice(urlPathname(url)));
  const pathname = trimPrefix(pathnameOwned.bytes(), letters("/"));
  const iter = split(pathname, letters("/"));
  const userPart = iter.next();
  if (userPart === null) return null;
  let userPart2 = userPart;
  let projectPart = iter.next();
  const bytes = iter.next();
  if (bytes !== null && isSame(bytes, rejectAux)) return null;
  if (userOptional) {
    if (projectPart === null || projectPart.length === 0) {
      projectPart = userPart2;
      userPart2 = NOTHING;
    }
  }
  if (projectPart === null) return null;
  const project = trimSuffix(projectPart, letters(".git"));
  if (project.length === 0) return null;
  let user: Bytes | null;
  if (userPart2.length === 0) {
    if (!userOptional) return null;
    user = null;
  } else {
    user = userPart2;
  }
  const fragmentStr = urlFragmentIdentifier(url);
  const fragmentUtf8 = encodedSliceToUtf8(fragmentStr);
  const fragment = utf8BytesSlice(fragmentUtf8);
  const committish = fragment.length !== 0 ? fragment : null;
  const result = buildResult(user, project, committish);
  if (!(result instanceof ThrownHostedGitInfoError)) return result;
  if (result instanceof ThrownHostedGitInfoError && errorAsNone) return null;
  if (!(result instanceof ThrownHostedGitInfoError)) unreachable();
  const err = result.error;
  return new ThrownHostedGitInfoError(err);
}

function github(url: Url): Pinned<ExtractResult> | null | ThrownHostedGitInfoError {
  const pathnameOwned = pinned(encodedSliceToOwnedSlice(urlPathname(url)));
  const pathname = trimPrefix(pathnameOwned.bytes(), letters("/"));
  const iter = split(pathname, letters("/"));
  const userPart = iter.next();
  if (userPart === null) return null;
  const projectPart = iter.next();
  if (projectPart === null) return null;
  const typePart = iter.next();
  const committishPart = iter.next();
  const project = trimSuffix(projectPart, letters(".git"));
  if (userPart.length === 0 || project.length === 0) return null;
  // Only `/tree/<committish>` is a github URL that we understand.
  if (typePart !== null) {
    if (!isText(typePart, "tree")) return null;
  }
  let fragmentUtf8: Utf8Bytes;
  // Owns the fragment that `committish` borrows.
  let committish: Bytes | null;
  if (typePart === null) {
    fragmentUtf8 = encodedSliceToUtf8(urlFragmentIdentifier(url));
    const fragment = utf8BytesSlice(fragmentUtf8);
    if (fragment.length !== 0) committish = fragment;
    else committish = null;
  } else {
    committish = committishPart;
  }
  const result = buildResult(userPart, project, committish);
  if (result instanceof ThrownHostedGitInfoError) return result;
  return result;
}

function bitbucket(url: Url): Pinned<ExtractResult> | null | ThrownHostedGitInfoError {
  "use inline";
  const result = userProjectCommittish(url, letters("get"), false, false);
  if (result instanceof ThrownHostedGitInfoError) return result;
  return result;
}

function gitlab(url: Url): Pinned<ExtractResult> | null | ThrownHostedGitInfoError {
  const pathnameOwned = pinned(encodedSliceToOwnedSlice(urlPathname(url)));
  const pathname = trimPrefix(pathnameOwned.bytes(), letters("/"));
  if (indexOf(pathname, letters("/-/")) !== null || indexOf(pathname, letters("/archive.tar.gz")) !== null) return null;
  const endSlash = immutableLastIndexOfChar(pathname, ch("/"));
  if (endSlash === null) return null;
  const projectPart = cut(pathname, endSlash + 1);
  const userPart = cut(pathname, 0, endSlash);
  const project = trimSuffix(projectPart, letters(".git"));
  if (userPart.length === 0 || project.length === 0) return null;
  const fragmentStr = urlFragmentIdentifier(url);
  const fragmentUtf8 = encodedSliceToUtf8(fragmentStr);
  const committish = utf8BytesSlice(fragmentUtf8);
  const sb = StringBuilder.default();
  sb.count(userPart);
  sb.count(project);
  if (committish.length !== 0) sb.count(committish);
  sb.allocate();
  const userSlice = HostedGitInfo.decodeAndAppend(sb, userPart);
  if (userSlice instanceof ThrownHostedGitInfoError) return userSlice;
  const projectSlice = HostedGitInfo.decodeAndAppend(sb, project);
  if (projectSlice instanceof ThrownHostedGitInfoError) return projectSlice;
  let committishSlice: [usize, usize] | null;
  if (committish.length !== 0) {
    const decodeAndAppend = HostedGitInfo.decodeAndAppend(sb, committish);
    if (!!(decodeAndAppend instanceof ThrownHostedGitInfoError)) return null;
    committishSlice = decodeAndAppend;
  } else {
    committishSlice = null;
  }
  return new ExtractResult(userSlice, projectSlice, committishSlice, /* _ownedBuffer */ sb.moveToSlice());
}

function gist(url: Url): Pinned<ExtractResult> | null | ThrownHostedGitInfoError {
  "use inline";
  const result = userProjectCommittish(url, letters("raw"), true, true);
  if (result instanceof ThrownHostedGitInfoError) return result;
  return result;
}

function sourcehut(url: Url): Pinned<ExtractResult> | null | ThrownHostedGitInfoError {
  "use inline";
  const result = userProjectCommittish(url, letters("archive"), false, true);
  if (result instanceof ThrownHostedGitInfoError) return result;
  return result;
}

function configs(): [Config, Config, Config, Config, Config] {
  makeOnce(CONFIGS, 0, () => {
    const config = new Config(letters("bitbucket.org"), letters("bitbucket:"), bitbucket);
    const config2 = new Config(letters("gist.github.com"), letters("gist:"), gist);
    const config3 = new Config(letters("github.com"), letters("github:"), github);
    return [
      config,
      config2,
      config3,
      new Config(letters("gitlab.com"), letters("gitlab:"), gitlab),
      new Config(letters("git.sr.ht"), letters("sourcehut:"), sourcehut),
    ];
  });
  catchUp();
  return CONFIGS[0]!;
}

const CONFIGS: Lasting<([Config, Config, Config, Config, Config] | null)[]> = only<[Config, Config, Config, Config, Config] | null>(null);

export class ThrownHostedGitInfoError implements Value {
  constructor(readonly error: HostedGitInfoError) {}
}

export class ThrownParseUrlError implements Value {
  constructor(readonly error: ParseUrlError) {}
}
