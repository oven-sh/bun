// Pictures from one format to another, smaller, larger and turned, one at a time and several at once.
const { readFileSync } = require("node:fs");
const { gunzipSync } = require("node:zlib");

function bitmap(width, height, color) {
  const bytes = Buffer.alloc(54 + 4 * width * height);
  bytes.write("BM");
  [[10, 54], [14, 40], [18, width], [22, -height], [26, 1 | (32 << 16)]].forEach(([at, value]) => bytes.writeInt32LE(value, at));
  for (let y = 0, at = 54; y < height; y++) for (let x = 0; x < width; x++, at += 4) bytes.writeUInt32LE(color(x, y) >>> 0, at);
  return bytes;
}

let seed = 7;
const grain = most => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32 * most;
const byte = x => Math.max(0, Math.min(255, x)) | 0;
const landscape = (x, y) => {
  const ridge = 300 + 90 * Math.sin(x / 130) + 25 * Math.sin(x / 17), light = 60 * Math.sin(x / 9 + y / 23) * Math.cos(y / 7);
  if (y < ridge) return byte(250 - y / 5 + grain(4)) | (byte(190 - y / 9 + grain(4)) << 8) | (byte(110 + y / 4) << 16);
  return byte(50 + light / 2 + grain(30)) | (byte(120 + light + grain(40)) << 8) | (byte(70 + light + grain(30)) << 16);
};
const chart = (x, y) => (y % 48 < 2 || x % 96 < 2 ? 0xd0d0d0 : y > 400 - ((x >> 5) * 37) % 300 ? 0x3060c0 + ((x >> 5) & 3) * 0x201000 : 0xffffff);
const recorded = kind => JSON.parse(gunzipSync(readFileSync(`${process.env.REPOSITORY}/test/js/bun/image/${kind}-golden/cases.json.gz`))).decode;
const of = bytes => new Bun.Image(bytes), ignore = () => {};

(async () => {
  const photo = bitmap(972, 648, landscape), drawing = bitmap(560, 450, chart), files = [];
  for (const quality of [55, 82, 96]) files.push(await of(photo).jpeg({ quality }).bytes());
  files.push(await of(photo).jpeg({ progressive: true }).bytes(), await of(photo).png().bytes(), await of(photo).webp({ quality: 70 }).bytes());
  files.push(await of(drawing).png().bytes(), await of(drawing).webp({ lossless: true }).bytes(), await of(drawing).png({ palette: true }).bytes());
  files.push(await of(photo).resize(330).webp({ lossless: true }).bytes(), await of(photo).resize(48).png().bytes());
  for (const file of files) {
    for (let i = 0; i < 200; i++) await of(file).metadata();
    for (const width of [90, 256, 520]) for (const format of ["jpeg", "jpeg", "webp", "png"]) await of(file).resize(width)[format]().bytes();
    for (const filter of ["nearest", "bilinear", "cubic", "mitchell", "box"]) await of(file).resize(310, 200, { filter, fit: "inside" }).jpeg().bytes();
    for (const quality of [40, 75, 92]) await of(file).jpeg({ quality }).bytes(), await of(file).resize(640).webp({ quality }).bytes();
    for (const degrees of [90, 180, 270]) await of(file).rotate(degrees).jpeg().bytes();
    await of(file).flip().flop().modulate({ brightness: 0.9, saturation: 1.3 }).jpeg({ progressive: true }).bytes();
    await of(file).resize(280).png({ palette: true, dither: true }).bytes(), await of(file).resize(160).webp({ lossless: true }).bytes();
    await of(file).resize(150).resize(700).png({ compressionLevel: 2 }).blob(), await of(file).placeholder(), await of(file).resize(64).jpeg().dataurl();
    await Promise.all([120, 180, 240, 300, 360, 420].map(width => of(file).resize(width).jpeg().bytes()));
  }
  for (const kind of ["jpeg", "png", "webp"])
    for (const { data } of recorded(kind).filter((one, i) => one.data !== undefined && i % 6 === 0))
      await of(Buffer.from(data, "base64")).jpeg().bytes().catch(ignore);
})();
