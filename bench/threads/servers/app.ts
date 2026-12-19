export interface User {
  id: number;
  name: string;
  email: string;
  score: number;
  tags: string[];
}

export const port = Number(process.env.PORT);
export const cores = Number(process.env.CORES);

export function makeCache() {
  const cache = new Map<number, User>();
  for (let id = 0; id < 10_000; id++)
    cache.set(id, { id, name: `User ${id}`, email: `user${id}@example.com`, score: id * 7, tags: ["reader", "beta"] });
  return cache;
}

export function work(seed: number) {
  let x = seed | 0;
  for (let i = 0; i < 100_000; i++) x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) ^ i;
  return x >>> 8;
}

type Run = (seed: number) => number | Promise<number>;

export function serve(cache: Map<number, User>, spawn: Run, submit: Run) {
  const fanOut = (run: Run) => async () => Response.json(await Promise.all([run(1), run(2), run(3), run(4)]));
  Bun.serve({
    hostname: "127.0.0.1",
    port,
    reusePort: true,
    idleTimeout: 0,
    development: false,
    routes: {
      "/users/:id": {
        GET(request) {
          const user = cache.get(Number(request.params.id));
          return user ? Response.json(user) : new Response(null, { status: 404 });
        },
        async PUT(request) {
          const { name, email, score, tags } = (await request.json()) as User;
          const user = { id: Number(request.params.id), name, email, score, tags };
          cache.set(user.id, user);
          return Response.json(user);
        },
      },
      "/spawn": fanOut(spawn),
      "/pool": fanOut(submit),
    },
  });
  console.log("listening");
}
