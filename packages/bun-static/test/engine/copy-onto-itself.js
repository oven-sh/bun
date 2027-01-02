import { readFileSync, writeFileSync } from "node:fs";

const bodies = {
  response: file => new Response(file.stream()),
  request: file => new Request("http://localhost/", { method: "POST", body: file.stream() }),
  clone: file => new Response(file.stream()).clone(),
  slice: file => new Response(file.slice(2, 5).stream()),
  missing: () => new Response(Bun.file("missing").stream()),
};
for (const [name, bodyOf] of Object.entries(bodies))
  for (const write of [
    body => Bun.write("file", body),
    body => Bun.write(Bun.file("file"), body),
    body => Bun.file("file").write(body),
  ]) {
    writeFileSync("file", "abcdef");
    const body = bodyOf(Bun.file("file"));
    for (const turn of ["first", "again"]) {
      const result = await Promise.try(write, body).catch(error => error.code);
      console.log(name, turn, result, readFileSync("file", "utf8"), body.bodyUsed);
    }
  }

for (const write of [body => Bun.write(null, body), body => Bun.file("file").write(body, { createPath: 1 })]) {
  const body = bodies.response(Bun.file("file"));
  console.log(await Promise.try(write, body).catch(error => error.code), body.bodyUsed);
}
