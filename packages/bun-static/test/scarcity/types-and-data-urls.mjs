// Gives one of these a long text while there is no memory, and again each time that some has returned.
const SIZE = 2 ** 26;
function textOf(start, piece, end = "") {
  const bytes = Buffer.alloc(start.length + SIZE + end.length);
  bytes.fill(piece, bytes.write(start, "latin1")).write(end, start.length + SIZE, "latin1");
  return bytes.toString("latin1");
}
const sizeAt = async url => (await (await fetch(url)).blob()).size;
const withType = (body, type) => new Response(body, { headers: { "content-type": type } });
const fileIn = async text => (await withType(text, "multipart/form-data; boundary=b").formData()).get("a");
const [PART, END] = ['--b\r\nContent-Disposition: form-data; name="a"; filename="', "\r\n\r\nv\r\n--b--"];
const [use, ...pieces] = {
  "plain": [sizeAt, "data:,", "a"],
  "base64": [sizeAt, "data:;base64,", "QUJD"],
  "sum": [text => sizeAt("data:;base64," + text), "", "QUJD"],
  "escaped": [sizeAt, "data:,", "a%41"],
  "fragment": [sizeAt, "data:,", "a", "#b"],
  "parameter": [sizeAt, 'data:;a="', "b", ' ",c'],
  "parameter-name": [sizeAt, "data:a/b;", "c", "=d,e"],
  "redirect": [url => Response.redirect(url).headers.get("location").length, "data:,", "a"],
  "blob": [type => new Blob([], { type }).type.length, "a/", "B"],
  "header": [async type => (await withType("", type).blob()).type.length, "a/", "b"],
  "form": [
    async type => (await withType("a=b", type).formData()).get("a"),
    "application/x-www-form-urlencoded;\xe9",
    "a",
  ],
  "file": [async text => (await fileIn(text)).type.length, PART + 'f"\r\nContent-Type: a/', "B", END],
  "extension": [async text => (await fileIn(text)).name.length, PART + "f.", "A", '"' + END],
}[process.argv[2]];
const text = textOf(...pieces);

const held = [];
Bun.gc(true);
try {
  while (true) held.push(new ArrayBuffer(SIZE / 2));
} catch {}
while (true)
  try {
    console.log(String(await use(text)));
    break;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    (held.pop().transfer(0), Bun.gc(true));
  }
