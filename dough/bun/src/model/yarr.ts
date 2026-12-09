"use on demand";
import { boxed } from "../../rust/pointers.ts";
import { Searcher, findPattern, groupsOfPattern, newPattern } from "../../rust/texts.ts";
import { textOfUnits } from "../../rust/units.ts";
import { filled, vecOf } from "../../rust/vec.ts";
import { latin1 } from "dough";
import type { CoreString } from "../bun-core/string/index.ts";
import { string_TextOf } from "./core/string.ts";
import { type Flags, type Text, TextKind, ThrownYarrError, YarrError } from "../yarr/index.ts";

function text(it: Text): string {
  "use inline";
  if (it.kind === TextKind.Latin1) return latin1(it.value);
  return textOfUnits(it.value);
}

export function ownedRegularExpressionLeak(self: Searcher): Searcher {
  return boxed<Searcher>(self).value;
}

export function regularExpressionInit(pattern: CoreString, flags: Flags): Searcher | null {
  "use inline";
  return regularExpressionWithFlags(string_TextOf(pattern), flags);
}

export function regularExpressionWithFlags(pattern: string, flags: u16): Searcher | null {
  "use inline";
  const searcher = newPattern(pattern, flags);
  if (searcher === null) return null;
  return searcher;
}

export function regularExpressionMatches(self: Searcher, within: CoreString): boolean {
  "use inline";
  return findPattern(self, string_TextOf(within), 0, vecOf(filled<u32>(2 * groupsOfPattern(self), 0)).all());
}

export function newCompiled(pattern: Text, bits: u16): Searcher {
  const searcher = newPattern(text(pattern), bits);
  if (searcher === null) throw new ThrownYarrError(YarrError.Syntax);
  return searcher;
}

export function compiledOffsetsLen(self: Searcher): usize {
  return 2 * groupsOfPattern(self);
}

export function compiledExec(self: Searcher, within: Text, start: u32, offsets: Lasting<u32[]>): boolean {
  return offsets.length >= compiledOffsetsLen(self) && findPattern(self, text(within), start, offsets);
}
