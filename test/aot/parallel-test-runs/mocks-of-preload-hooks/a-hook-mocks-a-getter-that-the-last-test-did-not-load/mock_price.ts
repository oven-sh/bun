import { beforeEach, vi } from "bun:test";

let hooks = 0;
beforeEach(() => {
  const hook = ++hooks;
  vi.doMock("./price.cjs", () => {
    console.log("the factory of hook", hook);
    return {
      get price() {
        return () => "price of hook " + hook;
      },
    };
  });
});
