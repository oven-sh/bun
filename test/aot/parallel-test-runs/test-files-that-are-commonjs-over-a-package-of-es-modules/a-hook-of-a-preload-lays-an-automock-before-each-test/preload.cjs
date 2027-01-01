const { beforeEach, vi } = require("bun:test");
beforeEach(() => {
  vi.doMock("kit");
});
