"use on demand";
import { Ref } from "../../../../rust/core.ts";
import { groupsOfPart, partAt, partsMatch, setPart, setPartsOfUrl } from "../../../../rust/patterns.ts";
import type { Url } from "../../../../url/url.ts";
import type { CoreString } from "../../../bun-core/string/index.ts";
import {
  URLPatternComponentResult,
  type URLPatternInput,
  URLPatternInputKind,
  URLPatternResult,
} from "../../../codegen/generated-bindgen-bun-runtime.ts";
import { jsWrapperAsValue, via_bindgenErrorPending_ThrownJsError } from "../../../jsc/bindgen.ts";
import { string_TextOf, textOfSlice } from "../../core/string.ts";
import { jsValueAny, jsValueOf } from "../../jsc/js-value.ts";
import { callCheckSlow } from "../../jsc/top-exception-scope.ts";
import { type Text, textGet } from "../../../runtime/webcore/url-pattern/canonicalize.ts";
import { Inputs, Kind, type URLPattern } from "../../../runtime/webcore/urlpattern.ts";

const IS_MATCH_TABLE: Lasting<Kind[]> = [
  Kind.Protocol,
  Kind.Username,
  Kind.Password,
  Kind.Hostname,
  Kind.Pathname,
  Kind.Port,
  Kind.Search,
  Kind.Hash,
];

function isMatch(this_: unknown, inputs: Inputs, notes: boolean): boolean {
  const input = inputs.input;
  const isOfUrl = input !== null && input.kind === URLPatternInputKind.String;
  const { input: x, baseUrl: x2 } = inputs;
  if (x !== null && x.kind === URLPatternInputKind.String && x2 === null) {
    const url = x.value;
    if (!setPartsOfUrl(string_TextOf(url))) return false;
  } else {
    let storage: Url | null = null;
    let texts: Lasting<Text[]> | null = null;
    const ref = new Ref<Url | null>(storage);
    const ref2 = new Ref<Lasting<Text[]> | null>(texts);
    try {
      inputs.parseUrl(ref, ref2);
    } finally {
      storage = ref.value;
      texts = ref2.value;
    }
    if (texts === null) return false;
    for (const kind of IS_MATCH_TABLE) setPart(kind, textOfSlice(textGet(texts[kind])));
  }
  const wrapper = jsValueAny(jsWrapperAsValue(this_));
  return via_bindgenErrorPending_ThrownJsError(() => callCheckSlow<boolean>(() => partsMatch(wrapper, isOfUrl, notes)));
}

export function test(given: URLPattern, this_: unknown, input: URLPatternInput | null, baseUrl: CoreString | null): boolean {
  return isMatch(this_, new Inputs(input, baseUrl), false);
}

export function exec(
  it: URLPattern,
  this_: unknown,
  input: URLPatternInput | null,
  baseUrl: CoreString | null,
): Pinned<URLPatternResult> | null {
  const inputs = new Inputs(input, baseUrl);
  if (!isMatch(this_, inputs, true)) return null;
  const result = (kind: Kind): URLPatternComponentResult => {
    const start = it.groupNamesOf[kind][0];
    const end = it.groupNamesOf[kind][1];
    const groups = groupsOfPart(kind, end - start, i => string_TextOf(it.groupNames[start + i]));
    return new URLPatternComponentResult(jsValueOf(partAt(kind)), jsValueOf(groups));
  };
  const protocol = result(Kind.Protocol);
  const username = result(Kind.Username);
  const password = result(Kind.Password);
  const hostname = result(Kind.Hostname);
  const port = result(Kind.Port);
  const pathname = result(Kind.Pathname);
  const search = result(Kind.Search);
  const hash = result(Kind.Hash);
  const inputs2 = inputs.intoJs(this_);
  return new URLPatternResult(inputs2, protocol, username, password, hostname, port, pathname, search, hash);
}
