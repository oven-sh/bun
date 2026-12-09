(async () => {
  for (const signal of ["SIGTERM", "SIGINT"]) {
    const terminal = new Bun.Terminal({ data() {} }), before = terminal.localFlags;
    const script = `process.stdin.setRawMode(true); process.kill(process.pid, "${signal}"); for (;;);`;
    const raw = Bun.spawn([process.execPath, "-e", script], { terminal });
    await raw.exited;
    console.log(raw.signalCode, terminal.localFlags === before);
    terminal.close();
  }
})();
