"use dough";
import { coder } from "./zlib-base.ts";

const of = name => coder(name, options => $$zlibCoding(name, options), 3, 4, 5);

export const Deflate = of("Deflate"), createDeflate = options => new Deflate(options);
export const Inflate = of("Inflate"), createInflate = options => new Inflate(options);
export const Gzip = of("Gzip"), createGzip = options => new Gzip(options);
export const Gunzip = of("Gunzip"), createGunzip = options => new Gunzip(options);
export const DeflateRaw = of("DeflateRaw"), createDeflateRaw = options => new DeflateRaw(options);
export const InflateRaw = of("InflateRaw"), createInflateRaw = options => new InflateRaw(options);
export const Unzip = of("Unzip"), createUnzip = options => new Unzip(options);

$$noteScript("createGunzip", createGunzip), $$noteScript("createInflate", createInflate);
