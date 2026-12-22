// What each form of `rm` reports for a path: "ok", or the code and the syscall of its error.
// Run as a script, it prints that for each path in argv, as JSON.
import fs from "node:fs";
import { promisify } from "node:util";

const options = {
  "{}": {},
  "{force}": { force: true },
  "{recursive}": { recursive: true },
  "{recursive,force}": { recursive: true, force: true },
};
const forms = [
  (path: string, options: fs.RmOptions) => fs.rmSync(path, options),
  (path: string, options: fs.RmOptions) => fs.promises.rm(path, options),
  (path: string, options: fs.RmOptions) => promisify(fs.rm)(path, options),
];

/** For each set of options: [rmSync, promises.rm, fs.rm with a callback]. */
export async function rmResults(path: string) {
  const results: Record<string, string[]> = {};
  for (const [name, option] of Object.entries(options)) {
    results[name] = [];
    for (const form of forms) {
      try {
        await form(path, option);
        results[name].push("ok");
      } catch (e: any) {
        results[name].push(`${e.code} ${e.syscall}`);
      }
    }
  }
  return results;
}

if (import.meta.main) {
  const results: Record<string, Awaited<ReturnType<typeof rmResults>>> = {};
  for (const path of process.argv.slice(2)) results[path] = await rmResults(path);
  console.log(JSON.stringify(results));
}
