// What a package loads is shared between threads.
export const loadsOfPlugins = [
  async () => (await import("./a.ts")).default(2) == 44,
  async () => (await import("./tla.ts")).value == 42,
  async () => require("./c.cjs").f() == "a/b",
  () => import("./bad.ts").catch(e => e.message == "bad"),
];
