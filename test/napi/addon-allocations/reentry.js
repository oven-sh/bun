// bun reentry.js <way>
// The runtime lets go of the last reference to a string, and its finalizer uses the same object again.
const addon = require(process.env.ADDON);

const object = {};
let count = 0;
const unique = () => Buffer.from("a name that is used once " + count++).toString();
async function collect() {
  void object[unique()];
  await new Promise(resolve => setImmediate(resolve));
  Bun.gc(true);
  await new Promise(resolve => setImmediate(resolve));
}

let seen = 0;
function deleteFrom(list, add) {
  const use = () => {
    for (let i = 0; i < 20; i++) list[add]("again-" + i, "1");
    seen += [...list].length === 21 ? 1 : 100;
  };
  list[add]("released", addon.createExternalStringThatCalls(unique(), use));
  list[add]("kept", "1");
  return () => list.delete("released");
}

function deleteInOrder(list) {
  let order = "";
  for (const name of "abcd") {
    const use = () => (order += name).length === 4 && (seen += order === "abcd" ? 1 : 100);
    list.append("released", addon.createExternalStringThatCalls(unique(), use));
    list.append("kept", "1");
  }
  return () => (order ? (order = "too early") : list.delete("released"));
}

// In each way the runtime keeps the lent string as a value. Of a lent string that names a mark, a listener or a
// property it keeps the name, which is a string of the engine's own: there it has no lent string to let go of
// (names-in-use.js).
const ways = {
  headers: () => deleteFrom(new Headers(), "append"),
  searchParams: () => deleteFrom(new URLSearchParams(), "append"),
  formData: () => deleteFrom(new FormData(), "append"),
  cookieMap: () => deleteFrom(new Bun.CookieMap(), "set"),
  searchParamsInOrder: () => deleteInOrder(new URLSearchParams()),
  formDataInOrder: () => deleteInOrder(new FormData()),
  url() {
    const url = new URL("http://a/");
    const use = () => (url.searchParams.append("again", "1"), (seen += url.search === "?new=1&again=1" ? 1 : 100));
    url.searchParams.append("released", addon.createExternalStringThatCalls(unique(), use));
    return () => (url.search = "?new=1");
  },
  // Each time, it leaves another string to release.
  urlAgain() {
    const url = new URL("http://a/");
    let times = 0;
    const change = () => {
      url.href = addon.createExternalStringThatCalls("http://a/" + count++, () => times++ < 20 && use());
      url.searchParams.append("again", "1");
    };
    const use = () => (change(), void object[unique()], Bun.gc(true));
    change();
    return () => {
      const before = times;
      void url.href;
      seen += times - before > 2 ? 100 : times > before ? 1 : 0;
      times = 20;
    };
  },
};

let during = 0;
for (let round = 0; during < 3 && round < 100; round++) {
  const release = ways[process.argv[2]]();
  await collect();
  const before = seen;
  release();
  during += seen - before;
  await collect();
}
console.log(during);
