// A variable that only its module's body sets is read off the namespace on a cycle, before that body has run.
import "./set.mjs";
look("main");
console.log(told.join("\n"));
