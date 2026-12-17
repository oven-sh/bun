const { finish, same, together } = require("../lib.mjs");
const { z } = require("zod");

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

function work(id) {
  together();
  validate(id);
}

finish(id => new Thread(work, id));
