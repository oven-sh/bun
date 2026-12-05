use bun_highway::brotli::text_length;

/// Whether more than three quarters of a sample are text in UTF-8.
#[inline(never)]
pub(super) fn is_mostly_utf8(parts: [&[u8]; 2]) -> bool {
    const BATCH: usize = 48;
    let (mut valid, mut seen) = (0, 0);
    let step = BATCH.max((parts[0].len() + parts[1].len()) / 128);
    for part in parts {
        for start in (0..part.len()).step_by(step) {
            let (mut padded, rest) = ([0; BATCH + 3], &part[start..]);
            let batch = rest.first_chunk().unwrap_or_else(|| {
                padded[..rest.len()].copy_from_slice(rest);
                &padded
            });
            // They do not overlap, because none starts with a continuation byte.
            valid += text_length(batch) as usize;
            seen += BATCH.min(rest.len());
        }
    }
    valid * 4 > seen * 3
}

#[cfg(test)]
mod tests {
    use super::is_mostly_utf8;

    #[test]
    fn tells_text_from_the_rest() {
        for length in [1, 15, 16, 17, 5000] {
            let text = "a\u{e9}\u{65e5}\u{1f600}\n".repeat(length);
            let (first, second) = text.as_bytes().split_at(length);
            assert!(is_mostly_utf8([text.as_bytes(), &[]]));
            assert!(is_mostly_utf8([first, second]));
            assert!(!is_mostly_utf8([&b"ab\x01".repeat(length), &[]]));
            assert!(!is_mostly_utf8([&[], &b"\xe0\x80\x80".repeat(length)]));
        }
    }
}
