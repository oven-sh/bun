// An earlier job replaces the exports of the file, which the required module reaches through another module.
import "./outer.mjs";
console.log("main");
