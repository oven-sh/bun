// An earlier job changes an export of the file, which the required module reaches through another module.
import "./outer.mjs";
console.log("main");
