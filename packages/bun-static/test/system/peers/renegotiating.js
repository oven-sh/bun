// Just enough of a server of TLS 1.2 to ask for another handshake, which BoringSSL's cannot. It checks nothing.
import crypto from "node:crypto";

const [CHANGE_CIPHER, HANDSHAKE, DATA] = [20, 22, 23];
const [HELLO_REQUEST, CLIENT_HELLO, SERVER_HELLO, CERTIFICATE] = [0, 1, 2, 11];
const [SERVER_KEY, HELLO_DONE, CLIENT_KEY, FINISHED] = [12, 14, 16, 20];

const join = (...parts) => Buffer.concat(parts.map(part => Buffer.from(part)));
const number = (size, n) => Buffer.from(n.toString(16).padStart(2 * size, "0"), "hex");
const sized = (size, ...parts) => join(number(size, join(...parts).length), ...parts);
function expand(secret, length, ...seed) {
  const mac = (...parts) =>
    crypto
      .createHmac("sha256", secret)
      .update(join(...parts))
      .digest();
  const first = mac(...seed);
  return join(mac(first, ...seed), mac(mac(first), ...seed)).subarray(0, length);
}

/** Calls onData({ write, renegotiate }) for each record of data, and onSecure likewise after the first handshake. */
export function renegotiating(socket, { key, cert }, onData, onSecure) {
  const isRSA = crypto.createPrivateKey(key).asymmetricKeyType === "rsa";
  let [input, proofs] = [join(), []];
  let transcript, randoms, exchange, secret, reading, writing;
  let onFinished = onSecure;
  const peer = {
    write: text => send(DATA, join(text)),
    renegotiate: () => new Promise(resolve => ((onFinished = resolve), say(HELLO_REQUEST))),
  };
  function keysOf(side) {
    const block = expand(secret, 40, "key expansion", randoms[1], randoms[0]);
    return {
      key: block.subarray(16 * side, 16 * side + 16),
      salt: block.subarray(32 + 4 * side, 36 + 4 * side),
      count: 0,
    };
  }
  function send(type, bytes) {
    if (writing) {
      const count = number(8, writing.count++);
      const cipher = crypto.createCipheriv("aes-128-gcm", writing.key, join(writing.salt, count));
      cipher.setAAD(join(count, [type, 3, 3], number(2, bytes.length)));
      bytes = join(count, cipher.update(bytes), cipher.final(), cipher.getAuthTag());
    }
    socket.write(join([type, 3, 3], sized(2, bytes)));
  }
  function say(type, ...parts) {
    const message = join([type], sized(3, ...parts));
    (transcript.push(message), send(HANDSHAKE, message));
  }
  function hear(message) {
    if (message[0] === CLIENT_HELLO) {
      [transcript, randoms] = [[message], [message.subarray(6, 38), crypto.randomBytes(32)]];
      exchange = crypto.createECDH("prime256v1");
      const share = join([3, 0, 23], sized(1, exchange.generateKeys()));
      const extensions = sized(2, [255, 1], sized(2, sized(1, ...proofs)));
      say(SERVER_HELLO, [3, 3], randoms[1], [0, 0xc0, isRSA ? 0x2f : 0x2b, 0], extensions);
      say(CERTIFICATE, sized(3, sized(3, new crypto.X509Certificate(cert).raw)));
      say(SERVER_KEY, share, [4, isRSA ? 1 : 3], sized(2, crypto.sign("sha256", join(...randoms, share), key)));
      return say(HELLO_DONE);
    }
    transcript.push(message);
    if (message[0] === CLIENT_KEY)
      secret = expand(exchange.computeSecret(message.subarray(5)), 48, "master secret", ...randoms);
    if (message[0] !== FINISHED) return;
    proofs = [
      message.subarray(4),
      expand(secret, 12, "server finished", crypto.hash("sha256", join(...transcript), "buffer")),
    ];
    (send(CHANGE_CIPHER, join([1])), (writing = keysOf(1)), say(FINISHED, proofs[1]), onFinished?.(peer));
  }
  socket
    .setNoDelay()
    .on("error", () => {})
    .on("end", () => socket.end());
  socket.on("data", chunk => {
    for (input = join(input, chunk); input.length >= 5 && input.length >= 5 + input.readUInt16BE(3);) {
      const [type, end] = [input[0], 5 + input.readUInt16BE(3)];
      let bytes = input.subarray(5, end);
      input = input.subarray(end);
      if (reading)
        bytes = crypto
          .createDecipheriv("aes-128-gcm", reading.key, join(reading.salt, bytes.subarray(0, 8)))
          .update(bytes.subarray(8, -16));
      if (type === CHANGE_CIPHER) reading = keysOf(0);
      if (type === HANDSHAKE) hear(bytes);
      if (type === DATA) onData(peer);
    }
  });
}
