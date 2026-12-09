"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, startsWith } from "../../../rust/bytes.ts";
import { orNull } from "../../../rust/core.ts";
import { letters } from "dough";
import {
  PLATFORMS_ANDROID,
  PLATFORMS_DARWIN,
  PLATFORMS_FREEBSD,
  PLATFORMS_LINUX,
  PLATFORMS_WINDOWS,
  type Platforms,
} from "../builtins/table/entries.ts";
import { contains, containsChar } from "../../bun-core/string/immutable.ts";
import { fdCwd } from "../../bun-core/util.ts";
import { toNative } from "../../sema/driver/host.ts";
import { parentDirectory } from "../../sema/resolve.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";

export const HOST_ROOT: Bytes = bytesOf("/$bun/");
const HOST: string = "linux";

export function hostPlatform(): Platforms {
  "use inline";
  if (HOST === "macos") return PLATFORMS_DARWIN;
  if (HOST === "windows") return PLATFORMS_WINDOWS;
  if (HOST === "freebsd") return PLATFORMS_FREEBSD;
  if (HOST === "android") return PLATFORMS_ANDROID;
  return PLATFORMS_LINUX;
}

export function isHostPath(path: Bytes): boolean {
  "use inline";
  return 1 < path.length && path[1] === HOST_ROOT[1] && startsWith(path, HOST_ROOT);
}

export function isInNodeModules(path: Bytes): boolean {
  return contains(parentDirectory(path), letters("/node_modules/"));
}

export function readFileBytes(path: Bytes): Pinned<Buf> | null {
  const nativePath = toNative(path);
  if (containsChar(nativePath, 0)) return null;
  return orNull(() => File.readFromFd(fdCwd(), nativePath), ThrownSysErrorError);
}
