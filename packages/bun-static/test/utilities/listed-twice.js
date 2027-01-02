// It needs no engine.
import { checkpoint, log } from "../system/common.js";

for (const name of ["event", "SIGHUP", "exit"]) {
  const listener = () => log("heard", name);
  let depth = 0;
  process.once(name, () => checkpoint());
  process.on(name, () => depth++ || (checkpoint(), name === "exit" && process.emit(name)));
  process.once(name, listener).on(name, listener);
  log(process.emit(name), process.emit(name), process.listenerCount(name));
}
(checkpoint(), checkpoint(), checkpoint(), checkpoint());
