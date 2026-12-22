function read() {
  try {
    return late.rate;
  } catch (error) {
    return error.name;
  }
}
let seen = "not run",
  calledBack;
import { readFile } from "node:fs";
readFile(import.meta.filename ?? process.argv[1], () => {
  seen = read();
  calledBack();
});
await new Promise(resolve => (calledBack = resolve));
const late = { rate: 0.2 };
console.log(seen, read());
