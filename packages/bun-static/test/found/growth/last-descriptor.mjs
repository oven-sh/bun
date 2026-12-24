// default, open, parts
import fs from "node:fs";
try {
  for (;;) fs.openSync("/dev/null", "r");
} catch (error) {
  if (error.code !== "EMFILE") throw error;
}
console.log(new HTMLRewriter().transform("done"));
