import config from "./config.yaml";
console.log(typeof config);
/* Build errors:
error: TS100164: "config.yaml" could not be parsed as yaml: Duplicate mapping key "port"
*/
