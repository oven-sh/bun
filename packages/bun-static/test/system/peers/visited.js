// Answers with every path that it has been asked for.
import { key, leaf, middle } from "./network.json";

const seen = new Set();
const fetch = ({ url }) => new Response(`${[...seen.add(new URL(url).pathname)]}`);
console.log(`${Bun.serve({ hostname: "127.0.0.1", port: 0, tls: { key, cert: leaf + middle }, fetch }).port}`);
process.stdin.on("end", () => process.exit()).resume();
