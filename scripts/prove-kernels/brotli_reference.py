#!/usr/bin/env python3
"""Decodes files with `kernels/brotli_rfc.py` and with libbrotli, which also has the tables of the appendices."""

import ctypes
import sys
from collections import Counter
from pathlib import Path

from kernels import brotli_rfc as rfc

common, library = ctypes.CDLL("libbrotlicommon.so.1"), ctypes.CDLL("libbrotlidec.so.1")
LEN_MAX = 1 << 17


def tables():
    """Contexts, words and transforms."""
    common.BrotliGetDictionary.restype = common.BrotliGetTransforms.restype = ctypes.POINTER(ctypes.c_size_t)
    size, words = common.BrotliGetDictionary()[20:22]
    _, texts, offsets, _, triples = common.BrotliGetTransforms()[:5]
    text = lambda id_: ctypes.string_at(texts + ctypes.c_uint16.from_address(offsets + 2 * id_).value, 9)
    triples = ctypes.string_at(triples, 3 * 121)
    affix = lambda it: (it[1 : 1 + it[0]].ljust(8, b"\0"), it[0])
    transforms = [
        (triples[at + 1], *affix(text(triples[at])), *affix(text(triples[at + 2]))) for at in range(0, 363, 3)
    ]
    contexts = bytes((ctypes.c_uint8 * 2048).in_dll(common, "_kBrotliContextLookupTable"))
    return contexts, ctypes.string_at(words, size) + bytes(32), transforms


CONTEXTS, WORDS, TRANSFORMS = tables()


class Invalid(Exception):
    pass


def check(holds):
    if not holds:
        raise Invalid


