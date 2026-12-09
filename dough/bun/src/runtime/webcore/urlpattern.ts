"use on demand";
import { Ref, unreachable } from "../../../rust/core.ts";
import { checkedAddU16, checkedMulU16, fromU32, toDigit } from "../../../rust/integers.ts";
import { Vec, madeTimes, pinned, vecOf } from "../../../rust/vec.ts";
import type { Url } from "../../../url/url.ts";
import { ch, letters } from "dough";
import {
  EncodingKind,
  Init,
  InitType,
  OPTIONS_DEFAULT,
  OPTIONS_HOSTNAME,
  OPTIONS_PATHNAME,
  TEXT_EMPTY,
  TEXT_WILDCARD,
  defaultPort,
  matchesSpecialScheme,
  parse,
  textComponentOf,
  textGet,
  withoutPrefix,
} from "../../ahead.ts";
import { CoreString, encodedSliceCharAt, encodedSliceIsEmpty, encodedSliceStartsWithAscii } from "../../bun-core/string/index.ts";
import {
  type URLPatternInput,
  URLPatternInputKind,
  type URLPatternOptions,
  setHashRegExp,
  setHostnameRegExp,
  setPasswordRegExp,
  setPathnameRegExp,
  setPortRegExp,
  setProtocolRegExp,
  setSearchRegExp,
  setUsernameRegExp,
} from "../../codegen/generated-bindgen-bun-runtime.ts";
import { ThrownBindgenError } from "../../common/records.ts";
import {
  type ErrorState,
  errorFrom,
  jsHeapCreateEmptyObject,
  jsHeapTypeError,
  jsStructureCreate,
  jsWrapperCreateWithStructure,
  toJsAny_JsLocalJSValue2,
  toJsString,
} from "../../jsc/bindgen.ts";
import type { EncodedSlice } from "../../model/core/string.ts";
import { createArray } from "../../model/jsc/bindgen.ts";
import { Bun__Bindgen__URLPattern__create } from "../../model/jsc/bindgen/made.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { compile as urlPatternComponentCompile } from "../../model/runtime/webcore/url-pattern/component.ts";
import { parsedFromStringWithBase } from "../../model/url/whatwg.ts";
import type { Encoding, Text } from "./url-pattern/canonicalize.ts";
import type { Options } from "./url-pattern/parser.ts";
import { parsedFromString } from "../../url/index.ts";

/** In the order in which they are matched. */
export const enum Kind {
  Protocol,
  Username,
  Password,
  Hostname,
  Pathname,
  Port,
  Search,
  Hash,
}

export const enum PatternErrorKind {
  Type,
  /** The position after a `:` that no name follows. */
  EmptyName,
  OutOfMemory,
}
export type PatternError =
  | { readonly kind: PatternErrorKind.Type; readonly value: string }
  | { readonly kind: PatternErrorKind.EmptyName; readonly value: usize }
  | { readonly kind: PatternErrorKind.OutOfMemory };

function patternErrorIntoError(self: PatternError): ErrorState {
  "use cold";
  switch (self.kind) {
    case PatternErrorKind.Type: {
      const message = self.value;
      return jsHeapTypeError(message);
    }
    case PatternErrorKind.EmptyName: {
      const position = self.value;
      return jsHeapTypeError(`Name position ${position} is less than name start ${position}`);
    }
    case PatternErrorKind.OutOfMemory:
      return errorFrom();
  }
}

/** An optional `+`, then digits and nothing else. */
function urlPatternParseU16(text: EncodedSlice): u16 | null {
  const digits = withoutPrefix(text, ch("+"));
  if (encodedSliceIsEmpty(digits)) return null;
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, digits.len]);
  const from = ref.value[0];
  const end = ref.value[1];
  let sum: u16 | null = 0;
  for (let item = from; item < end; item++) {
    if (sum === null) break;
    const f = (number: u16, index: usize): u16 | null => {
      const fromU322 = fromU32(encodedSliceCharAt(digits, index));
      if (fromU322 === null) return null;
      const digit = toDigit(fromU322, 10);
      if (digit === null) return null;
      const checkedMulU162 = checkedMulU16(number, 10);
      if (checkedMulU162 === null) return null;
      return checkedAddU16(checkedMulU162, digit & 0xffff);
    };
    sum = f(sum, item);
  }
  return sum;
}

