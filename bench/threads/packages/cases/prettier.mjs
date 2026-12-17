import { finish, same, together } from "../lib.mjs";
import golden from "../golden/prettier.json" with { type: "json" };
import * as prettier from "prettier";

async function work(id) {
  const me = Thread.current.id;
  together();
  const outputs = [];
  for (let i = 0; i < 30; i++) {
    const source = `export function f${id}<T extends {a:number}>(x:T,y?:string):number{return x.a*${i}+(y?.length??${id})}\n`.repeat(8);
    outputs.push(await prettier.format(source, { parser: "typescript" }));
    outputs.push(await prettier.format(`# Doc ${id}\n\n\`\`\`ts\n${source}\`\`\`\n`, { parser: "markdown" }));
  }
  // Awaiting the package's cached import() promise can move every caller to one thread, which hides the race.
  same("thread after the awaits", Thread.current.id, me);
  return outputs;
}

await finish(id => new Thread(work, id), golden);
