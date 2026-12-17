# Sharing an SQL client between threads: not for landing

This needs `ThreadScheduler::tryEnsureServiceVM()` from the WebKit branch of the same name, which the pin does not have.

Before it goes on, drop the `fs.WriteStream` and WebSocket commits under it, which lose data, and the change to
`close_what_is_left`, which makes a timer that is awaited after a socket's `"close"` hang.

Run each with `PG_URL=postgres://... bun --useJSThreads`, a throwaway database and a timeout.

| Repro | Problem |
| --- | --- |
| `c.mjs ofMain` | A `BEGIN` after another statement stays open on the main thread's pool, and later writes are lost. |
| `a.mjs hop` | Half of a manual `max: 1` transaction commits after an `await` changes threads. |
| `a.mjs hop`, `JOINED=1` | The same, and `UPDATE ...; COMMIT` reports success. |
| `ending.mjs`, on one core | A write of an ending Thread is sometimes lost. |
| `c.mjs onconnect` | Queries overtake the session setup in `onconnect`. |
| `d.mjs buf` | Parameters are read after `execute()` has returned. |
| `b.mjs closeOwn` | `close()` resolves with transactions still open. |
| `b.mjs closeHang` | `close()` on a Thread hangs. |
| `b.mjs token` | Code that awaits a promise of `password()` moves to the service thread and deadlocks. |
| `c.mjs crashOnClose` | `close({ timeout })` causes an unhandled rejection. |
| `d.mjs swallowed` | A transaction commits without a statement that had invalid arguments. |
| `a.mjs leak`, `CB=1` | A dropped client with a callback keeps its connections. `hot.tpl` shows it under `--hot`. |
| `c.mjs full`, `BUN_JSC_maxJSThreads=4` | The service thread cannot start once the carrier limit was reached. |

Not reproduced: `ThreadCarrier::tryStart` has no fence on the service carrier, so a Thread started there may not keep the process alive.
