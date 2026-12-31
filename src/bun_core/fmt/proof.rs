//! Specification for the `#[mordant::..]` attributes. Only `cargo mordant prove` compiles this.

use mordant_ghost::*;

fn digit(byte: u8) -> Option<Int> {
    match byte {
        b'0'..=b'9' => Some(int(byte - b'0')),
        b'a'..=b'z' => Some(int(byte - b'a') + 10),
        b'A'..=b'Z' => Some(int(byte - b'A') + 10),
        _ => None,
    }
}

/// The value of `read` followed by the digits from `at` on.
#[mordant::decreases(text.len() - at)]
pub fn continued(read: Int, text: Seq<u8>, at: Int, radix: Int) -> Option<Int> {
    if at < 0 || text.len() <= at {
        Some(read)
    } else if text[at] == b'_' {
        continued(read, text, at + 1, radix)
    } else {
        match digit(text[at]) {
            Some(digit) if digit < radix => continued(read * radix + digit, text, at + 1, radix),
            _ => None,
        }
    }
}

pub fn unsigned(text: Seq<u8>, radix: Int) -> Option<Int> {
    if text.is_empty() || text.first() == b'_' || text.last() == b'_' {
        None
    } else {
        continued(int(0), text, int(0), radix)
    }
}

#[mordant::requires(limit < read && 0 <= limit && 1 <= radix)]
#[mordant::ensures(!matches!(continued(read, text, at, radix), Some(all) if all <= limit))]
#[mordant::decreases(text.len() - at)]
pub fn stays_above(limit: Int, read: Int, text: Seq<u8>, at: Int, radix: Int) {
    if 0 <= at && at < text.len() {
        stays_above(limit, read, text, at + 1, radix);
        if let Some(digit) = digit(text[at]) {
            stays_above(limit, read * radix + digit, text, at + 1, radix);
        }
    }
}

/// If the next digit takes the number over `limit`, it never ends at or below `limit`.
#[mordant::requires(0 <= limit && 0 <= at && at < text.len())]
#[mordant::ensures(match digit(text[at]) {
    Some(digit) if digit < radix && limit < read * radix + digit =>
        !matches!(continued(read, text, at, radix), Some(all) if all <= limit),
    _ => true,
})]
pub fn goes_above(limit: Int, read: Int, text: Seq<u8>, at: Int, radix: Int) {
    if let Some(digit) = digit(text[at])
        && digit < radix
        && limit < read * radix + digit
    {
        stays_above(limit, read * radix + digit, text, at + 1, radix);
    }
}

#[mordant::trusted("the result of WTF's parser depends on the text only")]
pub fn double(_text: Seq<u8>) -> Option<f64> {
    unreachable!()
}
