// The promise that a thread returns is still made if nobody joins it, and the listener may change what it rejects with.
// Env: BUN_JSC_useJSThreads=1
const reason = { code: 1 };
process.on("uncaughtException", error => {
  error.code = "text";
  console.log(reason.code + 1);
});
new Thread(async () => {
  await null;
  throw reason;
});
