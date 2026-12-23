// Windows usually keeps the stacks of the threads that ExitProcess kills. TerminateThread frees the stack.
const { dlopen, ptr, read } = require("bun:ffi");
const { GetThreadDescription, QueueUserAPC, SleepEx, TerminateThread, WaitForSingleObject, ExitProcess } = dlopen(
  "kernel32.dll",
  {
    GetThreadDescription: { args: ["u64", "ptr"], returns: "i32" },
    QueueUserAPC: { args: ["ptr", "i64", "u64"], returns: "u32" },
    SleepEx: { args: ["u32", "i32"], returns: "u32" },
    TerminateThread: { args: ["u64", "u32"], returns: "i32" },
    WaitForSingleObject: { args: ["u64", "u32"], returns: "u32" },
    ExitProcess: { args: ["u32"], returns: "void" },
  },
).symbols;
const { NtGetNextThread } = dlopen("ntdll.dll", {
  NtGetNextThread: { args: ["i64", "u64", "u32", "u32", "u32", "ptr"], returns: "i32" },
}).symbols;
const [CURRENT_PROCESS, CURRENT_THREAD, THREAD_ALL_ACCESS, INFINITE] = [-1n, -2n, 0x1fffff, 0xffffffff];

function findThread(wanted) {
  const out = new BigUint64Array(1);
  for (let thread = 0n; NtGetNextThread(CURRENT_PROCESS, thread, THREAD_ALL_ACCESS, 0, 0, ptr(out)) === 0;) {
    thread = out[0];
    if (GetThreadDescription(thread, ptr(out)) < 0) continue;
    let name = "";
    for (let i = 0, unit; (unit = read.u16(Number(out[0]), i)); i += 2) name += String.fromCharCode(unit);
    if (name === wanted) return thread;
  }
}

(async () => {
  let scavenger;
  for (const end = performance.now() + 30_000; !(scavenger = findThread("mi-scavenger"));) {
    if (performance.now() > end) throw new Error("the purge thread did not start");
    await require("fs").promises.readdir(".");
  }
  console.log("found");

  // Nothing may allocate between the end of the thread and the exit, and a first call can.
  TerminateThread(0n, 0);
  WaitForSingleObject(scavenger, 0);
  QueueUserAPC(ExitProcess.ptr, CURRENT_THREAD, 0n);
  // The thread is only woken when no purge is pending, and nothing tells when that is. The test cannot fail before then.
  SleepEx(500, 0);

  TerminateThread(scavenger, 0);
  WaitForSingleObject(scavenger, INFINITE);
  SleepEx(0, 1);
  console.log("still running");
})();