/** <https://urlpattern.spec.whatwg.org/#hostname-pattern-is-an-ipv6-address> */
function isIpv6HostnamePattern(hostname: EncodedSlice): boolean {
  "use inline";
  return (
    hostname.len >= 2 &&
    (encodedSliceStartsWithAscii(hostname, letters("[")) ||
      encodedSliceStartsWithAscii(hostname, letters("{[")) ||
      encodedSliceStartsWithAscii(hostname, letters("\\[")))
  );
}

/** What the constructor, `test` and `exec` take. */
export class Inputs implements Value {
  constructor(
    readonly input: URLPatternInput | null,
    readonly baseUrl: CoreString | null,
  ) {}

  /** `result` borrows from the URL that `storage` takes. It stays `null` if there is no URL to match. */
  parseUrl(storage: Ref<Url | null>, result: Ref<Lasting<Text[]> | null>): void {
    const { input: init, baseUrl } = this;
    let url2: Url | null;
    if (init !== null && init.kind === URLPatternInputKind.String && baseUrl === null) {
      const url = init.value;
      url2 = parsedFromString(url);
    } else if (init !== null && init.kind === URLPatternInputKind.String && baseUrl !== null) {
      const url = init.value;
      const base = parsedFromString(baseUrl);
      url2 = base !== null ? parsedFromStringWithBase(url, base) : null;
    } else {
      if (baseUrl !== null)
        throw new ThrownBindgenError(
          jsHeapTypeError(
            "Base URL string is provided with a URLPatternInit. If URLPatternInit is provided, please use URLPatternInit.baseURL property instead",
          ),
        );
      if (baseUrl !== null) unreachable();
      result.value = madeTimes(8, () => TEXT_EMPTY());
      const texts = result.value;
      if (init !== null && init.kind === URLPatternInputKind.Init) {
        const init2 = init.value;
        let result2: true | ThrownPatternError;
        try {
          Init.from(init2).process(InitType.Url, storage, texts);
          result2 = true;
        } catch (e) {
          if (!(e instanceof ThrownPatternError)) throw e;
          result2 = e;
        }
        if (result2 instanceof ThrownPatternError) result.value = null as Lasting<Text[]> | null;
      }
      return;
    }
    storage.value = url2;
    const url = storage.value;
    if (url !== null) {
      const component = textComponentOf(storage.value!, Kind.Protocol);
      const text = textComponentOf(storage.value!, Kind.Username);
      const componentOf2 = textComponentOf(storage.value!, Kind.Password);
      const componentOf3 = textComponentOf(storage.value!, Kind.Hostname);
      const componentOf4 = textComponentOf(storage.value!, Kind.Pathname);
      const componentOf5 = textComponentOf(storage.value!, Kind.Port);
      result.value = [
        component,
        text,
        componentOf2,
        componentOf3,
        componentOf4,
        componentOf5,
        textComponentOf(storage.value!, Kind.Search),
        textComponentOf(storage.value!, Kind.Hash),
      ];
    }
  }

  intoJs(this_: unknown): JSValue {
    const input2 = this.input;
    const input =
      input2 !== null && input2.kind === URLPatternInputKind.String
        ? toJsString(input2.value)
        : input2 !== null && input2.kind === URLPatternInputKind.Init
          ? input2.value.intoJs()
          : jsHeapCreateEmptyObject();
    const baseUrl2 = this.baseUrl;
    const baseUrl = baseUrl2 !== null ? toJsString(baseUrl2) : null;
    const all: Lasting<JSValue[]> = baseUrl !== null ? [baseUrl] : [];
    const vec = pinned(new Vec<JSValue>());
    for (const item of [input] as const) vec.push(item);
    vec.add(all);
    return createArray<Lasting<JSValue[]>, JSValue>(vec.all(), toJsAny_JsLocalJSValue2);
  }
}

