//! `CODES` and `LOOKUP` hold the canonical code for `LENGTHS`.
#![allow(dead_code)]

use mordant_ghost::*;

use super::{CODES, LENGTHS, LOOKUP};

fn length(symbol: Int) -> Int {
    int(LENGTHS.view()[symbol])
}

#[mordant::decreases(exponent)]
fn power_of_two(exponent: Int) -> Int {
    if exponent <= 0 {
        int(1)
    } else {
        2 * power_of_two(exponent - 1)
    }
}

/// How many 30-bit strings start with a code before that of `symbol`, among the first `count` symbols.
#[mordant::decreases(count)]
fn before(symbol: Int, count: Int) -> Int {
    if count <= 0 {
        return int(0);
    }
    let other = count - 1;
    if length(other) < length(symbol) || length(other) == length(symbol) && other < symbol {
        before(symbol, other) + power_of_two(30 - length(other))
    } else {
        before(symbol, other)
    }
}

fn code(symbol: Int) -> Int {
    before(symbol, int(257)) / power_of_two(30 - length(symbol))
}

/// The highest of `count` bits are the code of `symbol`.
fn starts_with(bits: Int, count: Int, symbol: Int) -> bool {
    length(symbol) <= count && bits / power_of_two(count - length(symbol)) == code(symbol)
}

/// An earlier lookup has taken the highest `head` of `head + 12` bits.
fn decodes(entry: Int, bits: Int, head: Int) -> bool {
    let (first, second) = (entry / 65536 % 256, entry / 16777216);
    if entry / 128 % 2 == 0 {
        return entry == 3 - head && forall(0, 256, |symbol| !starts_with(bits, head + 12, symbol));
    }
    let (taken, rest) = (length(first) - head, head + 12 - length(first));
    starts_with(bits, head + 12, first)
        && (entry % 65536 == 4096 + 128 + taken && second == 0
            || entry % 65536 == 2 * 4096 + 128 + taken + length(second)
                && starts_with(bits % power_of_two(rest), rest, second))
}

#[mordant::ensures(forall(0, 256, |symbol| {
    int(CODES.view()[symbol]) == code(symbol) * power_of_two(64 - length(symbol)) + length(symbol)
}))]
fn encoder_table() {}

#[mordant::ensures(forall(0, 32, |row| decodes(int(LOOKUP.view()[row]), 32767 - row, int(3))))]
#[mordant::ensures(forall(0, 4096, |row| decodes(int(LOOKUP.view()[32 + row]), 4095 - row, int(0))))]
fn decoder_table() {}
