import { afterEach, vi } from "bun:test";
let turns = 0;
afterEach(async () => {
  const turn = ++turns;
  vi.doMock("kit", async () => ({ ...(await vi.importActual<object>("kit")), next: () => `hook${turn}` }));
});
export {};
