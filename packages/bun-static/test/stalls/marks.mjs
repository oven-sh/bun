import { writeFileSync } from "node:fs";

for (const start of ["", "efbbbf", "efbbbfefbbbf", "fffe", "feff", "efbfbd", "efbb", "c3a9", "ff"])
  for (const end of ["", "e5ad97", "e5"])
    for (const size of [3e5, 3e6]) {
      writeFileSync("file", Buffer.from(start + "22" + "61".repeat(size) + end + "22", "hex"));
      const text = await Bun.file("file").text();
      const json = Bun.file("file").json();
      const parsed = await json.then(String, error => error.name);
      console.log(text.length, escape(text.slice(0, 3) + text.slice(-3)), parsed.length, escape(parsed.slice(-3)));
    }
