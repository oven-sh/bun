process.exitCode = 1;
const { AsyncLocalStorage } = require("async_hooks");
const dns = require("dns");

const asyncLocalStorage = new AsyncLocalStorage();

require("./name-server")(() => {
  asyncLocalStorage.run({ test: "dns.resolveTxt" }, () => {
    dns.resolveTxt("google.com", (err, records) => {
      if (err) throw err;
      if (asyncLocalStorage.getStore()?.test !== "dns.resolveTxt") {
        console.error("FAIL: dns.resolveTxt callback lost context");
        process.exit(1);
      }
      process.exit(0);
    });
  });
});
