"use dough";
import { coder } from "./zlib-base.ts";

export const ZstdCompress = coder("ZstdCompress", options => $$zstdCoding(true, options), 1, 2, 2), ZstdDecompress = coder("ZstdDecompress", options => $$zstdCoding(false, options), 1, 2, 2);
export const createZstdCompress = options => new ZstdCompress(options), createZstdDecompress = options => new ZstdDecompress(options);

$$noteScript("createZstdDecompress", createZstdDecompress);
