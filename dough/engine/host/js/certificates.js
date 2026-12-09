"use strict";
const errors = require("internal/errors");
const { bytesOf, isBytes, cipherNamed, digestNamed, reported } = require("internal/crypto-basics");
const { canonicalAddress } = binding.net();

/** By the last number: the short name, and the long one if it is another */
const NAMED = {
  __proto__: null,
  "2.5.4":
    "|3 CN commonName|4 SN surname|5 serialNumber|6 C countryName|7 L localityName|8 ST stateOrProvinceName|9 street streetAddress|10 O organizationName" +
    "|11 OU organizationalUnitName|12 title|13 description|14 searchGuide|15 businessCategory|16 postalAddress|17 postalCode|18 postOfficeBox" +
    "|19 physicalDeliveryOfficeName|20 telephoneNumber|21 telexNumber|22 teletexTerminalIdentifier|23 facsimileTelephoneNumber|24 x121Address" +
    "|25 internationaliSDNNumber|26 registeredAddress|27 destinationIndicator|28 preferredDeliveryMethod|29 presentationAddress" +
    "|30 supportedApplicationContext|31 member|32 owner|33 roleOccupant|34 seeAlso|35 userPassword|36 userCertificate|37 cACertificate" +
    "|38 authorityRevocationList|39 certificateRevocationList|40 crossCertificatePair|41 name|42 GN givenName|43 initials|44 generationQualifier" +
    "|45 x500UniqueIdentifier|46 dnQualifier|47 enhancedSearchGuide|48 protocolInformation|49 distinguishedName|50 uniqueMember|51 houseIdentifier" +
    "|52 supportedAlgorithms|53 deltaRevocationList|54 dmdName|65 pseudonym|72 role|",
  "0.9.2342.19200300.100.1":
    "|1 UID userId|2 textEncodedORAddress|3 mail rfc822Mailbox|4 info|5 favouriteDrink|6 roomNumber|7 photo|8 userClass|9 host|10 manager" +
    "|11 documentIdentifier|12 documentTitle|13 documentVersion|14 documentAuthor|15 documentLocation|20 homeTelephoneNumber|21 secretary|22 otherMailbox" +
    "|23 lastModifiedTime|24 lastModifiedBy|25 DC domainComponent|26 aRecord|27 pilotAttributeType27|28 mXRecord|29 nSRecord|30 sOARecord|31 cNAMERecord" +
    "|37 associatedDomain|38 associatedName|39 homePostalAddress|40 personalTitle|41 mobileTelephoneNumber|42 pagerTelephoneNumber|43 friendlyCountryName" +
    "|45 organizationalStatus|46 janetMailbox|47 mailPreferenceOption|48 buildingName|49 dSAQuality|50 singleLevelQuality|51 subtreeMinimumQuality" +
    "|52 subtreeMaximumQuality|53 personalSignature|54 dITRedirect|55 audio|56 documentPublisher|",
  "1.2.840.113549.1.9":
    "|1 emailAddress|2 unstructuredName|3 contentType|4 messageDigest|5 signingTime|6 countersignature|7 challengePassword|8 unstructuredAddress" +
    "|9 extendedCertificateAttributes|14 extReq Extension Request|15 SMIME-CAPS S/MIME Capabilities|16 SMIME S/MIME|20 friendlyName|21 localKeyID|",
  "1.3.6.1.5.5.7.9": "|1 id-pda-dateOfBirth|2 id-pda-placeOfBirth|3 id-pda-gender|4 id-pda-countryOfCitizenship|5 id-pda-countryOfResidence|",
  "1.3.6.1.5.5.7.48": "|1 OCSP|2 caIssuers CA Issuers|3 ad_timestamping AD Time Stamping|4 AD_DVCS ad dvcs|5 caRepository CA Repository|",
  "1.2.840.113549.1.1":
    "|1 rsaEncryption|2 RSA-MD2 md2WithRSAEncryption|3 RSA-MD4 md4WithRSAEncryption|4 RSA-MD5 md5WithRSAEncryption|5 RSA-SHA1 sha1WithRSAEncryption" +
    "|6 rsaOAEPEncryptionSET|7 RSAES-OAEP rsaesOaep|8 MGF1 mgf1|9 PSPECIFIED pSpecified|10 RSASSA-PSS rsassaPss|11 RSA-SHA256 sha256WithRSAEncryption" +
    "|12 RSA-SHA384 sha384WithRSAEncryption|13 RSA-SHA512 sha512WithRSAEncryption|14 RSA-SHA224 sha224WithRSAEncryption|",
  "1.2.840.10045.4": "|1 ecdsa-with-SHA1|2 ecdsa-with-Recommended|3 ecdsa-with-Specified|",
  "1.2.840.10045.4.3": "|1 ecdsa-with-SHA224|2 ecdsa-with-SHA256|3 ecdsa-with-SHA384|4 ecdsa-with-SHA512|",
  "2.16.840.1.101.3.4.3":
    "|1 dsa_with_SHA224|2 dsa_with_SHA256|17 id-ml-dsa-44 ML-DSA-44|18 id-ml-dsa-65 ML-DSA-65|19 id-ml-dsa-87 ML-DSA-87" +
    "|20 id-slh-dsa-sha2-128s SLH-DSA-SHA2-128s|31 id-slh-dsa-shake-256f SLH-DSA-SHAKE-256f" +
    "|35 id-hash-slh-dsa-sha2-128s-with-sha256 SLH-DSA-SHA2-128s-WITH-SHA256|",
  "1.2.840.10040.4": "|1 DSA dsaEncryption|3 DSA-SHA1 dsaWithSHA1|",
  "1.3.14.3.2":
    "|3 RSA-NP-MD5 md5WithRSA|6 DES-ECB des-ecb|7 DES-CBC des-cbc|8 DES-OFB des-ofb|9 DES-CFB des-cfb|11 rsaSignature|12 DSA-old dsaEncryption-old" +
    "|13 DSA-SHA dsaWithSHA|15 RSA-SHA shaWithRSAEncryption|17 DES-EDE des-ede|18 SHA sha|26 SHA1 sha1|27 DSA-SHA1-old dsaWithSHA1-old" +
    "|29 RSA-SHA1-2 sha1WithRSA|",
  "1.3.101": "|110 X25519|111 X448|112 ED25519|113 ED448|",
  "1.3.36.3.3.1": "|2 RSA-RIPEMD160 ripemd160WithRSA|",
  "1.2.643.2.2":
    "|3 id-GostR3411-94-with-GostR3410-2001 GOST R 34.11-94 with GOST R 34.10-2001|4 id-GostR3411-94-with-GostR3410-94 GOST R 34.11-94 with GOST R 34.10-94" +
    "|9 md_gost94 GOST R 34.11-94|10 id-HMACGostR3411-94 HMAC GOST 34.11-94|19 gost2001 GOST R 34.10-2001|20 gost94 GOST R 34.10-94|21 gost89 GOST 28147-89" +
    "|22 gost-mac GOST 28147-89 MAC|23 prf-gostr3411-94 GOST R 34.11-94 PRF|",
  "2.5.1.5": "|55 clearance|",
  "2.5.8.1": "|1 RSA rsa|",
  "2.5.8.3": "|100 RSA-MDC2 mdc2WithRSA|101 MDC2 mdc2|",
};
const CURVES = { __proto__: null, 224: "secp224r1", 256: "prime256v1", 384: "secp384r1", 521: "secp521r1" };
const ACCESS = "1.3.6.1.5.5.7.1.1", ALTERNATIVES = "2.5.29.17";
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const malformed = () => reported(12, 109, "DECODE_ERROR");

