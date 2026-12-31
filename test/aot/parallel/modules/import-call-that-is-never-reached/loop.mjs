export function run() {
  for (;;) if (process.argv.length) return "loop";
  Promise.all([import("./names.mjs")]).then(([names]) => names.count);
}
