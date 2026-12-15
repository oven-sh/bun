const path = require("node:path");
const { pathToFileURL } = require("node:url");

// Text that the build doesn't know.
const decode = text => Buffer.from(text, "base64").toString();
const name = decode("Yg=="); // "b"
const range = decode("XjIuMC4w"); // "^2.0.0"

function load(name) {
  let file;
  if (name.includes("/")) file = path.resolve(process.cwd(), name);
  else file = path.resolve(__dirname, "formatters", `${name}.js`);
  return require(file).value;
}

async function importFormatter(name) {
  let file;
  if (name.includes("/")) {
    file = path.resolve(process.cwd(), name);
  } else {
    try {
      file = require.resolve(decode("bm8tc3VjaC1wYWNrYWdl"));
    } catch {
      file = path.resolve(__dirname, "./", "formatters", `${name}.js`);
    }
  }
  return (await import(pathToFileURL(file))).default.value;
}

function loadVersion(range) {
  var folder = path.join(__dirname, "/versions/", range, "/");
  return require(folder).value;
}

console.log(load(name), loadVersion(range));
importFormatter(name).then(console.log);
try {
  load("missing");
} catch (error) {
  console.log(error.code);
}
try {
  load(decode("YnJva2Vu")); // "broken"
} catch {
  console.log("broken");
}
