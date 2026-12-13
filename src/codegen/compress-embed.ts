// Writes the zstd-compressed twin of an asset that release builds embed with
// `bun_zstd::embed_compressed!` (inflated on first use; only for assets never
// touched while running user code, e.g. the shell completion scripts).
// Several inputs go into one frame, with a NUL byte between them.
import { readFileSync } from "node:fs";
import { constants, zstdCompressSync } from "node:zlib";
import { readOptions, writeOutputs } from "./generator.ts";

const { output, inputs } = readOptions({ output: "path", inputs: "paths" });
const files = inputs.map(input => readFileSync(input));
const bytes = Buffer.concat(files.flatMap((file, i) => (i === 0 ? [file] : [Buffer.of(0), file])));
writeOutputs(new Map([[output, zstdCompressSync(bytes, { params: { [constants.ZSTD_c_compressionLevel]: 19 } })]]));
