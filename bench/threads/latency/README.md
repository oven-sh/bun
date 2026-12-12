# Request latency during garbage collection

An HTTP server over one shared table, in JavaScript and in Go, under a fixed request rate.
Needs Linux with glibc, a C compiler, 4 CPUs for the client, and about 6 GB for the default table.

```sh
bun run.mjs --cores=4 go threads=/path/to/bun threads=/path/to/other/bun
```

| Variant       | Server                                                        |
| ------------- | ------------------------------------------------------------- |
| `go`          | `net/http`, with the default collector settings               |
| `threads=BUN` | Compiled, with a `Bun.serve()` on each of `--servers` threads |
| `serial=BUN`  | Compiled without threads, with one `Bun.serve()`              |
| `jit=BUN`     | Not compiled, with one `Bun.serve()`                          |

| Option                      | Meaning                                                                      |
| --------------------------- | ---------------------------------------------------------------------------- |
| `--cores=4`                 | CPUs for the server, including its collector                                 |
| `--servers=N`               | Serving threads. The default is `--cores`                                    |
| `--records=1850000`         | About 1 GB live in JavaScript. 30000 is 17 MB                                |
| `--reads=20`, `--writes=20` | Records that a request reads (up to 1000), and how many of those it replaces |
| `--rate=N`                  | Requests per second. The default is 4000 for each core                       |
| `--warm=N`, `--seconds=N`   | Seconds that are left out, and seconds that are measured                     |
| `--runs=3`                  | An odd number of interleaved runs. The table has their medians               |
| `--env=NAME=VALUE`          | For the server, which inherits nothing. Try `BUN_JSC_logGC=1`                |

Latencies are in milliseconds, from when a request was due. Huge pages are off.

- `rps` and `busy` include the warm-up. Arrivals are random, so `rps` is normally within a few percent of `--rate`. If it is far below, the latencies only measure the backlog.
- A request takes the longest idle of its client's connections, as in a pool. When one serving thread stalls, the others get its requests once its connections are all busy, so that stall may only show in `max`.
- With fewer writes, the default duration may not include a full collection.
- `--reads=0 --records=1000` shows the noise of the machine.
