// The rules of a parser that PEG.js generates call one another, and the functions that stand in them are called on the spot. What such a function returns depends
// on the ring. The checker computed it again wherever a call hid the ring from it, along with the functions beside it: 8 of them took six seconds, and a build of
// node-sql-parser, whose rules for BigQuery and PostgreSQL look like this, came to no end.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const parser = (functions: number) => `
function parse() {
  var s = {}, r;
  function list() {
    var r;
    return 0 === s && (r = function () { var n, u; while (n !== s) n = u = item(); return s; }());
  }
  function start() { return (r = list()) === s; }
  function item() {
    var t, e, n, o, f;
    return (t = function () {
      (o = start()) !== s ? (f = o, e = { expr: f }, t = e) : (t = s);
      t === s && (t === s && (t = s, t === s && (0 === s && (e = function () {
        t = 0${" && (t = function () { e = function () { t === s && (t = s); }(); t = s; }()) === s".repeat(functions)};
      }()) === s && (e = function () {
        var r;
        return (e = 0) === s && 0, e !== s && s ? 0 : (r = s), r === s && ((n = 0) === s && 0, n !== s ? (r = function (r) {}(n)) : 0);
      }()) === s, e !== s ? 0 : (t = s))));
      return t;
    }()) === s;
  }
  return start();
}
`;

// As TypeScript reports them.
const errors = (functions: number) => [
  ...["4 TS7023", "6 TS7024", "8 TS7023", "9 TS7023", "11 TS7024"],
  ...["13 TS2367", ...Array.from({ length: functions }, () => "14 TS2367")],
];

test.concurrent.each([
  [2, 1],
  [16, 1],
  [16, 8],
])("%d functions in a rule of a parser, at %d threads", async (functions, threads) => {
  const compilerOptions = { allowJs: true, checkJs: true, strict: true, noEmit: true, target: "esnext", types: [] };
  using dir = tempDir("check-functions-in-a-ring", {
    "tsconfig.json": JSON.stringify({ compilerOptions }),
    "main.js": parser(functions),
  });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const reported = (stdout + stderr).matchAll(/main\.js\((\d+),\d+\): error (TS\d+)/g);
  expect(Array.from(reported, m => `${m[1]} ${m[2]}`)).toEqual(errors(functions));
  expect(exitCode).toBe(1);
});
