//! Alt-Svc (RFC 7838) header handling for the HTTP/3 client.
//!
//! When `--experimental-http3-fetch` / `BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP3_CLIENT`
//! is on, `handleResponseMetadata` calls `record()` for every `Alt-Svc` header
//! and `start_()` calls `lookup()` before opening a TCP socket: if the origin
//! previously advertised `h3`, the request is routed onto the QUIC engine
//! instead. The cache is keyed on the *origin* authority (the host:port the
//! request was sent to) and lives only on the HTTP thread, so it needs no
//! locking.
//!
//! Only same-host alternatives (`h3=":port"` with an empty uri-host) are
//! honored; cross-host alternatives need extra certificate-authority checks
//! (RFC 7838 §2.1) that are out of scope here.

use bun_collections::StringHashMap;
use bun_core::{strings, time::timestamp};

use crate::h3_client::h3_client;

/// One advertised `h3` alternative from an `Alt-Svc` field-value. `port` is
/// the alt-authority port (where QUIC should connect); `ma` is the freshness
/// lifetime in seconds (default 24 h per §3.1).
#[derive(Copy, Clone)]
pub struct Entry {
    pub(crate) port: u16,
    pub(crate) ma: u32,
}

impl Default for Entry {
    fn default() -> Self {
        Self { port: 0, ma: 86400 }
    }
}

#[derive(thiserror::Error, strum::IntoStaticStr, Debug)]
pub enum ParseError {
    #[error("Clear")]
    Clear,
}

fn unquote(value: &[u8]) -> &[u8] {
    (value.strip_prefix(b"\""))
        .and_then(|value| value.strip_suffix(b"\""))
        .unwrap_or(value)
}

/// Parse the first usable `h3` alternative out of an `Alt-Svc` field-value, or
/// `None` if none / `clear`. Tolerant of extra whitespace and unknown params.
///
/// ```text
///   Alt-Svc       = clear / 1#alt-value
///   alt-value     = protocol-id "=" alt-authority *( OWS ";" OWS parameter )
///   alt-authority = quoted-string containing [uri-host] ":" port
/// ```
///
/// Returns `Err(ParseError::Clear)` for the literal `clear` so the caller can
/// drop the cache entry.
pub(crate) fn parse(field_value: &[u8]) -> Result<Option<Entry>, ParseError> {
    let value = strings::trim(field_value, b" \t");
    if value.is_empty() {
        return Ok(None);
    }
    if strings::eql_case_insensitive_ascii(value, b"clear", true) {
        return Err(ParseError::Clear);
    }

    for raw_entry in strings::split(value, b",") {
        let entry = strings::trim(raw_entry, b" \t");
        if entry.is_empty() {
            continue;
        }

        let mut params = strings::split(entry, b";");
        // `splitScalar.first()` == first split segment; always present.
        let alternative = strings::trim(params.next().unwrap(), b" \t");

        let Some(eq) = strings::index_of_char(alternative, b'=') else {
            continue;
        };
        let eq = eq as usize;
        let proto = &alternative[..eq];
        // Only the final IETF "h3" ALPN token; draft `h3-NN` versions are
        // ignored since lsquic is built for the final spec.
        if !strings::eql_case_insensitive_ascii(proto, b"h3", true) {
            continue;
        }

        // alt-authority is a quoted-string: `":443"` or `"host:443"`.
        let auth = unquote(strings::trim(&alternative[eq + 1..], b" \t"));
        let Some(colon) = strings::last_index_of_char(auth, b':') else {
            continue;
        };
        // Same-host alternatives only (empty uri-host).
        if colon != 0 {
            continue;
        }
        let Some(port) = strings::parse_int::<u16>(&auth[colon + 1..], 10).ok() else {
            continue;
        };
        if port == 0 {
            continue;
        }

        let mut result = Entry {
            port,
            ..Entry::default()
        };
        for raw_param in params {
            let param = strings::trim(raw_param, b" \t");
            let Some(peq) = strings::index_of_char(param, b'=') else {
                continue;
            };
            let peq = peq as usize;
            if strings::eql_case_insensitive_ascii(&param[..peq], b"ma", true) {
                let seconds = unquote(strings::trim(&param[peq + 1..], b" \t"));
                result.ma = strings::parse_int::<u32>(seconds, 10).unwrap_or(result.ma);
            }
            // `persist` and unknown parameters are ignored (§3.1).
        }
        return Ok(Some(result));
    }
    Ok(None)
}

/// HTTP-thread-only Alt-Svc cache. Key is `"hostname:port"` of the origin the
/// header was received from; value is the advertised h3 port + expiry.
#[derive(Copy, Clone)]
struct Record {
    h3_port: u16,
    expires_at: i64,
    /// `lookup()` skips the alternative until then, see `report_unreachable()`.
    broken_until: i64,
}

// module-level mutable state; safe because
// every access is on the single HTTP thread (see module doc).
// PORTING.md §Global mutable state: HTTP-thread-only map → RacyCell.
static CACHE: bun_core::RacyCell<Option<StringHashMap<Record>>> = bun_core::RacyCell::new(None);

/// Borrow the (lazily-initialized) per-HTTP-thread cache. PORTING.md §Global
/// mutable state: only ever accessed from the single HTTP thread (see module
/// doc), so the `&'static mut` is the unique live borrow at every call site.
/// Callers must not hold the result across a call that re-enters this
/// accessor (per-statement reborrow shape — same contract the prior `*mut`
/// API imposed, now centralized here).
fn cache() -> &'static mut StringHashMap<Record> {
    // SAFETY: HTTP-thread only; lazy init cannot race. Every call site is a
    // per-statement reborrow (audited in r3); no two `&mut` overlap.
    unsafe { (*CACHE.get()).get_or_insert_with(StringHashMap::default) }
}

