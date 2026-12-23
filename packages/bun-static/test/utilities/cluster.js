import cluster from "node:cluster";
import net from "node:net";
import { checkpoint, log } from "../system/common.js";

if (cluster.isPrimary) {
  log("worker" in cluster);
  const { listen } = net.Server.prototype;
  net.Server.prototype.listen = function (options) {
    return (log("listen", options.backlog), listen.call(this, options));
  };
  checkpoint();
  const worker = cluster.fork().on("message", message => (log(message), worker.disconnect()));
} else net.createServer().listen({ host: "127.0.0.1", port: 0, backlog: 7 }, () => process.send("worker" in cluster));
