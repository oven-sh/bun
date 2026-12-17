// Where the thread that runs the shared SQL connections is, and what it does not keep from happening.
import { expect, test } from "bun:test";
import { bunExe, tempDir } from "harness";
import { join } from "node:path";
import { pgAuthenticationOk, pgCommandComplete, pgReadyForQuery } from "../../sql/wire-frames";
import { badSchedules, run, type Schedule } from "./schedules";

/** Answers an HTTP request once it has had a query. */
function serve() {
  const queried = Promise.withResolvers<void>();
  return Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data(socket, data) {
        if (data[0] === 0) socket.write(Buffer.concat([pgAuthenticationOk(), pgReadyForQuery()]));
        if (data[0] === 0x47) queried.promise.then(() => socket.end("HTTP/1.1 204 No Content\r\n\r\n"));
        if (data[0] !== 0x51) return;
        socket.write(Buffer.concat([pgCommandComplete("UPDATE 1"), pgReadyForQuery()]));
        queried.resolve();
      },
    },
  });
}

async function runWithClient(files: Record<string, string>, command: string[] = [], schedule?: Schedule) {
  using server = serve();
  using dir = tempDir("threads-sql-service", {
    ...files,
    "client.mjs": `
      export const address = "127.0.0.1:${server.port}";
      export const connect = options => new Bun.SQL("postgres://user@" + address + "/db?sslmode=disable", { max: 1, ...options });
      export const sql = connect();
      export const query = async () => (await sql.unsafe("query")).count;`,
  });
  const entries = Object.keys(files)
    .filter(name => name.startsWith("main"))
    .map(name => join(String(dir), name));
  return await run([bunExe(), ...command, "--useJSThreads", ...entries], schedule);
}

const schedules = Object.entries({ "by default": {}, "on one carrier": badSchedules.preempted });

function prints(name: string, files: Record<string, string>, stdout: string) {
  test.concurrent.each(schedules)(`${name}, %s`, async (_, schedule) => {
    expect(await runWithClient(files, [], schedule)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });
}

test.concurrent.each(schedules)("a native call of the first user does not hold it up, %s", async (_, schedule) => {
  const main = `
    import { address, sql } from "./client.mjs";
    new Thread(() => {
      sql.unsafe("query").execute();
      Bun.password.hashSync("takes minutes", { algorithm: "bcrypt", cost: 22 });
    });
    console.log((await fetch("http://" + address)).status);
    // An exit can wait for the thread.
    process.kill(process.pid, "SIGKILL");`;
  expect(await runWithClient({ "main.mjs": main }, [], schedule)).toMatchObject({ stdout: "204\n", stderr: "" });
});

for (const [holds, use] of Object.entries({
  "nothing": "await query()",
  "a reservation": "using _ = await sql.reserve()",
})) {
  prints(
    `a deadlock of imports is found while a user holds ${holds}`,
    {
      "main.mjs": `
      import { query, sql } from "./client.mjs";
      const begun = (globalThis.begun = Promise.withResolvers());
      const pending = import("./lib.mjs");
      await begun.promise;
      const result = new Thread(async () => {
        ${use};
        return await import("./lib.mjs").catch(error => error.message.split(":")[0]);
      }).join();
      await pending;
      console.log(await result);`,
      "lib.mjs": `begun.resolve(); await new Promise(setImmediate);`,
    },
    "Deadlock\n",
  );
}

prints(
  "it keeps its session while the process has nothing else, and later threads keep the process alive",
  {
    "main.mjs": `
    import { connect } from "./client.mjs";
    let logins = 0, rounds = 0;
    const sql = connect({ password: () => String(logins++) });
    process.on("beforeExit", () => {
      if (rounds++ < 3) new Thread(async () => (await sql.unsafe("query"), console.log(logins)));
    });`,
  },
  "1\n1\n1\n",
);

prints(
  "what the program starts on it keeps the process alive",
  {
    "main.mjs": `
    import { connect, query } from "./client.mjs";
    const state = { isJoined: false };
    async function later() {
      await Atomics.waitAsync(state, "isJoined", false).value;
      console.log(await query());
    }
    const sql = connect({ password: () => (later(), "password") });
    new Thread(sql.connect).join();
    Atomics.store(state, "isJoined", true);
    Atomics.notify(state, "isJoined");`,
  },
  "1\n",
);

for (const [way, end] of Object.entries({ "runs out of work": "", "is terminated": "worker.terminate()" })) {
  prints(
    `it ends with a Worker that ${way}`,
    {
      "main.mjs": `
      const worker = new Worker(new URL("./worker.mjs", import.meta.url));
      worker.onmessage = ({ data }) => { console.log(data); ${end} };
      worker.addEventListener("close", () => console.log("closed"));`,
      "worker.mjs": `
      import { query } from "./client.mjs";
      postMessage(await new Thread(query).asyncJoin());`,
    },
    "1\nclosed\n",
  );
}

for (const [role, use] of Object.entries({
  "created the client": "sql = connect()",
  "is due to call onclose": "await sql.connect()",
  "has a reservation": "globalThis.reserved = await sql.reserve()",
})) {
  prints(
    `close() does not keep an ending thread that ${role}`,
    {
      "main.mjs": `
      import { createConnection } from "node:net";
      import { address, connect } from "./client.mjs";
      const [hostname, port] = address.split(":");
      let sql = connect({ onclose() {} });
      await new Thread(async () => {
        ${use};
        // Runs while this thread is ending, and before the other listener.
        const close = () => void new Thread(() => void sql.close({ timeout: 0 }).then(() => connect().connect())).join();
        (await Bun.connect({ hostname, port: +port, socket: { data() {}, close } })).unref();
        const socket = createConnection(+port, hostname, () => socket.unref());
        socket.on("error", () => {}).on("close", () => setInterval(() => {}, 1));
      }).asyncJoin();
      console.log("ended");`,
    },
    "ended\n",
  );
}

test.concurrent("close() in beforeExit lets the process exit", async () => {
  const main = `
    import { connect } from "./client.mjs";
    const clients = await new Thread(() => Array.from({ length: 50 }, () => connect())).asyncJoin();
    await new Thread(clients[0].connect).asyncJoin();
    let rounds = 0;
    process.on("beforeExit", () => (++rounds < 5 ? clients.forEach(sql => sql.close()) : console.log("endless")));`;
  expect(await runWithClient({ "main.mjs": main })).toEqual({ stdout: "", stderr: "", exitCode: 0 });
});

test.concurrent("each file of bun test --isolate gets a new one", async () => {
  const text = `
    import { query } from "./client.mjs";
    test("query", async () => expect(await new Thread(query).asyncJoin()).toBe(1));`;
  const result = await runWithClient({ "main1.test.js": text, "main2.test.js": text }, ["test", "--isolate"]);
  expect(result).toMatchObject({ stderr: expect.stringContaining(" 2 pass"), exitCode: 0 });
});

test.concurrent("a query fails if it cannot be started", async () => {
  const main = `
    import { query, sql } from "./client.mjs";
    console.log(await new Thread(query).asyncJoin().catch(String));
    await sql.close();`;
  expect(await runWithClient({ "main.mjs": main }, [], { env: { BUN_JSC_maxJSThreads: "1" } })).toEqual({
    stdout: "RangeError: Cannot start the thread for shared SQL connections\n",
    stderr: "",
    exitCode: 0,
  });
});
