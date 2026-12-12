// The modules are bound for threads before it is known that no code which uses them is kept.
import "./early.cjs";
import "./level-1.mjs";

/* Output:
port
1
*/
