// A statement that imports a file that JSON.parse refuses stops the build, as `bun <file>` stops before the program runs.
import data from "./hexadecimal.json";
console.log(typeof data);
/* Build errors:
error: TS100164: "hexadecimal.json" could not be parsed as json: Unexpected 0x10
*/
