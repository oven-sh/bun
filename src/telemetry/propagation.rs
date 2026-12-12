//! W3C Trace Context (`traceparent` / `tracestate`) and Baggage header
//! handling. https://www.w3.org/TR/trace-context/

use crate::span::{Flags, SpanContext, SpanId, TraceId};

pub const TRACEPARENT_LEN: usize = 55;

/// Parse `00-<32 hex>-<16 hex>-<2 hex>`. Future versions (`!= 00`) are parsed
/// per the spec's forward-compat rule: same layout, extra trailing fields
/// allowed. Version `ff` is invalid.
#[optimize(speed)]
pub fn parse_traceparent(h: &[u8]) -> Option<SpanContext> {
    let h = bun_core::strings::trim(h, b" \t");
    if h.len() < TRACEPARENT_LEN {
        return None;
    }
    let hex_byte = |pair: &[u8]| -> Option<u8> {
        let mut b = [0u8; 1];
        bun_core::strings::decode_hex_to_bytes(&mut b, pair).ok()?;
        Some(b[0])
    };
    let version = hex_byte(&h[0..2])?;
    if version == 0xff {
        return None;
    }
    if h[2] != b'-' || h[35] != b'-' || h[52] != b'-' {
        return None;
    }
    if version == 0 && h.len() != TRACEPARENT_LEN {
        return None;
    }
    if version != 0 && h.len() > TRACEPARENT_LEN && h[55] != b'-' {
        return None;
    }
    // Spec: lowercase hex only.
    if h[..TRACEPARENT_LEN]
        .iter()
        .any(|c| matches!(c, b'A'..=b'F'))
    {
        return None;
    }
    let trace_id = TraceId::from_hex(&h[3..35])?;
    let span_id = SpanId::from_hex(&h[36..52])?;
    let flags = hex_byte(&h[53..55])?;
    Some(SpanContext {
        trace_id,
        span_id,
        flags: Flags::from_w3c(flags).with_remote(),
    })
}

#[optimize(speed)]
pub fn format_traceparent(ctx: &SpanContext) -> [u8; TRACEPARENT_LEN] {
    let mut out = [0u8; TRACEPARENT_LEN];
    out[..3].copy_from_slice(b"00-");
    bun_core::fmt::bytes_to_hex_lower(&ctx.trace_id.0, &mut out[3..35]);
    out[35] = b'-';
    bun_core::fmt::bytes_to_hex_lower(&ctx.span_id.0, &mut out[36..52]);
    out[52] = b'-';
    bun_core::fmt::bytes_to_hex_lower(&[ctx.flags.w3c()], &mut out[53..55]);
    out
}

/// An inbound `tracestate` bounded to what the spec asks a vendor to keep
/// (32 list-members, 512 bytes): printable-ASCII only, and when over budget
/// truncated by dropping whole entries from the end rather than discarded.
/// `None` when nothing usable is left.
pub fn tracestate_bounded(h: &[u8]) -> Option<&[u8]> {
    let h = bun_core::strings::trim(h, b" \t");
    if h.is_empty() || !h.iter().all(|&c| c == b'\t' || (c >= 0x20 && c < 0x7f)) {
        return None;
    }
    if h.len() <= 512 && bun_core::strings::split(h, b",").count() <= 32 {
        return Some(h);
    }
    let mut end = 0usize;
    let mut members = 0usize;
    let mut pos = 0usize;
    for entry in bun_core::strings::split(h, b",") {
        let entry_end = pos + entry.len();
        if members == 32 || entry_end > 512 {
            break;
        }
        if !bun_core::strings::trim(entry, b" \t").is_empty() {
            members += 1;
            end = entry_end;
        }
        pos = entry_end + 1;
    }
    let kept = bun_core::strings::trim(&h[..end], b" \t,");
    if kept.is_empty() { None } else { Some(kept) }
}

/// Same idea for `baggage` (W3C Baggage): forward opaque, bounded, printable.
pub fn baggage_is_reasonable(h: &[u8]) -> bool {
    let h = bun_core::strings::trim(h, b" \t");
    !h.is_empty() && h.len() <= 8192 && h.iter().all(|&c| c == b'\t' || (c >= 0x20 && c < 0x7f))
}

