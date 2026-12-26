import { getCiphers, getCurves } from "node:crypto";
import type { Area } from "../../src/system";

export const data: Area["data"] = {
  cipherNames: getCiphers().join(" "),
  curveNames: getCurves().join(" "),
  hasherNames: Bun.CryptoHasher.algorithms.join(" "),
};

export const patches: Area["patches"] = {
  // crypto.js takes the classes and "hash", and the rest must not load anything.
  "node/crypto": [
    [/^const StringDecoder = .*/m, ""],
    ["new StringDecoder(", `new (require("node:string_decoder").StringDecoder)(`],
    [`require("internal/streams/lazy_transform")`, `require("./crypto").LazyTransform`],
    [`require("internal/streams/writable")`, `require("./crypto").Writable`],
    [/^const \{ (defineCustomPromisifyArgs|CryptoHasher|isAnyArrayBuffer, isArrayBufferView) \} = .*/gm, ""],
    [/\$bindgen\([^)]*"normalizeEncoding"\)/, `require("./crypto").normalizeEncoding`],
    [`Symbol("kHandle")`, "$prelude.keyOfHandles()"],
    [/\$toClass\((Hash|Hmac), .*\s+Object\.assign\(\1\.prototype,/g, `require("./crypto").toHashClass($1, "$1",`],
    ["CryptoHasher.hash(", "Bun.CryptoHasher.hash("],
    ["isArrayBufferView(options)", "ArrayBuffer.isView(options)"],
    [/^const \{\s+pbkdf2,[^}]*\} = .*/m, ""],
    [/^const timingSafeEqual = .*/m, ""],
    [/^function verifySpkac\([^]*?(?=^const maybeEmitDeprecationWarning)/m, "const crypto_exports = {};\n"],
    [/^crypto_exports\.pbkdf2 = [^]*?(?=^function Sign\()/m, ""],
    [/^crypto_exports\.getHashes = [^]*?(?=^\{)/m, "const transforms = [Hash, Hmac];\n"],
    ["crypto_exports.getCiphers = getCiphers;", "transforms.push(Cipheriv, Decipheriv);"],
    [
      /^crypto_exports\.scrypt = [^]*/m,
      "module.exports = { members: crypto_exports, kHandle, transforms, writables: [Sign, Verify] };\n",
    ],
  ],
};
