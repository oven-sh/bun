"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { caught, unreachable } from "../../../../rust/core.ts";
import { fdCwd } from "../../../bun-core/util.ts";
import { errorToJs } from "../../../jsc/index.ts";
import { jsGlobalObjectThrowValue } from "../../../jsc/jsglobal-object.ts";
import type { Blob } from "../../../jsc/webcore-types.ts";
import { newSensitiveCString } from "../../core/util.ts";
import { ReadFromBlobErrorKind, ThrownReadFromBlobError, readFromBlobErrorFrom } from "../../../runtime/socket/sslconfig.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { File } from "../../../sys/file.ts";

export function readFromBlob(blob: Blob): Bytes {
  const path = blob.storePath();
  if (path === null) throw new ThrownReadFromBlobError({ kind: ReadFromBlobErrorKind.NotAFile });
  const result = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), path), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError) && result.length === 0)
    throw new ThrownReadFromBlobError({ kind: ReadFromBlobErrorKind.EmptyFile });
  if (!(result instanceof ThrownSysErrorError)) return newSensitiveCString(result.bytes());
  if (!(result instanceof ThrownSysErrorError)) unreachable();
  const err = result.error;
  throw new ThrownReadFromBlobError(readFromBlobErrorFrom(jsGlobalObjectThrowValue(errorToJs(err))));
}