/** The regular expressions are in internal fields of the JS object. */
export class URLPattern {
  constructor(
    readonly patterns: Inline<Lasting<CoreString[]>, 8>,
    readonly groupNames: Lasting<CoreString[]>,
    /** In `groupNames`. */
    readonly groupNamesOf: Inline<Lasting<[u32, u32][]>, 8>,
    readonly hasRegexpGroups: boolean,
  ) {}

  static withConstructor(structure: unknown, input: URLPatternInput | null, options: URLPatternOptions): unknown {
    "use inline";
    const baseUrl: CoreString | null = null as CoreString | null;
    return URLPattern.create(structure, new Inputs(input, baseUrl), options);
  }

  static constructorWithBaseUrl(
    structure: unknown,
    input: URLPatternInput | null,
    baseUrl: CoreString,
    options: URLPatternOptions,
  ): unknown {
    "use inline";
    const baseUrl2: CoreString | null = baseUrl;
    return URLPattern.create(structure, new Inputs(input, baseUrl2), options);
  }

  /** <https://urlpattern.spec.whatwg.org/#url-pattern-create> */
  static create(structure: unknown, inputs: Inputs, options: URLPatternOptions): unknown {
    const { input: x, baseUrl } = inputs;
    let init: Pinned<Init>;
    if (x !== null && x.kind === URLPatternInputKind.String) {
      const input = x.value;
      const components = parse(input.toEncodedSlice());
      if (baseUrl === null) {
        const encodedSlice = components[Kind.Protocol];
        if (encodedSlice === null || encodedSliceIsEmpty(encodedSlice))
          throw new ThrownBindgenError(jsHeapTypeError("Relative constructor string must have additional baseURL argument."));
      }
      init = new Init(components.slice(), baseUrl);
    } else {
      if (baseUrl !== null)
        throw new ThrownBindgenError(jsHeapTypeError("Constructor with a URLPatternInit should have a null baseURL argument."));
      if (x !== null && x.kind === URLPatternInputKind.Init && baseUrl === null) {
        const init2 = x.value;
        init = Init.from(init2);
      } else {
        init = Init.default();
      }
    }
    let storage: Url | null = null;
    const texts = madeTimes(8, () => TEXT_WILDCARD());
    try {
      const ref = new Ref<Url | null>(storage);
      try {
        init.process(InitType.Pattern, ref, texts);
      } finally {
        storage = ref.value;
      }
    } catch (e) {
      if (!(e instanceof ThrownPatternError)) throw e;
      throw new ThrownBindgenError(patternErrorIntoError(e.error));
    }
    const port = urlPatternParseU16(textGet(texts[Kind.Port]));
    if (port !== null && defaultPort(textGet(texts[Kind.Protocol])) === port) texts[Kind.Port] = TEXT_EMPTY();
    const patterns: Lasting<CoreString[]> = [
      CoreString.default(),
      CoreString.default(),
      CoreString.default(),
      CoreString.default(),
      CoreString.default(),
      CoreString.default(),
      CoreString.default(),
      CoreString.default(),
    ];
    const groupNames = pinned(new Vec<CoreString>(128));
    const groupNamesOf: Lasting<[u32, u32][]> = [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ];
    let hasRegexpGroups: boolean = false;
    const compile = (kind: Kind, encoding: Encoding, options: Options): JSValue => {
      const text = textGet(texts[kind]);
      const start = groupNames.length;
      const component = viaPatternError(() => urlPatternComponentCompile(text, encoding, options, groupNames));
      patterns[kind].become(component.pattern);
      groupNamesOf[kind] = [start, groupNames.length];
      hasRegexpGroups ||= component.hasRegexpGroups;
      return component.regExp;
    };
    const protocol = compile(Kind.Protocol, { kind: EncodingKind.Protocol }, OPTIONS_DEFAULT);
    const username = compile(Kind.Username, { kind: EncodingKind.Username }, OPTIONS_DEFAULT);
    const password = compile(Kind.Password, { kind: EncodingKind.Password }, OPTIONS_DEFAULT);
    const hostname = isIpv6HostnamePattern(textGet(texts[Kind.Hostname]))
      ? compile(Kind.Hostname, { kind: EncodingKind.IPv6Hostname }, OPTIONS_HOSTNAME)
      : compile(Kind.Hostname, { kind: EncodingKind.Hostname }, OPTIONS_HOSTNAME);
    const port2 = compile(Kind.Port, { kind: EncodingKind.Port, default_: null }, OPTIONS_DEFAULT);
    const pathnameOptions = OPTIONS_PATHNAME.withIgnoreCase(options.ignoreCase);
    const options2 = OPTIONS_DEFAULT.withIgnoreCase(options.ignoreCase);
    const pathname = matchesSpecialScheme(protocol)
      ? compile(Kind.Pathname, { kind: EncodingKind.Pathname }, pathnameOptions)
      : compile(Kind.Pathname, { kind: EncodingKind.OpaquePathname }, options2);
    const search = compile(Kind.Search, { kind: EncodingKind.Search }, options2);
    const hash = compile(Kind.Hash, { kind: EncodingKind.Hash }, options2);
    const strings: Lasting<CoreString[]> = patterns.slice();
    const list = pinned(vecOf(groupNames.all()));
    const this_ = jsStructureCreate(
      structure,
      new URLPattern(/* patterns */ strings.slice(), /* groupNames */ list.all(), groupNamesOf.slice(), hasRegexpGroups),
    );
    setProtocolRegExp(this_, protocol);
    setUsernameRegExp(this_, username);
    setPasswordRegExp(this_, password);
    setHostnameRegExp(this_, hostname);
    setPortRegExp(this_, port2);
    setPathnameRegExp(this_, pathname);
    setSearchRegExp(this_, search);
    setHashRegExp(this_, hash);
    return this_;
  }

