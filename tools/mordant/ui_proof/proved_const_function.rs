// A `const fn` that reads a table, which is computed at compile time.

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    pub fn digit(byte: u8) -> Int {
        if b'0' <= byte && byte <= b'9' {
            int(byte) - 48
        } else if b'a' <= byte && byte <= b'f' {
            int(byte) - 87
        } else {
            int(-1)
        }
    }
}

const INVALID: u8 = 0xff;
const DIGITS: [u8; 256] = {
    let (mut all, mut at) = ([INVALID; 256], 0);
    while at < 16 {
        all[b"0123456789abcdefg"[at] as usize] = at as u8;
        at += 1;
    }
    all
};

#[mordant::ensures(match result {
    Some(it) => int(it) == 16 * proof::digit(high) + proof::digit(low),
    None => proof::digit(high) < 0 || proof::digit(low) < 0,
})]
pub const fn pair(high: u8, low: u8) -> Option<u8> {
    let (high, low) = (DIGITS[high as usize], DIGITS[low as usize]);
    if (high | low) == INVALID {
        return None;
    }
    Some((high << 4) | low)
}

pub const PAIR: Option<u8> = pair(b'a', b'b');
//~ note: `proved_const_function`: proved 1 function(s), and checked 0 caller(s)
