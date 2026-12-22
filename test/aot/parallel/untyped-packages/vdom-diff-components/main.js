// An untyped package and a program of it (components): a tree of elements rendered to text, differences as patches, keyed children, components with state and hooks
const lib = require("./index.js");
function say() {
  console.log(Array.prototype.join.call(arguments, " "));
}
var h = lib.h,
  host = new lib.Host(),
  log = [];
function Counter(p) {
  var s = lib.useState(function () {
      log.push("init " + p.name);
      return p.start || 0;
    }),
    n = s[0],
    sq = lib.useMemo(
      function () {
        log.push("memo " + n);
        return n * n;
      },
      [n],
    );
  lib.useEffect(
    function () {
      log.push("effect " + p.name + n);
      return function () {
        log.push("clean " + p.name + n);
      };
    },
    [n > 2],
  );
  return h(
    "button",
    {
      onclick: function (d) {
        s[1](function (v) {
          return v + d;
        });
      },
      name: p.name,
    },
    p.name,
    ":",
    n,
    "/",
    sq,
    p.children,
  );
}
class Box {
  constructor(p) {
    this.props = p;
    this.open = true;
    this.n = 0;
  }
  toggle() {
    this.open = !this.open;
    this.n++;
    this.update();
  }
  gone() {
    log.push("gone " + this.n);
  }
  render() {
    return this.open
      ? h("div", { onclose: () => this.toggle() }, h(Counter, { name: "in", start: this.props.k }), "n" + this.n)
      : h("div", { onclose: () => this.toggle() }, "closed");
  }
}
function App(p) {
  return h(
    "main",
    null,
    h(Counter, { name: "A" }),
    p.two ? h(Counter, { name: "B", key: "b", start: 5 }, h("i", null, p.k)) : null,
    h(Box, { k: p.k }),
  );
}
for (var i = 0; i < 14; i++) {
  if (i % 4 === 0) host.render(h(App, { two: i % 8 === 0, k: i }));
  else if (i % 4 === 3)
    say(
      host.fire(function () {
        return true;
      }, "onclose"),
    );
  else
    say(
      host.fire(
        function (n) {
          return i % 3 || n.attrs.name === "A";
        },
        "onclick",
        i % 5 ? 1 : 0,
      ),
    );
  say(i, host.html());
  say(log.splice(0).join(" ; "), host.log.splice(0).length);
}
try {
  lib.useState(1);
} catch (e) {
  say(e.message);
}
function Never(p) {
  return p.n ? null : 5;
}
host.render(h(Never, { n: 1 })).render(h(Never, {}));
say(host.html(), log.join());
