import { afterEach, vi } from "bun:test";
let turns = 0;
afterEach(async () => {
  const turn = ++turns;
  vi.doMock("rate-kit", async () => ({ ...(await vi.importActual<object>("rate-kit")), rate: () => `hook${turn}` }));
});
