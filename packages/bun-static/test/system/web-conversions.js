import { checkpoint, log } from "./common.js";

const attempt = f => {
  try {
    return `${f()}`;
  } catch (error) {
    return error.code ?? error.name;
  }
};
for (const enumerable of [true, false]) {
  const record = { a: { toString: () => (Object.defineProperty(record, "b", { enumerable }), 1) }, b: 2 };
  log(`${new URLSearchParams(Object.defineProperty(record, "b", { enumerable: !enumerable }))}`);
}
log(`${new URLSearchParams({ "\ud800": 1, "a": 2, "\ud801": 3 })}`);
log(attempt(() => new URLSearchParams({ [Symbol()]: 1 })));
checkpoint();

const response = new Response(Buffer.from("\ufeffa", "utf16le"));
log(response.body.locked, await response.text());
log(attempt(() => new Response(Bun.file("/").stream()).clone()));

TextDecoder.prototype.decode = () => "replaced";
log(await Array.fromAsync(new Blob(["a"]).stream().pipeThrough(new TextDecoderStream())));
