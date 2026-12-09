"use on demand";
import { Ref } from "../../../../rust/core.ts";
import { vecOf } from "../../../../rust/vec.ts";
import type { Url } from "../../../../url/url.ts";
import { ch, letters } from "dough";
import { immutableLastIndexOfChar } from "../../../bun-core/string/immutable.ts";
import { type CoreString, encodedSliceStartsWithAscii, encodedSliceToUtf8, utf8BytesSlice } from "../../../bun-core/string/index.ts";
import type { URLPatternInit } from "../../../codegen/generated-bindgen-bun-runtime.ts";
import { EncodedSlice } from "../../../model/core/string.ts";
import {
  type Encoding,
  EncodingKind,
  type Text,
  TextKind,
  canonicalizeConcat,
  defaultPort,
  encodingCanonicalize,
  encodingOfPathname,
  encodingWithoutDelimiter,
  textComponentOf,
  textGet,
} from "./canonicalize.ts";
import { escapePatternString } from "./parser.ts";
import { Kind, PatternErrorKind, ThrownPatternError } from "../urlpattern.ts";
import { parsedFromString, urlHasOpaquePath, urlPathname } from "../../../url/index.ts";

export const enum InitType {
  Pattern,
  Url,
}

export class Init implements Value {
  constructor(
    readonly components: Inline<Lasting<(EncodedSlice | null)[]>, 8>,
    readonly baseUrl: CoreString | null,
  ) {}

  static default(): Pinned<Init> {
    "use inline";
    return new Init([null, null, null, null, null, null, null, null], null);
  }

  static from(init: Pinned<URLPatternInit>): Pinned<Init> {
    const protocol = init.protocol;
    const encodedSlice = protocol !== null ? protocol.toEncodedSlice() : null;
    const username = init.username;
    const encodedSlice2 = username !== null ? username.toEncodedSlice() : null;
    const password = init.password;
    const encodedSlice3 = password !== null ? password.toEncodedSlice() : null;
    const hostname = init.hostname;
    const encodedSlice4 = hostname !== null ? hostname.toEncodedSlice() : null;
    const pathname = init.pathname;
    const encodedSlice5 = pathname !== null ? pathname.toEncodedSlice() : null;
    const port = init.port;
    const encodedSlice6 = port !== null ? port.toEncodedSlice() : null;
    const search = init.search;
    const encodedSlice7 = search !== null ? search.toEncodedSlice() : null;
    const hash = init.hash;
    const encodedSlice8 = hash !== null ? hash.toEncodedSlice() : null;
    return new Init(
      [encodedSlice, encodedSlice2, encodedSlice3, encodedSlice4, encodedSlice5, encodedSlice6, encodedSlice7, encodedSlice8],
      init.baseUrl,
    );
  }

  /** Whether a component that is missing comes from the base URL. */
  inherits(this: Pinned<Init>, kind: Kind, type: InitType): boolean {
    let kinds: Lasting<Kind[]>;
    switch (kind) {
      case Kind.Username:
        if (type === InitType.Pattern) return false;
        kinds = [Kind.Protocol, Kind.Hostname, Kind.Port];
        break;
      case Kind.Password:
        if (type === InitType.Pattern) return false;
        kinds = [Kind.Protocol, Kind.Hostname, Kind.Port, Kind.Username];
        break;
      case Kind.Protocol:
        kinds = [];
        break;
      case Kind.Hostname:
        kinds = [Kind.Protocol];
        break;
      case Kind.Port:
        kinds = [Kind.Protocol, Kind.Hostname];
        break;
      case Kind.Pathname:
        kinds = [Kind.Protocol, Kind.Hostname, Kind.Port];
        break;
      case Kind.Search:
        kinds = [Kind.Protocol, Kind.Hostname, Kind.Port, Kind.Pathname];
        break;
      default:
        kinds = [Kind.Protocol, Kind.Hostname, Kind.Port, Kind.Pathname, Kind.Search];
        break;
    }
    return kinds.every(x => this.components[x] === null);
  }

