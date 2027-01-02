// Copies by one of a few keys, from a dynamic object to one with a layout.
const source = JSON.parse('{"bold":true,"wrap":true,"width":80,"height":2.5}'.slice(process.argv.length - 2));

function withDefault() {
  const style = { bold: false, wrap: false };
  for (const key of ["bold", "wrap"]) style[key] = source[key] ?? false;
  console.log(style.bold, style.wrap);
}
function withoutDefault() {
  const size = { width: 0, height: 0 };
  for (const key of ["width", "height"]) size[key] = source[key];
  console.log(size.width, size.height);
}
withDefault();
withoutDefault();
