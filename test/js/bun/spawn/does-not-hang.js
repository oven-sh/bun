const s = Bun.spawn({
  // It ends when the test closes the pipe.
  cmd: [process.execPath, "-e", "await Bun.stdin.text()"],
  stdin: "inherit",
});

s.unref();
