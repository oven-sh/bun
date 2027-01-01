import { counts } from "./reg.ts";
import { value } from "./tla.ts";
import "./c.cjs";
Atomics.add(counts, "a", 1);
export default (n: number) => n + value;
