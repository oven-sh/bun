// @bun
//@ requireOptions("--useAwaitDictionary=0")

if ("allKeyed" in Promise)
    throw new Error("Promise.allKeyed should not be exposed");
