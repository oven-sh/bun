interface Options {
  host?: string;
  port?: number;
}
function server(host: string, port: number) {
  return { host, port };
}
function start(opts: Options = {}) {
  const s = server(opts.host ?? "localhost", opts.port ?? 80);
  Object.defineProperty(s, "host", { value: "other", writable: true, configurable: true });
  return JSON.stringify(s);
}
console.log(start());
