"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import { Buf, concat } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { orNull } from "../../../rust/core.ts";
import { stringified } from "../../../rust/script.ts";
import { letters } from "dough";
import { type CoreString, utf8BytesSlice } from "../../bun-core/string/index.ts";
import { fdCwd } from "../../bun-core/util.ts";
import { ofText } from "../core/string.ts";
import { ThrownSourcemapErrorError } from "../../sourcemap/error.ts";
import {
  type ParseUrl,
  type ParseUrlResultHint,
  ParseUrlResultHintKind,
  findSourceMappingUrlU8,
  parseJson,
  parseUrl,
} from "../../sourcemap/index.ts";
import type { ParsedSourceMap } from "../../sourcemap/parsed-source-map.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";

export function text(it: Any): CoreString {
  return ofText(stringified(it));
}

export function mapOfBundle(path: Bytes, code: Bytes): Pinned<ParsedSourceMap> | null {
  const hint: ParseUrlResultHint = { kind: ParseUrlResultHintKind.MappingsOnly };
  const utf8Bytes = findSourceMappingUrlU8(code);
  let inline: ParseUrl | null;
  if (utf8Bytes !== null) {
    const url = parseUrl(utf8BytesSlice(utf8Bytes), hint);
    if (url instanceof ThrownSourcemapErrorError) inline = null;
    else inline = url;
  } else {
    inline = null;
  }
  const beside = (): ParseUrl | null => {
    const buf: Pinned<Buf> | null = orNull(() => File.readFromFd(fdCwd(), concat(path, letters(".map")).bytes()), ThrownSysErrorError);
    if (buf === null) return null;
    const json = parseJson(buf.bytes(), hint);
    if (json instanceof ThrownSourcemapErrorError) return null;
    return json;
  };
  const beside2 = inline ?? beside();
  if (beside2 === null) return null;
  return beside2.map;
}
