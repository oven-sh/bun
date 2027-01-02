import { TESTS } from "./prepare";

/** By their paths. A test may be in several. */
const FAMILIES: Record<string, RegExp> = {
  serve: /^js\/bun\/(http|cookie)\//,
  websocket: /websocket|first_party\/ws/,
  fetch: /^js\/(bun|web|deno)\/(fetch|request|html)\/|undici/,
  web: /^js\/(web|deno)\/(?!fetch|request|html|websocket|crypto|intl|temporal|workers)|bun\/stream|whatwg|webstream/,
  http: /node\/http\/|test-https?-/,
  http2: /http2/,
  quic: /quic/,
  net: /\/(test-)?(net|udp|dgram|dns|socket|pipe)\b/,
  tls: /\/(test-)?tls\b/,
  crypto: /crypto|password|csrf|randomUUID|util\/hash/,
  sqlite: /sqlite/,
  databases: /^js\/(sql|valkey|bun\/s3)\//,
  files: /\/(test-)?(fs|file|glob|io|watch)\b|bun-file|filesink/,
  formats: /^js\/bun\/(yaml|toml|json[5cl]|md|xml|ini|archive|diff)|workerd/,
  compression: /zlib|zstd|compression/,
  intl: /intl|temporal|icu/,
  processes: /\/(test-)?(spawn|terminal|child.process|process|cluster|tty|os|std(in|out|io)|signal)\b/,
  shell: /bun\/shell/,
  streams: /node\/stream\/|test-(stream\d?|readable)\b/,
  events: /\/(test-)?(timers|events?|promises?|async|async_hooks|next-tick|microtask|perf|diagnostics)/,
  utilities: /\/(test-)?(util|assert|console|path|url|buffer|readline|querystring|string.decoder)\b/,
  code: /\/(test-)?(vm|v8|repl|module|require|resolve|jsc)\b|eval/,
  workers: /worker(?!d)|broadcastchannel/,
  wasm: /was[mi]/,
  regression: /^regression\//,
};
/** These test Bun's tools, and no API of a program. */
const LEFT_OUT =
  /node_modules|^js\/bun\/(test|css|bundler|compile|repl|webview|windows|jsc-stress|module-graph|sourcemap|transpiler|typescript)\/|test.(runner|eslint|debugger|compile)|inspector|fuzzy-wuzzy|fuzzilli/;

/** Each name is a family, or a pattern for paths. */
export function filesOf(names: string[]) {
  const patterns = names.map(name => FAMILIES[name] ?? RegExp(name));
  return [
    "js/{bun,web,node,first_party,deno,sql,valkey,workerd}/**/*.test.{ts,js,mjs,mts,cjs}",
    "regression/**/*.test.{ts,js,mjs,mts,cjs}",
    "js/node/test/{parallel,sequential}/test-*.{js,mjs,cjs}",
  ]
    .flatMap(glob => [...new Bun.Glob(glob).scanSync(TESTS)])
    .filter(file => !LEFT_OUT.test(file) && patterns.some(pattern => pattern.test(file)))
    .sort();
}
