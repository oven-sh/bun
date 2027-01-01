// Data files run early in a program with threads, but that is no import: require() still answers the value, not a namespace object.
// Env: BUN_JSC_useJSThreads=1
import "./early.cjs";
import "./level-1.mjs";
console.log(new Thread(() => 2).join());

/* Output:
port
1
2
*/
