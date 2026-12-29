// What Response.json is given.
const n = process.argv.length;
class Point {
  constructor(x) {
    this.x = x;
  }
}
const log = (what, value) => (console.log(what), value);
const cycle = { list: [] };
cycle.list.push(cycle);
const cases = [
  () => Response.json({ point: new Point(n / 2), list: [1, , undefined, () => {}], text: "\ud800é😀" }),
  () => Response.json([new Point(n)], { status: 201, statusText: "Made", headers: { "x-n": n } }),
  () => Response.json({}, { headers: { "Content-Type": "a/b" } }),
  () => Response.json({}, { headers: new Headers({ a: "1" }) }),
  () => Response.json({}, { headers: [["a", "1"]] }),
  () => Response.json({}, new Response("", { status: 202 })),
  () => Response.json({}, 404),
  () => Response.json({}, null),
  () => Response.json({}, { status: n }),
  () => Response.json({}, { status: 204 }),
  () =>
    Response.json(
      {
        get a() {
          return log("value", 1);
        },
      },
      {
        get status() {
          return log("status", 203);
        },
      },
    ),
  () => Response.json({ toJSON: key => log("toJSON", [key]) }),
  () => Response.json({ toJSON: () => log("nothing", undefined) }),
  () =>
    Response.json({
      toJSON() {
        throw new RangeError("thrown");
      },
    }),
  () => Response.json({ big: BigInt(n) }),
  () => Response.json(BigInt(n)),
  () => Response.json(cycle),
  () => Response.json(new Date(n)),
  () => Response.json(new Map([[n, n]])),
  () => Response.json(new Error("e")),
  () => Response.json(new URL("http://a/" + n)),
  () => Response.json(Buffer.from([n])),
  () => Response.json(new Float64Array(n)),
  () => Response.json(Promise.resolve(n)),
  () => Response.json({ headers: new Headers({ a: "1" }), date: new Date(n) }),
  () => Response.json(new Headers({ a: "1" })),
  () => Response.json({ text: "é".repeat(n << 18) }),
  () => Response.json(() => {}),
  () => Response.json(Symbol()),
  () => Response.json("text"),
  () => Response.json(null),
  () => Response.json(undefined),
  () => Response.json(),
  () => Response.json(...[{ n }, { status: 201 }].slice(0, n)),
];
async function main() {
  for (const respond of cases)
    try {
      const response = respond();
      const text = await response.text();
      console.log(response.status, response.statusText, [...response.headers].join(), text.length, text.slice(-200));
    } catch (error) {
      console.log(error.name, error.message);
    }
}
main();
