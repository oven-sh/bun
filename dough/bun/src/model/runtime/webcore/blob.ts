"use on demand";
import { copyBlob } from "../../../../rust/blobs.ts";
import type { JsThread } from "../../../jsc/job.ts";
import type { Blob } from "../../../jsc/webcore-types.ts";
import { type JSValue, jsValueAny, jsValueOf } from "../../jsc/js-value.ts";
import { callCheckSlow } from "../../jsc/top-exception-scope.ts";
import { valueOf } from "../../jsc/webcore-types.ts";
import type { WriteFileOptions } from "../../../runtime/webcore/blob.ts";

export function writeFileWithSourceDestination(cx: JsThread, from: Blob, to: Blob, options: WriteFileOptions): JSValue {
  const optionsMode = options.mode;
  const makesPath = options.mkdirpIfNotExists ?? true;
  const mode = optionsMode !== null ? optionsMode | 0 : -1;
  return callCheckSlow<JSValue>(() => jsValueOf(copyBlob(jsValueAny(valueOf(from)), jsValueAny(valueOf(to)), makesPath, mode)));
}
