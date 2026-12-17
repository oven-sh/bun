import { OVERLAP, THREADS, joinAll, same, threw, together } from "../lib.mjs";
import { z } from "zod";

function validate(id) {
  for (let i = 0; i < 600; i++) {
    const key = `field_${id}`;
    const schema = z.object({ [key]: z.string().min(3, `short ${id} ${i}`), age: z.number().int().min(i), tags: z.array(z.enum(["a", "b"])).optional() });
    const good = { [key]: `name ${i}`, age: i, tags: ["a"] };
    same("parsed", JSON.stringify(schema.parse(good)), JSON.stringify(good));
    const { error } = schema.safeParse({ [key]: "x", age: i });
    same("issues", error?.issues.map(issue => `${issue.path} ${issue.message}`).join(), `${key} short ${id} ${i}`);
  }
}

const meet = () => together(THREADS + 1);

async function work(id) {
  meet();
  validate(id);
}

// Main works at the same time as the threads. With THREADS=1 or SERIAL=1 it goes first so that nothing overlaps.
const onMain = async () => (meet(), validate("main"));
if (!OVERLAP) await onMain().catch(threw);
const done = joinAll(id => new Thread(() => work(id).catch(threw)));
if (OVERLAP) await onMain().catch(threw);
await done;
console.log("ok");
