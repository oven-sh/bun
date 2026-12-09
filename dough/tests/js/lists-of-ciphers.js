// What a list of ciphers is taken to mean
const net = require("net"), tls = require("tls");
const wrong = ["!", "|ALL", "!!ALL", "ALL+", "ALL]", "[ALL", "[!ALL]", "[ALL:HIGH]", "[[ALL]]", "[]", "[ALL]!x", "[ALL]@STRENGTH", "@STRENGTHx", "@STRENGTH/", "@x", "x:DEFAULT", "ALL:!FIPS", "ALL/", "x\0ALL"];
const right = [
  "DEFAULT", "DEFAULTx", "DEFAULT+SHA", "DEFAULT:!kRSA", "ALL!kRSA", "ALL@STRENGTH", "ALL@STRENGTH!ALL", "ALL\0!ALL", "FIPS", "AES128+SHA", "[AES128-SHA|AES256-SHA]AESGCM", "[kRSA|]",
  "ALL:+kECDHE:-ALL:ALL", "ALL:-AES128:-CHACHA20:ALL", "kRSA:!AES128:ALL", "ECDHE-RSA-AES128-SHA256:kRSA", "ECDHE-RSA-AES128-SHA256:kRSA:!ECDHE", "!AES128:ECDHE-RSA-AES128-SHA256:kRSA",
  "ECDHE-RSA-AES128-SHA256:kRSA:+TLSv1.2", "kRSA, aECDSA;CHACHA20 SHA", "PSK", "3DES:kRSA:!SHA",
];
let offered;
const server = net.createServer(socket => socket.on("error", () => {}).once("data", hello => {
  const at = 44 + hello[43];
  offered(hello.subarray(at + 8, at + 2 + hello.readUInt16BE(at)).toString("hex").replace(/..../g, "$& "));
  socket.destroy();
}));
server.listen(0, "127.0.0.1", async () => {
  for (const ciphers of wrong) {
    try {
      tls.createSecureContext({ ciphers });
      console.log(JSON.stringify(ciphers), "taken");
    } catch (e) {
      console.log(JSON.stringify(ciphers), e.message);
    }
  }
  for (const ciphers of right) {
    const { promise, resolve } = Promise.withResolvers();
    offered = resolve;
    Bun.connect({ hostname: "127.0.0.1", port: server.address().port, tls: { ciphers }, socket: { data() {}, error() {} } }).catch(e => resolve(e.code));
    console.log(JSON.stringify(ciphers), await promise);
  }
  for (const sigalgs of ["RSA+SHA256:rsa_pkcs1_sha256", "x:x", "ed25519:ed25519:", "rsa_pkcs1_md5_sha1:ed25519"]) {
    try {
      tls.createSecureContext({ sigalgs });
      console.log(sigalgs, "taken");
    } catch (e) {
      console.log(sigalgs, e.code);
    }
  }
  server.close();
});
