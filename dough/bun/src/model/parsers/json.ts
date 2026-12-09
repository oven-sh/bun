"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { isWithin } from "../../../rust/pointers.ts";
import { ThrownParsersErrorError } from "../../ahead.ts";
import type { Log, Source } from "../../ast/index.ts";
import { cowDeref_U8s } from "../alloc/borrow.ts";
import { allocSliceCopy2 } from "../alloc/mimalloc-arena.ts";
import { IS_PASSING } from "./json-stage2.ts";
import {
  type JSONOptions,
  type Materializer,
  type PackageJSONVersionChecker,
  type ParseOutput,
  ParsedJson,
  parseClassic as parsersJsonParseClassic,
} from "../../parsers/json.ts";

export function parseClassic(
  source: Pinned<Source>,
  log: Log,
  opts: JSONOptions,
  checkLen: boolean,
): ParseOutput | ThrownParsersErrorError {
  const localkey = IS_PASSING();
  localkey.value = cowDeref_U8s(source.contents).length < 0x100000;
  const result = parsersJsonParseClassic(source, log, opts, checkLen);
  const localkey2 = IS_PASSING();
  localkey2.value = false;
  if (result instanceof ThrownParsersErrorError) return result;
  return result;
}

export function parseNpmManifest(source: Pinned<Source>, log: Log): ParsedJson | ThrownParsersErrorError {
  const localkey = IS_PASSING();
  localkey.value = true;
  const result = ParsedJson.parseNpmManifest(source, log);
  const localkey2 = IS_PASSING();
  localkey2.value = false;
  if (result instanceof ThrownParsersErrorError) return result;
  return result;
}

export function parse(it: PackageJSONVersionChecker): true | ThrownParsersErrorError {
  const localkey = IS_PASSING();
  localkey.value = true;
  const result = it.parse();
  const localkey2 = IS_PASSING();
  localkey2.value = false;
  if (result instanceof ThrownParsersErrorError) return result;
  return true;
}

export function rehome(it: Pinned<Materializer>, bytes: Bytes): Bytes {
  "use inline";
  if (isWithin(bytes, it.contents)) return bytes;
  return allocSliceCopy2(bytes);
}
