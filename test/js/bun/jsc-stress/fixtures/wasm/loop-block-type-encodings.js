// @bun
// Ported from WebKit JSTests/wasm/stress/loop-block-type-encodings.js (WebKit/WebKit@b00084ed6b).
// The functions of JSTests/wasm/assert.js that it uses are inlined, and the module is the binary that the reference
// interpreter (JSTests/wasm/gc/wast.js) gave for upstream's text, which stays here as a comment.

const assert = {
    eq(lhs, rhs, msg) {
        const fail = () => {
            throw new Error(`Not the same: "${lhs}" and "${rhs}"` + (msg ? ": " + msg : ""));
        };
        if (typeof lhs !== typeof rhs)
            fail();
        if (Array.isArray(lhs) && Array.isArray(rhs) && lhs.length === rhs.length) {
            for (let i = 0; i !== lhs.length; ++i)
                assert.eq(lhs[i], rhs[i], msg);
        } else if (lhs !== rhs) {
            if (typeof lhs === "number" && isNaN(lhs) && isNaN(rhs))
                return;
            fail();
        } else if (typeof lhs === "number" && 1.0 / lhs !== 1.0 / rhs) // Distinguish -0.0 from 0.0.
            fail();
    },
};

// A loop's block type takes one byte (empty, a value type, an abstract heap type shorthand, or a
// type index below 64) or several ((ref null $t) / (ref $t), or a type index of 64 or more). The
// interpreter has to step over every form when it executes the loop header.

// The text, as upstream builds it:
//
// const fillerTypes = [];
// for (let i = 0; i < 64; ++i)
//     fillerTypes.push(`(type (func (param i64) (result i64 i64)))`);
//
// const counted = (blockType, value) => `
//     (local $acc i32)
//     (loop $l ${blockType}
//       (local.set $acc (i32.add (local.get $acc) (i32.const 1)))
//       (br_if $l (i32.lt_u (local.get $acc) (local.get $n)))
//       ${value})
//     (drop)
//     (local.get $acc)`;
//
// const carried = (typeName) => `
//     (local $acc i32)
//     (local $tmp i32)
//     (local.get $n)
//     (loop $l (type ${typeName}) (param i32) (result i32)
//       (local.set $acc (i32.add (local.get $acc) (i32.const 1)))
//       (i32.sub (i32.const 1))
//       (local.tee $tmp)
//       (br_if $l (local.get $tmp)))
//     (drop)
//     (local.get $acc)`;
//
// const { exports } = instantiate(`(module
//   (type $smallSig (func (param i32) (result i32)))
//   (type $small (struct (field i32)))
//   ${fillerTypes.join("\n  ")}
//   (type $bigSig (func (param i32) (result i32)))
//   (type $big (struct (field i32)))
//
//   (func (export "empty") (param $n i32) (result i32)
//     (local $acc i32)
//     (loop $l
//       (local.set $acc (i32.add (local.get $acc) (i32.const 1)))
//       (br_if $l (i32.lt_u (local.get $acc) (local.get $n))))
//     (local.get $acc))
//   (func (export "i32") (param $n i32) (result i32) ${counted("(result i32)", "(i32.const 0)")})
//   (func (export "f64") (param $n i32) (result i32) ${counted("(result f64)", "(f64.const 0)")})
//   (func (export "funcref") (param $n i32) (result i32) ${counted("(result funcref)", "(ref.null func)")})
//   (func (export "refI31") (param $n i32) (result i32) ${counted("(result (ref i31))", "(ref.i31 (i32.const 0))")})
//   (func (export "refNullSmall") (param $n i32) (result i32) ${counted("(result (ref null $small))", "(ref.null $small)")})
//   (func (export "refSmall") (param $n i32) (result i32) ${counted("(result (ref $small))", "(struct.new $small (i32.const 0))")})
//   (func (export "refNullBig") (param $n i32) (result i32) ${counted("(result (ref null $big))", "(ref.null $big)")})
//   (func (export "refBig") (param $n i32) (result i32) ${counted("(result (ref $big))", "(struct.new $big (i32.const 0))")})
//   (func (export "smallTypeIndex") (param $n i32) (result i32) ${carried("$smallSig")})
//   (func (export "bigTypeIndex") (param $n i32) (result i32) ${carried("$bigSig")})
// )`);

const { exports } = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.fromBase64("AGFzbQEAAAABk4OAgABEYAF/AX9fAX8AYAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF+An5+YAF/AX9fAX8AA4yAgIAACwAAAAAAAAAAAAAAB/iAgIAACwVlbXB0eQAAA2kzMgABA2Y2NAACB2Z1bmNyZWYAAwZyZWZJMzEABAxyZWZOdWxsU21hbGwABQhyZWZTbWFsbAAGCnJlZk51bGxCaWcABwZyZWZCaWcACA5zbWFsbFR5cGVJbmRleAAJDGJpZ1R5cGVJbmRleAAKCu+CgIAAC5eAgIAAAQF/A0AgAUEBaiEBIAEgAEkNAAsgAQuagICAAAEBfwN/IAFBAWohASABIABJDQBBAAsaIAELoYCAgAABAX8DfCABQQFqIQEgASAASQ0ARAAAAAAAAAAACxogAQuagICAAAEBfwNwIAFBAWohASABIABJDQDQcAsaIAELnYCAgAABAX8DZGwgAUEBaiEBIAEgAEkNAEEA+xwLGiABC5uAgIAAAQF/A2MBIAFBAWohASABIABJDQDQAQsaIAELnoCAgAABAX8DZAEgAUEBaiEBIAEgAEkNAEEA+wABCxogAQudgICAAAEBfwNjwwAgAUEBaiEBIAEgAEkNANDDAAsaIAELn4CAgAABAX8DZMMAIAFBAWohASABIABJDQBBAPsAQwsaIAELnICAgAABAn8gAAMAIAFBAWohAUEBayICIAINAAsaIAELnYCAgAABAn8gAAPCACABQQFqIQFBAWsiAiACDQALGiABCw==")));

const loopCount = Math.min(wasmTestLoopCount, 2000);
for (let i = 0; i < loopCount; ++i) {
    for (const name of Object.keys(exports))
        assert.eq(exports[name](100), 100);
}
