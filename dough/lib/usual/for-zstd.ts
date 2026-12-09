import { $Coding } from "./for-zlib.ts";
import { $zstdContext } from "./node-zlib-zstd.ts";

export function $$zstdCoding(packs: boolean, options: unknown): $Coding {
  return new $Coding($zstdContext(packs, options));
}
