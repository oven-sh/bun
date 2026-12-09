// import.meta in plaits
const fs = require("fs"), os = require("os"), path = require("path");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "meta-")), file = path.join(dir, "m.mjs");
fs.writeFileSync(file, `
const env = process.env;
export const read = i => import.meta.url.slice(-5).length + import.meta.file.length + (import.meta.dir === import.meta.dirname ? 1 : 0) + (import.meta.main ? 1 : 0) + i;
export const same = i => (import.meta.env === env ? 1 : 0) + (import.meta.extra === undefined ? 2 : 3) + typeof import.meta.resolve.length + typeof import.meta.require + i;
export const late = i => (i > 1000 ? import.meta.filename.length - import.meta.dir.length : 0);
export const own = () => Object.defineProperty(import.meta, "file", { value: "another", configurable: true });
export const gone = () => delete import.meta.file;
export const moved = () => Object.setPrototypeOf(import.meta, { url: "12", file: "f", dir: 1, dirname: 2, filename: "abc" });
export const above = () => (Object.prototype.extra = 1);
`);
import(file).then(m => {
  let sum = 0;
  for (let i = 0; i < 5000; i++) {
    sum = (sum * 31 + m.read(i) + m.same(i).length + (m.late(i) | 0)) | 0;
    if (i === 500) process.env = { ...process.env };
    if (i === 1500) m.own();
    if (i === 2500) m.gone();
    if (i === 3000) m.above();
    if (i % 500 === 0) console.log(i, sum, m.same(0));
    if (i === 4000) break;
  }
  m.moved();
  for (let i = 0; i < 300; i++) sum = (sum * 31 + m.read(i) + (m.late(2000) | 0)) | 0;
  console.log(sum);
  fs.rmSync(dir, { recursive: true });
});
