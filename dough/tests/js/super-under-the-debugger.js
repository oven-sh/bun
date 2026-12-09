const program = `class A {} class B extends A { m() { debugger; } f = (() => { debugger; })(); } new B().m(); process.exit(0);`;
const child = Bun.spawn([process.execPath, "--inspect-wait=127.0.0.1:0/x", "-e", program], { stderr: "pipe" });
(async () => {
  let said = "", id = 0, answers = 0;
  const reader = child.stderr.getReader();
  while (!/ws:\S+\/x/.test(said)) said += Buffer.from((await reader.read()).value);
  const socket = new WebSocket(/ws:\S+\/x/.exec(said)[0]);
  const send = (method, params) => socket.send(JSON.stringify({ id: ++id, method, params }));
  socket.onopen = () => {
    send("Debugger.enable"), send("Debugger.setBreakpointsActive", { active: true });
    send("Debugger.setPauseOnDebuggerStatements", { enabled: true }), send("Inspector.initialized");
  };
  socket.onmessage = e => {
    const { method, params, result } = JSON.parse(e.data);
    const ask = expression => send("Debugger.evaluateOnCallFrame", { callFrameId: params.callFrames[0].callFrameId, expression });
    if (method === "Debugger.paused") ask("super.y = 1"), ask("super.x");
    if (result?.result && ++answers % 2 === 0) send("Debugger.resume");
  };
  console.log(await child.exited, answers);
  socket.close();
})();
