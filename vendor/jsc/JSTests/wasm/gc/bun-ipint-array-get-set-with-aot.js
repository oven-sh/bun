//@ skip if !$aot
//@ runDefaultWasm("-m", "--useAOT=1")
// Bun: with useAOT the 4-byte elements of an array begin behind the word that compiled code keeps for the shape of a cell. In a build without
// assertions that is 4 bytes further than JSWebAssemblyArray::alignedOffsetOfData() says, and IPInt's inline array.get and array.set know that
// offset alone, so they leave such an array to the slow path (arrayGetSetMetadata() in WasmIPIntGenerator.cpp). With useAOT the JIT is off,
// and IPInt runs everything here.
// Each case holds what array.get reads, or what array.set wrote, against the same element as the engine's own code wrote it or overwrote
// it, at the first index and at the last. ipint-struct-and-array-get-set-inline.js cannot tell: it reads with array.get what array.set
// wrote, and both would be off by the same 4 bytes.

import * as assert from "../assert.js";
import { instantiate } from "./wast-wrapper.js";

const length = 4;
const last = length - 1;

function test(type, values, filler, other) {
    const data = Array.from(new Uint8Array(values.buffer), byte => "\\" + byte.toString(16).padStart(2, "0")).join("");
    const constants = Array.from(values, value => `(${type}.const ${value})`).join(" ");
    const { newFixed, newFilled, newFromData, fill, set, get } = instantiate(`
        (module
            (type $A (array (mut ${type})))
            (data $d "${data}")
            (global $a (mut (ref null $A)) (ref.null $A))

            (func (export "newFixed") (global.set $a (array.new_fixed $A ${length} ${constants})))
            (func (export "newFilled") (param $v ${type}) (global.set $a (array.new $A (local.get $v) (i32.const ${length}))))
            (func (export "newFromData") (global.set $a (array.new_data $A $d (i32.const 0) (i32.const ${length}))))
            (func (export "fill") (param $i i32) (param $v ${type}) (param $n i32)
                (array.fill $A (global.get $a) (local.get $i) (local.get $v) (local.get $n)))
            (func (export "set") (param $i i32) (param $v ${type}) (array.set $A (global.get $a) (local.get $i) (local.get $v)))
            (func (export "get") (param $i i32) (result ${type}) (array.get $A (global.get $a) (local.get $i)))
        )
    `).exports;
    const elements = () => Array.from({ length }, (_, index) => get(index));
    const expected = Array.from(values);

    newFixed();
    assert.eq(get(0), expected[0], `${type}: array.new_fixed, first`);
    assert.eq(get(last), expected[last], `${type}: array.new_fixed, last`);
    assert.eq(elements(), expected, `${type}: array.new_fixed`);

    newFromData();
    assert.eq(get(0), expected[0], `${type}: array.new_data, first`);
    assert.eq(get(last), expected[last], `${type}: array.new_data, last`);
    assert.eq(elements(), expected, `${type}: array.new_data`);

    newFilled(filler);
    assert.eq(get(0), filler, `${type}: array.new, first`);
    assert.eq(get(last), filler, `${type}: array.new, last`);

    // array.fill overwrites exactly what array.set wrote.
    set(0, expected[0]);
    set(last, expected[last]);
    assert.eq(elements(), [expected[0], filler, filler, expected[last]], `${type}: array.set`);
    fill(0, other, 1);
    assert.eq(elements(), [other, filler, filler, expected[last]], `${type}: array.fill over the first`);
    fill(last, other, 1);
    assert.eq(elements(), [other, filler, filler, other], `${type}: array.fill over the last`);

    // array.set overwrites exactly what array.fill wrote.
    fill(0, other, length);
    set(0, expected[0]);
    assert.eq(elements(), [expected[0], other, other, other], `${type}: array.set over the first`);
    set(last, expected[last]);
    assert.eq(elements(), [expected[0], other, other, expected[last]], `${type}: array.set over the last`);

    assert.throws(() => get(length), WebAssembly.RuntimeError, "Out of bounds array.get");
    assert.throws(() => set(length, other), WebAssembly.RuntimeError, "Out of bounds array.set");
}

test("i32", new Int32Array([10, 20, 30, 40]), -7, 99);
test("f32", new Float32Array([1.5, 2.5, 3.5, 4.5]), -7.5, 99.5);

// The elements of an i64 array begin behind the word in every process, and are read and written inline.
test("i64", new BigInt64Array([10n, 20n, 30n, 40n]), -7n, 99n);
