import { holdBothWays } from "./both-ways";

// `const z = { ..._schemas, ..._checks, iso: _iso }` in zod/v4/classic/from-json-schema.js. TODO: leave a copy that nothing reads out.
const zod =
  "a test run loads files that a package declares free of side effects. One of zod's copies every export of two others into an object that nothing reads, so functions that the server calls lose their direct calls";

// The server on Fastify takes as long as these two and a half again: ../fuzz/grids/both-ways-fastify.ts.
holdBothWays(
  { hono: 98, express: 95 },
  { hono: 92, express: 77 },
  { equal: { hono: 92, express: 76 }, equalBehindAnotherFile: { express: 76 } },
  {
    equal: { hono: 82, express: 63 },
    equalBehindAnotherFile: { hono: 82, express: 63 },
    why: {
      hono: zod,
      express: `the executable sees every caller of object-inspect and leaves nine of its functions out, and express's require() of an unknown name finds no file there; a test run keeps the functions, and loads any file by such a name. Besides, ${zod}`,
    },
  },
);