  getProtocol(): CoreString {
    return this.patterns[Kind.Protocol].clone();
  }

  getUsername(): CoreString {
    return this.patterns[Kind.Username].clone();
  }

  getPassword(): CoreString {
    return this.patterns[Kind.Password].clone();
  }

  getHostname(): CoreString {
    return this.patterns[Kind.Hostname].clone();
  }

  getPort(): CoreString {
    return this.patterns[Kind.Port].clone();
  }

  getPathname(): CoreString {
    return this.patterns[Kind.Pathname].clone();
  }

  getSearch(): CoreString {
    return this.patterns[Kind.Search].clone();
  }

  getHash(): CoreString {
    return this.patterns[Kind.Hash].clone();
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__URLPattern__create(global, structure);
  }

  static createWithStructure(structure: unknown, wrapped: URLPattern): unknown {
    "use inline";
    return jsWrapperCreateWithStructure(structure, wrapped, URLPattern);
  }
}

export class ThrownPatternError {
  constructor(readonly error: PatternError) {}
}

export function viaPatternError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownPatternError)) throw e;
    throw new ThrownBindgenError(patternErrorIntoError(e.error));
  }
}

// From src/runtime/webcore/URLPattern.rs:
// This file and those in url_pattern/ are derived from WebKit:
//
// Copyright (C) 2024 Apple Inc. All rights reserved.
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions
// are met:
// 1. Redistributions of source code must retain the above copyright
//    notice, this list of conditions and the following disclaimer.
// 2. Redistributions in binary form must reproduce the above copyright
//    notice, this list of conditions and the following disclaimer in the
//    documentation and/or other materials provided with the distribution.
//
// THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
// AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
// THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
// PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
// BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
// CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
// SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
// INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
// CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
// ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
// THE POSSIBILITY OF SUCH DAMAGE.
