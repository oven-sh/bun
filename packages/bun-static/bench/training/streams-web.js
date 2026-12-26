// Web streams.

import { bytes, drain, nothing, repeat, source } from "./common.js";

await repeat(1500, async n => {
  const step = n % 2 ? new TransformStream({ transform: (item, c) => c.enqueue(item) }) : new TextDecoderStream();
  const stream = source(30, bytes).pipeThrough(step);
  if (n % 3) return n % 5 < 2 ? drain(stream) : stream.pipeTo(new WritableStream({ write: nothing }));
  for (const reader = stream.getReader(); !(await reader.read()).done;);
});
