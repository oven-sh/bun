// It needs no engine.
import cluster from "node:cluster";

console.log(process.argv[2] ? cluster.fork() : "idle");
