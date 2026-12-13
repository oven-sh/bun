"""The commands of RFC 7932, on numbers as well as on terms of 64 bits. `brotli_reference.py` tests them."""

from itertools import accumulate

from prover.numbers import And, If, at, field, starts

MAX_DISTANCE = 0x7FFF_FFFC
IDENTITY, OMIT_LAST_9, UPPERCASE_FIRST, UPPERCASE_ALL, OMIT_FIRST_9 = 0, 9, 10, 11, 20


# Section 5
INSERT_BITS = [0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 12, 14, 24]
COPY_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 24]
INSERT_STARTS, COPY_STARTS = starts(0, INSERT_BITS), starts(2, COPY_BITS)


def length_codes(symbol):
    insert, copy = [0, 0, 0, 0, 8, 8, 0, 16, 8, 16, 16], [0, 8, 0, 8, 0, 8, 16, 0, 16, 8, 16]
    return at(insert, symbol >> 6) + field(symbol, 3, 3), at(copy, symbol >> 6) + field(symbol, 0, 3)


def lengths(symbol, bits, start):
    """Of the insert and of the copy, from the extra bits at `start`, and where those end."""
    insert, copy = length_codes(symbol)
    middle = start + at(INSERT_BITS, insert)
    return (
        at(INSERT_STARTS, insert) + field(bits, start, at(INSERT_BITS, insert)),
        at(COPY_STARTS, copy) + field(bits, middle, at(COPY_BITS, copy)),
        middle + at(COPY_BITS, copy),
    )


def has_distance(symbol):
    return symbol >= 128


# Section 7.2
def distance_context(copy_length):
    return If(copy_length > 4, 3, copy_length - 2)


# Section 4
AGES = [0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]
DELTAS = [0, 0, 0, 0, -1, 1, -2, 2, -3, 3, -1, 1, -2, 2, -3, 3]


def distance_bits(symbol, postfix_bits, direct):
    return If(symbol < 16 + direct, 0, 1 + (symbol - direct - 16 >> postfix_bits + 1))


def distance(symbol, extra, postfix_bits, direct, recent):
    """The last of the `recent` ones is the first."""
    code = symbol - direct - 16
    offset = (2 + (code >> postfix_bits & 1) << distance_bits(symbol, postfix_bits, direct)) - 4
    far = (offset + extra << postfix_bits) + field(code, 0, postfix_bits) + direct + 1
    return If(symbol < 16, at(recent, at(AGES, symbol & 15)) + at(DELTAS, symbol & 15), If(code < 0, symbol - 15, far))


# Section 8
INDEX_BITS = [0, 0, 0, 0, 10, 10, 11, 11, 10, 10, 10, 10, 10, 9, 9, 8, 7, 7, 8, 7, 7, 6, 6, 5, 5]
WORD_STARTS = list(accumulate(((length << bits) * (length >= 4) for length, bits in enumerate(INDEX_BITS)), initial=0))


def word(length, id_):
    """Where it is, the transform, and whether there is one."""
    is_usual = And(length >= 4, length <= 24)
    length = If(is_usual, length, 4)
    transform = id_ >> at(INDEX_BITS, length)
    start = at(WORD_STARTS, length) + field(id_, 0, at(INDEX_BITS, length)) * length
    return start, transform, And(is_usual, transform < 121)


def uppercase(text, characters):
    """So many characters."""
    result, pending, flip = [], 0, 0
    for byte in text:
        is_first = And(pending == 0, characters > 0)
        is_small = And(is_first, byte >= 97, byte <= 122)
        result.append(byte ^ If(is_small, 32, If(pending == 1, flip, 0)))
        flip = If(is_first, If(byte < 224, 32, 5), flip)
        pending = If(is_first, If(byte < 192, 0, If(byte < 224, 1, 2)), If(pending > 0, pending - 1, 0))
        characters = If(is_first, characters - 1, characters)
    return result


def effects(kind):
    """Bytes that are left out in front, bytes that are left out, and characters in upper case."""
    first = If(kind > UPPERCASE_ALL, kind - UPPERCASE_ALL, 0)
    characters = If(kind == UPPERCASE_FIRST, 1, If(kind == UPPERCASE_ALL, 24, 0))
    return first, If(kind <= OMIT_LAST_9, kind, first), characters


def transformed(text, length, kind, prefix, prefix_length, suffix, suffix_length):
    """The length, and a function for the bytes. `text` has 32 bytes, and the others 8."""
    first, omitted, characters = effects(kind)
    middle, text = prefix_length + If(length > omitted, length - omitted, 0), uppercase(text, characters)

    def byte(index):
        in_text, in_suffix = at(text, index - prefix_length + first & 31), at(suffix, index - middle & 7)
        return If(index < prefix_length, at(prefix, index & 7), If(index < middle, in_text, in_suffix))

    return middle + suffix_length, byte
