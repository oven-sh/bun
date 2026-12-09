"use strict";
// The thread that runs macros. tools/from-rust/configs/bun/macros.rs has the other side.
const { send, take } = require("internal/messages");
const workers = require("internal/workers");
const [CALL, EXIT] = [0, 1];
const waiting = new Map();
let line;
let last = 0;

function hear() {
  const message = take(line);
  if (message === undefined && binding.isOver(line)) for (const tell of waiting.values()) tell(new Uint8Array());
  if (message === undefined) return false;
  if (message.kind === EXIT) return process.exit(message.data);
  const [id, answer] = message.data;
  const tell = waiting.get(id);
  waiting.delete(id);
  binding.referenceLine(line, waiting.size > 0);
  tell(answer);
}

exports.call = function (path, name, args, context, tell) {
  if (line === undefined) {
    const orders = { inherited: binding.translated().optionsForMacros(), execArgv: binding.execArgv, settings: workers.settings() };
    line = workers.startForHost("internal/macro-thread", orders);
    binding.keepHouse(line);
    binding.listen(line, hear);
  }
  waiting.set(++last, tell);
  binding.referenceLine(line, true);
  send(line, CALL, [path, name, args, context, last]);
};

exports.answer = (id, answer) => send(binding.parentLine, CALL, [id, answer]);

exports.begin = function ({ inherited, execArgv, settings }) {
  const rust = binding.translated();
  rust.inheritOptions(inherited, binding.variablesToHandOn());
  binding.execArgv = execArgv;
  binding.takeFlags(execArgv);
  workers.adopt(settings);
  Object.assign(process, { argv: binding.argv.slice(), execArgv: binding.shownFlags() });
  binding.applyFlags();
  for (const name of ["onUncaught", "onUnhandled"]) {
    const isTaken = binding[name];
    binding[name] = (thrown, more) => isTaken?.(thrown, more) === true || (binding.printThrown(thrown), true);
  }
  binding.onLeave = code => send(binding.parentLine, EXIT, code);
  binding.referenceLine(binding.parentLine, true);
  binding.listen(binding.parentLine, () => {
    const message = take(binding.parentLine);
    return message !== undefined && rust.runMacro(...message.data);
  });
};