/** The elements of DER that follow each other */
function elements(bytes, most = Infinity) {
  const all = [];
  for (let at = 0; at < bytes.length && all.length < most; ) {
    let size = at + 1;
    if ((bytes[at] & 31) === 31) while (bytes[size++] >= 128);
    const extra = bytes[size] > 128 ? bytes[size] - 128 : 0;
    const start = size + 1 + extra;
    if (extra > 4 || start > bytes.length) throw malformed();
    const end = start + (extra ? bytes.readUIntBE(size + 1, extra) : bytes[size]);
    if (end > bytes.length) throw malformed();
    all.push({ tag: bytes[at], whole: bytes.subarray(at, end), body: bytes.subarray(start, end), essence: undefined });
    at = end;
  }
  return all;
}
const inside = e => elements(e.body);

const ids = new Map();

function idOf({ body }) {
  const key = body.latin1Slice();
  let id = ids.get(key);
  if (id === undefined) (id = spelled(body)), ids.size < 256 && ids.set(key, id);
  return id;
}

function spelled(body) {
  const arcs = [];
  let n = 0n;
  for (const byte of body) {
    n = (n << 7n) | BigInt(byte & 127);
    if (byte < 128) arcs.push(n), (n = 0n);
  }
  if (arcs.some(arc => arc >> 64n)) return "";
  const top = arcs[0] < 80n ? arcs[0] / 40n : 2n;
  return [top, arcs[0] - top * 40n, ...arcs.slice(1)].join(".");
}

