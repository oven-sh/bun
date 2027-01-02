// The standard streams.

import { chunk, repeat, text } from "./common.js";

await repeat(8000, n => void (process.stdout.write(chunk(n)), process.stderr.write(text(n))));
