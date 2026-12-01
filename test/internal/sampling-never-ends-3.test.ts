// For the sampling builds of this branch alone: a file that the runner has to time out, so that it reads the machine.
import { test } from "bun:test";

test(
  "never ends",
  async () => {
    setInterval(() => {}, 1000);
    await new Promise(() => {});
  },
  60 * 60 * 1000,
);
