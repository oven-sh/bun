"use dough";
import * as typed from "node:bun/hashers";
import { maker, native } from "./bun-holders.ts";

export const CryptoHasher = maker("CryptoHasher", 0, (a, b) => new typed.CryptoHasher(a, b), x => x instanceof typed.CryptoHasher, { algorithms: typed.CryptoHasher.algorithms, hash: native("hash", 2, (a, b, c) => typed.CryptoHasher.hash(a, b, c)) });
export const MD4 = maker("MD4", 0, () => new typed.MD4(), x => x instanceof typed.MD4, { byteLength: typed.MD4.byteLength, hash: native("hash", 2, (a, b) => typed.MD4.hash(a, b)) });
export const MD5 = maker("MD5", 0, () => new typed.MD5(), x => x instanceof typed.MD5, { byteLength: typed.MD5.byteLength, hash: native("hash", 2, (a, b) => typed.MD5.hash(a, b)) });
export const SHA1 = maker("SHA1", 0, () => new typed.SHA1(), x => x instanceof typed.SHA1, { byteLength: typed.SHA1.byteLength, hash: native("hash", 2, (a, b) => typed.SHA1.hash(a, b)) });
export const SHA224 = maker("SHA224", 0, () => new typed.SHA224(), x => x instanceof typed.SHA224, { byteLength: typed.SHA224.byteLength, hash: native("hash", 2, (a, b) => typed.SHA224.hash(a, b)) });
export const SHA256 = maker("SHA256", 0, () => new typed.SHA256(), x => x instanceof typed.SHA256, { byteLength: typed.SHA256.byteLength, hash: native("hash", 2, (a, b) => typed.SHA256.hash(a, b)) });
export const SHA384 = maker("SHA384", 0, () => new typed.SHA384(), x => x instanceof typed.SHA384, { byteLength: typed.SHA384.byteLength, hash: native("hash", 2, (a, b) => typed.SHA384.hash(a, b)) });
export const SHA512 = maker("SHA512", 0, () => new typed.SHA512(), x => x instanceof typed.SHA512, { byteLength: typed.SHA512.byteLength, hash: native("hash", 2, (a, b) => typed.SHA512.hash(a, b)) });
export const SHA512_256 = maker("SHA512_256", 0, () => new typed.SHA512_256(), x => x instanceof typed.SHA512_256, { byteLength: typed.SHA512_256.byteLength, hash: native("hash", 2, (a, b) => typed.SHA512_256.hash(a, b)) });
