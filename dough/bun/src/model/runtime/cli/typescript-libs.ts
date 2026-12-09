"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { decompressAlloc } from "../../zstd.ts";
import { ThrownZstdError } from "../../../zstd/index.ts";

export function decompressFrames(frames: Bytes): Pinned<Buf> | null {
  return orNull(() => decompressAlloc(frames), ThrownZstdError);
}
