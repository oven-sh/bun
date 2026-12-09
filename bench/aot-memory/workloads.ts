export interface Workload {
  /** Under the work directory. */
  directory: string;
  build: string[];
  /** A server. It is sent `count` requests, then left alone. */
  load?: { count: number; requests: [path: string, init?: RequestInit][] };
  /** Prints "waiting" when its work is done, and stays up. */
  waits?: boolean;
}

const headers = { authorization: "Bearer token-5", "x-request-id": "1", "content-type": "application/json" };
const body = JSON.stringify({ title: "A task", priority: 2, assigneeId: 3, tags: ["backend"] });
const api = (name: string): Workload => ({
  directory: "apps",
  build: [`./api/api-${name}.ts`],
  load: {
    count: 100_000,
    requests: [
      ["/api/projects/3/tasks/305", { headers }],
      ["/api/projects/4/tasks?status=open&limit=20", { headers }],
      ["/api/projects/5/tasks", { headers, method: "POST", body }],
      ["/health"],
    ],
  },
});
const tool = (name: string): Workload => ({ directory: "apps", build: [`./${name}.js`] });

export const workloads: Record<string, Workload> = {
  tsc: { ...tool("tsc"), waits: true },
  prettier: tool("prettier"),
  eslint: tool("eslint"),
  babel: tool("babel"),
  terser: tool("terser"),
  tui: { directory: "apps", build: ["./tui.js", "--external", "react-devtools-core"], waits: true },
  next: {
    directory: "next/.next/standalone",
    build: ["./server.js", ".next/server/**/*.js", "--asset", ".next", "--asset", "public"],
    load: {
      count: 2500,
      requests: [["/"], ["/data"], ["/person/21?greeting=hi"], ["/api/hello?name=ada"], ["/legacy?q=pages"]],
    },
  },
  express: api("express"),
  fastify: api("fastify"),
  hono: api("hono"),
};
