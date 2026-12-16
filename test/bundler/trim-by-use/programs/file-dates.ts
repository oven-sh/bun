import { statSync, utimesSync, writeFileSync } from "node:fs";

writeFileSync("dated", "");
utimesSync("dated", 1_750_000_000, 1_700_000_000);
const { atime, mtime } = statSync("dated");
console.log(mtime.getHours(), mtime.getMinutes(), `${mtime}`, atime.getTimezoneOffset(), mtime.toISOString());
