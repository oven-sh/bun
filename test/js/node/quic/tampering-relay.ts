import { createCipheriv, createDecipheriv, createHmac } from "node:crypto";

/**
 * Relays one QUIC connection to `serverPort`, and sends either side stream bytes that no HTTP/3 API would write.
 * `keylog` takes the key log lines of either side.
 */
export async function tamperingRelay(serverPort: number) {
  const secrets: Record<string, Buffer> = {};
  const cids: Record<string, Buffer> = {};
  const ports: Record<string, number> = { server: serverPort };
  let version = "";
  let fromServer: Buffer[] | undefined;
  /** What sendStream0() has sent to either side. */
  const sent = { client: { packets: 0, bytes: 0 }, server: { packets: 0, bytes: 0 } };
  /** The 1-RTT packet protection of TLS_AES_128_GCM_SHA256 (RFC 9001 section 5). */
  const keys = (secret: Buffer) => {
    const expand = (name: string, length: number, label = Buffer.from(`tls13 ${version} ${name}`)) =>
      createHmac("sha256", secret)
        .update(Buffer.from([0, length, label.length, ...label, 0, 1]))
        .digest()
        .subarray(0, length);
    const headerKey = expand("hp", 16);
    return {
      key: expand("key", 16),
      iv: expand("iv", 12),
      mask: (sample: Uint8Array) => createCipheriv("aes-128-ecb", headerKey, null).update(sample),
    };
  };
  /** The frames of a 1-RTT packet of the server. Its packet number has to fit the bytes that carry it. */
  const open = (packet: Uint8Array) => {
    const { key, iv, mask } = keys(secrets.SERVER_TRAFFIC_SECRET_0);
    const numberAt = 1 + cids.client.length;
    const header = Buffer.from(packet.subarray(0, numberAt + 4));
    const unmask = mask(packet.subarray(numberAt + 4, numberAt + 20));
    // Two lsquic peers negotiate loss bits, which leaves two more bits unprotected.
    header[0] ^= unmask[0] & 0x07;
    const length = (header[0] & 0x03) + 1;
    for (let i = 0; i < length; i++) iv[12 - length + i] ^= header[numberAt + i] ^= unmask[1 + i];
    const sealed = packet.subarray(numberAt + length);
    const aead = createDecipheriv("aes-128-gcm", key, iv)
      .setAAD(header.subarray(0, numberAt + length))
      .setAuthTag(sealed.subarray(sealed.length - 16));
    return Buffer.concat([aead.update(sealed.subarray(0, sealed.length - 16)), aead.final()]);
  };
  const socket = await Bun.udpSocket({
    hostname: "127.0.0.1",
    socket: {
      data(socket, packet, port) {
        const [from, to] = port === serverPort ? ["server", "client"] : ["client", "server"];
        ports[from] = port;
        if (packet[0] & 0x80) {
          version = packet[4] === 1 ? "quic" : "quicv2";
          const scid = 6 + packet[5];
          cids[from] = Buffer.from(packet.subarray(scid + 1, scid + 1 + packet[scid]));
        } else if (from === "server" && fromServer) {
          fromServer.push(open(packet));
          return;
        }
        socket.send(packet, ports[to], "127.0.0.1");
      },
    },
  });
  return {
    port: socket.port,
    keylog(line: string) {
      const [label, , secret] = String(line).trim().split(" ");
      secrets[label] = Buffer.from(secret, "hex");
    },
    /**
     * Stops relaying the server's 1-RTT packets, and returns the list that takes the frames of each one instead.
     * A client closes its connection when the server acknowledges a packet of sendStream0(), which the client did not send.
     */
    isolateClient() {
      return (fromServer ??= []);
    },
    /**
     * `bytes` on stream 0, after those of the calls before, and a FIN unless `fin` is false, in a 1-RTT packet.
     * The receiver acknowledges packet 1024 for the first call, and one more for each call after it.
     */
    sendStream0(to: "client" | "server", bytes: Uint8Array, fin = true) {
      const { key, iv, mask } = keys(secrets[to === "client" ? "SERVER_TRAFFIC_SECRET_0" : "CLIENT_TRAFFIC_SECRET_0"]);
      // Past every packet number the real sender has used.
      const packetNumber = [0, 0, 4, sent[to].packets++];
      const header = Buffer.from([0x43, ...cids[to], ...packetNumber]);
      packetNumber.forEach((byte, i) => (iv[8 + i] ^= byte));
      const offset = sent[to].bytes;
      sent[to].bytes += bytes.length;
      // A STREAM frame of stream 0. Its type has 0x04 for an offset, here a varint of two bytes, and 0x01 for the FIN.
      const frame = offset ? [0x0c | +fin, 0, 0x40 | (offset >> 8), offset & 0xff] : [0x08 | +fin, 0];
      const aead = createCipheriv("aes-128-gcm", key, iv).setAAD(header);
      const sealed = Buffer.concat([aead.update(Buffer.from([...frame, ...bytes])), aead.final(), aead.getAuthTag()]);
      const masked = mask(sealed.subarray(0, 16));
      // Two lsquic peers negotiate loss bits, which leaves two more bits unprotected.
      header[0] ^= masked[0] & 0x07;
      for (let i = 0; i < 4; i++) header[header.length - 4 + i] ^= masked[1 + i];
      socket.send(Buffer.concat([header, sealed]), ports[to], "127.0.0.1");
    },
    [Symbol.dispose]: () => socket.close(),
  };
}

/** HTTP/3 frames. The field lines use QPACK's static table. */
export const frames = {
  post: [0x01, 16, 0, 0, 0xd4, 0xd7, 0xc1, 0x50, 9, ...Buffer.from("localhost")],
  postOfTenBytes: [0x01, 20, 0, 0, 0xd4, 0xd7, 0xc1, 0x50, 9, ...Buffer.from("localhost"), 0x54, 2, ...Buffer.from("10")],
  status200: [0x01, 3, 0, 0, 0xd9],
  wholeData: [0x00, 3, ...Buffer.from("abc")],
  dataCutInItsPayload: [0x00, 10, ...Buffer.from("abc")],
  dataThenCutFrameHeader: [0x00, 3, ...Buffer.from("abc"), 0x00],
};
