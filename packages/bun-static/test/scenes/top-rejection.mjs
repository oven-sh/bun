// The ticks and the jobs of a listener run, even if the top level leaves the loop nothing to do.
process.on("unhandledRejection", () => {
  process.nextTick(() => console.log("tick"));
  queueMicrotask(() => void setTimeout(() => console.log("timeout"), 1));
});
Promise.reject("top");
