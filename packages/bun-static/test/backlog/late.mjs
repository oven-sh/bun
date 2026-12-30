import { readAll } from "../stalls/slow.mjs";

// From now on, the engine leads.
await Bun.zstdCompress("a");
await readAll();
