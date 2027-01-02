// The top level waits for an exchange whose response nothing reads yet.
const [kind, engineAt, url] = process.argv.slice(2);
if (engineAt === "first") new Function("/* bun:jsc */")();
if (kind === "revived") await (await fetch(`${url}whole`)).text();
if (kind === "upload") {
  const { readable, writable } = new TransformStream();
  const [response, writer] = [fetch(url, { method: "POST", body: readable }), writable.getWriter()];
  for (let n = 0; n < 30; n++) await writer.write(new Uint8Array(1e6));
  await writer.close();
  console.log((await (await response).bytes()).length);
} else {
  const { body } = (globalThis.kept = await fetch(url));
  await body.pipeTo(new WritableStream({}, { highWaterMark: 0 })).catch(error => console.log(error.code));
}