class Bits:
    def __init__(self, data):
        self.data, self.at = data, 0

    def peek(self):
        return int.from_bytes(self.data[self.at // 8 : self.at // 8 + 9], "little") >> self.at % 8

    def __call__(self, count):
        value, self.at = rfc.field(self.peek(), 0, count), self.at + count
        check(self.at <= 8 * len(self.data))
        return value

    def align(self):
        check(self(-self.at % 8) == 0)

    def count(self):
        if not self(1):
            return 1
        bits = self(3)
        return (1 << bits) + self(bits) + 1

    def symbol(self, code):
        prefix = 1
        while prefix not in code:
            prefix = prefix << 1 | self(1)
        return code[prefix]


def canonical(lengths):
    """Symbols by their codes, with a one in front."""
    used = sorted((length, symbol) for symbol, length in lengths.items() if length)
    if len(used) == 1:
        return {1: used[0][1]}
    code, space = {}, 0
    for length, symbol in used:
        code[1 << length | space >> 15 - length] = symbol
        space += 1 << 15 - length
    check(space == 1 << 15)
    return code


def prefix_code(read, size):
    skipped = read(2)
    if skipped == 1:
        symbols = [read((size - 1).bit_length()) for _ in range(read(2) + 1)]
        check(max(symbols) < size and len(set(symbols)) == len(symbols))
        shapes = [[1], [1, 1], [1, 2, 2], [2, 2, 2, 2], [1, 2, 3, 3]]
        return canonical(dict(zip(symbols, shapes[len(symbols) - 1 + (len(symbols) == 4 and read(1))])))
    lengths, space = {}, 32
    for symbol in [1, 2, 3, 4, 0, 5, 17, 6, 16, 7, 8, 9, 10, 11, 12, 13, 14, 15][skipped:]:
        if space > 0:
            lengths[symbol] = read.symbol({0b100: 0, 0b101: 3, 0b110: 4, 0b1110: 2, 0b11110: 1, 0b11111: 5})
            space -= (32 >> lengths[symbol]) % 32
    code, lengths, space, last, previous, run = canonical(lengths), [], 1 << 15, 8, 0, 0
    while len(lengths) < size and space > 0:
        symbol, before = read.symbol(code), len(lengths)
        if symbol < 16:
            lengths.append(symbol)
            last = symbol or last
        else:
            old = run if previous == symbol else 0
            run = (old - 2 << symbol - 14 if old else 0) + 3 + read(symbol - 14)
            lengths += [last if symbol == 16 else 0] * (run - old)
        previous = symbol
        space -= sum((1 << 15 >> it) % (1 << 15) for it in lengths[before:])
    check(space == 0 and len(lengths) <= size)
    return canonical(dict(enumerate(lengths)))


class Blocks:
    BITS = [2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13, 24]

    def __init__(self, read):
        self.read, self.types, self.last, self.left = read, read.count(), [1, 0], 1 << 24
        if self.types > 1:
            self.type_code, self.count_code = prefix_code(read, self.types + 2), prefix_code(read, 26)
            self.begin()

    def begin(self):
        symbol = self.read.symbol(self.count_code)
        self.left = rfc.starts(1, self.BITS)[symbol] + self.read(self.BITS[symbol])

    def next(self):
        if not self.left:
            symbol = self.read.symbol(self.type_code)
            self.last = [self.last[1], [self.last[0], (self.last[1] + 1) % self.types, symbol - 2][min(symbol, 2)]]
            self.begin()
        self.left -= 1
        return self.last[1]


def context_map(read, size):
    trees, values = read.count(), []
    if trees == 1:
        return trees, [0] * size
    runs = read(4) + 1 if read(1) else 0
    code = prefix_code(read, trees + runs)
    while len(values) < size:
        symbol = read.symbol(code)
        values += [0] * ((1 << symbol) + read(symbol)) if symbol <= runs else [symbol - runs]
    check(len(values) == size)
    if read(1):
        order = list(range(256))
        for at, value in enumerate(values):
            order.insert(0, order.pop(value))
            values[at] = order[0]
    return trees, values


def commands(read, out, end, window, recent, seen):
    literals, inserts, distances = Blocks(read), Blocks(read), Blocks(read)
    postfix_bits = read(2)
    direct = read(4) << postfix_bits
    modes = [read(2) for _ in range(literals.types)]
    (literal_trees, literal_map), (distance_trees, distance_map) = (
        context_map(read, it) for it in (64 * literals.types, 4 * distances.types)
    )
    counts = [(literal_trees, 256), (inserts.types, 704), (distance_trees, 16 + direct + (48 << postfix_bits))]
    literal_codes, insert_codes, distance_codes = ([prefix_code(read, size) for _ in range(it)] for it, size in counts)
    for _ in range(4 * LEN_MAX):
        symbol = read.symbol(insert_codes[inserts.next()])
        insert, copy, used = rfc.lengths(symbol, read.peek(), 0)
        read(used)
        check(len(out) + insert <= end)
        for _ in range(insert):
            type_, (second_last, last) = literals.next(), out[-2:].rjust(2, b"\0")
            context = CONTEXTS[512 * modes[type_] + last] | CONTEXTS[512 * modes[type_] + 256 + second_last]
            out.append(read.symbol(literal_codes[literal_map[64 * type_ + context]]))
        if len(out) == end:
            return
        code = 0
        if rfc.has_distance(symbol):
            code = read.symbol(distance_codes[distance_map[4 * distances.next() + rfc.distance_context(copy)]])
        distance = rfc.distance(code, read(rfc.distance_bits(code, postfix_bits, direct)), postfix_bits, direct, recent)
        seen.update([("command", symbol), ("distance", postfix_bits, code - direct * (code >= 16 + direct))])
        check(distance > 0)
        if distance <= (reach := min(len(out), window)):
            check(len(out) + copy <= end)
            for _ in range(copy):
                out.append(out[-distance])
            recent[:] = ([distance] * (code != 0) + recent)[:4]
        else:
            start, transform, exists = rfc.word(copy, distance - reach - 1)
            check(exists)
            length, byte = rfc.transformed(WORDS[start : start + 32], copy, *TRANSFORMS[transform])
            out += bytes(map(byte, range(length)))
            seen.update([("transform", transform)])
            check(len(out) <= end)
        if len(out) == end:
            return
    raise Invalid


def decode(data, seen):
    read, out, recent, is_last = Bits(data), bytearray(), [4, 11, 15, 16], False
    window_bits = 16 if not read(1) else 17 + read(3)
    if window_bits == 17 and (small := read(3)):
        check(small != 1)
        window_bits = 8 + small
    while not is_last:
        is_last = read(1)
        if is_last and read(1):
            break
        if (nibbles := read(2) + 4) == 7:
            check(not read(1))
            count = read(2)
            skipped = read(8 * count)
            check(count < 2 or skipped >> 8 * count - 8)
            read.align()
            read.at += 8 * (skipped + 1) * bool(count)
            continue
        length = read(4 * nibbles)
        check((nibbles == 4 or length >> 4 * nibbles - 4) and len(out) + length < LEN_MAX)
        if not is_last and read(1):
            read.align()
            out += bytes(read(8) for _ in range(length + 1))
        else:
            commands(read, out, len(out) + length + 1, (1 << window_bits) - 16, recent, seen)
    read.align()
    return bytes(out)


def main():
    seen, results = set(), Counter()
    for file in (
        it for path in map(Path, sys.argv[1:]) for it in (sorted(path.iterdir()) if path.is_dir() else [path])
    ):
        data, out, size, new = file.read_bytes(), ctypes.create_string_buffer(LEN_MAX), ctypes.c_size_t(LEN_MAX), set()
        is_valid = library.BrotliDecoderDecompress(ctypes.c_size_t(len(data)), data, ctypes.byref(size), out) == 1
        try:
            ours = decode(data, new)
            seen |= new
        except Invalid:
            ours = None
        if ours != (out.raw[: size.value] if is_valid else None):
            sys.exit(f"{file} makes a difference")
        results["valid" if is_valid else "invalid"] += 1
    print(dict(results), "with", dict(Counter(it[0] for it in seen)), "symbols in valid streams")


if __name__ == "__main__":
    main()
