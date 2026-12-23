declare const self: Worker;

self.onmessage = ({ data, ports, type, isTrusted }: MessageEvent) => {
  if (data === "throw") throw "thrown";
  if (data === "exit") process.exit(7);
  if (data === "leave") self.onmessage = null;
  ports[0]?.postMessage("by the port");
  postMessage([data, ports.length, type, isTrusted, Bun.isMainThread, import.meta.main]);
};
