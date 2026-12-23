use bun_collections::BoundedArray;

#[mordant::invariant(matches!(self.bytes_read, 1 | 3 | 4 | 9))]
#[mordant::invariant(self.bytes_read > 1 || self.value < 256)]
pub struct DecodedLengthInt {
    pub value: u64,
    pub bytes_read: usize,
}

// Length-encoded integer encoding/decoding
pub(crate) fn encode_length_int(value: u64) -> BoundedArray<u8, 9> {
    // BoundedArray's storage is private; build into a stack buffer then copy in.
    let [a, b, c, d, e, f, g, h] = value.to_le_bytes();
    let (first, len) = if value < 0xfb {
        (a, 1)
    } else if value < 0xffff {
        (0xfc, 3)
    } else if value < 0xffffff {
        (0xfd, 4)
    } else {
        (0xfe, 9)
    };
    let buf = [first, a, b, c, d, e, f, g, h];
    BoundedArray::from_slice(&buf[..len]).expect("len <= 9")
}

#[mordant::ensures(match &result { Some(it) => it.bytes_read <= bytes.len(), None => bytes.len() < 9 })]
pub fn decode_length_int(bytes: &[u8]) -> Option<DecodedLengthInt> {
    if bytes.is_empty() {
        return None;
    }

    let first_byte = bytes[0];

    match first_byte {
        0xfc => {
            let &[_, second, third, ..] = bytes else {
                return None;
            };
            Some(DecodedLengthInt {
                value: u64::from(second) | (u64::from(third) << 8),
                bytes_read: 3,
            })
        }
        0xfd => {
            let &[_, second, third, fourth, ..] = bytes else {
                return None;
            };
            Some(DecodedLengthInt {
                value: u64::from(second) | (u64::from(third) << 8) | (u64::from(fourth) << 16),
                bytes_read: 4,
            })
        }
        0xfe => {
            if bytes.len() < 9 {
                return None;
            }
            Some(DecodedLengthInt {
                value: u64::from(bytes[1])
                    | (u64::from(bytes[2]) << 8)
                    | (u64::from(bytes[3]) << 16)
                    | (u64::from(bytes[4]) << 24)
                    | (u64::from(bytes[5]) << 32)
                    | (u64::from(bytes[6]) << 40)
                    | (u64::from(bytes[7]) << 48)
                    | (u64::from(bytes[8]) << 56),
                bytes_read: 9,
            })
        }
        _ => Some(DecodedLengthInt {
            value: u64::from(first_byte.swap_bytes()),
            bytes_read: 1,
        }),
    }
}
