// "vitest" exports the `assert` and `should` of chai, which most files never use.
// So each is a proxy (see TestEnvironment.cpp) with these traps, and chai loads on first use.

const { getOwnPropertyDescriptor } = Reflect;

let testFile: string | undefined;
let chai: Record<string, Function> | undefined;

const requireFrom = (file: string) => require("node:module").createRequire(file);

function resolveChai(main: string): string | undefined {
  const fromTest = requireFrom(main);
  try {
    return fromTest.resolve("chai");
  } catch {}
  // With an isolated install, only the package that wraps Vitest may find it.
  for (const file of Object.keys(fromTest.cache)) {
    try {
      return requireFrom(requireFrom(file).resolve("vitest/package.json")).resolve("chai");
    } catch {}
  }
}

/** Without chai, it is `target` itself, which throws if it is called. */
function exportOfChai(target: Function) {
  const { main } = Bun;
  if (testFile !== main) {
    const path = resolveChai(main);
    chai = path ? requireFrom(path)(path) : undefined;
    testFile = main;
  }
  const found = chai?.[target.name];
  return $isCallable(found) ? found : target;
}

const traps: ProxyHandler<Function> = {
  getOwnPropertyDescriptor(target, key) {
    const found = getOwnPropertyDescriptor(exportOfChai(target), key);
    // A proxy can't report a fixed property that its target lacks.
    if (found) found.configurable = true;
    return found;
  },
};
for (const trap of ["apply", "defineProperty", "deleteProperty", "get", "has", "ownKeys", "set"]) {
  const forward = Reflect[trap];
  traps[trap] = (target, a, b) => forward(exportOfChai(target), a, b);
}

export default traps;
