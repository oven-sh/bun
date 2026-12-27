import { inspect, types } from "node:util";

function listOf() {
  return arguments;
}

// More than a call can take.
const long = listOf(process.argv.length, "text");
long.length = 2e6;
console.log(long, inspect(long), types.isArgumentsObject(long));

const gapped = listOf(process.argv.length, "text", 3);
delete gapped[1];
console.log(gapped, inspect(gapped, { showHidden: true, depth: 0 }));
