import { $Coding } from "./for-zlib.ts";
import { $brotliContext } from "./node-zlib-brotli.ts";

export function $$brotliCoding(packs: boolean, options: unknown): $Coding {
  return new $Coding($brotliContext(packs, options));
}
