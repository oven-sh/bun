import { counts } from "./reg.ts";
Atomics.add(counts, "bad", 1);
throw new Error("bad");
