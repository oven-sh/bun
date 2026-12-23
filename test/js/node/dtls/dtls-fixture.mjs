import assert from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";
import { createCipheriv, createHmac, randomBytes, X509Certificate } from "node:crypto";
import { createSocket } from "node:dgram";
import { on, once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import tls from "node:tls";
import { isMainThread, parentPort, Worker } from "node:worker_threads";

let connect, createSecureContext, listen, DTLSEndpoint, faults;

const host = "127.0.0.1";
const pem = name => readFileSync(join(import.meta.dirname, "..", "test", "fixtures", "keys", name), "utf8");
const identity = name => ({ cert: pem(`${name}-cert.pem`), key: pem(`${name}-key.pem`) });
const agent1 = identity("agent1"); // issued by ca1
const agent3 = identity("agent3"); // issued by ca2
const [ca1, ca2] = [pem("ca1-cert.pem"), pem("ca2-cert.pem")];
const trusting = { ca: ca1, servername: "agent1" };
const ciphers = "ECDHE-RSA-AES128-GCM-SHA256";
const key = Buffer.from("0123456789abcdef");

const dated = name =>
  readFileSync(join(import.meta.dirname, "..", "tls", "fixtures", "expired-intermediate", name), "utf8");

function withAnotherSignature(certificate) {
  const der = Buffer.from(new X509Certificate(certificate).raw);
  der[der.length - 1] ^= 1;
  return new X509Certificate(der).toString();
}

function withObjectPrototype(properties, callback) {
  Object.assign(Object.prototype, properties);
  try {
    return callback();
  } finally {
    for (const name of Object.keys(properties)) delete Object.prototype[name];
  }
}

const redacted = (name, reason) => ({
  code: "ERR_INVALID_ARG_VALUE",
  message: `The property 'options.${name}' ${reason}. Received '(redacted)'`,
});

const serve = (onsession, options) => listen(onsession, { ...agent1, host, port: 0, ...options });

async function bound() {
  const socket = createSocket("udp4");
  socket.bind(0, host);
  await once(socket, "listening");
  return socket;
}

/** Forwards what `edit(datagram, fromClient, index)` returns for each datagram. */
async function relay(server, edit) {
  const socket = await bound();
  socket.on("error", () => {}); // One side closes while the relay still forwards to it.
  const serverPort = server.address.port;
  let clientPort;
  let index = 0;
  socket.on("message", (datagram, { port }) => {
    const fromClient = port !== serverPort;
    if (fromClient) clientPort = port;
    for (const out of edit(datagram, fromClient, index++)) socket.send(out, fromClient ? serverPort : clientPort, host);
  });
  return { port: socket.address().port, [Symbol.dispose]: () => socket.close() };
}

function* records(datagram) {
  for (let at = 0; at < datagram.length; at += 13 + datagram.readUInt16BE(at + 11)) {
    const body = datagram.subarray(at + 13, at + 13 + datagram.readUInt16BE(at + 11));
    yield { type: datagram[at], epoch: datagram.readUInt16BE(at + 3), seq: datagram.readUIntBE(at + 5, 6), body };
  }
}

function events(session, log = []) {
  session.onhandshake = () => log.push("handshake");
  session.onmessage = data => log.push(`message ${data}`);
  session.onerror = error => log.push(`error ${error.message}`);
  return log;
}

/** The first datagram of a client. */
async function clientHello() {
  const socket = await bound();
  const client = connect(host, socket.address().port);
  const [hello] = await once(socket, "message");
  client.destroy();
  socket.close();
  return hello;
}

function setLengths(hello) {
  hello.writeUInt16BE(hello.length - 13, 11);
  hello.writeUIntBE(hello.length - 25, 14, 3);
  hello.writeUIntBE(hello.length - 25, 22, 3);
  return hello;
}

function withCookie(hello, cookie) {
  const at = 25 + 34 + 1 + hello[25 + 34];
  const second = Buffer.concat([hello.subarray(0, at), Buffer.of(cookie.length), cookie, hello.subarray(at + 1)]);
  second.writeUIntBE(1, 5, 6);
  second.writeUInt16BE(1, 17);
  return setLengths(second);
}

async function exchange(socket, server, datagram) {
  socket.send(datagram, server.address.port, host);
  const [reply] = await once(socket, "message");
  return { reply, type: reply[13], messageSeq: reply.readUInt16BE(17), cookie: reply.subarray(28) };
}

/** Puts a record of application data behind the Finished message of one side, in the same datagram. */
function appendToFinished(fromClient, text) {
  const random = {};
  let master;
  const prf = (label, seed, length) => {
    const mac = data => createHmac("sha256", master).update(data).digest();
    const labelled = Buffer.concat([Buffer.from(label), seed]);
    let out = Buffer.alloc(0);
    for (let a = mac(labelled); out.length < length; a = mac(a)) {
      out = Buffer.concat([out, mac(Buffer.concat([a, labelled]))]);
    }
    return out;
  };
  const state = {
    appended: 0,
    onkeylog: line => (master = Buffer.from(line.split(" ")[2], "hex")),
    edit(datagram, isFromClient) {
      let finished;
      for (const record of records(datagram)) {
        if (record.type !== 22) continue;
        if (record.epoch === 1) finished = record;
        else if (record.body[0] <= 2) random[record.body[0]] = record.body.subarray(14, 46);
      }
      if (!finished || isFromClient !== fromClient) return [datagram];
      const block = prf("key expansion", Buffer.concat([random[2], random[1]]), 40);
      const [writeKey, salt] = fromClient
        ? [block.subarray(0, 16), block.subarray(32, 36)]
        : [block.subarray(16, 32), block.subarray(36, 40)];
      const header = Buffer.from([23, 0xfe, 0xfd, 0, 1, 0, 0, 0, 0, 0, finished.seq + 50, 0, 8 + text.length + 16]);
      const sequence = header.subarray(3, 11);
      const cipher = createCipheriv("aes-128-gcm", writeKey, Buffer.concat([salt, sequence]));
      cipher.setAAD(Buffer.concat([sequence, header.subarray(0, 3), Buffer.of(0, text.length)]));
      state.appended++;
      return [Buffer.concat([datagram, header, sequence, cipher.update(text), cipher.final(), cipher.getAuthTag()])];
    },
  };
  return state;
}

/** What the session of the server reports when the client's last flight ends with a message. */
async function serverEventsWithEarlyMessage(serverOptions, clientOptions) {
  const seen = Promise.withResolvers();
  await using server = serve(session => seen.resolve({ session, log: events(session) }), { ciphers, ...serverOptions });
  const early = appendToFinished(true, "early");
  using path = await relay(server, early.edit);
  const client = connect(host, path.port, { ...trusting, mtu: 8000, ...clientOptions });
  client.onkeylog = early.onkeylog;
  const { session, log } = await seen.promise;
  await Promise.allSettled([session.opened, client.opened]);
  await new Promise(setImmediate);
  const { reused } = client;
  await client.close();
  await session.closed;
  assert.strictEqual(early.appended, 1);
  return { log, reused, received: session.stats.messagesReceived };
}

async function getClientSession(server, options) {
  await using client = connect(host, server.address.port, options);
  await client.opened;
  return client.session;
}

const mutual = { requestCert: true, ca: ca1 };

export const cases = {
  async "passphrase decrypts the key"() {
    const encrypted = { cert: pem("rsa_cert.crt"), key: pem("rsa_private_encrypted.pem") };
    await using server = serve(session => (session.onmessage = data => session.send(data)), {
      ...encrypted,
      passphrase: "password",
    });
    const { port } = server.address;
    const echoed = Promise.withResolvers();
    const client = connect(host, port, { ca: encrypted.cert, servername: "localhost" });
    client.onmessage = data => echoed.resolve(String(data));
    await client.opened;
    client.send("hello");
    assert.strictEqual(await echoed.promise, "hello");
    await client.close();

    for (const passphrase of ["wrong", undefined]) {
      assert.throws(() => serve(assert.fail, { ...encrypted, passphrase }), { code: "ERR_OSSL_BAD_DECRYPT" });
      assert.throws(() => connect(host, port, { ...encrypted, passphrase }), { code: "ERR_OSSL_BAD_DECRYPT" });
    }
    for (const passphrase of [123, Buffer.from("password"), {}, []]) {
      assert.throws(() => serve(assert.fail, { ...encrypted, passphrase }), { code: "ERR_INVALID_ARG_TYPE" });
    }
    for (const passphrase of ["not needed", undefined, null]) await serve(assert.fail, { passphrase }).close();
  },

  async "a ClientHello without a cookie gets a HelloVerifyRequest and no session"() {
    await using server = serve(assert.fail);
    const [socket, hello] = [await bound(), await clientHello()];
    hello.writeUIntBE(7, 5, 6);
    const { reply, type, messageSeq, cookie } = await exchange(socket, server, hello);
    assert.deepStrictEqual(
      [type, messageSeq, reply.readUIntBE(5, 6), reply.length, cookie.length, server.stats.serverSessions],
      [3, 0, 7, 60, 32, 0n],
    );
    socket.close();
  },

  async "a reply to an address that has not echoed a cookie is shorter than the request"() {
    await using server = serve(assert.fail);
    const [socket, hello] = [await bound(), await clientHello()];
    const replies = on(socket, "message");
    const answered = [];
    for (let length = 0; length <= hello.length; length++) {
      const cut = Buffer.from(hello.subarray(0, length));
      for (const datagram of length < 25 ? [cut] : [cut, setLengths(Buffer.from(cut))]) {
        socket.send(datagram, server.address.port, host);
        const marker = Buffer.from(hello);
        marker.writeUIntBE(9, 5, 6);
        socket.send(marker, server.address.port, host);
        for (;;) {
          const [reply] = (await replies.next()).value;
          if (reply.readUIntBE(5, 6) === 9) break;
          assert.ok(reply.length < length);
          answered.push(length);
        }
      }
    }
    assert.strictEqual(answered[0], 61);
    assert.strictEqual(server.stats.serverSessions, 0n);
    socket.close();
  },

  async "a cookie is good for one address, one ClientHello and one endpoint"() {
    let sessions = 0;
    const secureContext = createSecureContext({ ...agent1, isServer: true });
    await using server = listen(() => sessions++, { secureContext, host, port: 0 });
    await using other = listen(assert.fail, { secureContext, host, port: 0 });
    const [socket, elsewhere, hello] = [await bound(), await bound(), await clientHello()];
    const { cookie } = await exchange(socket, server, hello);

    const changed = Buffer.from(cookie);
    changed[31] ^= 1;
    for (const [from, to, datagram] of [
      [elsewhere, server, withCookie(hello, cookie)],
      [socket, other, withCookie(hello, cookie)],
      [socket, server, withCookie(await clientHello(), cookie)],
      [socket, server, withCookie(hello, changed)],
      [socket, server, withCookie(hello, cookie.subarray(0, 31))],
      [socket, server, withCookie(hello, Buffer.concat([cookie, Buffer.of(0)]))],
    ]) {
      assert.strictEqual((await exchange(from, to, datagram)).type, 3);
    }
    assert.strictEqual(sessions, 0);

    const { reply, type, messageSeq } = await exchange(socket, server, withCookie(hello, cookie));
    assert.deepStrictEqual([type, messageSeq, reply.readUIntBE(5, 6), sessions], [2, 1, 1, 1]);
    socket.close();
    elsewhere.close();
  },

  async "a session whose first record has the last sequence number fails alone"() {
    const failed = Promise.withResolvers();
    await using server = serve(session => (session.onerror = failed.resolve));
    const [socket, hello] = [await bound(), await clientHello()];
    const second = withCookie(hello, (await exchange(socket, server, hello)).cookie);
    socket.send(second.fill(0xff, 5, 11), server.address.port, host);
    assert.strictEqual((await failed.promise).code, "ERR_INVALID_STATE");
    socket.close();
    await getClientSession(server, trusting);
  },

  async "a ClientHello in several datagrams"() {
    const alpn = ["a".repeat(255), "b".repeat(255)];
    await using server = serve(() => {}, { alpn: [alpn[1]] });
    let fragments = 0;
    using path = await relay(server, datagram => {
      if (datagram[0] === 22 && datagram[13] === 1 && datagram.readUIntBE(19, 3) > 0) fragments++;
      return [datagram];
    });
    await using client = connect(host, path.port, { ...trusting, alpn, mtu: 256 });
    await client.opened;
    assert.strictEqual(client.alpnProtocol, alpn[1]);
    assert.ok(fragments >= 4);
  },

  async "the handshake survives the loss of any one datagram"() {
    await using server = serve(session => (session.onmessage = data => session.send(data)), mutual);
    async function handshake(lost) {
      let count = 0;
      using path = await relay(server, (datagram, _, index) => (count++, index === lost ? [] : [datagram]));
      await using client = connect(host, path.port, { ...trusting, ...agent1 });
      await client.opened;
      const datagrams = count;
      const echo = Promise.withResolvers();
      client.onmessage = echo.resolve;
      client.send("ping");
      assert.strictEqual(String(await echo.promise), "ping");
      return datagrams;
    }
    const datagrams = await handshake(-1);
    assert.ok(datagrams >= 6);
    await Promise.all(Array.from({ length: datagrams }, (_, lost) => handshake(lost)));
  },

  async "records that are repeated, changed or not encrypted do not reach an open session"() {
    const last = Promise.withResolvers();
    const log = [];
    await using server = serve(session => {
      events(session, log);
      session.closed.then(last.resolve);
    });
    using path = await relay(server, datagram => {
      if (datagram[0] !== 23) return [datagram, datagram];
      const changed = Buffer.from(datagram);
      changed[changed.length - 1] ^= 1;
      const plain = (type, ...body) => Buffer.of(type, 0xfe, 0xfd, 0, 0, 0, 0, 0, 0, 0, 99, 0, body.length, ...body);
      return [changed, plain(21, 2, 40), plain(21, 1, 0), plain(23, 65), Buffer.alloc(0), datagram, datagram];
    });
    const client = connect(host, path.port, trusting);
    await client.opened;
    client.send("one");
    client.send("two");
    await client.close();
    await last.promise;
    assert.deepStrictEqual(log, ["handshake", "message one", "message two"]);
  },

  async "a message that comes with the last flight of a verified client follows the handshake event"() {
    assert.deepStrictEqual(await serverEventsWithEarlyMessage(mutual, agent1), {
      log: ["handshake", "message early"],
      reused: false,
      received: 1n,
    });
  },

  async "a server reports only the error of a client that is not verified"() {
    for (const [client, reason] of [
      [agent3, /certificate verify failed/],
      [{}, /peer did not return a certificate/],
    ]) {
      const { log, received } = await serverEventsWithEarlyMessage(mutual, client);
      assert.strictEqual(log.length, 1);
      assert.match(log[0], reason);
      assert.strictEqual(received, 0n);
    }
  },

  async "a server that verifies clients resumes only what such a server issued"() {
    const shared = { ...mutual, ciphers, ticketKeys: randomBytes(80), sessionIdContext: "shared" };
    {
      await using strict = serve(() => {}, shared);
      const session = await getClientSession(strict, { ...trusting, ...agent1 });
      assert.deepStrictEqual(await serverEventsWithEarlyMessage(shared, { ...agent1, session }), {
        log: ["handshake", "message early"],
        reused: true,
        received: 1n,
      });
    }
    for (const issuer of [{ rejectUnauthorized: false }, { requestCert: false }, { ca: ca2 }]) {
      await using lenient = serve(() => {}, { ...shared, ...issuer });
      const session = await getClientSession(lenient, { ...trusting, ...agent3 });
      const { log, received } = await serverEventsWithEarlyMessage(shared, { ...agent3, session });
      assert.strictEqual(log.length, 1);
      assert.match(log[0], /certificate verify failed/);
      assert.strictEqual(received, 0n);
    }
  },

  async "a client that resumes a session judges the server before it reports anything"() {
    for (const [rejectUnauthorized, expected] of [
      [false, ["keylog", "handshake", "message early"]],
      [true, ["error Invalid state: Peer certificate verification failed: UNABLE_TO_GET_ISSUER_CERT_LOCALLY"]],
    ]) {
      const early = appendToFinished(false, "early");
      await using server = serve(session => (session.onkeylog = early.onkeylog), { ciphers });
      const session = await getClientSession(server, { ca: ca2, rejectUnauthorized: false });
      using path = await relay(server, early.edit);
      const client = connect(host, path.port, { ca: ca2, rejectUnauthorized, session });
      const log = events(client);
      client.onkeylog = () => log.push("keylog");
      await Promise.allSettled([client.opened]);
      await new Promise(setImmediate);
      await client.close();
      assert.deepStrictEqual([log, early.appended], [expected, 1]);
    }
  },

  async "a client does not resume what it verified against other certificates"() {
    await using server = serve(() => {});
    const session = await getClientSession(server, trusting);
    {
      await using client = connect(host, server.address.port, { ...trusting, session });
      await client.opened;
      assert.strictEqual(client.reused, true);
    }
    const client = connect(host, server.address.port, { ...trusting, ca: ca2, session });
    await assert.rejects(client.opened, /certificate verify failed/);
  },

  async "a session resumes only under the identity that SNI selected for it"() {
    const under = ca => createSecureContext({ ...agent1, ca, isServer: true });
    let selected = under(ca1);
    await using server = serve(() => {}, { requestCert: true, sni: () => selected });
    const options = { ...trusting, ...agent1 };
    const session = await getClientSession(server, options);
    {
      await using client = connect(host, server.address.port, { ...options, session });
      await client.opened;
      assert.strictEqual(client.reused, true);
    }
    selected = under(ca2);
    await assert.rejects(connect(host, server.address.port, { ...options, session }).opened, /unknown ca/);
  },

  async "a session resumes only under the pre-shared keys that made it"() {
    const shared = { host, port: 0, ticketKeys: randomBytes(80) };
    const options = { psk: { identity: "a", key } };
    await using first = listen(() => {}, { ...shared, psk: { a: key } });
    await using second = listen(() => {}, { ...shared, psk: { b: key } });
    const session = await getClientSession(first, options);
    await assert.rejects(connect(host, second.address.port, { ...options, session }).opened, /unknown psk identity/);
  },

  async "a date is the authorizationError only if nothing else is wrong"() {
    const [leaf, root, valid, expired] = ["leaf.pem", "root.pem", "int-valid.pem", "int-expired.pem"].map(dated);
    const [future, oldRoot] = ["int-future.pem", "root-expired.pem"].map(dated);
    for (const [cert, ca, servername, serverExpected, clientExpected = serverExpected] of [
      [leaf + valid, root, "localhost", undefined],
      [leaf + expired, root, "localhost", "CERT_HAS_EXPIRED"],
      [leaf + future, root, "localhost", "CERT_NOT_YET_VALID"],
      [leaf + valid, oldRoot, "localhost", "CERT_HAS_EXPIRED"],
      [leaf + expired, root, "example.test", "HOSTNAME_MISMATCH", "CERT_HAS_EXPIRED"],
      [leaf + expired, root, "127.0.0.2", "UNSPECIFIED", "CERT_HAS_EXPIRED"],
      [leaf + future, root, "example.test", "HOSTNAME_MISMATCH", "CERT_NOT_YET_VALID"],
      [leaf + valid, oldRoot, "example.test", "HOSTNAME_MISMATCH", "CERT_HAS_EXPIRED"],
      [withAnotherSignature(leaf) + expired, root, "localhost", "CERT_SIGNATURE_FAILURE"],
      [withAnotherSignature(leaf) + expired, root, "example.test", "CERT_SIGNATURE_FAILURE"],
      [leaf + dated("int-constrained-expired.pem"), root, "localhost", "UNSPECIFIED"],
    ]) {
      const options = { cert, key: dated("leaf.key"), ca, rejectUnauthorized: false };
      const seen = Promise.withResolvers();
      await using server = serve(seen.resolve, { ...options, requestCert: true });
      await using client = connect(host, server.address.port, { ...options, servername });
      await client.opened;
      assert.deepStrictEqual(
        [client.authorizationError, (await seen.promise).authorizationError],
        [serverExpected, clientExpected],
      );
    }
  },

  async "options are not read from Object.prototype"() {
    await using server = serve(() => {});
    const { port } = server.address;
    for (const [inherited, options] of [
      [{ rejectUnauthorized: false }, { ca: ca2, servername: "agent1" }],
      [{ ca: ca1 }, { servername: "agent1" }],
      [{ servername: "agent1" }, { ca: ca1 }],
    ]) {
      await assert.rejects(withObjectPrototype(inherited, () => connect(host, port, options)).opened);
    }
    const lenient = { rejectUnauthorized: false };
    const secureContext = withObjectPrototype(lenient, () => createSecureContext({ ca: ca2 }));
    await assert.rejects(connect(host, port, { secureContext, servername: "agent1" }).opened);

    await using strict = withObjectPrototype(lenient, () => serve(() => {}, mutual));
    await assert.rejects(connect(host, strict.address.port, trusting).opened);
    await using selecting = withObjectPrototype({ ca: ca2 }, () => serve(() => {}, { ...mutual, sni: { agent1 } }));
    await assert.rejects(connect(host, selecting.address.port, { ...trusting, ...agent3 }).opened);
    for (const [inherited, psk] of [
      [{ key }, { identity: "a" }],
      [{ identity: "a" }, { key }],
    ]) {
      assert.throws(() => withObjectPrototype(inherited, () => connect(host, port, { psk })), {
        code: "ERR_INVALID_ARG_TYPE",
      });
    }
  },

  async "options are read from a prototype of the program's own"() {
    const secureContext = createSecureContext(Object.create({ ...agent1, ...mutual, isServer: true }));
    await using server = listen(() => {}, { secureContext, host, port: 0 });
    await assert.rejects(connect(host, server.address.port, trusting).opened);
  },

  async "a secure context keeps its role and its handle"() {
    const client = Object.defineProperty(createSecureContext(agent1), "isServer", { value: true });
    const server = Object.defineProperty(createSecureContext({ isServer: true }), "isServer", { value: false });
    const lookalike = Object.create(Object.getPrototypeOf(client));
    const code = "ERR_INVALID_ARG_VALUE";
    assert.throws(() => listen(assert.fail, { secureContext: client, host, port: 0 }), { code });
    assert.throws(() => serve(assert.fail, { sni: { a: client } }), { code });
    assert.throws(() => connect(host, 1, { secureContext: server }), { code });
    assert.throws(() => connect(host, 1, { secureContext: lookalike }), { code: "ERR_INVALID_ARG_TYPE" });
    assert.deepStrictEqual([client, Object.getPrototypeOf(client)].flatMap(Object.getOwnPropertySymbols), []);
  },

  async "[--expose-internals] a context adds nothing to the certificates that the process trusts"() {
    const { kHandle } = (await import("internal/dtls/symbols")).default;
    assert.throws(() => createSecureContext()[kHandle].addCACert(ca1), { code: "ERR_CRYPTO_OPERATION_FAILED" });
    const server = tls.createServer(agent1).listen(0, host);
    await once(server, "listening");
    const [error] = await once(tls.connect({ host, port: server.address().port, servername: "agent1" }), "error");
    assert.strictEqual(error.code, "UNABLE_TO_VERIFY_LEAF_SIGNATURE");
    server.close();
    const identity = createSecureContext({ ...agent1, isServer: true })[kHandle];
    assert.throws(() => identity.setSNIContexts(["a", createSecureContext()[kHandle]]), {
      code: "ERR_INVALID_ARG_TYPE",
    });
  },

  async "the peer is not described by a session that was only offered"() {
    const options = { rejectUnauthorized: false };
    await using first = serve(() => {});
    await using second = serve(() => {}, agent3);
    const session = await getClientSession(first, options);
    for (const [server, reused, subject] of [
      [first, true, /CN=agent1/],
      [second, false, /CN=agent3/],
    ]) {
      await using client = connect(host, server.address.port, { ...options, session });
      assert.deepStrictEqual(
        [client.peerX509Certificate, client.peerCertificate, client.cipher],
        [undefined, undefined, undefined],
      );
      await client.opened;
      assert.strictEqual(client.reused, reused);
      assert.match(client.peerX509Certificate.subject, subject);
    }
  },

  async "a flight that is larger than a record, with any mtu"() {
    for (const mtu of [16397, 16600, 65535]) {
      await using server = serve(() => {}, { cert: agent1.cert + ca1.repeat(24), mtu });
      await getClientSession(server, { ...trusting, handshakeTimeout: 900 });
    }
  },

  async "a client answers a second HelloVerifyRequest"() {
    await using first = serve(assert.fail);
    await using second = serve(() => {});
    const socket = await bound();
    let clientPort;
    let target = first;
    socket.on("message", (datagram, { port }) => {
      if (port === target.address.port) {
        target = second;
        socket.send(datagram, clientPort, host);
      } else {
        clientPort = port;
        socket.send(datagram, target.address.port, host);
      }
    });
    {
      await using client = connect(host, socket.address().port, trusting);
      await client.opened;
    }
    socket.on("error", () => {}).close();
  },

  async "a close_notify during the handshake closes the session"() {
    const socket = await bound();
    const client = connect(host, socket.address().port);
    client.onerror = assert.fail;
    const [, { port }] = await once(socket, "message");
    socket.send(Buffer.of(21, 0xfe, 0xfd, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 1, 0), port, host);
    await assert.rejects(client.opened, /closed before the handshake completed/);
    socket.close();
  },

  async "the labels of the handshake are not exported"() {
    await using server = serve(() => {});
    await using client = connect(host, server.address.port, trusting);
    await client.opened;
    for (const label of ["client finished", "server finished", "master secret", "key expansion and more"]) {
      assert.throws(() => client.exportKeyingMaterial(8, label), { code: "ERR_CRYPTO_OPERATION_FAILED" });
    }
  },

  async "what a program replaces is not called"() {
    const replaced = [
      [Promise, "withResolvers"],
      [Function.prototype, "bind"],
      [Set.prototype, Symbol.iterator],
      [Map.prototype, Symbol.iterator],
      [Array.prototype, "push"],
      [Array.prototype, "join"],
      [JSON, "stringify"],
      [Object, "keys"],
      [ArrayBuffer, "isView"],
      ...["from", "concat", "isBuffer"].map(name => [Buffer, name]),
      ...["equals", "subarray", "toJSON", "toString"].map(name => [Buffer.prototype, name]),
    ].map(([holder, name]) => ({ holder, name, original: holder[name] }));
    const echoed = Promise.withResolvers();
    let server;
    let called = "";
    replaced.forEach(({ holder, name, original }) => {
      holder[name] = function (...args) {
        if (new Error().stack.split("\n")[2].includes("internal:dtls/")) called += `${String(name)} `;
        return Reflect.apply(original, this, args);
      };
    });
    try {
      server = serve(
        session => {
          session.close = session.destroy = assert.fail;
          session.onmessage = data => session.send(data);
        },
        { psk: { a: key }, sni: { "*": { ...agent1, alpn: ["a"] } }, ca: [ca1] },
      );
      const options = { psk: { identity: "a", key }, alpn: ["a"] };
      const first = connect(host, server.address.port, options);
      await first.opened;
      const client = connect(host, server.address.port, { ...options, session: first.session });
      client.endpoint.close = assert.fail;
      client.onmessage = echoed.resolve;
      await client.opened;
      client.send("x");
      await echoed.promise;
      await client.close();
      await server.close();
      await first.closed;
    } finally {
      replaced.forEach(({ holder, name, original }) => (holder[name] = original));
    }
    assert.deepStrictEqual([called, server.destroyed], ["", true]);
  },

  async "the callbacks of a context end with the module graph that made it"() {
    for (const [callback, options] of [
      ["psk", { psk: { identity: "a", key } }],
      ["sni", trusting],
    ]) {
      let calls = 0;
      const graph = new Bun.ModuleGraph();
      const secureContext = graph.run(() =>
        createSecureContext({
          ...agent1,
          isServer: true,
          [callback]: () => (calls++, callback === "psk" ? key : agent1),
        }),
      );
      await using server = listen(() => {}, { secureContext, host, port: 0 });
      await getClientSession(server, options);
      graph.dispose();
      await assert.rejects(connect(host, server.address.port, options).opened);
      assert.strictEqual(calls, 1);
    }
  },

  async "with faults: what the socket has no room for is sent in order when it has"() {
    const log = [];
    const last = Promise.withResolvers();
    await using server = serve(session => {
      events(session, log);
      session.closed.then(last.resolve);
    });
    faults.set({ syscall: "sendmsg", action: "errno", errno: "EAGAIN", repeat: 3 });
    const client = connect(host, server.address.port, trusting);
    await client.opened;
    faults.set({ syscall: "sendmsg", action: "errno", errno: "EAGAIN", repeat: 3 });
    for (const text of ["a", "b", "c"]) client.send(text);
    while (log.length < 4) await new Promise(setImmediate);
    assert.strictEqual(client.stats.retransmitCount, 0n);

    faults.set({ syscall: "sendmsg", action: "errno", errno: "ENOBUFS" });
    client.send("lost");
    client.send("d");
    while (log.length < 5) await new Promise(setImmediate);

    faults.set({ syscall: "sendmsg", action: "errno", errno: "EAGAIN", repeat: -1 });
    client.send("dropped with the endpoint");
    await client.close();
    faults.clear();
    assert.deepStrictEqual(log, ["handshake", "message a", "message b", "message c", "message d"]);
  },

  async "with faults: a HelloVerifyRequest does not wait for room"() {
    await using server = serve(assert.fail);
    const [socket, hello] = [await bound(), await clientHello()];
    faults.set({ syscall: "sendmsg", action: "errno", errno: "EAGAIN", after: 1 });
    socket.send(hello, server.address.port, host);
    while (server.stats.packetsReceived === 0n) await new Promise(setImmediate);
    hello.writeUIntBE(5, 5, 6);
    const { reply } = await exchange(socket, server, hello);
    assert.deepStrictEqual([reply.readUIntBE(5, 6), server.stats.packetsSent], [5, 1n]);
    socket.close();
  },

  async "with faults: a failed send ends the session, and a failed receive is reported by the endpoint"() {
    await using server = serve(session => session.opened.then(() => session.send("x")));
    const client = connect(host, server.address.port, trusting);
    const failed = Promise.withResolvers();
    client.onerror = failed.resolve;
    client.onmessage = () => {
      faults.set({ syscall: "sendmsg", action: "errno", errno: "ENETUNREACH" });
      client.send("y");
    };
    assert.match((await failed.promise).message, /network is unreachable/);
    await client.endpoint.closed;

    const reported = Promise.withResolvers();
    server.onerror = reported.resolve;
    faults.set({ syscall: "recvmsg", action: "errno", errno: "ENOMEM" });
    const next = getClientSession(server, trusting);
    assert.match((await reported.promise).message, /not enough memory/);
    await next;
  },

  async "pre-shared keys"() {
    const seen = [];
    await using server = serve(
      session => session.opened.then(() => seen.push(session.authorized), seen.push.bind(seen)),
      {
        psk: name => (name === "a" ? key : undefined),
        pskIdentityHint: "hint",
        sni: { "*": agent1 },
      },
    );
    const { port } = server.address;
    {
      await using client = connect(host, port, { psk: hint => ({ identity: hint === "hint" && "a", key }) });
      await client.opened;
      assert.match(client.cipher.standardName, /_ECDHE_PSK_/);
      assert.deepStrictEqual([client.authorized, client.peerCertificate, seen], [true, undefined, [true]]);
    }
    await assert.rejects(connect(host, port, { psk: { identity: "b", key } }).opened, /unknown psk identity/);
    await assert.rejects(
      connect(host, port, { psk: { identity: "a", key: Buffer.alloc(16) }, handshakeTimeout: 200 }).opened,
      /DTLS handshake timeout/,
    );
    const thrown = { any: "value" };
    for (const [psk, expected] of [
      [() => 42, /must return an object/],
      [() => ({ key }), /string 'identity'/],
      [() => ({ identity: "x".repeat(257), key }), /identity is too long/],
      [() => ({ identity: "a", key: Buffer.alloc(513) }), /key is too long/],
      [() => ({ identity: "a\0b", key }), /null bytes/],
      [
        () => {
          throw thrown;
        },
        error => error === thrown,
      ],
    ]) {
      await assert.rejects(connect(host, port, { psk }).opened, expected);
    }
    for (const psk of [{ identity: "a" }, { key }, { identity: "a", key: key.buffer }]) {
      assert.throws(() => connect(host, port, { psk }), { code: "ERR_INVALID_ARG_TYPE" });
    }
  },

  async "a type error does not print a key or a passphrase"() {
    for (const [secret, received] of [
      ["correct horse", "type string ('...')"],
      [918273, "type number (0)"],
      [918273n, "type bigint (0n)"],
    ]) {
      const refusals = [
        ["psk", () => connect(host, 1, { psk: secret })],
        ["psk.key", () => connect(host, 1, { psk: { identity: "a", key: secret } })],
        ["psk['a']", () => serve(assert.fail, { psk: { a: secret } })],
        ["ticketKeys", () => serve(assert.fail, { ticketKeys: secret })],
        ["sni", () => serve(assert.fail, { sni: secret })],
        ["sni['passphrase']", () => serve(assert.fail, { sni: { passphrase: secret } })],
        ["psk['a']", () => serve(assert.fail, { sni: { b: { psk: { a: secret } } } })],
        ["session", () => connect(host, 1, { session: secret })],
      ];
      if (typeof secret !== "string") {
        refusals.push(
          ["key", () => createSecureContext({ key: secret })],
          ["passphrase", () => createSecureContext({ passphrase: secret })],
        );
      }
      for (const [name, refused] of refusals) {
        assert.throws(refused, error => {
          assert.deepStrictEqual(
            [error.code, ...error.message.match(/^The "(.+)" property must be [\w ,]+\. Received (.+)$/).slice(1)],
            ["ERR_INVALID_ARG_TYPE", `options.${name}`, received],
          );
          return true;
        });
      }
    }
  },

  async "an empty key or a table without entries is not printed"() {
    const noEntry = "must have at least one entry";
    assert.throws(() => serve(assert.fail, { psk: new Map([["a", key]]) }), redacted("psk", noEntry));
    assert.throws(() => serve(assert.fail, { sni: new Map([["a", agent1]]) }), redacted("sni", noEntry));
    const empty = new DataView(key.buffer, key.byteOffset, 0);
    assert.throws(() => serve(assert.fail, { psk: { a: empty } }), redacted("psk['a']", "must not be empty"));
  },

  async "an option that is out of place is printed only if it cannot hold a key"() {
    const both = agent1.key + agent1.cert;
    const serverOnly = { sni: { a: agent1 }, ticketKeys: randomBytes(80) };
    const secrets = { ca: both, cert: both, key: agent1.key, passphrase: "password", psk: { a: key }, ...serverOnly };
    const [client, server] = [false, true].map(isServer => createSecureContext({ isServer }));
    const combined = "cannot be combined with options.secureContext; set it on the context instead";
    for (const [name, value] of Object.entries(secrets)) {
      const expected = redacted(name, combined);
      assert.throws(() => connect(host, 1, { secureContext: client, [name]: value }), expected);
      assert.throws(() => listen(assert.fail, { secureContext: server, host, port: 0, [name]: value }), expected);
    }
    for (const [name, value] of Object.entries(serverOnly)) {
      const expected = redacted(name, "is only meaningful for a server context");
      assert.throws(() => createSecureContext({ [name]: value }), expected);
      assert.throws(() => connect(host, 1, { [name]: value }), expected);
    }
    assert.throws(() => connect(host, 1, { secureContext: client, ciphers: "ALL" }), /Received 'ALL'$/);
    assert.throws(() => createSecureContext({ requestCert: true }), /Received true$/);
  },

  async "a session that is refused is not printed"() {
    await using server = serve(() => {});
    const saved = await getClientSession(server, trusting);
    const hostStart = saved.indexOf("agent1");
    const withLongerHost = Buffer.from(saved);
    withLongerHost.writeUInt16BE(saved.length - hostStart, hostStart - 2);
    for (const [session, reason] of [
      [saved, "was authenticated for 'agent1' and cannot be reused for 'other'"],
      [withLongerHost, "was authenticated for '(redacted)' and cannot be reused for 'other'"],
      [withLongerHost.subarray(0, -1), "is truncated"],
      [saved.subarray(hostStart + "agent1".length), "is not a session produced by session.session"],
    ]) {
      assert.throws(() => connect(host, 1, { servername: "other", session }), redacted("session", reason));
    }
  },

  async "options that become C strings refuse null bytes"() {
    for (const options of [
      { ciphers: "ALL\0" },
      { ecdhCurve: "P-256\0" },
      { srtp: "SRTP_AES128_CM_SHA1_80\0" },
      { psk: { a: key }, pskIdentityHint: "a\0" },
    ]) {
      assert.throws(() => serve(assert.fail, options), { code: "ERR_CRYPTO_OPERATION_FAILED" });
    }
    assert.throws(() => new DTLSEndpoint({ ipv6Only: 1 }), /"options.ipv6Only" property must be of type boolean/);
    assert.throws(() => connect(host, 1, { servername: "agent1\0b" }), { code: "ERR_CRYPTO_OPERATION_FAILED" });
    assert.throws(() => connect(`${host}\0`, 1, { servername: "a" }), { code: "ERR_INVALID_ARG_VALUE" });
    assert.throws(() => serve(assert.fail, { host: `${host}\0` }), { code: "ERR_INVALID_ARG_VALUE" });
  },

  async "every callback can end its session or its endpoint"() {
    const actions = [
      session => session.destroy(),
      session => session.destroy(new Error("destroyed")),
      session => session.close(),
      session => session.endpoint.destroy(),
      session => session.endpoint.close(),
    ];
    const listeners = ["onkeylog", "onhandshake", "onmessage", "onerror"];
    const runs = [];
    for (const side of ["server", "client"]) {
      for (const where of [...listeners, "psk", ...(side === "server" ? ["onsession", "sni"] : [])]) {
        for (const action of actions) runs.push(endSessionFromSide(side, where, action));
      }
    }
    await Promise.all(runs);

    async function endSessionFromSide(side, where, action) {
      const ended = Promise.withResolvers();
      const sessions = {};
      let afterwards = 0;
      const call = (caller, name) => {
        if (sessions[caller].destroyed) afterwards++;
        if (caller !== side || name !== where) return;
        action(sessions[side]);
        Bun.gc(true);
        ended.resolve();
      };
      const watch = (caller, session) => {
        sessions[caller] = session;
        for (const name of listeners) session[name] = () => call(caller, name);
        session.opened.then(
          () => session.destroyed || session.send("hello"),
          () => {},
        );
      };
      await using server = serve(session => (watch("server", session), call("server", "onsession")), {
        psk: () => (call("server", "psk"), key),
        sni: () => (call("server", "sni"), { ...agent1, alpn: ["a"] }),
      });
      watch(
        "client",
        connect(host, server.address.port, {
          psk: () => (call("client", "psk"), { identity: "a", key }),
          alpn: [where === "onerror" ? "b" : "a"],
        }),
      );
      await ended.promise;
      const endingSession = sessions[side];
      assert.deepStrictEqual(
        [endingSession.destroyed, endingSession.authorized, endingSession.cipher],
        [true, false, undefined],
      );
      assert.throws(() => endingSession.send("late"), { code: "ERR_INVALID_STATE" });
      await Promise.allSettled([
        endingSession.opened,
        endingSession.closed,
        sessions.client.close(),
        sessions.client.endpoint.closed,
      ]);
      assert.strictEqual(afterwards, 0);
    }
  },

  async "callbacks inside the handshake see a session that is not open"() {
    let current;
    const ran = Promise.withResolvers();
    await using server = serve(session => (current = session), {
      sni(name) {
        assert.deepStrictEqual([name, current.servername, current.authorized], ["agent1", "agent1", false]);
        assert.throws(() => current.send("x"), { code: "ERR_INVALID_STATE" });
        assert.throws(() => current.exportKeyingMaterial(8, "x"), { code: "ERR_CRYPTO_OPERATION_FAILED" });
        assert.throws(() => createSecureContext({ cert: "leaves an error behind" }));
        queueMicrotask(ran.resolve);
        return agent1;
      },
    });
    using path = await relay(server, (datagram, fromClient) => (current && !fromClient ? [] : [datagram]));
    await using client = connect(host, path.port, trusting);
    await ran.promise;
    assert.strictEqual(current.destroyed, false);
  },

  async "a listener that throws is an uncaught exception, and the endpoint goes on"() {
    const caught = [];
    process.on("uncaughtException", error => caught.push(error.message));
    const thrower = message => () => {
      throw new Error(message);
    };
    await using server = serve(session => {
      session.onhandshake = thrower("onhandshake");
      session.onmessage = thrower("onmessage");
      session.onerror = thrower("onerror");
      throw new Error("onsession");
    });
    const client = connect(host, server.address.port, trusting);
    await client.opened;
    client.send("x");
    await client.close();
    await assert.rejects(connect(host, server.address.port, { ca: ca2 }).opened);
    await getClientSession(server, trusting);
    assert.deepStrictEqual(caught, [
      ...["onsession", "onhandshake", "onmessage"],
      ...["onsession", "onerror"],
      ...["onsession", "onhandshake"],
    ]);
  },

  async "a server stops sending at the deadline of a handshake that is never continued"() {
    const failed = Promise.withResolvers();
    await using server = serve(session => (session.onerror = failed.resolve), { handshakeTimeout: 100 });
    const [socket, hello] = [await bound(), await clientHello()];
    const second = withCookie(hello, (await exchange(socket, server, hello)).cookie);
    // All of the fragment is there, and the message claims one more byte.
    second.writeUIntBE(second.readUIntBE(14, 3) + 1, 14, 3);
    socket.send(second, server.address.port, host);
    assert.match((await failed.promise).message, /DTLS handshake timeout/);
    assert.strictEqual(server.stats.packetsSent, 1n);
    socket.close();
  },

  async "an IPv4 peer of a socket that is bound to ::"() {
    await using server = serve(() => {});
    await getClientSession(server, { ...trusting, bindHost: "::" });
  },

  async "events keep the async context of listen() and connect()"() {
    const storage = new AsyncLocalStorage();
    const seen = [];
    await using server = storage.run("server", serve, () => seen.push(storage.getStore()));
    await using client = storage.run("client", connect, host, server.address.port, trusting);
    client.onhandshake = () => seen.push(storage.getStore());
    await client.opened;
    assert.deepStrictEqual(seen, ["server", "client"]);
  },

  async "sessions and endpoints that nothing refers to go on until they end, and are then collected"() {
    let collected = 0;
    const registry = new FinalizationRegistry(() => collected++);
    const count = 20;
    await Promise.all(
      Array.from({ length: count }, () => {
        const echoed = Promise.withResolvers();
        const { port } = serve(session => {
          registry.register(session);
          registry.register(session.endpoint);
          session.onmessage = function (data) {
            this.send(data);
            this.endpoint.close();
          };
        }).address;
        Bun.gc(true);
        const client = connect(host, port, trusting);
        registry.register(client);
        client.onhandshake = function () {
          Bun.gc(true);
          this.send("x");
        };
        client.onmessage = () => echoed.resolve();
        registry.register(new DTLSEndpoint());
        return echoed.promise;
      }),
    );
    while (collected < count * 3.5) {
      Bun.gc(true);
      await new Promise(setImmediate);
    }
  },

  async "a worker can be terminated with sessions in every state"() {
    const sessions = [];
    await using server = serve(session => sessions.push(session));
    const worker = new Worker(import.meta.filename, { argv: ["worker", server.address.port] });
    const [port] = await once(worker, "message");
    const client = connect(host, port, trusting);
    await once(worker, "message");
    await worker.terminate();
    await client.close();
    assert.strictEqual(sessions.length, 1);
  },

  async "process.exit() with sessions in every state"() {
    const server = serve(() => {});
    await connect(host, server.address.port, trusting).opened;
    connect(host, (await bound()).address().port);
    console.log("done");
    process.exit(0);
  },
};

if (import.meta.main || !isMainThread) {
  ({ connect, createSecureContext, listen, DTLSEndpoint } = await import("node:dtls"));
  if (isMainThread) {
    faults = (await import("bun:internal-for-testing")).socketFaultInjection;
    await cases[process.argv[2]]();
    console.log("done");
  } else {
    await connect(host, Number(process.argv.at(-1)), trusting).opened;
    connect(host, (await bound()).address().port);
    const server = serve(() => {}, {
      sni() {
        parentPort.postMessage("in the handshake");
        for (;;);
      },
    });
    parentPort.postMessage(server.address.port);
  }
}
