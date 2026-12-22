// @ts-nocheck
// x.toLocaleString | toLocaleDateString | toLocaleTimeString(constants) where x is not what the call site may expect. Every site is called with every receiver, in an order that first trains it on one kind.
import vm from "node:vm";
const boxes = [];
const hide = x => {
  boxes.push(x);
  return boxes.pop();
};
const attempt = f => {
  try {
    return String(f());
  } catch (e) {
    return "throws " + e.constructor.name;
  }
};
let cases = 0,
  mismatches = 0;
const differ = (label, a, b) => {
  cases++;
  if (a !== b) {
    mismatches++;
    console.log("MISMATCH " + label + " | constant " + JSON.stringify(a) + " | twin " + JSON.stringify(b));
  }
};
class Later extends Date {
  toLocaleString(l, o) {
    return "Later " + l + " " + Object.keys(o ?? {}).join();
  }
}
class Plain extends Date {}
class Count extends Number {}
const receivers = () => [
  ["a date", new Date(1234567890123)],
  ["an early date", new Date(-62135596800001)],
  ["an invalid date", new Date(NaN)],
  ["the last date", new Date(8.64e15)],
  ["a subclass that overrides", new Later(0)],
  ["a subclass", new Plain(86399999)],
  [
    "a date with an own method",
    Object.assign(new Date(0), {
      toLocaleString: () => "own",
      toLocaleDateString: () => "own date",
      toLocaleTimeString: () => "own time",
    }),
  ],
  ["a date with an own property", Object.assign(new Date(0), { extra: 1 })],
  ["a date without a prototype", Object.setPrototypeOf(new Date(0), null)],
  ["a date of another realm", vm.runInNewContext("new Date(5e11)")],
  ["a frozen date", Object.freeze(new Date(1e12))],
  ["a proxy of a date", new Proxy(new Date(0), {})],
  ["what inherits from a date", Object.create(new Date(0))],
  ["an integer", 1234567],
  ["a fraction", 1234.565],
  ["minus zero", -0],
  ["NaN", NaN],
  ["Infinity", -Infinity],
  ["beyond 2 ** 53", 2 ** 53 + 2],
  ["tiny", 1e-7],
  ["a Number object", new Number(1234.5)],
  ["a subclass of Number", new Count(7.125)],
  ["a Number of another realm", vm.runInNewContext("new Number(99999.5)")],
  ["a bigint", 12345678901234567890n],
  ["a BigInt object", Object(5000n)],
  ["a string", "text"],
  ["a boolean", true],
  ["a symbol", Symbol.iterator],
  ["null", null],
  ["undefined", undefined],
  ["an array of numbers", [1234.5, 0.125]],
  ["an array of dates", [new Date(0), new Date(1e12)]],
  ["an array with holes and nil", [1000, , null, undefined, 2000]],
  ["a typed array", new Float64Array([1234.5, 0.5])],
  ["a plain object", {}],
  [
    "an object with the method",
    {
      toLocaleString(l, o) {
        return "object " + l + " " + JSON.stringify(o);
      },
      toLocaleDateString(l, o) {
        return "object date " + l;
      },
      toLocaleTimeString(l, o) {
        return "object time " + l;
      },
    },
  ],
  [
    "an object that changes the options",
    {
      toLocaleString(l, o) {
        if (o) o.minimumFractionDigits = 9;
        return "changed";
      },
    },
  ],
  ["a function", function f() {}],
  ["a regular expression", /x/],
  ["an error", new RangeError("r")],
  ["a Map", new Map()],
];
function site1(x) {
  return x.toLocaleString("de", { minimumFractionDigits: 2 });
}
function twin1(x) {
  return x.toLocaleString(hide("de"), hide({ minimumFractionDigits: 2 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site1(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("de", { minimumFractionDigits: 2 }) trained on 0: ' + name,
      attempt(() => site1(x)),
      attempt(() => twin1(x)),
    );
}
function site2(x) {
  return x.toLocaleString("de", { minimumFractionDigits: 2 });
}
function twin2(x) {
  return x.toLocaleString(hide("de"), hide({ minimumFractionDigits: 2 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site2(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("de", { minimumFractionDigits: 2 }) trained on 13: ' + name,
      attempt(() => site2(x)),
      attempt(() => twin2(x)),
    );
}
function site3(x) {
  return x.toLocaleString("de", { minimumFractionDigits: 2 });
}
function twin3(x) {
  return x.toLocaleString(hide("de"), hide({ minimumFractionDigits: 2 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site3(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("de", { minimumFractionDigits: 2 }) trained on 35: ' + name,
      attempt(() => site3(x)),
      attempt(() => twin3(x)),
    );
}
function site4(x) {
  return x.toLocaleDateString("de", { minimumFractionDigits: 2 });
}
function twin4(x) {
  return x.toLocaleDateString(hide("de"), hide({ minimumFractionDigits: 2 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site4(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("de", { minimumFractionDigits: 2 }) trained on 0: ' + name,
      attempt(() => site4(x)),
      attempt(() => twin4(x)),
    );
}
function site5(x) {
  return x.toLocaleDateString("de", { minimumFractionDigits: 2 });
}
function twin5(x) {
  return x.toLocaleDateString(hide("de"), hide({ minimumFractionDigits: 2 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site5(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("de", { minimumFractionDigits: 2 }) trained on 13: ' + name,
      attempt(() => site5(x)),
      attempt(() => twin5(x)),
    );
}
function site6(x) {
  return x.toLocaleDateString("de", { minimumFractionDigits: 2 });
}
function twin6(x) {
  return x.toLocaleDateString(hide("de"), hide({ minimumFractionDigits: 2 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site6(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("de", { minimumFractionDigits: 2 }) trained on 35: ' + name,
      attempt(() => site6(x)),
      attempt(() => twin6(x)),
    );
}
function site7(x) {
  return x.toLocaleTimeString("de", { minimumFractionDigits: 2 });
}
function twin7(x) {
  return x.toLocaleTimeString(hide("de"), hide({ minimumFractionDigits: 2 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site7(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("de", { minimumFractionDigits: 2 }) trained on 0: ' + name,
      attempt(() => site7(x)),
      attempt(() => twin7(x)),
    );
}
function site8(x) {
  return x.toLocaleTimeString("de", { minimumFractionDigits: 2 });
}
function twin8(x) {
  return x.toLocaleTimeString(hide("de"), hide({ minimumFractionDigits: 2 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site8(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("de", { minimumFractionDigits: 2 }) trained on 13: ' + name,
      attempt(() => site8(x)),
      attempt(() => twin8(x)),
    );
}
function site9(x) {
  return x.toLocaleTimeString("de", { minimumFractionDigits: 2 });
}
function twin9(x) {
  return x.toLocaleTimeString(hide("de"), hide({ minimumFractionDigits: 2 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site9(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("de", { minimumFractionDigits: 2 }) trained on 35: ' + name,
      attempt(() => site9(x)),
      attempt(() => twin9(x)),
    );
}
function site10(x) {
  return x.toLocaleString("en-US", { timeZone: "UTC" });
}
function twin10(x) {
  return x.toLocaleString(hide("en-US"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site10(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { timeZone: "UTC" }) trained on 0: ' + name,
      attempt(() => site10(x)),
      attempt(() => twin10(x)),
    );
}
function site11(x) {
  return x.toLocaleString("en-US", { timeZone: "UTC" });
}
function twin11(x) {
  return x.toLocaleString(hide("en-US"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site11(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { timeZone: "UTC" }) trained on 13: ' + name,
      attempt(() => site11(x)),
      attempt(() => twin11(x)),
    );
}
function site12(x) {
  return x.toLocaleString("en-US", { timeZone: "UTC" });
}
function twin12(x) {
  return x.toLocaleString(hide("en-US"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site12(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { timeZone: "UTC" }) trained on 35: ' + name,
      attempt(() => site12(x)),
      attempt(() => twin12(x)),
    );
}
function site13(x) {
  return x.toLocaleDateString("en-US", { timeZone: "UTC" });
}
function twin13(x) {
  return x.toLocaleDateString(hide("en-US"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site13(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { timeZone: "UTC" }) trained on 0: ' + name,
      attempt(() => site13(x)),
      attempt(() => twin13(x)),
    );
}
function site14(x) {
  return x.toLocaleDateString("en-US", { timeZone: "UTC" });
}
function twin14(x) {
  return x.toLocaleDateString(hide("en-US"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site14(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { timeZone: "UTC" }) trained on 13: ' + name,
      attempt(() => site14(x)),
      attempt(() => twin14(x)),
    );
}
function site15(x) {
  return x.toLocaleDateString("en-US", { timeZone: "UTC" });
}
function twin15(x) {
  return x.toLocaleDateString(hide("en-US"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site15(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { timeZone: "UTC" }) trained on 35: ' + name,
      attempt(() => site15(x)),
      attempt(() => twin15(x)),
    );
}
function site16(x) {
  return x.toLocaleTimeString("en-US", { timeZone: "UTC" });
}
function twin16(x) {
  return x.toLocaleTimeString(hide("en-US"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site16(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { timeZone: "UTC" }) trained on 0: ' + name,
      attempt(() => site16(x)),
      attempt(() => twin16(x)),
    );
}
function site17(x) {
  return x.toLocaleTimeString("en-US", { timeZone: "UTC" });
}
function twin17(x) {
  return x.toLocaleTimeString(hide("en-US"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site17(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { timeZone: "UTC" }) trained on 13: ' + name,
      attempt(() => site17(x)),
      attempt(() => twin17(x)),
    );
}
function site18(x) {
  return x.toLocaleTimeString("en-US", { timeZone: "UTC" });
}
function twin18(x) {
  return x.toLocaleTimeString(hide("en-US"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site18(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { timeZone: "UTC" }) trained on 35: ' + name,
      attempt(() => site18(x)),
      attempt(() => twin18(x)),
    );
}
function site19(x) {
  return x.toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" });
}
function twin19(x) {
  return x.toLocaleString(hide("en-US"), hide({ timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site19(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }) trained on 0: ' +
        name,
      attempt(() => site19(x)),
      attempt(() => twin19(x)),
    );
}
function site20(x) {
  return x.toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" });
}
function twin20(x) {
  return x.toLocaleString(hide("en-US"), hide({ timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site20(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }) trained on 13: ' +
        name,
      attempt(() => site20(x)),
      attempt(() => twin20(x)),
    );
}
function site21(x) {
  return x.toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" });
}
function twin21(x) {
  return x.toLocaleString(hide("en-US"), hide({ timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site21(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }) trained on 35: ' +
        name,
      attempt(() => site21(x)),
      attempt(() => twin21(x)),
    );
}
function site22(x) {
  return x.toLocaleDateString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" });
}
function twin22(x) {
  return x.toLocaleDateString(
    hide("en-US"),
    hide({ timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }),
  );
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site22(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }) trained on 0: ' +
        name,
      attempt(() => site22(x)),
      attempt(() => twin22(x)),
    );
}
function site23(x) {
  return x.toLocaleDateString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" });
}
function twin23(x) {
  return x.toLocaleDateString(
    hide("en-US"),
    hide({ timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }),
  );
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site23(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }) trained on 13: ' +
        name,
      attempt(() => site23(x)),
      attempt(() => twin23(x)),
    );
}
function site24(x) {
  return x.toLocaleDateString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" });
}
function twin24(x) {
  return x.toLocaleDateString(
    hide("en-US"),
    hide({ timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }),
  );
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site24(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }) trained on 35: ' +
        name,
      attempt(() => site24(x)),
      attempt(() => twin24(x)),
    );
}
function site25(x) {
  return x.toLocaleTimeString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" });
}
function twin25(x) {
  return x.toLocaleTimeString(
    hide("en-US"),
    hide({ timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }),
  );
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site25(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }) trained on 0: ' +
        name,
      attempt(() => site25(x)),
      attempt(() => twin25(x)),
    );
}
function site26(x) {
  return x.toLocaleTimeString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" });
}
function twin26(x) {
  return x.toLocaleTimeString(
    hide("en-US"),
    hide({ timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }),
  );
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site26(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }) trained on 13: ' +
        name,
      attempt(() => site26(x)),
      attempt(() => twin26(x)),
    );
}
function site27(x) {
  return x.toLocaleTimeString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" });
}
function twin27(x) {
  return x.toLocaleTimeString(
    hide("en-US"),
    hide({ timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }),
  );
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site27(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { timeZone: "America/New_York", dateStyle: "short", timeStyle: "long" }) trained on 35: ' +
        name,
      attempt(() => site27(x)),
      attempt(() => twin27(x)),
    );
}
function site28(x) {
  return x.toLocaleString("en-US", { dateStyle: "medium", timeZone: "+05:45" });
}
function twin28(x) {
  return x.toLocaleString(hide("en-US"), hide({ dateStyle: "medium", timeZone: "+05:45" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site28(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { dateStyle: "medium", timeZone: "+05:45" }) trained on 0: ' + name,
      attempt(() => site28(x)),
      attempt(() => twin28(x)),
    );
}
function site29(x) {
  return x.toLocaleString("en-US", { dateStyle: "medium", timeZone: "+05:45" });
}
function twin29(x) {
  return x.toLocaleString(hide("en-US"), hide({ dateStyle: "medium", timeZone: "+05:45" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site29(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { dateStyle: "medium", timeZone: "+05:45" }) trained on 13: ' + name,
      attempt(() => site29(x)),
      attempt(() => twin29(x)),
    );
}
function site30(x) {
  return x.toLocaleString("en-US", { dateStyle: "medium", timeZone: "+05:45" });
}
function twin30(x) {
  return x.toLocaleString(hide("en-US"), hide({ dateStyle: "medium", timeZone: "+05:45" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site30(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { dateStyle: "medium", timeZone: "+05:45" }) trained on 35: ' + name,
      attempt(() => site30(x)),
      attempt(() => twin30(x)),
    );
}
function site31(x) {
  return x.toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "+05:45" });
}
function twin31(x) {
  return x.toLocaleDateString(hide("en-US"), hide({ dateStyle: "medium", timeZone: "+05:45" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site31(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "+05:45" }) trained on 0: ' + name,
      attempt(() => site31(x)),
      attempt(() => twin31(x)),
    );
}
function site32(x) {
  return x.toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "+05:45" });
}
function twin32(x) {
  return x.toLocaleDateString(hide("en-US"), hide({ dateStyle: "medium", timeZone: "+05:45" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site32(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "+05:45" }) trained on 13: ' + name,
      attempt(() => site32(x)),
      attempt(() => twin32(x)),
    );
}
function site33(x) {
  return x.toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "+05:45" });
}
function twin33(x) {
  return x.toLocaleDateString(hide("en-US"), hide({ dateStyle: "medium", timeZone: "+05:45" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site33(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "+05:45" }) trained on 35: ' + name,
      attempt(() => site33(x)),
      attempt(() => twin33(x)),
    );
}
function site34(x) {
  return x.toLocaleTimeString("en-US", { dateStyle: "medium", timeZone: "+05:45" });
}
function twin34(x) {
  return x.toLocaleTimeString(hide("en-US"), hide({ dateStyle: "medium", timeZone: "+05:45" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site34(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { dateStyle: "medium", timeZone: "+05:45" }) trained on 0: ' + name,
      attempt(() => site34(x)),
      attempt(() => twin34(x)),
    );
}
function site35(x) {
  return x.toLocaleTimeString("en-US", { dateStyle: "medium", timeZone: "+05:45" });
}
function twin35(x) {
  return x.toLocaleTimeString(hide("en-US"), hide({ dateStyle: "medium", timeZone: "+05:45" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site35(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { dateStyle: "medium", timeZone: "+05:45" }) trained on 13: ' + name,
      attempt(() => site35(x)),
      attempt(() => twin35(x)),
    );
}
function site36(x) {
  return x.toLocaleTimeString("en-US", { dateStyle: "medium", timeZone: "+05:45" });
}
function twin36(x) {
  return x.toLocaleTimeString(hide("en-US"), hide({ dateStyle: "medium", timeZone: "+05:45" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site36(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { dateStyle: "medium", timeZone: "+05:45" }) trained on 35: ' + name,
      attempt(() => site36(x)),
      attempt(() => twin36(x)),
    );
}
function site37(x) {
  return x.toLocaleString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" });
}
function twin37(x) {
  return x.toLocaleString(hide("ja"), hide({ timeStyle: "short", timeZone: "Asia/Tokyo" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site37(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" }) trained on 0: ' + name,
      attempt(() => site37(x)),
      attempt(() => twin37(x)),
    );
}
function site38(x) {
  return x.toLocaleString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" });
}
function twin38(x) {
  return x.toLocaleString(hide("ja"), hide({ timeStyle: "short", timeZone: "Asia/Tokyo" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site38(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" }) trained on 13: ' + name,
      attempt(() => site38(x)),
      attempt(() => twin38(x)),
    );
}
function site39(x) {
  return x.toLocaleString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" });
}
function twin39(x) {
  return x.toLocaleString(hide("ja"), hide({ timeStyle: "short", timeZone: "Asia/Tokyo" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site39(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" }) trained on 35: ' + name,
      attempt(() => site39(x)),
      attempt(() => twin39(x)),
    );
}
function site40(x) {
  return x.toLocaleDateString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" });
}
function twin40(x) {
  return x.toLocaleDateString(hide("ja"), hide({ timeStyle: "short", timeZone: "Asia/Tokyo" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site40(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" }) trained on 0: ' + name,
      attempt(() => site40(x)),
      attempt(() => twin40(x)),
    );
}
function site41(x) {
  return x.toLocaleDateString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" });
}
function twin41(x) {
  return x.toLocaleDateString(hide("ja"), hide({ timeStyle: "short", timeZone: "Asia/Tokyo" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site41(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" }) trained on 13: ' + name,
      attempt(() => site41(x)),
      attempt(() => twin41(x)),
    );
}
function site42(x) {
  return x.toLocaleDateString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" });
}
function twin42(x) {
  return x.toLocaleDateString(hide("ja"), hide({ timeStyle: "short", timeZone: "Asia/Tokyo" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site42(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" }) trained on 35: ' + name,
      attempt(() => site42(x)),
      attempt(() => twin42(x)),
    );
}
function site43(x) {
  return x.toLocaleTimeString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" });
}
function twin43(x) {
  return x.toLocaleTimeString(hide("ja"), hide({ timeStyle: "short", timeZone: "Asia/Tokyo" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site43(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" }) trained on 0: ' + name,
      attempt(() => site43(x)),
      attempt(() => twin43(x)),
    );
}
function site44(x) {
  return x.toLocaleTimeString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" });
}
function twin44(x) {
  return x.toLocaleTimeString(hide("ja"), hide({ timeStyle: "short", timeZone: "Asia/Tokyo" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site44(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" }) trained on 13: ' + name,
      attempt(() => site44(x)),
      attempt(() => twin44(x)),
    );
}
function site45(x) {
  return x.toLocaleTimeString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" });
}
function twin45(x) {
  return x.toLocaleTimeString(hide("ja"), hide({ timeStyle: "short", timeZone: "Asia/Tokyo" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site45(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("ja", { timeStyle: "short", timeZone: "Asia/Tokyo" }) trained on 35: ' + name,
      attempt(() => site45(x)),
      attempt(() => twin45(x)),
    );
}
function site46(x) {
  return x.toLocaleString("fr", {});
}
function twin46(x) {
  return x.toLocaleString(hide("fr"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site46(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("fr", {}) trained on 0: ' + name,
      attempt(() => site46(x)),
      attempt(() => twin46(x)),
    );
}
function site47(x) {
  return x.toLocaleString("fr", {});
}
function twin47(x) {
  return x.toLocaleString(hide("fr"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site47(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("fr", {}) trained on 13: ' + name,
      attempt(() => site47(x)),
      attempt(() => twin47(x)),
    );
}
function site48(x) {
  return x.toLocaleString("fr", {});
}
function twin48(x) {
  return x.toLocaleString(hide("fr"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site48(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("fr", {}) trained on 35: ' + name,
      attempt(() => site48(x)),
      attempt(() => twin48(x)),
    );
}
function site49(x) {
  return x.toLocaleDateString("fr", {});
}
function twin49(x) {
  return x.toLocaleDateString(hide("fr"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site49(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("fr", {}) trained on 0: ' + name,
      attempt(() => site49(x)),
      attempt(() => twin49(x)),
    );
}
function site50(x) {
  return x.toLocaleDateString("fr", {});
}
function twin50(x) {
  return x.toLocaleDateString(hide("fr"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site50(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("fr", {}) trained on 13: ' + name,
      attempt(() => site50(x)),
      attempt(() => twin50(x)),
    );
}
function site51(x) {
  return x.toLocaleDateString("fr", {});
}
function twin51(x) {
  return x.toLocaleDateString(hide("fr"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site51(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("fr", {}) trained on 35: ' + name,
      attempt(() => site51(x)),
      attempt(() => twin51(x)),
    );
}
function site52(x) {
  return x.toLocaleTimeString("fr", {});
}
function twin52(x) {
  return x.toLocaleTimeString(hide("fr"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site52(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("fr", {}) trained on 0: ' + name,
      attempt(() => site52(x)),
      attempt(() => twin52(x)),
    );
}
function site53(x) {
  return x.toLocaleTimeString("fr", {});
}
function twin53(x) {
  return x.toLocaleTimeString(hide("fr"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site53(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("fr", {}) trained on 13: ' + name,
      attempt(() => site53(x)),
      attempt(() => twin53(x)),
    );
}
function site54(x) {
  return x.toLocaleTimeString("fr", {});
}
function twin54(x) {
  return x.toLocaleTimeString(hide("fr"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site54(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("fr", {}) trained on 35: ' + name,
      attempt(() => site54(x)),
      attempt(() => twin54(x)),
    );
}
function site55(x) {
  return x.toLocaleString("de", undefined);
}
function twin55(x) {
  return x.toLocaleString(hide("de"), hide(undefined));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site55(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("de", undefined) trained on 0: ' + name,
      attempt(() => site55(x)),
      attempt(() => twin55(x)),
    );
}
function site56(x) {
  return x.toLocaleString("de", undefined);
}
function twin56(x) {
  return x.toLocaleString(hide("de"), hide(undefined));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site56(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("de", undefined) trained on 13: ' + name,
      attempt(() => site56(x)),
      attempt(() => twin56(x)),
    );
}
function site57(x) {
  return x.toLocaleString("de", undefined);
}
function twin57(x) {
  return x.toLocaleString(hide("de"), hide(undefined));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site57(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("de", undefined) trained on 35: ' + name,
      attempt(() => site57(x)),
      attempt(() => twin57(x)),
    );
}
function site58(x) {
  return x.toLocaleDateString("de", undefined);
}
function twin58(x) {
  return x.toLocaleDateString(hide("de"), hide(undefined));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site58(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("de", undefined) trained on 0: ' + name,
      attempt(() => site58(x)),
      attempt(() => twin58(x)),
    );
}
function site59(x) {
  return x.toLocaleDateString("de", undefined);
}
function twin59(x) {
  return x.toLocaleDateString(hide("de"), hide(undefined));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site59(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("de", undefined) trained on 13: ' + name,
      attempt(() => site59(x)),
      attempt(() => twin59(x)),
    );
}
function site60(x) {
  return x.toLocaleDateString("de", undefined);
}
function twin60(x) {
  return x.toLocaleDateString(hide("de"), hide(undefined));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site60(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("de", undefined) trained on 35: ' + name,
      attempt(() => site60(x)),
      attempt(() => twin60(x)),
    );
}
function site61(x) {
  return x.toLocaleTimeString("de", undefined);
}
function twin61(x) {
  return x.toLocaleTimeString(hide("de"), hide(undefined));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site61(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("de", undefined) trained on 0: ' + name,
      attempt(() => site61(x)),
      attempt(() => twin61(x)),
    );
}
function site62(x) {
  return x.toLocaleTimeString("de", undefined);
}
function twin62(x) {
  return x.toLocaleTimeString(hide("de"), hide(undefined));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site62(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("de", undefined) trained on 13: ' + name,
      attempt(() => site62(x)),
      attempt(() => twin62(x)),
    );
}
function site63(x) {
  return x.toLocaleTimeString("de", undefined);
}
function twin63(x) {
  return x.toLocaleTimeString(hide("de"), hide(undefined));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site63(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("de", undefined) trained on 35: ' + name,
      attempt(() => site63(x)),
      attempt(() => twin63(x)),
    );
}
function site64(x) {
  return x.toLocaleString("en-IN", { maximumFractionDigits: 0 });
}
function twin64(x) {
  return x.toLocaleString(hide("en-IN"), hide({ maximumFractionDigits: 0 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site64(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-IN", { maximumFractionDigits: 0 }) trained on 0: ' + name,
      attempt(() => site64(x)),
      attempt(() => twin64(x)),
    );
}
function site65(x) {
  return x.toLocaleString("en-IN", { maximumFractionDigits: 0 });
}
function twin65(x) {
  return x.toLocaleString(hide("en-IN"), hide({ maximumFractionDigits: 0 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site65(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-IN", { maximumFractionDigits: 0 }) trained on 13: ' + name,
      attempt(() => site65(x)),
      attempt(() => twin65(x)),
    );
}
function site66(x) {
  return x.toLocaleString("en-IN", { maximumFractionDigits: 0 });
}
function twin66(x) {
  return x.toLocaleString(hide("en-IN"), hide({ maximumFractionDigits: 0 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site66(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-IN", { maximumFractionDigits: 0 }) trained on 35: ' + name,
      attempt(() => site66(x)),
      attempt(() => twin66(x)),
    );
}
function site67(x) {
  return x.toLocaleDateString("en-IN", { maximumFractionDigits: 0 });
}
function twin67(x) {
  return x.toLocaleDateString(hide("en-IN"), hide({ maximumFractionDigits: 0 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site67(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-IN", { maximumFractionDigits: 0 }) trained on 0: ' + name,
      attempt(() => site67(x)),
      attempt(() => twin67(x)),
    );
}
function site68(x) {
  return x.toLocaleDateString("en-IN", { maximumFractionDigits: 0 });
}
function twin68(x) {
  return x.toLocaleDateString(hide("en-IN"), hide({ maximumFractionDigits: 0 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site68(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-IN", { maximumFractionDigits: 0 }) trained on 13: ' + name,
      attempt(() => site68(x)),
      attempt(() => twin68(x)),
    );
}
function site69(x) {
  return x.toLocaleDateString("en-IN", { maximumFractionDigits: 0 });
}
function twin69(x) {
  return x.toLocaleDateString(hide("en-IN"), hide({ maximumFractionDigits: 0 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site69(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-IN", { maximumFractionDigits: 0 }) trained on 35: ' + name,
      attempt(() => site69(x)),
      attempt(() => twin69(x)),
    );
}
function site70(x) {
  return x.toLocaleTimeString("en-IN", { maximumFractionDigits: 0 });
}
function twin70(x) {
  return x.toLocaleTimeString(hide("en-IN"), hide({ maximumFractionDigits: 0 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site70(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-IN", { maximumFractionDigits: 0 }) trained on 0: ' + name,
      attempt(() => site70(x)),
      attempt(() => twin70(x)),
    );
}
function site71(x) {
  return x.toLocaleTimeString("en-IN", { maximumFractionDigits: 0 });
}
function twin71(x) {
  return x.toLocaleTimeString(hide("en-IN"), hide({ maximumFractionDigits: 0 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site71(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-IN", { maximumFractionDigits: 0 }) trained on 13: ' + name,
      attempt(() => site71(x)),
      attempt(() => twin71(x)),
    );
}
function site72(x) {
  return x.toLocaleTimeString("en-IN", { maximumFractionDigits: 0 });
}
function twin72(x) {
  return x.toLocaleTimeString(hide("en-IN"), hide({ maximumFractionDigits: 0 }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site72(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-IN", { maximumFractionDigits: 0 }) trained on 35: ' + name,
      attempt(() => site72(x)),
      attempt(() => twin72(x)),
    );
}
function site73(x) {
  return x.toLocaleString("en-US", { style: "currency", currency: "USD" });
}
function twin73(x) {
  return x.toLocaleString(hide("en-US"), hide({ style: "currency", currency: "USD" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site73(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { style: "currency", currency: "USD" }) trained on 0: ' + name,
      attempt(() => site73(x)),
      attempt(() => twin73(x)),
    );
}
function site74(x) {
  return x.toLocaleString("en-US", { style: "currency", currency: "USD" });
}
function twin74(x) {
  return x.toLocaleString(hide("en-US"), hide({ style: "currency", currency: "USD" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site74(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { style: "currency", currency: "USD" }) trained on 13: ' + name,
      attempt(() => site74(x)),
      attempt(() => twin74(x)),
    );
}
function site75(x) {
  return x.toLocaleString("en-US", { style: "currency", currency: "USD" });
}
function twin75(x) {
  return x.toLocaleString(hide("en-US"), hide({ style: "currency", currency: "USD" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site75(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { style: "currency", currency: "USD" }) trained on 35: ' + name,
      attempt(() => site75(x)),
      attempt(() => twin75(x)),
    );
}
function site76(x) {
  return x.toLocaleDateString("en-US", { style: "currency", currency: "USD" });
}
function twin76(x) {
  return x.toLocaleDateString(hide("en-US"), hide({ style: "currency", currency: "USD" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site76(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { style: "currency", currency: "USD" }) trained on 0: ' + name,
      attempt(() => site76(x)),
      attempt(() => twin76(x)),
    );
}
function site77(x) {
  return x.toLocaleDateString("en-US", { style: "currency", currency: "USD" });
}
function twin77(x) {
  return x.toLocaleDateString(hide("en-US"), hide({ style: "currency", currency: "USD" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site77(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { style: "currency", currency: "USD" }) trained on 13: ' + name,
      attempt(() => site77(x)),
      attempt(() => twin77(x)),
    );
}
function site78(x) {
  return x.toLocaleDateString("en-US", { style: "currency", currency: "USD" });
}
function twin78(x) {
  return x.toLocaleDateString(hide("en-US"), hide({ style: "currency", currency: "USD" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site78(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { style: "currency", currency: "USD" }) trained on 35: ' + name,
      attempt(() => site78(x)),
      attempt(() => twin78(x)),
    );
}
function site79(x) {
  return x.toLocaleTimeString("en-US", { style: "currency", currency: "USD" });
}
function twin79(x) {
  return x.toLocaleTimeString(hide("en-US"), hide({ style: "currency", currency: "USD" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site79(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { style: "currency", currency: "USD" }) trained on 0: ' + name,
      attempt(() => site79(x)),
      attempt(() => twin79(x)),
    );
}
function site80(x) {
  return x.toLocaleTimeString("en-US", { style: "currency", currency: "USD" });
}
function twin80(x) {
  return x.toLocaleTimeString(hide("en-US"), hide({ style: "currency", currency: "USD" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site80(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { style: "currency", currency: "USD" }) trained on 13: ' + name,
      attempt(() => site80(x)),
      attempt(() => twin80(x)),
    );
}
function site81(x) {
  return x.toLocaleTimeString("en-US", { style: "currency", currency: "USD" });
}
function twin81(x) {
  return x.toLocaleTimeString(hide("en-US"), hide({ style: "currency", currency: "USD" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site81(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { style: "currency", currency: "USD" }) trained on 35: ' + name,
      attempt(() => site81(x)),
      attempt(() => twin81(x)),
    );
}
function site82(x) {
  return x.toLocaleString("en-US", { year: "numeric", month: "long", timeZone: "UTC" });
}
function twin82(x) {
  return x.toLocaleString(hide("en-US"), hide({ year: "numeric", month: "long", timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site82(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { year: "numeric", month: "long", timeZone: "UTC" }) trained on 0: ' + name,
      attempt(() => site82(x)),
      attempt(() => twin82(x)),
    );
}
function site83(x) {
  return x.toLocaleString("en-US", { year: "numeric", month: "long", timeZone: "UTC" });
}
function twin83(x) {
  return x.toLocaleString(hide("en-US"), hide({ year: "numeric", month: "long", timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site83(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { year: "numeric", month: "long", timeZone: "UTC" }) trained on 13: ' + name,
      attempt(() => site83(x)),
      attempt(() => twin83(x)),
    );
}
function site84(x) {
  return x.toLocaleString("en-US", { year: "numeric", month: "long", timeZone: "UTC" });
}
function twin84(x) {
  return x.toLocaleString(hide("en-US"), hide({ year: "numeric", month: "long", timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site84(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { year: "numeric", month: "long", timeZone: "UTC" }) trained on 35: ' + name,
      attempt(() => site84(x)),
      attempt(() => twin84(x)),
    );
}
function site85(x) {
  return x.toLocaleDateString("en-US", { year: "numeric", month: "long", timeZone: "UTC" });
}
function twin85(x) {
  return x.toLocaleDateString(hide("en-US"), hide({ year: "numeric", month: "long", timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site85(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { year: "numeric", month: "long", timeZone: "UTC" }) trained on 0: ' + name,
      attempt(() => site85(x)),
      attempt(() => twin85(x)),
    );
}
function site86(x) {
  return x.toLocaleDateString("en-US", { year: "numeric", month: "long", timeZone: "UTC" });
}
function twin86(x) {
  return x.toLocaleDateString(hide("en-US"), hide({ year: "numeric", month: "long", timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site86(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { year: "numeric", month: "long", timeZone: "UTC" }) trained on 13: ' + name,
      attempt(() => site86(x)),
      attempt(() => twin86(x)),
    );
}
function site87(x) {
  return x.toLocaleDateString("en-US", { year: "numeric", month: "long", timeZone: "UTC" });
}
function twin87(x) {
  return x.toLocaleDateString(hide("en-US"), hide({ year: "numeric", month: "long", timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site87(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { year: "numeric", month: "long", timeZone: "UTC" }) trained on 35: ' + name,
      attempt(() => site87(x)),
      attempt(() => twin87(x)),
    );
}
function site88(x) {
  return x.toLocaleTimeString("en-US", { year: "numeric", month: "long", timeZone: "UTC" });
}
function twin88(x) {
  return x.toLocaleTimeString(hide("en-US"), hide({ year: "numeric", month: "long", timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site88(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { year: "numeric", month: "long", timeZone: "UTC" }) trained on 0: ' + name,
      attempt(() => site88(x)),
      attempt(() => twin88(x)),
    );
}
function site89(x) {
  return x.toLocaleTimeString("en-US", { year: "numeric", month: "long", timeZone: "UTC" });
}
function twin89(x) {
  return x.toLocaleTimeString(hide("en-US"), hide({ year: "numeric", month: "long", timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site89(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { year: "numeric", month: "long", timeZone: "UTC" }) trained on 13: ' + name,
      attempt(() => site89(x)),
      attempt(() => twin89(x)),
    );
}
function site90(x) {
  return x.toLocaleTimeString("en-US", { year: "numeric", month: "long", timeZone: "UTC" });
}
function twin90(x) {
  return x.toLocaleTimeString(hide("en-US"), hide({ year: "numeric", month: "long", timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site90(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { year: "numeric", month: "long", timeZone: "UTC" }) trained on 35: ' + name,
      attempt(() => site90(x)),
      attempt(() => twin90(x)),
    );
}
function site91(x) {
  return x.toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" });
}
function twin91(x) {
  return x.toLocaleString(hide("en-US"), hide({ hour: "numeric", hour12: false, timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site91(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" }) trained on 0: ' + name,
      attempt(() => site91(x)),
      attempt(() => twin91(x)),
    );
}
function site92(x) {
  return x.toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" });
}
function twin92(x) {
  return x.toLocaleString(hide("en-US"), hide({ hour: "numeric", hour12: false, timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site92(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" }) trained on 13: ' + name,
      attempt(() => site92(x)),
      attempt(() => twin92(x)),
    );
}
function site93(x) {
  return x.toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" });
}
function twin93(x) {
  return x.toLocaleString(hide("en-US"), hide({ hour: "numeric", hour12: false, timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site93(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" }) trained on 35: ' + name,
      attempt(() => site93(x)),
      attempt(() => twin93(x)),
    );
}
function site94(x) {
  return x.toLocaleDateString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" });
}
function twin94(x) {
  return x.toLocaleDateString(hide("en-US"), hide({ hour: "numeric", hour12: false, timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site94(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" }) trained on 0: ' + name,
      attempt(() => site94(x)),
      attempt(() => twin94(x)),
    );
}
function site95(x) {
  return x.toLocaleDateString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" });
}
function twin95(x) {
  return x.toLocaleDateString(hide("en-US"), hide({ hour: "numeric", hour12: false, timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site95(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" }) trained on 13: ' + name,
      attempt(() => site95(x)),
      attempt(() => twin95(x)),
    );
}
function site96(x) {
  return x.toLocaleDateString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" });
}
function twin96(x) {
  return x.toLocaleDateString(hide("en-US"), hide({ hour: "numeric", hour12: false, timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site96(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" }) trained on 35: ' + name,
      attempt(() => site96(x)),
      attempt(() => twin96(x)),
    );
}
function site97(x) {
  return x.toLocaleTimeString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" });
}
function twin97(x) {
  return x.toLocaleTimeString(hide("en-US"), hide({ hour: "numeric", hour12: false, timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site97(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" }) trained on 0: ' + name,
      attempt(() => site97(x)),
      attempt(() => twin97(x)),
    );
}
function site98(x) {
  return x.toLocaleTimeString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" });
}
function twin98(x) {
  return x.toLocaleTimeString(hide("en-US"), hide({ hour: "numeric", hour12: false, timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site98(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" }) trained on 13: ' + name,
      attempt(() => site98(x)),
      attempt(() => twin98(x)),
    );
}
function site99(x) {
  return x.toLocaleTimeString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" });
}
function twin99(x) {
  return x.toLocaleTimeString(hide("en-US"), hide({ hour: "numeric", hour12: false, timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site99(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en-US", { hour: "numeric", hour12: false, timeZone: "UTC" }) trained on 35: ' + name,
      attempt(() => site99(x)),
      attempt(() => twin99(x)),
    );
}
function site100(x) {
  return x.toLocaleString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" });
}
function twin100(x) {
  return x.toLocaleString(hide("es"), hide({ useGrouping: "min2", timeZone: "UTC", weekday: "long" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site100(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" }) trained on 0: ' + name,
      attempt(() => site100(x)),
      attempt(() => twin100(x)),
    );
}
function site101(x) {
  return x.toLocaleString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" });
}
function twin101(x) {
  return x.toLocaleString(hide("es"), hide({ useGrouping: "min2", timeZone: "UTC", weekday: "long" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site101(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" }) trained on 13: ' + name,
      attempt(() => site101(x)),
      attempt(() => twin101(x)),
    );
}
function site102(x) {
  return x.toLocaleString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" });
}
function twin102(x) {
  return x.toLocaleString(hide("es"), hide({ useGrouping: "min2", timeZone: "UTC", weekday: "long" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site102(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" }) trained on 35: ' + name,
      attempt(() => site102(x)),
      attempt(() => twin102(x)),
    );
}
function site103(x) {
  return x.toLocaleDateString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" });
}
function twin103(x) {
  return x.toLocaleDateString(hide("es"), hide({ useGrouping: "min2", timeZone: "UTC", weekday: "long" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site103(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" }) trained on 0: ' + name,
      attempt(() => site103(x)),
      attempt(() => twin103(x)),
    );
}
function site104(x) {
  return x.toLocaleDateString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" });
}
function twin104(x) {
  return x.toLocaleDateString(hide("es"), hide({ useGrouping: "min2", timeZone: "UTC", weekday: "long" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site104(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" }) trained on 13: ' + name,
      attempt(() => site104(x)),
      attempt(() => twin104(x)),
    );
}
function site105(x) {
  return x.toLocaleDateString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" });
}
function twin105(x) {
  return x.toLocaleDateString(hide("es"), hide({ useGrouping: "min2", timeZone: "UTC", weekday: "long" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site105(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" }) trained on 35: ' + name,
      attempt(() => site105(x)),
      attempt(() => twin105(x)),
    );
}
function site106(x) {
  return x.toLocaleTimeString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" });
}
function twin106(x) {
  return x.toLocaleTimeString(hide("es"), hide({ useGrouping: "min2", timeZone: "UTC", weekday: "long" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site106(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" }) trained on 0: ' + name,
      attempt(() => site106(x)),
      attempt(() => twin106(x)),
    );
}
function site107(x) {
  return x.toLocaleTimeString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" });
}
function twin107(x) {
  return x.toLocaleTimeString(hide("es"), hide({ useGrouping: "min2", timeZone: "UTC", weekday: "long" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site107(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" }) trained on 13: ' + name,
      attempt(() => site107(x)),
      attempt(() => twin107(x)),
    );
}
function site108(x) {
  return x.toLocaleTimeString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" });
}
function twin108(x) {
  return x.toLocaleTimeString(hide("es"), hide({ useGrouping: "min2", timeZone: "UTC", weekday: "long" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site108(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("es", { useGrouping: "min2", timeZone: "UTC", weekday: "long" }) trained on 35: ' + name,
      attempt(() => site108(x)),
      attempt(() => twin108(x)),
    );
}
function site109(x) {
  return x.toLocaleString(undefined, { timeZone: "UTC" });
}
function twin109(x) {
  return x.toLocaleString(hide(undefined), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site109(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString(undefined, { timeZone: "UTC" }) trained on 0: ' + name,
      attempt(() => site109(x)),
      attempt(() => twin109(x)),
    );
}
function site110(x) {
  return x.toLocaleString(undefined, { timeZone: "UTC" });
}
function twin110(x) {
  return x.toLocaleString(hide(undefined), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site110(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString(undefined, { timeZone: "UTC" }) trained on 13: ' + name,
      attempt(() => site110(x)),
      attempt(() => twin110(x)),
    );
}
function site111(x) {
  return x.toLocaleString(undefined, { timeZone: "UTC" });
}
function twin111(x) {
  return x.toLocaleString(hide(undefined), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site111(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString(undefined, { timeZone: "UTC" }) trained on 35: ' + name,
      attempt(() => site111(x)),
      attempt(() => twin111(x)),
    );
}
function site112(x) {
  return x.toLocaleDateString(undefined, { timeZone: "UTC" });
}
function twin112(x) {
  return x.toLocaleDateString(hide(undefined), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site112(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString(undefined, { timeZone: "UTC" }) trained on 0: ' + name,
      attempt(() => site112(x)),
      attempt(() => twin112(x)),
    );
}
function site113(x) {
  return x.toLocaleDateString(undefined, { timeZone: "UTC" });
}
function twin113(x) {
  return x.toLocaleDateString(hide(undefined), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site113(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString(undefined, { timeZone: "UTC" }) trained on 13: ' + name,
      attempt(() => site113(x)),
      attempt(() => twin113(x)),
    );
}
function site114(x) {
  return x.toLocaleDateString(undefined, { timeZone: "UTC" });
}
function twin114(x) {
  return x.toLocaleDateString(hide(undefined), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site114(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString(undefined, { timeZone: "UTC" }) trained on 35: ' + name,
      attempt(() => site114(x)),
      attempt(() => twin114(x)),
    );
}
function site115(x) {
  return x.toLocaleTimeString(undefined, { timeZone: "UTC" });
}
function twin115(x) {
  return x.toLocaleTimeString(hide(undefined), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site115(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString(undefined, { timeZone: "UTC" }) trained on 0: ' + name,
      attempt(() => site115(x)),
      attempt(() => twin115(x)),
    );
}
function site116(x) {
  return x.toLocaleTimeString(undefined, { timeZone: "UTC" });
}
function twin116(x) {
  return x.toLocaleTimeString(hide(undefined), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site116(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString(undefined, { timeZone: "UTC" }) trained on 13: ' + name,
      attempt(() => site116(x)),
      attempt(() => twin116(x)),
    );
}
function site117(x) {
  return x.toLocaleTimeString(undefined, { timeZone: "UTC" });
}
function twin117(x) {
  return x.toLocaleTimeString(hide(undefined), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site117(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString(undefined, { timeZone: "UTC" }) trained on 35: ' + name,
      attempt(() => site117(x)),
      attempt(() => twin117(x)),
    );
}
function site118(x) {
  return x.toLocaleString("xx", { timeZone: "UTC" });
}
function twin118(x) {
  return x.toLocaleString(hide("xx"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site118(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("xx", { timeZone: "UTC" }) trained on 0: ' + name,
      attempt(() => site118(x)),
      attempt(() => twin118(x)),
    );
}
function site119(x) {
  return x.toLocaleString("xx", { timeZone: "UTC" });
}
function twin119(x) {
  return x.toLocaleString(hide("xx"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site119(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("xx", { timeZone: "UTC" }) trained on 13: ' + name,
      attempt(() => site119(x)),
      attempt(() => twin119(x)),
    );
}
function site120(x) {
  return x.toLocaleString("xx", { timeZone: "UTC" });
}
function twin120(x) {
  return x.toLocaleString(hide("xx"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site120(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("xx", { timeZone: "UTC" }) trained on 35: ' + name,
      attempt(() => site120(x)),
      attempt(() => twin120(x)),
    );
}
function site121(x) {
  return x.toLocaleDateString("xx", { timeZone: "UTC" });
}
function twin121(x) {
  return x.toLocaleDateString(hide("xx"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site121(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("xx", { timeZone: "UTC" }) trained on 0: ' + name,
      attempt(() => site121(x)),
      attempt(() => twin121(x)),
    );
}
function site122(x) {
  return x.toLocaleDateString("xx", { timeZone: "UTC" });
}
function twin122(x) {
  return x.toLocaleDateString(hide("xx"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site122(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("xx", { timeZone: "UTC" }) trained on 13: ' + name,
      attempt(() => site122(x)),
      attempt(() => twin122(x)),
    );
}
function site123(x) {
  return x.toLocaleDateString("xx", { timeZone: "UTC" });
}
function twin123(x) {
  return x.toLocaleDateString(hide("xx"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site123(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("xx", { timeZone: "UTC" }) trained on 35: ' + name,
      attempt(() => site123(x)),
      attempt(() => twin123(x)),
    );
}
function site124(x) {
  return x.toLocaleTimeString("xx", { timeZone: "UTC" });
}
function twin124(x) {
  return x.toLocaleTimeString(hide("xx"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site124(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("xx", { timeZone: "UTC" }) trained on 0: ' + name,
      attempt(() => site124(x)),
      attempt(() => twin124(x)),
    );
}
function site125(x) {
  return x.toLocaleTimeString("xx", { timeZone: "UTC" });
}
function twin125(x) {
  return x.toLocaleTimeString(hide("xx"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site125(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("xx", { timeZone: "UTC" }) trained on 13: ' + name,
      attempt(() => site125(x)),
      attempt(() => twin125(x)),
    );
}
function site126(x) {
  return x.toLocaleTimeString("xx", { timeZone: "UTC" });
}
function twin126(x) {
  return x.toLocaleTimeString(hide("xx"), hide({ timeZone: "UTC" }));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site126(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("xx", { timeZone: "UTC" }) trained on 35: ' + name,
      attempt(() => site126(x)),
      attempt(() => twin126(x)),
    );
}
function site127(x) {
  return x.toLocaleString("en_US", {});
}
function twin127(x) {
  return x.toLocaleString(hide("en_US"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site127(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en_US", {}) trained on 0: ' + name,
      attempt(() => site127(x)),
      attempt(() => twin127(x)),
    );
}
function site128(x) {
  return x.toLocaleString("en_US", {});
}
function twin128(x) {
  return x.toLocaleString(hide("en_US"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site128(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en_US", {}) trained on 13: ' + name,
      attempt(() => site128(x)),
      attempt(() => twin128(x)),
    );
}
function site129(x) {
  return x.toLocaleString("en_US", {});
}
function twin129(x) {
  return x.toLocaleString(hide("en_US"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site129(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleString("en_US", {}) trained on 35: ' + name,
      attempt(() => site129(x)),
      attempt(() => twin129(x)),
    );
}
function site130(x) {
  return x.toLocaleDateString("en_US", {});
}
function twin130(x) {
  return x.toLocaleDateString(hide("en_US"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site130(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en_US", {}) trained on 0: ' + name,
      attempt(() => site130(x)),
      attempt(() => twin130(x)),
    );
}
function site131(x) {
  return x.toLocaleDateString("en_US", {});
}
function twin131(x) {
  return x.toLocaleDateString(hide("en_US"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site131(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en_US", {}) trained on 13: ' + name,
      attempt(() => site131(x)),
      attempt(() => twin131(x)),
    );
}
function site132(x) {
  return x.toLocaleDateString("en_US", {});
}
function twin132(x) {
  return x.toLocaleDateString(hide("en_US"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site132(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleDateString("en_US", {}) trained on 35: ' + name,
      attempt(() => site132(x)),
      attempt(() => twin132(x)),
    );
}
function site133(x) {
  return x.toLocaleTimeString("en_US", {});
}
function twin133(x) {
  return x.toLocaleTimeString(hide("en_US"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site133(all[0][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en_US", {}) trained on 0: ' + name,
      attempt(() => site133(x)),
      attempt(() => twin133(x)),
    );
}
function site134(x) {
  return x.toLocaleTimeString("en_US", {});
}
function twin134(x) {
  return x.toLocaleTimeString(hide("en_US"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site134(all[13][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en_US", {}) trained on 13: ' + name,
      attempt(() => site134(x)),
      attempt(() => twin134(x)),
    );
}
function site135(x) {
  return x.toLocaleTimeString("en_US", {});
}
function twin135(x) {
  return x.toLocaleTimeString(hide("en_US"), hide({}));
}
{
  const all = receivers();
  for (let i = 0; i < 20; i++) attempt(() => site135(all[35][1]));
  for (const [name, x] of all)
    differ(
      'toLocaleTimeString("en_US", {}) trained on 35: ' + name,
      attempt(() => site135(x)),
      attempt(() => twin135(x)),
    );
}
function site136(x) {
  return x.toLocaleString();
}
function twin136(x) {
  return x.toLocaleString();
}
for (const [name, x] of receivers())
  differ(
    "toLocaleString(): " + name,
    attempt(() => site136(x)),
    attempt(() => twin136(x)),
  );
function site137(x) {
  return x.toLocaleString("de");
}
function twin137(x) {
  return x.toLocaleString(hide("de"));
}
for (const [name, x] of receivers())
  differ(
    'toLocaleString("de"): ' + name,
    attempt(() => site137(x)),
    attempt(() => twin137(x)),
  );
function site138(x) {
  return x.toLocaleString("de", { minimumFractionDigits: 2 }, 5);
}
function twin138(x) {
  return x.toLocaleString(hide("de"), hide({ minimumFractionDigits: 2 }), 5);
}
for (const [name, x] of receivers())
  differ(
    'toLocaleString("de", { minimumFractionDigits: 2 }, 5): ' + name,
    attempt(() => site138(x)),
    attempt(() => twin138(x)),
  );
for (const [name, x] of receivers()) {
  differ(
    "Date.prototype.toLocaleString.call: " + name,
    attempt(() => Date.prototype.toLocaleString.call(x, "de", { timeZone: "UTC" })),
    attempt(() => Date.prototype.toLocaleString.call(x, hide("de"), hide({ timeZone: "UTC" }))),
  );
  differ(
    "Number.prototype.toLocaleString.call: " + name,
    attempt(() => Number.prototype.toLocaleString.call(x, "de", { minimumFractionDigits: 2 })),
    attempt(() => Number.prototype.toLocaleString.call(x, hide("de"), hide({ minimumFractionDigits: 2 }))),
  );
  differ(
    "optional: " + name,
    attempt(() => x?.toLocaleString?.("de", { minimumFractionDigits: 2 })),
    attempt(() => x?.toLocaleString?.(hide("de"), hide({ minimumFractionDigits: 2 }))),
  );
  differ(
    "computed: " + name,
    attempt(() => x["toLocale" + "String"]("de", { minimumFractionDigits: 2 })),
    attempt(() => x["toLocale" + "String"](hide("de"), hide({ minimumFractionDigits: 2 }))),
  );
}
console.log("cases " + cases + " | mismatches " + mismatches);
