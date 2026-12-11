import { writeFileSync } from "node:fs";

writeFileSync("mapped.txt", "mapped");
console.log(new TextDecoder().decode(Bun.mmap("mapped.txt")));
