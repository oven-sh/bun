// Allocates nothing: what the runtime and its threads take by themselves.
import { Random, run } from "./common.mjs";

run(2000, job => {
  const random = new Random(job);
  let sum = 0;
  for (let i = 0; i < 100000; i++) sum = (sum + random.below(1000)) | 0;
  return sum;
});
