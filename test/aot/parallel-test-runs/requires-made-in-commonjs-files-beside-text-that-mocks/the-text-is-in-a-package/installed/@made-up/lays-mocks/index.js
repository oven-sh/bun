const AsyncFunction = (async () => {}).constructor;
exports.lay = new AsyncFunction("const { vi } = await import(\"bun:test\"); vi.doMock(\"@made-up/two-words\", () => ({ word: \"stand-in\" }));");
exports.end = new AsyncFunction("const { vi } = await import(\"bun:test\"); vi.doUnmock(\"@made-up/two-words\");");
