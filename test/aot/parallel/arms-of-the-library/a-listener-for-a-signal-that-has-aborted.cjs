const { addAbortListener } = require("node:events");
const signal = AbortSignal.abort();
addAbortListener(signal, event =>
  console.log(event instanceof Event, event.type, event.isTrusted, event.target === signal, event.eventPhase),
);
addAbortListener(signal, () => console.log("disposed"))[Symbol.dispose]();
