// The variables of a script, in a program that loads nothing from the disk.
import { runInThisContext } from "node:vm";

runInThisContext("let declared = 1");
console.log(typeof declared, declared++, runInThisContext("declared"));
