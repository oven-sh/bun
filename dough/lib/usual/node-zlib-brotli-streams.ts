import { $brotliContext } from "./node-zlib-brotli.ts";
import { $Coder } from "./node-zlib-streams.ts";

export class BrotliCompress extends $Coder {
  constructor(options?) {
    super($brotliContext(true, options), options, 1, 2);
  }
}

export function createBrotliCompress(options?): BrotliCompress {
  return new BrotliCompress(options);
}

export class BrotliDecompress extends $Coder {
  constructor(options?) {
    super($brotliContext(false, options), options, 1, 2);
  }
}

export function createBrotliDecompress(options?): BrotliDecompress {
  return new BrotliDecompress(options);
}
