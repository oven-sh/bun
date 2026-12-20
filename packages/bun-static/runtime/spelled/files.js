// The functions of node:fs that take a callback. As with promises, they do the work at once and only answer later.
// Spelled, without the system library: "(node:)?fs"

for (const [name, [takes, run]] of Object.entries(FILE_FUNCTIONS)) {
  const opens = name.endsWith("File");
  const most = run.length;
  HOST[`node:fs.${name}`] = takesCallback(function call(path, ...rest) {
    "use list";
    const [a, b, c] = ($runtimeOnly(), rest);
    const callback = typeof a === "function" ? a : typeof b === "function" ? b : c;
    const [first, second] = [typeof a === "function" ? undefined : a, typeof b === "function" ? undefined : b];
    const isUsual = typeof callback === "function" && callback === rest.at(-1) && rest.length <= most;
    if (
      !isUsual ||
      engineLeads ||
      !takes(path, first, second) ||
      textOnly(path).includes("\0") ||
      (opens && mayBlock(path)) ||
      first?.throwIfNoEntry === false
    )
      return void fallBack(call, undefined, path, ...rest);
    try {
      const result = run(path, first, second);
      newTimer(() => void (result === null ? callback(null) : callback(null, result)), -1, false);
    } catch (error) {
      newTimer(() => void callback(error), -1, false);
    }
  });
}
