// Exit code: 1
import { createRequire } from "node:module";
console.log("SAID before");
console.log("SAID", createRequire(import.meta.url)("./nothing.json"));
// The message names the file as the executable does.
/* Output:
SAID before
exit code 1
SyntaxError: /$bunfs/root/nothing.json: JSON Parse error: Unexpected EOF
*/
