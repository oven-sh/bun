// @bun
//@ requireOptions("--useAwaitDictionary=0")

if ("allSettledKeyed" in Promise)
    throw new Error("Promise.allSettledKeyed should not be exposed");
