"use on demand";
import { patternOfAnything } from "../../../../../rust/patterns.ts";
import { Vec } from "../../../../../rust/vec.ts";
import { letters } from "dough";
import { Component, PartType, Parts, PatternErrorKind, ThrownPatternError, allocated } from "../../../../ahead.ts";
import { CoreString, encodedSliceEqAscii, stringViewFromEncoded } from "../../../../bun-core/string/index.ts";
import { jsHeapCreateRegExp } from "../../../../jsc/bindgen/reg-exp.ts";
import type { EncodedSlice } from "../../../core/string.ts";
import { jsValueOf } from "../../../jsc/js-value.ts";
import type { Encoding } from "../../../../runtime/webcore/url-pattern/canonicalize.ts";
import type { Options } from "../../../../runtime/webcore/url-pattern/parser.ts";
import type { PatternError } from "../../../../runtime/webcore/urlpattern.ts";
import { Flags } from "../../../../yarr/index.ts";

export function compile(input: EncodedSlice, encoding: Encoding, options: Options, names: Pinned<Vec<CoreString>>): Component {
  if (encodedSliceEqAscii(input, letters("*"))) {
    names.push(CoreString.EMPTY());
    const regExp = jsValueOf(patternOfAnything());
    return new Component(CoreString.static(letters("*")), regExp, false);
  }
  const parts = Parts.new(input, options);
  parts.parse(encoding);
  const flags: Lasting<Flags[]> = options.ignoreCase ? [Flags.UnicodeSets, Flags.IgnoreCase] : [Flags.UnicodeSets];
  const wrong: PatternError = {
    kind: PatternErrorKind.Type,
    value: "Unable to create RegExp object regular expression from provided URLPattern string.",
  };
  const regExp = jsHeapCreateRegExp(parts.toRegexp(), flags);
  if (regExp === null) throw new ThrownPatternError(wrong);
  const pattern = parts.toPatternString();
  for (const name of parts.list.all()) {
    if (name.kind === PartType.FixedText) continue;
    const partsName = parts.inputAt(name.name);
    names.push(allocated(stringViewFromEncoded(partsName).clone()));
  }
  return new Component(pattern, regExp, parts.hasRegexpGroups());
}
