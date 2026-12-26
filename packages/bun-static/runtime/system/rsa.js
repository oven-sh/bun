// Encryption with RSA, as in JSCipher.cpp.
// Spelled: (public|private)(En|De)crypt

const { checked, cryptoFunction, inputOf, isBetween } = require("./cryptocommon");
const { kindOf } = require("./digests");
const { asymmetricKeyOf } = require("./keys");

const [PKCS1_PADDING, OAEP_PADDING] = [1, 4];
const OPERATIONS = ["publicEncrypt", "privateDecrypt", "privateEncrypt", "publicDecrypt"];

function transform(name, usualPadding, given, input) {
  const options = $isObject(given) ? given : { __proto__: null };
  const padding = options.padding || usualPadding;
  if (!isBetween(padding, 1, 6) || (name === "privateDecrypt" && padding === PKCS1_PADDING)) return;
  const { oaepHash, mgf1Hash, encoding, oaepLabel = "" } = options;
  if ([oaepHash, mgf1Hash].some(digest => digest !== undefined && kindOf(digest) === undefined)) return;
  const hasOAEPOptions = oaepHash !== undefined || mgf1Hash !== undefined || oaepLabel !== "";
  if (hasOAEPOptions && (padding !== OAEP_PADDING || usualPadding !== OAEP_PADDING)) return;
  const label = inputOf(oaepLabel, encoding);
  const key = label && asymmetricKeyOf(given, name.startsWith("public") ? "public" : "private");
  const data = key && inputOf(input, encoding);
  const operation = OPERATIONS.indexOf(name);
  if (data) return checked($sys.rsaTransform(operation, key.bytes, padding, oaepHash, mgf1Hash, label, data));
}
const rsaFunction = (name, padding) =>
  cryptoFunction({ [name]: (key, input) => transform(name, padding, key, input) }[name]);

$provide("node:crypto.publicEncrypt", rsaFunction("publicEncrypt", OAEP_PADDING));
$provide("node:crypto.privateDecrypt", rsaFunction("privateDecrypt", OAEP_PADDING));
$provide("node:crypto.privateEncrypt", rsaFunction("privateEncrypt", PKCS1_PADDING));
$provide("node:crypto.publicDecrypt", rsaFunction("publicDecrypt", PKCS1_PADDING));
