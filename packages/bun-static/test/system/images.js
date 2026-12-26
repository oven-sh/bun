import { crc32 } from "node:zlib";
import { checkpoint, log } from "./common.js";

function bitmap(width, height) {
  const bytes = Buffer.alloc(54 + 3 * width * height, 0).map((_, n) => (n < 54 ? 0 : ((n * n) % 251) >> (n % 3)));
  bytes.write("BM");
  [bytes.length, 0, 54, 40, width, height, (24 << 16) | 1].forEach((x, n) => bytes.writeUInt32LE(x, 2 + 4 * n));
  return bytes;
}
const brief = x => [x.constructor.name, x.length, crc32(x)];
const attempt = f => Promise.try(f).catch(e => [e.name, e.code, e.message]);
const sources = [bitmap(240, 160)];
for (const format of ["png", "jpeg", "webp"]) sources.push(await new Bun.Image(sources[0])[format]().buffer());
// An orientation of 6.
const exif = Buffer.from("ffd8ffe100224578696600004d4d002a00000008000101120003000000010006000000000000", "hex");
sources.push(
  Buffer.concat([exif, sources[2].subarray(2)]),
  sources[1].subarray(0, 200),
  Buffer.from("no image at all"),
);
const early = new Bun.Image(sources[1]).resize(20).flip();
const pending = early.toBuffer();
checkpoint();
log(brief(await pending));
for (const source of sources)
  for (const change of [
    it => it,
    it => it.resize(100.7, null),
    it => it.resize(400, 400, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 40 }),
    it => it.resize(50, 70, { fit: "inside" }).resize(31, 17, { filter: "nearest" }).webp({ lossless: true }),
    it => it.rotate(-90).flop().png({ compressionLevel: 9, palette: true, colors: 16, dither: true }),
    it => it.modulate({ brightness: 1.3 }).modulate({ saturation: 0.1 }).jpeg({ progressive: true, maxBytes: 9000 }),
    it => it.jpeg({ quality: 1e9, maxBytes: 10 }).webp(),
    it => it.resize(1e9, 1e9),
  ]) {
    const image = change(new Bun.Image(source));
    log(
      image.width,
      await attempt(() => image.metadata()),
      await attempt(() => image.toBuffer().then(brief)),
      image.height,
    );
  }
for (const options of [{ autoOrient: false }, { maxPixels: 100 }])
  log(await attempt(() => new Bun.Image(new Uint8Array(sources[4]).buffer, options).metadata()));
for (const method of ["bytes", "toBase64", "dataurl"]) log(brief(await early[method]()));
log(
  (await early.blob()).type,
  early instanceof Bun.Image,
  `${early}`,
  Bun.Image.hasClipboardImage(),
  Bun.Image.fromClipboard(),
);

if (process.env.ENGINE_AT) {
  log(brief(await early.resize(9, 9, { unknown: 1 }).buffer()), early.width, await early.placeholder());
  log(
    await attempt(() => new Bun.Image(sources[1]).rotate(1)),
    await attempt(() => new Bun.Image("missing").metadata()),
  );
  log(brief(await new Response(new Bun.Image(sources[1]).resize(8)).bytes()), new Bun.Image("a") instanceof Bun.Image);
  for (const unlisted of [
    new Proxy({}, { get: (_, key) => (key === "maxPixels" ? 100 : undefined) }),
    Object.defineProperty({}, "maxPixels", { value: 100 }),
  ])
    log(await attempt(() => new Bun.Image(sources[1], unlisted).metadata()));
  for (const method of ["metadata", "bytes"])
    for (const isView of [false, true]) {
      const view = new Uint8Array(sources[1]);
      const input = isView ? view : view.buffer;
      const before = new Bun.Image(input);
      view.buffer.transfer();
      for (const image of [before, new Bun.Image(input)]) log(await image[method]().catch(e => [e.code, e.message]));
    }
}