/// Hard cap on cached origins. When reached, `record()` first sweeps expired
/// entries and then refuses the new insert if still full — bounded memory for
/// long-lived processes that hit many distinct origins.
const MAX_ENTRIES: usize = 256;

fn key<'a>(buf: &'a mut [u8], hostname: &[u8], port: u16) -> &'a [u8] {
    // Callers guard `hostname.len > 256` against a `256+8` buffer, and a u16
    // port is at most 5 digits + ':' — the write cannot overflow.
    use std::io::Write;
    let mut cursor: &mut [u8] = buf;
    // bstr Display would lossy-expand invalid UTF-8
    // (1 byte → 3-byte U+FFFD) and could overflow the bound above. Write the
    // hostname verbatim, then format only the port.
    cursor.write_all(hostname).expect("unreachable");
    write!(cursor, ":{}", port).expect("unreachable");
    // reshaped for borrowck — capture remaining len before reborrowing buf.
    let remaining = cursor.len();
    let written = buf.len() - remaining;
    &buf[..written]
}

fn sweep_expired(now: i64) {
    // `retain` (hashbrown, via DerefMut) is removal-safe during iteration;
    // dropping each removed entry frees its owned key.
    cache().retain(|_, v| now < v.expires_at);
}

/// Remember (or refresh / clear) the h3 alternative for `origin_host:origin_port`
/// from a received `Alt-Svc` field-value. Runs on the HTTP thread inside
/// `handleResponseMetadata`. Returns whether the field names one.
#[inline(never)]
pub(crate) fn record(origin_host: &[u8], origin_port: u16, field_value: &[u8]) -> bool {
    let mut buf = [0u8; 256 + 8];
    if origin_host.len() > 256 {
        return false;
    }
    let k = key(&mut buf, origin_host, origin_port);

    // SAFETY: HTTP-thread only; reborrowed per-statement (no overlap with
    // `sweep_expired`'s internal borrow — that call takes its own).
    let entry = match parse(field_value) {
        Err(ParseError::Clear) => {
            // `clear`
            cache().remove(k);
            bun_core::scoped_log!(h3_client, "alt-svc clear {}", bstr::BStr::new(k));
            return false;
        }
        Ok(None) => return false,
        Ok(Some(e)) => e,
    };

    let now = timestamp();
    if cache().len() >= MAX_ENTRIES && !cache().contains_key(k) {
        sweep_expired(now);
        if cache().len() >= MAX_ENTRIES {
            return true;
        }
    }
    // The origin repeats the header on every response, which says nothing new about the alternative.
    let broken_until = cache()
        .get(k)
        .filter(|rec| rec.h3_port == entry.port)
        .map_or(0, |rec| rec.broken_until);
    // `StringHashMap::put` dupes the key on insert.
    let _ = cache().put(
        k,
        Record {
            h3_port: entry.port,
            expires_at: now + i64::from(entry.ma),
            broken_until,
        },
    );
    bun_core::scoped_log!(
        h3_client,
        "alt-svc h3 {} -> :{} ma={}",
        bstr::BStr::new(k),
        entry.port,
        entry.ma
    );
    true
}

/// Forgets the alternative of an origin whose response advertises others (RFC 7838 §3.1).
pub(crate) fn forget(origin_host: &[u8], origin_port: u16) {
    let mut buf = [0u8; 256 + 8];
    if origin_host.len() > 256 {
        return;
    }
    if let Some(rec) = cache().get_mut(key(&mut buf, origin_host, origin_port)) {
        // The origin can advertise it again, which doesn't make it reachable.
        rec.expires_at = rec.broken_until;
    }
}

/// Look up a previously-advertised h3 alternative for `origin_host:origin_port`.
/// Expired entries are dropped on access. Runs on the HTTP thread inside
/// `start_()`.
#[inline(never)]
pub(crate) fn lookup(origin_host: &[u8], origin_port: u16) -> Option<u16> {
    let mut buf = [0u8; 256 + 8];
    if origin_host.len() > 256 {
        return None;
    }
    let k = key(&mut buf, origin_host, origin_port);
    let rec = *cache().get(k)?;
    let now = timestamp();
    // Before the expiry, so that a broken alternative that is advertised again stays broken.
    if now < rec.broken_until {
        return None;
    }
    if now >= rec.expires_at {
        cache().remove(k);
        return None;
    }
    Some(rec.h3_port)
}

/// Chromium's `kDefaultBrokenAlternativeProtocolDelay`.
const BROKEN_SECS: i64 = 300;

/// No QUIC connection to the alternative `host:port` could be established, so `lookup()` skips it for `BROKEN_SECS`.
pub(crate) fn report_unreachable(host: &[u8], port: u16) {
    let until = timestamp() + BROKEN_SECS;
    for (origin, rec) in cache().iter_mut() {
        // Alternatives are same-host, so the origin's key is `host:<origin port>`.
        let colon = strings::last_index_of_char(origin, b':').unwrap_or(0);
        let origin_host = &origin[..colon];
        if rec.h3_port == port && bun_url::strip_ipv6_brackets(origin_host) == host {
            rec.broken_until = until;
        }
    }
}
