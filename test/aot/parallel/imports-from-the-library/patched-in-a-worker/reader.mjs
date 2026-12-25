import { readFileSync } from "node:fs";
import { devNull } from "node:os";
export const describe = () => typeof readFileSync(devNull, "latin1");
