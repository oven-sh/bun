// Bun.Image for bytes in memory, over Bun's own pipeline. A path, a Blob or an unusual option moves the image to the engine.

const { IN_ENGINE, asInterface, callInEngine, constructInEngine } = require("./interfaces");

const isFlag = x => typeof x === "boolean";
const isNumber = Number.isFinite;
const oneOf = names => x => names.split(" ").includes(x);
const ENCODING = {
  quality: isNumber,
  lossless: isFlag,
  compressionLevel: isNumber,
  palette: isFlag,
  colors: isNumber,
  dither: isFlag,
  progressive: isFlag,
};
const RESIZING = {
  filter: oneOf("box bilinear linear lanczos3 mitchell nearest cubic lanczos2 mks2013 mks2021"),
  fit: oneOf("fill inside"),
  withoutEnlargement: isFlag,
};
/** As image/static_tier.rs reads them. */
function settingsOf(options, tests) {
  let text = "";
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined) continue;
    if (!Object.hasOwn(tests, key) || !tests[key](value)) return;
    text += ` ${key}=${value}`;
  }
  return text;
}
/** Whether a spread finds all of its options. */
const isPlain = x =>
  $isObject(x) &&
  !$prelude.isHost(x) &&
  !$prelude.partsOfProxy(x) &&
  Object.getPrototypeOf(x) === Object.prototype &&
  Object.keys(x).length === Object.getOwnPropertyNames(x).length;
const copyOf = (x = {}) => isPlain(x) && { ...x };
function bytesOf(x) {
  const buffer = !$prelude.isHost(x) && (ArrayBuffer.isView(x) ? x.buffer : x);
  return buffer instanceof ArrayBuffer && !buffer.detached && $typedArrayOf(x);
}

let isStatic;
class Image {
  #source;
  #settings;
  /** The calls so far, for the engine. */
  #calls = [];
  #size = [-1, -1];
  constructor(input = undefined, given) {
    const options = bytesOf(input) && copyOf(given);
    this.#settings = options ? settingsOf(options, { maxPixels: isNumber, autoOrient: isFlag }) : undefined;
    if (this.#settings === undefined) return constructInEngine(Image, new.target, [input, given], "Bun.Image");
    this.#source = [input, options];
    $prelude.crossesAs(this, this.#makeReal);
  }
  static {
    isStatic = x => $isObject(x) && #calls in x && !$prelude.crossed(x);
  }
  #makeReal() {
    const real = constructInEngine(Image, Image, this.#source, "Bun.Image");
    for (const [name, ...args] of this.#calls) callInEngine("Bun.Image", name, real, args);
    return real;
  }
  #add(call, first, given, tests) {
    const options = copyOf(given);
    const settings = options ? settingsOf(options, tests) : undefined;
    if (settings === undefined) return IN_ENGINE;
    this.#settings += ` ${first}${settings}`;
    return (this.#calls.push([...call, options]), this);
  }
  #check(result) {
    if (!result?.length) throw Object.assign(new Error("Image: out of memory"), { code: "ERR_OUT_OF_MEMORY" });
    if (result[2].startsWith("ERR_")) throw Object.assign(new Error(`${result[3]}`), { code: result[2] });
    return ((this.#size = result.slice(0, 2)), result);
  }
  async #describe(bytes) {
    const [width, height, format] = this.#check($sys.imageRun(bytes, this.#settings));
    return { width, height, format };
  }
  #encode(deliver) {
    const bytes = bytesOf(this.#source[0]);
    if (!bytes.length) return IN_ENGINE;
    // The program may detach its buffer meanwhile.
    const copy = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).slice();
    const { holdViews, releaseViews } = require("./attached");
    const call = { views: bytes, place: 0 };
    return new Promise(resolve => {
      require("./loop").inThread(
        $unlessDisposed(resolve, () => releaseViews(call)),
        $sys.imageRun,
        copy,
        `${this.#settings} encode=`,
      );
      holdViews(call);
    }).then(result => (releaseViews(call), deliver(this.#check(result)[3], result[2])));
  }

  resize(width, height = undefined, options) {
    if (!isNumber(width) || !isNumber(height ?? 0)) return IN_ENGINE;
    return this.#add(["resize", width, height], `width=${width} height=${height ?? 0}`, options, RESIZING);
  }
  rotate(degrees) {
    if (!isNumber(degrees) || degrees % 90 || Math.abs(degrees) > 1e9) return IN_ENGINE;
    return this.#add(["rotate", degrees], `rotate=${(degrees / 90) & 3}`);
  }
  flip() {
    return this.#add(["flip"], "flip=");
  }
  flop() {
    return this.#add(["flop"], "flop=");
  }
  modulate(options) {
    return this.#add(["modulate"], "", options, { brightness: isNumber, saturation: isNumber });
  }
  jpeg(options = undefined) {
    return this.#add(["jpeg"], "format=.jpeg", options, { ...ENCODING, maxBytes: x => isNumber(x) && x >= 0 });
  }
  png(options = undefined) {
    return this.#add(["png"], "format=.png", options, ENCODING);
  }
  webp(options = undefined) {
    return this.#add(["webp"], "format=.webp", options, ENCODING);
  }
  metadata() {
    const bytes = bytesOf(this.#source[0]);
    return bytes ? this.#describe(bytes) : IN_ENGINE;
  }
  buffer() {
    return this.#encode(bytes => bytes);
  }
  toBuffer() {
    return this.#encode(bytes => bytes);
  }
  bytes() {
    return this.#encode(bytes => new Uint8Array(bytes.buffer));
  }
  blob() {
    return this.#encode((bytes, type) => new Blob([bytes], { type }));
  }
  toBase64() {
    return this.#encode(bytes => bytes.toString("base64"));
  }
  dataurl() {
    return this.#encode((bytes, type) => `data:${type};base64,${bytes.toString("base64")}`);
  }
  get width() {
    return this.#size[0];
  }
  get height() {
    return this.#size[1];
  }

  static get backend() {
    return $inEngine("Bun.Image").backend;
  }
  static set backend(name) {
    $inEngine("Bun.Image").backend = name;
  }
  // Bun has no clipboard on Linux.
  static fromClipboard = () => null;
  static hasClipboardImage = () => false;
  static clipboardChangeCount = () => -1;
}
$provide("Bun.Image", asInterface(Image, isStatic, "avif", "heic", "placeholder", "write"));
