import { fork } from "node:child_process";

if (process.send) process.on("message", () => {});
else {
  const child = fork(process.argv[1]);
  try {
    child.send("stub", new Proxy({}, { get: () => () => ({}) }));
  } catch (error) {
    console.log(error.code);
  }
  child.kill();
}
