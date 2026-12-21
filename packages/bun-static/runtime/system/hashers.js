// Bun.CryptoHasher, and Bun's classes for one digest each, as in CryptoHasher.rs.
// Spelled: CryptoHasher|^(?=[^]*?\b[Bb]un\b)[^]*?\b(MD[45]|SHA(1|224|256|384|512|512_256)|sha)\b

// prettier-ignore
const { bytesOf, encoded, inputOf, isEncoding, nativeClass, nativeFunction, usualName, writableBytesOf } = require("./cryptocommon");
const { addAccepted, addTo, finish, kindOf, newState, sizeOf } = require("./digests");
const { addInterfaceTest, constructInEngine, tag } = require("./interfaces");

const isBuffer = x => $isObject(x) && !$prelude.isTypedArray(x) && require("node:util/types").isAnyArrayBuffer(x);
const isAnyBuffer = x => ArrayBuffer.isView(x) || isBuffer(x);

/** Its conversion may end the hasher, so that comes first. */
const unwrapped = x =>
  $isObject(x) && !$prelude.isTypedArray(x) && require("node:util/types").isStringObject(x) ? String(x) : x;

/** Returns whether it has taken the data, which needs no conversion. */
const addsAtOnce = (state, kind, data) =>
  state && (typeof data === "string" || $prelude.isTypedArray(data)) && addTo(state, kind, data);
/** "inEngine" returns a new hasher of the same sort, which throws what there is to throw. */
function add(state, kind, data, encoding, inEngine) {
  if (typeof data !== "string" || encoding === undefined || typeof encoding === "string") {
    const chunk = isBuffer(data) ? writableBytesOf(data) : data;
    if (addTo(state, kind, chunk, inputName(encoding))) return;
  }
  inEngine().update(data, encoding);
  if (typeof data === "string") addAccepted(state, kind, data, inputName(String(encoding)));
  else addAccepted(state, kind, $prelude.engine("bytesInMemory", data));
}
const inputName = name => (name?.length === 6 && name.toLowerCase?.() === "buffer" ? "latin1" : usualName(name));

/** Whether a digest of this size can be returned so. */
const isUsualOutput = (output, size) =>
  output === undefined ||
  output === "hex" ||
  output === "buffer" ||
  isEncoding(output) ||
  (isAnyBuffer(output) && output.byteLength >= size);

function delivered(digest, output, makesBuffers) {
  if (output == null) return makesBuffers ? digest : new Uint8Array(digest);
  if (typeof output !== "string" && isAnyBuffer(output)) {
    writableBytesOf(output).set(digest);
    return output;
  }
  return encoded(digest, usualName(typeof output === "string" ? output : String(output)));
}
function hashAtOnce(kind, data, output, makesBuffers) {
  const input = typeof data === "string" ? data : bytesOf(data);
  if (kind === undefined || input === undefined) return;
  const digest = $sys.digestOf(kind, input);
  if (isUsualOutput(output, digest.length)) return delivered(digest, output, makesBuffers);
}

function hasherClass(C, isOurs, statics) {
  const key = `Bun.${C.name}`;
  nativeClass(C, isOurs, () => $inEngine(key).prototype, true);
  tag(C.prototype, C.name);
  addInterfaceTest(isOurs);
  return $standsFor(Object.defineProperties(C, Object.getOwnPropertyDescriptors(statics)), key);
}

