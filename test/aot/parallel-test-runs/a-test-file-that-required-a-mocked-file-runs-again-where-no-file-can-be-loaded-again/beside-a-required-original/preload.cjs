const { vi } = require("bun:test");
vi.mock("./lib.cjs", async original => ({ ...(await original()), tag: "preload" }));
