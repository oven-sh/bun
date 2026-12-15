// Fifteen of the other programs at once in one process.
const onThreads = [
  () => import("./fork-join.ts"),
  () => import("./node-servers.ts"),
  () => import("./thread-per-request.ts"),
  () => import("./single-flight.ts"),
  () => import("./documents.ts"),
  () => import("./streaming.ts"),
  () => import("./clients.ts"),
  () => import("./ffi-wasm-vm.ts"),
];
await Promise.all([
  import("./pools.ts"),
  import("./chat-server.ts"),
  import("./files.ts"),
  import("./job-queue.ts"),
  import("./cancellation.ts"),
  import("./request-context.ts"),
  import("./promise-helpers.ts"),
  ...onThreads.map(load => new Thread<unknown, []>(load).asyncJoin()),
]);

export {};
