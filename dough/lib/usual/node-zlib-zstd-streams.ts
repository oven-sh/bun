import { $zstdContext } from "./node-zlib-zstd.ts";
import { $Coder } from "./node-zlib-streams.ts";

export class ZstdCompress extends $Coder {
  constructor(options?) {
    super($zstdContext(true, options), options, 1, 2);
  }
}

export function createZstdCompress(options?): ZstdCompress {
  return new ZstdCompress(options);
}

export class ZstdDecompress extends $Coder {
  constructor(options?) {
    super($zstdContext(false, options), options, 1, 2);
  }
}

export function createZstdDecompress(options?): ZstdDecompress {
  return new ZstdDecompress(options);
}
