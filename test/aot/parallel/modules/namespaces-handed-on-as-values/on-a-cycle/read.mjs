import * as set from "./set.mjs";
const held = [{ adapter: set }];
globalThis.told = [];
globalThis.look = when => {
  let last;
  for (let i = 0; i < 60; i++) {
    const { adapter } = held[0];
    const seen = [typeof adapter.name, typeof adapter.call].join();
    if (seen !== last) told.push(when + " " + i + " " + seen);
    last = seen;
  }
};
look("on the cycle");