$provideLazily("Bun.CryptoHasher", () => {
  let lastGiven, lastName;
  function nameOf(given) {
    if (typeof given !== "string") return "";
    if (given !== lastGiven) [lastGiven, lastName] = [given, $sys.hasherNamed(given)];
    return lastName;
  }
  let isOurs;
  class CryptoHasher {
    #algorithm;
    #kind;
    #hasKey;
    /** There is none after the digest, which is the end of an HMAC. */
    #state;
    /** Bun keeps it once it has been read. */
    #hasToldAlgorithm = false;
    static {
      isOurs = x => $isObject(x) && #kind in x;
    }
    constructor(algorithm = undefined, givenKey) {
      this.#algorithm = nameOf(algorithm);
      this.#kind = kindOf(this.#algorithm);
      this.#hasKey = givenKey != null;
      const key = this.#hasKey && inputOf(givenKey);
      if (this.#kind === undefined || key === undefined)
        return constructInEngine(CryptoHasher, new.target, arguments, "Bun.CryptoHasher");
      this.#state = key ? $sys.digestStartWithKey(this.#kind, key) : newState(this.#kind);
    }
    #liveState() {
      if (this.#hasEnded()) throw new Error("HMAC has been consumed and is no longer usable");
      return (this.#state ??= newState(this.#kind));
    }
    #hasEnded() {
      return !this.#state && this.#hasKey;
    }
    #likeInEngine() {
      const real = new ($inEngine("Bun.CryptoHasher"))(this.#algorithm, this.#hasKey ? "" : undefined);
      if (this.#hasEnded()) real.digest();
      return real;
    }
    get algorithm() {
      if (!this.#hasToldAlgorithm) this.#liveState();
      this.#hasToldAlgorithm = true;
      return this.#algorithm;
    }
    get byteLength() {
      this.#liveState();
      return sizeOf(this.#kind);
    }
    copy() {
      const copy = new CryptoHasher(this.#algorithm);
      copy.#state = $sys.bytesCopy(this.#liveState());
      copy.#hasKey = this.#hasKey;
      return copy;
    }
    digest(output = undefined) {
      if (this.#hasEnded() || !isUsualOutput(output, sizeOf(this.#kind))) this.#likeInEngine().digest(output);
      const state = this.#liveState();
      this.#state = undefined;
      return delivered(this.#hasKey ? $sys.digestEnd(this.#kind, state) : finish(state, this.#kind), output, true);
    }
    update(given, encoding) {
      if (encoding === undefined && addsAtOnce(this.#state, this.#kind, given)) return this;
      if (!arguments.length) this.#likeInEngine().update();
      const data = unwrapped(given);
      if (this.#hasEnded()) this.#likeInEngine().update(data, encoding);
      add(this.#liveState(), this.#kind, data, encoding, () => this.#likeInEngine());
      return this;
    }
  }
  const hash = (algorithm, data, output) => hashAtOnce(kindOf(nameOf(algorithm)), data, output, true);
  return hasherClass(CryptoHasher, isOurs, {
    get algorithms() {
      return $data.hasherNames.split(" ");
    },
    hash: nativeFunction("Bun.CryptoHasher", hash, 2),
  });
});

function classOfDigest(name) {
  const kind = kindOf(name.replace("_", "-"));
  const size = $sys.digestSize(kind);
  let isOurs;
  const { [name]: C } = {
    [name]: class {
      /** There is none after the digest. */
      #state = newState(kind);
      static {
        isOurs = x => $isObject(x) && #state in x;
      }
      #likeInEngine() {
        const real = new ($inEngine(`Bun.${name}`))();
        if (!this.#state) real.digest();
        return real;
      }
      get byteLength() {
        return size;
      }
      digest(output = undefined) {
        const state = this.#state;
        if (!state || !isUsualOutput(output, size)) this.#likeInEngine().digest(output);
        this.#state = undefined;
        return delivered($sys.digestEnd(kind, state), output, false);
      }
      update(given) {
        if (addsAtOnce(this.#state, kind, given)) return this;
        if (!arguments.length) this.#likeInEngine().update();
        const data = unwrapped(given);
        if (!this.#state) this.#likeInEngine().update(data);
        add(this.#state, kind, data, undefined, () => this.#likeInEngine());
        return this;
      }
    },
  };
  const hash = (data, output) => hashAtOnce(kind, data, output, false);
  return hasherClass(C, isOurs, {
    get byteLength() {
      return size;
    },
    hash: nativeFunction(`Bun.${name}`, hash),
  });
}
$provideLazily("Bun.MD4", () => classOfDigest("MD4"));
$provideLazily("Bun.MD5", () => classOfDigest("MD5"));
$provideLazily("Bun.SHA1", () => classOfDigest("SHA1"));
$provideLazily("Bun.SHA224", () => classOfDigest("SHA224"));
$provideLazily("Bun.SHA256", () => classOfDigest("SHA256"));
$provideLazily("Bun.SHA384", () => classOfDigest("SHA384"));
$provideLazily("Bun.SHA512", () => classOfDigest("SHA512"));
$provideLazily("Bun.SHA512_256", () => classOfDigest("SHA512_256"));

const sha = (data, output) => hashAtOnce(kindOf("sha512-256"), data, output, false);
$provide("Bun.sha", nativeFunction("Bun", sha, 1));
