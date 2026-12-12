// Formats Node's tests with Prettier's babel parser, of which each thread has an instance.
// SHARE=babel,estree,prettier names the parts that threads share instead. Sharing babel changes the output.
import { readdirSync, readFileSync } from "node:fs";
import { count, measureAsync, parallelAsync, scale } from "./harness.mjs";
import newInstance from "./instances/prettier.mjs";

const directory = `${ROOT}/test/js/node/test/parallel/`;
const shared = (process.env.SHARE?.split(",") ?? []).map(part => [part, newInstance()[part]]);

await measureAsync(() =>
  parallelAsync(async index => {
    const { prettier, babel, estree } = { ...newInstance(), ...Object.fromEntries(shared) };
    const files = readdirSync(directory)
      .filter(name => name.endsWith(".js"))
      .sort();
    let sum = 0;
    for (let job = index; job < 330 * scale; job += count) {
      const source = readFileSync(directory + files[job % files.length], "utf8");
      const output = prettier.format(source, { parser: "babel", plugins: [babel, estree] });
      sum += Bun.hash.crc32(await output.catch(error => (error.loc ? String(error) : Promise.reject(error))));
    }
    return sum;
  }),
);