const named = new Map();

/** The short one and the long one */
function namesOf(id) {
  let both = named.get(id);
  if (both !== undefined) return both;
  const dot = id.lastIndexOf("."), list = NAMED[id.slice(0, dot)] ?? "", at = list.indexOf(`|${id.slice(dot + 1)} `);
  if (at < 0) return;
  const [, short, ...long] = list.slice(at, list.indexOf("|", at + 1)).split(" ");
  named.set(id, (both = [short, long.join(" ") || short]));
  return both;
}

const hex = bytes => bytes.toString("hex").toUpperCase();

function magnitude({ body }) {
  if (body[0] < 128) return body.subarray(body[0] === 0 ? 1 : 0);
  const digits = ((1n << BigInt(8 * body.length)) - BigInt("0x" + hex(body))).toString(16);
  return Buffer.from(digits.length % 2 ? "0" + digits : digits, "hex");
}
const signedHex = e => (e.body[0] < 128 ? "" : "-") + (hex(magnitude(e)) || "0");

const isText = tag => tag === 12 || (tag >= 18 && tag <= 30 && tag !== 21 && tag !== 25 && tag !== 27);

function textOf(e) {
  const { tag, body } = e;
  if (tag === 12) return body.toString();
  if (tag === 30) return Buffer.from(body).swap16().toString("utf16le");
  if (tag === 28) return Array.from({ length: body.length >> 2 }, (_, i) => String.fromCodePoint(body.readUInt32BE(4 * i))).join("");
  if (tag === 2 || tag === 10) return magnitude(e).latin1Slice();
  return tag === 3 ? body.latin1Slice(1) : (tag === 4 || (tag >= 18 && tag <= 27) ? body : e.whole).latin1Slice();
}

