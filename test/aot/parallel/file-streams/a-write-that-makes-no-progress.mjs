// A file stream whose write() or writev() keeps writing nothing fails with ERR_SYSTEM_ERROR.
import { once } from "node:events";
import fs from "node:fs";
const writeNothing = (...args) => process.nextTick(args.at(-1), null, 0, args[1]);
const errors = ["write", "writev"].map(method => {
  const stream = fs.createWriteStream(null, {
    fs: { close: (fd, done) => done(null), [method]: writeNothing },
    fd: 99,
  });
  stream.cork();
  stream.write("a");
  return once(stream.end("b"), "error");
});
for (const [error] of await Promise.all(errors)) console.log(error.name, error.code, error.message, error.info);