/// The `key=value` members of a `tracestate`. Of a key that repeats, the first counts.
pub fn tracestate_members(h: &[u8]) -> impl Iterator<Item = (&[u8], &[u8])> {
    use bun_core::strings;
    strings::split(h, b",")
        .filter_map(|member| strings::split_once_char(strings::trim(member, b" \t"), b'='))
        .filter(|(key, _)| !key.is_empty())
}

/// The grammar of W3C Trace Context. A receiver may discard the whole header for one member outside it.
pub fn is_tracestate_member(key: &[u8], value: &[u8]) -> bool {
    let is_name = |name: &[u8], max: usize, may_start_with_digit: bool| {
        name.len() <= max
            && name.first().is_some_and(|c| {
                c.is_ascii_lowercase() || (may_start_with_digit && c.is_ascii_digit())
            })
            && name
                .iter()
                .all(|c| matches!(c, b'a'..=b'z' | b'0'..=b'9' | b'_' | b'-' | b'*' | b'/'))
    };
    let is_key = match bun_core::strings::split_once_char(key, b'@') {
        Some((tenant, system)) => is_name(tenant, 241, true) && is_name(system, 14, false),
        None => is_name(key, 256, false),
    };
    is_key
        && value.len() <= 256
        && value.last().is_some_and(|&c| c != b' ')
        && (value.iter()).all(|c| matches!(c, b' '..=b'~') && !matches!(c, b',' | b'='))
}

/// `h` without `key`, and with `value` under it in front. The oldest members beyond 32 fall off.
pub fn tracestate_with(h: &[u8], key: &[u8], value: Option<&[u8]>) -> Vec<u8> {
    let mut out = Vec::with_capacity(h.len() + key.len() + value.map_or(0, <[u8]>::len) + 2);
    let others = tracestate_members(h).filter(|(other, _)| *other != key);
    for (key, value) in value.map(|v| (key, v)).into_iter().chain(others).take(32) {
        if !out.is_empty() {
            out.push(b',');
        }
        out.extend_from_slice(key);
        out.push(b'=');
        out.extend_from_slice(value);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tracestate_truncates_whole_entries() {
        assert_eq!(tracestate_bounded(b"a=1,b=2"), Some(&b"a=1,b=2"[..]));
        let long: Vec<u8> = (0..40)
            .map(|i| format!("k{i}=v"))
            .collect::<Vec<_>>()
            .join(",")
            .into_bytes();
        let kept = tracestate_bounded(&long).unwrap();
        assert_eq!(bun_core::strings::split(kept, b",").count(), 32);
        assert!(kept.starts_with(b"k0=v,") && kept.ends_with(b"k31=v"));
        let big = [b"a=1,".as_slice(), &vec![b'x'; 600], b"=1"].concat();
        assert_eq!(tracestate_bounded(&big), Some(&b"a=1"[..]));
        assert_eq!(tracestate_bounded(b"a=\r\nX: 1"), None);
    }

    #[test]
    fn tracestate_edits() {
        assert_eq!(tracestate_with(b"a=1, b=2", b"b", Some(b"3")), b"b=3,a=1");
        assert_eq!(tracestate_with(b"a=1,,=x,b=2", b"a", None), b"b=2");
        let full = (0..32).map(|i| format!("k{i}=v")).collect::<Vec<_>>();
        let pushed = tracestate_with(full.join(",").as_bytes(), b"new", Some(b"1"));
        assert!(pushed.starts_with(b"new=1,k0=v,") && pushed.ends_with(b",k30=v"));
    }

    #[test]
    fn roundtrip() {
        let h = b"00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
        let ctx = parse_traceparent(h).unwrap();
        assert!(ctx.flags.sampled());
        assert!(ctx.flags.remote());
        assert_eq!(&format_traceparent(&ctx), h);
    }

    #[test]
    fn rejects() {
        assert!(
            parse_traceparent(b"00-00000000000000000000000000000000-00f067aa0ba902b7-01").is_none()
        );
        assert!(
            parse_traceparent(b"00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01").is_none()
        );
        assert!(
            parse_traceparent(b"ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01").is_none()
        );
        assert!(
            parse_traceparent(b"00-4BF92F3577B34DA6A3CE929D0E0E4736-00f067aa0ba902b7-01").is_none()
        );
        assert!(
            parse_traceparent(b"00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01-extra")
                .is_none()
        );
        assert!(
            parse_traceparent(b"01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01-extra")
                .is_some()
        );
        assert!(
            parse_traceparent(b"01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01.extra")
                .is_none()
        );
    }
}
