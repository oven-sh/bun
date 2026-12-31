process.exitCode = 1;
setTimeout(() => {
  process.exitCode = 1;
}, 999_999).unref();

setTimeout(() => {
  // this one should always run
  process.exitCode = 0;
}, 1);
