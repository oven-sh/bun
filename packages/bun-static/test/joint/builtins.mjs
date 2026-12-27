// The engine only runs Bun's own code.
import { run, STATIC_KINDS } from "./graphs.mjs";

const other = new HTMLRewriter();
const touch = o => void ((other.last = o), (other.last = undefined));
run([...STATIC_KINDS, ...STATIC_KINDS.map(() => () => new HTMLRewriter())], [() => new WeakMap()], {
  touch,
  signal: touch,
});
