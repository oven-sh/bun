// The functions of node:fs that take a callback. They work as those with promises do.
// Spelled, without the system library: "(node:)?fs"

for (const [name, [takes, run]] of Object.entries(FILE_FUNCTIONS)) {
  const opens = name.endsWith("File");
  const [most, start] = [run.length, THREADED_FILE_FUNCTIONS[name]];
  HOST[`node:fs.${name}`] = takesCallback(function call(path, ...rest) {
    "use list";
    const [a, b, c] = ($runtimeOnly(), rest);
    const callback = typeof a === "function" ? a : typeof b === "function" ? b : c;
    const [first, second] = [typeof a === "function" ? undefined : a, typeof b === "function" ? undefined : b];
    const isUsual = typeof callback === "function" && callback === rest.at(-1) && rest.length <= most;
    if (
      !isUsual ||
      engineLeads ||
      typeof path !== "string" ||
      !takes(path, first, second) ||
      textOnly(path).includes("\0") ||
      (opens && inlinesFiles() && mayBlock(path)) ||
      first?.throwIfNoEntry === false
    )
      return void fallBack(call, undefined, path, ...rest);
    if (inlinesFiles()) {
      try {
        const result = run(path, first, second);
        return soon(() => void (result === null ? callback(null) : callback(null, result)));
      } catch (error) {
        return soon(() => void callback(error));
      }
    }
    const done = result => answerLater(() => void (result === null ? callback(null) : callback(null, result)));
    const fail = error => answerLater(() => void callback(error));
    try {
      start(done, fail, path, first, second);
    } catch (error) {
      fail(error);
    }
  });
}
