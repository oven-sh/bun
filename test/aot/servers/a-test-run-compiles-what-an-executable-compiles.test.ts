import { holdBothWays } from "./both-ways";

// The server on Fastify takes as long as these two and a half again: ../fuzz/grids/both-ways-fastify.ts.
holdBothWays(
  { hono: 98, express: 95 },
  { hono: 92, express: 77 },
  { equal: { hono: 92, express: 76 }, equalBehindAnotherFile: { express: 76 } },
  {
    equal: { hono: 88, express: 70 },
    equalBehindAnotherFile: { hono: 88, express: 70 },
    why: "the executable calls `util.f()` of `import * as util` without a `this`, as every bundle does, so it leaves out 50 functions of zod that only the namespace object holds, and it leaves out nine of object-inspect, whose callers it all sees; a test run keeps them",
  },
);
