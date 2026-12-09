"use on demand";
import type { Any } from "../../../../../bun/rust/script.ts";
import { type Bytes, NOTHING, bytesOf } from "../../../../rust/bytes.ts";
import { Formatter } from "../../../../rust/formatting.ts";
import { arrayOver, callInternal } from "../../../../rust/script.ts";
import { FromFrom as LoaderFromFrom } from "../../../ast/loader.ts";
import { FromFrom as BundlerFromFrom } from "../../../bundler/index.ts";
import { loaderToMimeType } from "../../../bundler/options.ts";
import { type OutputFile, ValueKind } from "../../../bundler/output-file.ts";
import { cowDeref_U8s } from "../../alloc/borrow.ts";
import { JSVALUE_UNDEFINED, type JSValue, jsValueOf } from "../../jsc/js-value.ts";
import { u8sGiven } from "../../outside.ts";

export function toJs(file: Pinned<OutputFile>, path: Bytes | null): JSValue {
  const mime = loaderToMimeType(file.loader, [path ?? NOTHING]);
  const x = file.value;
  let bytes: Any;
  let path2: Bytes;
  switch (x.kind) {
    case ValueKind.Noop:
      return JSVALUE_UNDEFINED;
    case ValueKind.Copy: {
      const copy_ = x.value;
      bytes = undefined;
      path2 = copy_.pathname;
      break;
    }
    case ValueKind.Saved:
      bytes = undefined;
      path2 = path ?? cowDeref_U8s(file.srcPath);
      break;
    case ValueKind.Buffer:
      bytes = arrayOver(x.bytes);
      path2 = path ?? cowDeref_U8s(file.srcPath);
      break;
  }
  const loader = LoaderFromFrom(file.inputLoader);
  const kind = BundlerFromFrom(file.outputKind);
  const bytes2 = cowDeref_U8s(mime.value);
  const formatter = new Formatter();
  file.hash.fmt(formatter);
  const texts = u8sGiven(path2);
  const texts2 = u8sGiven(bytes2);
  const texts3 = u8sGiven(bytesOf(loader));
  const texts4 = u8sGiven(bytesOf(kind));
  const texts5 = u8sGiven(bytesOf(formatter.text));
  return jsValueOf(callInternal("buildArtifact", [bytes, texts, texts2, texts3, texts4, texts5]));
}
