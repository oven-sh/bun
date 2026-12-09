"use dough";
import { coder } from "./zlib-base.ts";

export const BrotliCompress = coder("BrotliCompress", options => $$brotliCoding(true, options), 1, 2, 3), BrotliDecompress = coder("BrotliDecompress", options => $$brotliCoding(false, options), 1, 2, 3);
export const createBrotliCompress = options => new BrotliCompress(options), createBrotliDecompress = options => new BrotliDecompress(options);

$$noteScript("createBrotliDecompress", createBrotliDecompress);
