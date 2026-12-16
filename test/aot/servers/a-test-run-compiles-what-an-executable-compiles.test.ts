import { holdBothWays } from "./both-ways";

// The server on Fastify takes as long as these two and a half again: ../fuzz/grids/both-ways-fastify.ts.
holdBothWays(
  { hono: 98, express: 95 },
  { hono: 92, express: 77 },
  { equal: { hono: 92, express: 76 }, equalBehindAnotherFile: { express: 76 } },
  {
    equal: { express: 66 },
    equalBehindAnotherFile: { express: 66 },
    why: "the executable sees every caller of object-inspect and leaves nine of its functions out, and express's require() of an unknown name finds no file there; a test run keeps the functions, and loads any file by such a name",
  },
);
