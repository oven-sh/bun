import { counts } from "./reg.ts";
Atomics.add(counts, "tla", 1);
await Bun.sleep(2);
export const value = await new Thread(() => 42).asyncJoin();