function pairOf(e) {
  const [which, value] = inside(e), id = idOf(which), names = namesOf(id);
  return { key: names?.[0] ?? id.slice(0, 79), isKnown: names !== undefined, value };
}
const pairsOf = name => inside(name).map(set => inside(set).map(pairOf));
const escaped = v => v.replace(/[,+"\\<>;]|^[ #]| $/g, "\\$&");
const printable = v => escaped(v).replace(/[\0-\x1f\x7f]/g, c => "\\" + hex(Buffer.from(c)));
const linesOf = name => pairsOf(name).map(set => set.map(({ key, value }) => `${key}=${printable(textOf(value))}`).join(" + ")).join("\n");
const spelledOut = ({ key, isKnown, value }) => `${key}=${isKnown && isText(value.tag) ? escaped(textOf(value)) : "#" + hex(value.whole)}`;
const backwards = name => pairsOf(name).reverse().map(set => set.reverse().map(spelledOut).join("+")).join(",");

function objectOf(name) {
  const o = { __proto__: null };
  for (const { key, value } of pairsOf(name).flat()) if (key && isText(value.tag)) o[key] = key in o ? [o[key], textOf(value)].flat() : textOf(value);
  return o;
}

function folded(pair) {
  const [id, value] = inside(pair);
  if (![12, 19, 20, 22, 26, 28, 30].includes(value.tag)) return pair.body.latin1Slice();
  return id.whole.latin1Slice() + "\x0c" + textOf(value).replace(/[ \t-\r]+/g, " ").replace(/^ | $/g, "").replace(/[A-Z]+/g, letters => letters.toLowerCase());
}
const essenceOf = name => (name.essence ??= JSON.stringify(inside(name).map(set => inside(set).map(folded).sort())));
const isSameName = (a, b) => a.whole.equals(b.whole) || essenceOf(a) === essenceOf(b);

function dateOf({ tag, body }) {
  const text = (tag === 24 ? "" : body[0] < 53 ? "20" : "19") + body.latin1Slice();
  return new Date(text.length === 15 ? text.replace(/(....)(..)(..)(..)(..)/, "$1-$2-$3T$4:$5:") : NaN);
}
const shown = d => (isNaN(d) ? "Bad time value" : `${MONTHS[d.getUTCMonth()]} ${`${d.getUTCDate()}`.padStart(2)} ${d.toISOString().slice(11, 19)} ${d.getUTCFullYear()} GMT`);

function quoted(kind, text, isUtf8) {
  if (!/[,"'\\\0-\x1f\x7f]/.test(text) && (isUtf8 || !/[^ -~]/.test(text))) return `${kind}:${text}`;
  return `${kind}:"${text.replace(isUtf8 ? /[,"\\\0-\x1f\x7f]/g : /[,"\\]|[^ -~]/g, c => (c === '"' || c === "\\" ? "\\" + c : "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")))}"`;
}

const unquoted = text => (text[0] === '"' ? JSON.parse(text) : text);

function addressOf(body) {
  if (body.length === 4) return body.join(".");
  return body.length === 16 ? hex(body).match(/.{4}/g).map(group => group.replace(/^0+(?=.)/, "")).join(":") : "<invalid>";
}

function generalName(e) {
  const kind = e.tag & 31;
  if (kind === 7) return `IP Address:${addressOf(e.body)}`;
  if (kind === 8) return `Registered ID:${idOf(e).slice(0, 255)}`;
  if (kind === 4) return quoted("DirName", backwards(inside(e)[0]), true);
  const name = { __proto__: null, 1: "email", 2: "DNS", 6: "URI" }[kind];
  return name ? quoted(name, e.body.latin1Slice()) : `${{ __proto__: null, 0: "othername", 3: "X400Name", 5: "EdiPartyName" }[kind]}:<unsupported>`;
}

function keyOf(info) {
  const native = inside(inside(info)[0]).length === 2 && binding.readPublicKey(info.whole, false);
  if (!native) return {};
  const bits = binding.kindAndCurve(native) >> 8, [point, exponent] = binding.publicParts(native);
  if (bits) return { bits, pubkey: Buffer.from(point), asn1Curve: CURVES[bits], nistCurve: `P-${bits}` };
  return { modulus: hex(point), exponent: "0x" + BigInt("0x" + hex(exponent)).toString(16), bits: 8 * point.length + 24 - Math.clz32(point[0]), pubkey: Buffer.from(info.whole) };
}

function parse(raw) {
  if (!binding.isCertificate(raw)) throw malformed();
  const [signed, signature] = inside(elements(raw)[0]);
  const parts = inside(signed);
  const [serial, , issuer, validity, subject, key] = parts[0].tag === 0xa0 ? parts.slice(1) : parts;
  return { raw, serial, issuer, validity, subject, key, signature, last: parts.at(-1), dates: undefined, more: undefined, described: undefined, publicKey: undefined };
}

const datesOf = c => (c.dates ??= inside(c.validity).map(dateOf));
const serialOf = c => signedHex(c.serial);
const signatureOf = c => idOf(inside(c.signature)[0]);

/** What the extensions say. One that is damaged says nothing, and may spoil the whole. */
function moreOf(c) {
  if (c.more !== undefined) return c.more;
  const found = new Map();
  let isSound = true;
  for (const extension of c.last.tag === 0xa3 ? inside(inside(c.last)[0]) : []) {
    const parts = inside(extension), id = idOf(parts[0]), value = parts.at(-1).body;
    if (id !== ACCESS && !/^2\.5\.29\.(14|15|17|19|30|31|35|37)$/.test(id)) continue;
    const isAgain = found.has(id), isGood = !isAgain && binding.isExtension(id === ACCESS ? 0 : +id.slice(7), value);
    if (!isGood && id !== ACCESS) isSound = false;
    if (!isAgain || (id !== ACCESS && id !== ALTERNATIVES)) found.set(id, isGood ? elements(value)[0] : undefined);
  }
  const list = id => found.get(id) && inside(found.get(id));
  const usage = found.get("2.5.29.15")?.body, mark = list("2.5.29.19")?.at(0), authority = list("2.5.29.35") ?? [];
  const mayIssue = isSound && (!usage || (usage[1] & 4) !== 0);
  return (c.more = {
    isSound,
    mayIssue,
    isCa: mayIssue && mark?.tag === 1 && mark.body[0] !== 0,
    names: list(ALTERNATIVES),
    access: list(ACCESS)?.map(inside).map(([how, where]) => `${namesOf(idOf(how))?.[1] ?? idOf(how).slice(0, 79)} - ${generalName(where)}`),
    purposes: list("2.5.29.37")?.map(e => idOf(e).slice(0, 255)).filter(Boolean),
    id: found.get("2.5.29.14")?.body,
    authorityId: authority.find(e => e.tag === 0x80)?.body,
    authorityName: authority.filter(e => e.tag === 0xa1).flatMap(inside).filter(e => e.tag === 0xa4).flatMap(inside).at(0),
    authoritySerial: authority.find(e => e.tag === 0x82)?.body,
  });
}

const fingerprint = (c, algorithm) => hex(binding.digest(digestNamed(algorithm), c.raw, -1)).match(/../g).join(":");

function hasIssued(a, b) {
  if (!isSameName(a.subject, b.issuer)) return false;
  const { id, mayIssue } = moreOf(a), { isSound, authorityId, authorityName, authoritySerial } = moreOf(b);
  if (!mayIssue || !isSound || (id && authorityId && !id.equals(authorityId))) return false;
  return (!authoritySerial || authoritySerial.equals(a.serial.body)) && (!authorityName || isSameName(authorityName, a.issuer));
}

function copyOf(lists) {
  const made = { __proto__: null };
  for (const name in lists) made[name] = lists[name].slice();
  return made;
}

function legacy(c) {
  const all = { ...(c.described ??= described(c)) };
  all.subject = copyOf(all.subject);
  all.issuer = copyOf(all.issuer);
  all.infoAccess &&= copyOf(all.infoAccess);
  if (Object.hasOwn(all, "pubkey")) all.pubkey = Buffer.from(all.pubkey);
  all.ext_key_usage &&= all.ext_key_usage.slice();
  all.raw = Buffer.from(all.raw);
  return all;
}

const met = new Map();

/** Peers show the same few again and again. */
function meet(der) {
  const key = der.latin1Slice();
  let c = met.get(key);
  if (c !== undefined) return c;
  c = parse(der);
  if (met.size === 64) met.delete(met.keys().next().value);
  met.set(key, c);
  return c;
}

function described(c) {
  const { names, access, purposes, isCa } = moreOf(c), [from, to] = datesOf(c);
  return {
    subject: objectOf(c.subject),
    issuer: objectOf(c.issuer),
    subjectaltname: names?.map(generalName).join(", "),
    infoAccess: access && Object.assign({ __proto__: null }, ...Object.entries(Object.groupBy(access, a => a.slice(0, a.indexOf(":")))).map(([k, all]) => ({ [k]: all.map(a => unquoted(a.slice(k.length + 1))) }))),
    ...keyOf(c.key),
    valid_from: shown(from),
    valid_to: shown(to),
    fingerprint: fingerprint(c, "sha1"),
    fingerprint256: fingerprint(c, "sha256"),
    fingerprint512: fingerprint(c, "sha512"),
    ext_key_usage: purposes,
    serialNumber: serialOf(c),
    raw: c.raw,
    ca: isCa,
  };
}

const TROUBLES = {
  __proto__: null,
  BAD_BASE64_DECODE: 100, BAD_END_LINE: 102, BAD_IV_CHARS: 103, BAD_PASSWORD_READ: 104, NOT_DEK_INFO: 107, NOT_ENCRYPTED: 108, NOT_PROC_TYPE: 109, NO_START_LINE: 110,
  UNSUPPORTED_ENCRYPTION: 114, UNSUPPORTED_PROC_TYPE_VERSION: 115, NO_DATA: 116,
};
const badPem = why => reported(9, TROUBLES[why], why);
const isForPem = cipher => /^(aes-\d+|des|des-ede3)-cbc$/.test(cipher?.name);
const holdsCertificate = block => /^(TRUSTED |X509 )?CERTIFICATE$/.test(block.label);
const withoutMark = bytes => (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes);

/** Those before the first that is damaged, and what is wrong with that one */
function blocksOf(bytes, ending) {
  const [trouble, ...parts] = binding.blocksOfPem(bytes, ending), all = [];
  for (let i = 0; i < parts.length; i += 3) all.push({ label: parts[i], head: parts[i + 1], bytes: parts[i + 2] });
  return { all, trouble };
}

/** What a block with that head has been encrypted with */
function lockIn(head) {
  const [first, second] = head.split("\n");
  if (!first.startsWith("Proc-Type: ")) throw badPem("NOT_PROC_TYPE");
  if (!first.startsWith("4,", 11)) throw badPem("UNSUPPORTED_PROC_TYPE_VERSION");
  if (!first.startsWith("ENCRYPTED", 13)) throw badPem("NOT_ENCRYPTED");
  const [, name, iv] = /^DEK-Info: ([\w-]*).?([\da-fA-F]*)/.exec(second) ?? [];
  if (name === undefined) throw badPem("NOT_DEK_INFO");
  const cipher = cipherNamed(name);
  if (name !== name.toUpperCase() || !isForPem(cipher)) throw badPem("UNSUPPORTED_ENCRYPTION");
  if (iv.length < 2 * cipher.ivLength) throw badPem("BAD_IV_CHARS");
  return { name, keyLength: cipher.keyLength, iv: Buffer.from(iv.slice(0, 2 * cipher.ivLength), "hex") };
}

function unlocked({ head, bytes }) {
  if (head) throw (lockIn(head), badPem("BAD_PASSWORD_READ"));
  return bytes;
}

const blocksIn = pem => Array.from(pem.matchAll(/-----BEGIN (?:TRUSTED |X509 )?CERTIFICATE-----([^-]*)-----END/g), m => Buffer.from(m[1], "base64"));
const pemOf = raw => `-----BEGIN CERTIFICATE-----\n${raw.toString("base64").replace(/.{1,64}/g, "$&\n")}-----END CERTIFICATE-----\n`;

const LABELS = /^[a-z\d*]([a-z\d*-]*[a-z\d])?\**(\.[a-z\d*]([a-z\d*-]*[a-z\d])?\**)*$/;

/** As OpenSSL */
function matches(pattern, host, { wildcards, partialWildcards, multiLabelWildcards, singleLabelSubdomains }) {
  if (pattern === host && host[0] !== "." && !host.includes("*")) return host !== "";
  [pattern, host] = [pattern, host].map(text => text.replace(/[A-Z]+/g, letters => letters.toLowerCase()));
  if (host.length > 1 && host[0] === ".")
    return !pattern.includes("\0") && pattern.endsWith(host) && !(singleLabelSubdomains && pattern.slice(0, -host.length).includes("."));
  const [, before, after, rest] = /^([^.*]*)\*([^.*]*)(\.[^.]+\..*)$/.exec(pattern) ?? [];
  const isWhole = !before && !after;
  if (!rest || wildcards === false || !LABELS.test(pattern) || before.startsWith("xn--") || (before && after) || (!isWhole && partialWildcards === false))
    return pattern !== "" && pattern === host;
  const first = host.slice(0, -rest.length);
  if (!host.endsWith(rest) || !first || first.length < before.length + after.length || !first.startsWith(before) || !first.endsWith(after)) return false;
  const span = first.slice(before.length, first.length - after.length);
  return (isWhole && multiLabelWildcards ? /^[a-z\d.-]*$/ : /^[a-z\d-]*$/).test(span) && (isWhole || !first.startsWith("xn--"));
}

function isSameMailbox(a, b) {
  const at = a.lastIndexOf("@") + 1;
  return a.slice(0, at) === b.slice(0, at) && a.slice(at).toLowerCase() === b.slice(at).toLowerCase();
}

const badName = errors.maker("ERR_INVALID_ARG_VALUE", TypeError, "Invalid name");

const NO_OPTIONS = { __proto__: null };
const publicHalves = new WeakMap();

function optionsToCheck(wanted, name, options) {
  errors.expectString(wanted, name);
  if (options === undefined) {
    if (wanted.includes("\0")) throw badName();
    return NO_OPTIONS;
  }
  errors.expectObject(options, "options");
  options = { __proto__: null, ...options };
  if (options.subject !== undefined) errors.expectString(options.subject, "options.subject");
  for (const flag of ["wildcards", "partialWildcards", "multiLabelWildcards", "singleLabelSubdomains"]) {
    if (options[flag] !== undefined) errors.expectBoolean(options[flag], "options." + flag);
  }
  if (![undefined, "default", "always", "never"].includes(options.subject)) throw errors.ERR_INVALID_ARG_VALUE("options.subject", options.subject);
  if (wanted.includes("\0")) throw badName();
  return options;
}

function read(bytes) {
  const { all, trouble } = blocksOf(withoutMark(bytes), "CERTIFICATE"), block = all.find(holdsCertificate);
  const raw = block ? unlocked(block) : Buffer.from(bytes);
  try {
    return parse(elements(raw, 1)[0].whole);
  } catch {
    throw block ? malformed() : badPem(trouble || "NO_START_LINE");
  }
}

function publicKeyOf(c) {
  try {
    return require("crypto").createPublicKey({ __proto__: null, key: c.key.whole, format: "der", type: "spki" });
  } catch {
    throw reported(11, 125, "PUBLIC_KEY_DECODE_ERROR");
  }
}

function checkedPemsIn(bytes) {
  const { all, trouble } = blocksOf(bytes, "CERTIFICATE"), checked = all.filter(holdsCertificate).map(block => checkedPem(unlocked(block)));
  if (trouble) throw badPem(trouble);
  return checked;
}

function checkedPem(raw) {
  try {
    return pemOf(parse(raw).raw);
  } catch {
    throw reported(9, 12, "ASN.1 encoding routines");
  }
}

class X509Certificate {
  #c;
  #kept = { __proto__: null };

  constructor(from) {
    if (typeof from !== "string" && !isBytes(from)) throw errors.ERR_INVALID_ARG_TYPE("buffer", "of type string or an instance of Buffer, TypedArray, or DataView", from);
    this.#c = read(bytesOf(errors.fitting(from)));
  }

  [binding.cloneAs]() {
    return #c in this ? new X509Certificate(this.raw) : undefined;
  }

  [binding.privateName("carryAs")]() {
    return #c in this ? ["certificates", new Uint8Array(this.raw)] : undefined;
  }

  #check(kind, attribute, options, isMatch) {
    const { own, inSubject } = (this.#kept[attribute] ??= {
      own: (moreOf(this.#c).names ?? []).filter(e => (e.tag & 31) === kind).map(e => e.body.latin1Slice()),
      inSubject: pairsOf(this.#c.subject).flat().filter(({ key, value }) => key === attribute && isText(value.tag)).map(({ value }) => textOf(value)),
    });
    const usesSubject = options.subject === "always" || (options.subject !== "never" && own.length === 0);
    return own.find(isMatch) ?? (usesSubject ? inSubject.find(isMatch) : undefined);
  }

  checkEmail(email, options) {
    return this.#check(1, "emailAddress", optionsToCheck(email, "email", options), v => isSameMailbox(v, email)) && email;
  }

  checkHost(name, options) {
    options = optionsToCheck(name, "name", options);
    return this.#check(2, "CN", options, v => matches(v, name, options));
  }

  checkIP(ip, options) {
    optionsToCheck(ip, "ip", options);
    const wanted = canonicalAddress(ip);
    if (wanted === undefined || ip.includes("%")) throw badName();
    return moreOf(this.#c).names?.some(e => (e.tag & 31) === 7 && canonicalAddress(addressOf(e.body)) === wanted) ? ip : undefined;
  }

  checkIssued(other) {
    if (!(#c in Object(other))) throw errors.ERR_INVALID_ARG_TYPE("otherCert", "an instance of X509Certificate", other);
    return hasIssued(other.#c, this.#c);
  }

  #keyIn(given, type) {
    const state = require("internal/crypto-keys").keys.get(given);
    if (state === undefined) throw errors.ERR_INVALID_ARG_TYPE("pkey", "an instance of KeyObject", given);
    if (given.type !== type) throw errors.ERR_INVALID_ARG_VALUE("pkey", given);
    return state;
  }

  checkPrivateKey(key) {
    const state = this.#keyIn(key, "private");
    let half = publicHalves.get(state);
    if (half === undefined) {
      const { derOf, publicHalf } = require("internal/crypto-keys");
      publicHalves.set(state, (half = derOf(publicHalf(state))));
    }
    return half.equals(this.#c.key.whole);
  }

  verify(key) {
    const { native } = this.#keyIn(key, "public");
    return native !== undefined && binding.isSignedWith(this.#c.raw, native);
  }

  toJSON() {
    return this.toString();
  }

  toLegacyObject() {
    return legacy(this.#c);
  }

  toString() {
    return pemOf(this.#c.raw);
  }

  static {
    const getters = {
      ca: c => moreOf(c).isCa,
      fingerprint: (c, kept) => (kept.fingerprint ??= fingerprint(c, "sha1")),
      fingerprint256: (c, kept) => (kept.fingerprint256 ??= fingerprint(c, "sha256")),
      fingerprint512: (c, kept) => (kept.fingerprint512 ??= fingerprint(c, "sha512")),
      infoAccess: (c, kept) => (kept.infoAccess ??= moreOf(c).access?.join("\n").concat("\n")),
      issuer: (c, kept) => (kept.issuer ??= linesOf(c.issuer) || undefined),
      issuerCertificate: c => undefined,
      keyUsage: c => moreOf(c).purposes,
      publicKey: c => (c.publicKey ??= publicKeyOf(c)),
      raw: c => c.raw,
      serialNumber: (c, kept) => (kept.serialNumber ??= serialOf(c)),
      signatureAlgorithm: c => namesOf(signatureOf(c))?.[1],
      signatureAlgorithmOid: c => (id => (id && id.length < 128 ? id : undefined))(signatureOf(c)),
      subject: (c, kept) => (kept.subject ??= linesOf(c.subject) || undefined),
      subjectAltName: (c, kept) => (kept.subjectAltName ??= moreOf(c).names?.map(generalName).join(", ")),
      validFrom: (c, kept) => (kept.validFrom ??= shown(datesOf(c)[0])),
      validFromDate: c => new Date(datesOf(c)[0]),
      validTo: (c, kept) => (kept.validTo ??= shown(datesOf(c)[1])),
      validToDate: c => new Date(datesOf(c)[1]),
    };
    exports.isCertificate = v => #c in Object(v);
    const proto = this.prototype;
    const refuse = name =>
      /^(checkIssued|checkPrivateKey|toJSON)$/.test(name) ? errors.invalidThis(name + " called on incompatible receiver") : errors.canOnlyCall(this.name, name);
    for (const name of Object.getOwnPropertyNames(proto).slice(1)) {
      const f = proto[name];
      const { [name]: value } = {
        [name]() {
          if (!(#c in Object(this))) throw refuse(name);
          return f.apply(this, arguments);
        },
      };
      Object.defineProperty(proto, name, { __proto__: null, value: Object.defineProperty(value, "length", { __proto__: null, value: f.length }), enumerable: true });
    }
    for (const [name, read] of Object.entries(getters)) {
      const get = function () {
        if (!(#c in Object(this))) throw refuse(name);
        return read(this.#c, this.#kept);
      };
      Object.defineProperty(proto, name, { __proto__: null, get, configurable: true, enumerable: true });
    }
    errors.arrange(proto, [...Object.getOwnPropertyNames(proto).slice(1).sort(), "constructor"]);
  }
}

Object.defineProperty(X509Certificate.prototype, Symbol.toStringTag, { __proto__: null, value: "X509Certificate", configurable: true });

/** The first, which leads to its issuer, and so on */
function chainOf([first, ...sent], trustedNamed) {
  let last = meet(first);
  const head = legacy(last);
  let tail = head;
  const others = sent.map(meet);
  for (let i; (i = others.findIndex(c => hasIssued(c, last))) >= 0; ) {
    [last] = others.splice(i, 1);
    tail = tail.issuerCertificate = legacy(last);
  }
  for (let left = 16, next; left-- > 0 && !hasIssued(last, last) && (next = trustedNamed(last.issuer.whole).map(meet).find(c => hasIssued(c, last))); ) {
    tail = tail.issuerCertificate = legacy((last = next));
  }
  if (hasIssued(last, last)) tail.issuerCertificate = tail;
  return head;
}

Object.assign(exports, {
  X509Certificate,
  elements,
  inside,
  idOf,
  blocksOf,
  badPem,
  holdsCertificate,
  isForPem,
  lockIn,
  withoutMark,
  chainOf,
  legacyOf: der => legacy(meet(der)),
  x509Of: der => new X509Certificate(der),
  mismatch: (host, der) => require("tls").checkServerIdentity(host, legacy(meet(der)))?.message ?? "Hostname/IP does not match certificate's altnames",
  unlocked: (pems, passphrase = "") =>
    pems.replace(/-----BEGIN ([A-Z ]*PRIVATE KEY)-----[^]*?-----END \1-----/g, key => require("crypto").createPrivateKey({ __proto__: null, key, passphrase }).export({ __proto__: null, format: "pem", type: "pkcs8" })),
  pemsIn: pem => blocksIn(pem).map(pemOf),
  checkedPemsIn,
});
exports.revive = bytes => new X509Certificate(bytes);