  /** <https://urlpattern.spec.whatwg.org/#process-a-urlpatterninit>. `storage` takes the base URL. What is missing stays as it is in `result`. */
  process(this: Pinned<Init>, type: InitType, storage: Ref<Url | null>, result: Lasting<Text[]>): void {
    const str = this.baseUrl;
    const baseUrl2 = str !== null ? parsedFromString(str) : undefined;
    if (baseUrl2 !== undefined && baseUrl2 === null) {
      throw new ThrownPatternError({ kind: PatternErrorKind.Type, value: "Invalid baseURL." });
    }
    let baseUrl: Url | null;
    if (baseUrl2 !== undefined && baseUrl2 !== null) {
      storage.value = baseUrl2 as Url | null;
      baseUrl = storage.value!;
    } else {
      baseUrl = null;
    }
    for (let i = 0; i < 8; i++) {
      const kind = i as Kind;
      const pathname = this.components[i];
      if (pathname === null) {
        if (baseUrl !== null && this.inherits(kind, type)) {
          const inherited = textComponentOf(baseUrl, kind);
          const next = initTypeProcessBaseUrlString(type, inherited);
          result[kind] = next;
        }
        continue;
      }
      let encoding: Encoding;
      switch (kind) {
        case Kind.Protocol:
          encoding = { kind: EncodingKind.Protocol };
          break;
        case Kind.Username:
          encoding = { kind: EncodingKind.Username };
          break;
        case Kind.Password:
          encoding = { kind: EncodingKind.Password };
          break;
        case Kind.Hostname:
          encoding = { kind: EncodingKind.Hostname };
          break;
        case Kind.Pathname:
          encoding = encodingOfPathname(textGet(result[Kind.Protocol]));
          break;
        case Kind.Port:
          encoding = { kind: EncodingKind.Port, default_: defaultPort(textGet(result[Kind.Protocol])) };
          break;
        case Kind.Search:
          encoding = { kind: EncodingKind.Search };
          break;
        default:
          encoding = { kind: EncodingKind.Hash };
          break;
      }
      let value: Text;
      if (kind === Kind.Pathname && baseUrl !== null) value = initTypeResolvePathname(type, pathname, baseUrl);
      else if (type === InitType.Pattern) value = { kind: TextKind.Borrowed, value: encodingWithoutDelimiter(encoding, pathname) };
      else value = { kind: TextKind.Borrowed, value: pathname };
      const next = type === InitType.Pattern ? value : encodingCanonicalize(encoding, textGet(value));
      result[kind] = next;
    }
  }
}

/** <https://urlpattern.spec.whatwg.org/#process-a-base-url-string> */
function initTypeProcessBaseUrlString(self: InitType, text: Text): Text {
  if (self === InitType.Pattern) {
    return { kind: TextKind.Owned, value: escapePatternString(utf8BytesSlice(encodedSliceToUtf8(textGet(text)))) };
  }
  return text;
}

/** <https://urlpattern.spec.whatwg.org/#is-an-absolute-pathname> */
function initTypeIsAbsolutePathname(self: InitType, pathname: EncodedSlice): boolean {
  "use inline";
  return (
    encodedSliceStartsWithAscii(pathname, letters("/")) ||
    (self === InitType.Pattern &&
      (encodedSliceStartsWithAscii(pathname, letters("\\/")) || encodedSliceStartsWithAscii(pathname, letters("{/"))))
  );
}

function initTypeResolvePathname(self: InitType, pathname: EncodedSlice, baseUrl: Url): Text {
  if (!urlHasOpaquePath(baseUrl) && !initTypeIsAbsolutePathname(self, pathname)) {
    const basePath = initTypeProcessBaseUrlString(self, { kind: TextKind.Borrowed, value: urlPathname(baseUrl) });
    const basePath2 = encodedSliceToUtf8(textGet(basePath));
    const slash = immutableLastIndexOfChar(utf8BytesSlice(basePath2), ch("/"));
    if (slash !== null) {
      const directory = EncodedSlice.latin1(utf8BytesSlice(basePath2).subarray(0, slash + 1));
      const all: Lasting<EncodedSlice[]> = [directory, pathname];
      return { kind: TextKind.Owned, value: canonicalizeConcat(vecOf(all).all()) };
    }
  }
  return { kind: TextKind.Borrowed, value: pathname };
}
