//! The address of the inspector: the value of `--inspect`, `--inspect-wait`, `--inspect-brk`, `BUN_INSPECT` and
//! `BUN_INSPECT_CONNECT_TO`. Nothing else reads that text: `internal/debugger.ts` gets the parts.

use bstr::BStr;
use bun_url::URL;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum InspectorEndpoint<'a> {
    /// `[host][:port][/path]`: Bun listens for WebSocket clients. A part that is `None` was not typed and gets
    /// its default.
    Listen {
        /// An IPv6 address keeps its brackets.
        host: Option<&'a [u8]>,
        port: Option<u16>,
        /// From its `/` on. A client has to ask for this path, so `None` is a random one.
        path: Option<&'a [u8]>,
    },
    /// `ws://…` or `ws+unix://…`: Bun listens at this URL as written. `new URL()` reads it.
    ListenUrl(&'a [u8]),
    /// Bun connects to this socket file.
    Unix {
        path: &'a [u8],
        /// `unix://%2F…`: the path is percent-encoded.
        is_percent_encoded: bool,
    },
    /// Bun takes over this open socket.
    Fd(i32),
    /// `tcp://host:port`: Bun connects to it. `new URL()` reads it.
    Tcp(&'a [u8]),
}

/// What [`InspectorEndpoint::parse`] does not take. Each holds the text that is wrong.
#[derive(Clone, Copy, PartialEq, Eq, Debug, thiserror::Error)]
pub enum InvalidInspectorEndpoint<'a> {
    #[error(
        "{:?} is not an inspector URL: expected ws://, ws+unix://, unix://, tcp:// or fd://",
        BStr::new(.0)
    )]
    Scheme(&'a [u8]),
    #[error(
        "{:?} is not an inspector host: expected a host name, an IPv4 address, or an IPv6 address in brackets",
        BStr::new(.0)
    )]
    Host(&'a [u8]),
    #[error("{:?} is not an inspector port: expected a number from 0 to 65535", BStr::new(.0))]
    Port(&'a [u8]),
    #[error("{:?} is not a file descriptor: expected a non-negative integer", BStr::new(.0))]
    Fd(&'a [u8]),
}

/// What the end of `BUN_INSPECT` asks of the program.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum StartSuffix {
    /// `?wait=1`: run nothing until a client is there.
    Wait,
    /// `?break=1`: that, and pause at the first line.
    Break,
}

impl<'a> InspectorEndpoint<'a> {
    /// `BUN_INSPECT` is an address, then `?wait=1` or `?break=1` or nothing. The suffix is not part of the
    /// address, whatever form the address has.
    #[inline]
    pub fn split_start_suffix(value: &'a [u8]) -> (&'a [u8], Option<StartSuffix>) {
        if let Some(address) = value.strip_suffix(b"?break=1") {
            (address, Some(StartSuffix::Break))
        } else if let Some(address) = value.strip_suffix(b"?wait=1") {
            (address, Some(StartSuffix::Wait))
        } else {
            (value, None)
        }
    }

    /// A value of `--inspect`, `--inspect-wait` or `--inspect-brk`, or the address in `BUN_INSPECT`.
    pub fn parse(value: &'a [u8]) -> Result<Self, InvalidInspectorEndpoint<'a>> {
        if let Some(rest) = value.strip_prefix(b"unix://") {
            return Ok(Self::Unix {
                path: rest,
                is_percent_encoded: rest.starts_with(b"%2F"),
            });
        }
        if let Some(rest) = value
            .strip_prefix(b"fd://")
            .or_else(|| value.strip_prefix(b"fd:"))
        {
            return parse_fd(rest)
                .map(Self::Fd)
                .ok_or(InvalidInspectorEndpoint::Fd(rest));
        }
        if let Some(path) = value.strip_prefix(b"unix:") {
            return Ok(Self::Unix {
                path,
                is_percent_encoded: false,
            });
        }
        if value.starts_with(b"tcp://") {
            return Ok(Self::Tcp(value));
        }
        if value.starts_with(b"ws://") || value.starts_with(b"ws+unix://") {
            return Ok(Self::ListenUrl(value));
        }
        if has_scheme(value) {
            return Err(InvalidInspectorEndpoint::Scheme(value));
        }
        Self::parse_host_port_path(value)
    }

    /// The value of `BUN_INSPECT_CONNECT_TO`: where a debugger listens for Bun. Editors set the variable for
    /// every process of their terminals, also to text that is no address. That is `None`, and no inspector.
    pub fn parse_connect(value: &'a [u8]) -> Option<Self> {
        if value.starts_with(b"/") {
            return Some(Self::Unix {
                path: value,
                is_percent_encoded: false,
            });
        }
        if value.starts_with(b"tcp:") {
            return Some(Self::Tcp(value));
        }
        if value.starts_with(b"unix:") || value.starts_with(b"fd:") {
            return Self::parse(value).ok();
        }
        None
    }

    /// `[host][:port][/path]`, read by position. A query or a fragment ends the address and is not part of it.
    /// A `\` does not start the path as it does for `new URL()`: such a path would replace the random one, which
    /// keeps other clients out. It stays text of the host or the port, where it is an error.
    fn parse_host_port_path(value: &'a [u8]) -> Result<Self, InvalidInspectorEndpoint<'a>> {
        let mut authority_len = value.len();
        let mut bracket_close = None;
        let mut last_colon = None;
        for (i, &byte) in value.iter().enumerate() {
            if URL::ends_authority(byte, false) {
                authority_len = i;
                break;
            }
            match byte {
                b']' if bracket_close.is_none() => bracket_close = Some(i),
                b':' => last_colon = Some(i),
                _ => {}
            }
        }
        let (authority, rest) = value.split_at(authority_len);
        let path_len = rest
            .iter()
            .take_while(|byte| !matches!(byte, b'?' | b'#'))
            .count();
        let path = &rest[..path_len];

        let (host, port) = if let [b'[', ..] = authority {
            let Some(close) = bracket_close else {
                return Err(InvalidInspectorEndpoint::Host(authority));
            };
            let (host, after) = authority.split_at(close + 1);
            match after {
                [] => (host, None),
                [b':', port @ ..] => (host, Some(port)),
                _ => return Err(InvalidInspectorEndpoint::Host(authority)),
            }
        } else {
            match last_colon {
                Some(colon) => (&authority[..colon], Some(&authority[colon + 1..])),
                // `--inspect=4000` is a port. `--inspect=127.0.0.1` is a host.
                None if authority.iter().all(u8::is_ascii_digit) => {
                    (&authority[..0], Some(authority))
                }
                None => (authority, None),
            }
        };

        if !host.is_empty() && !is_host(host) {
            return Err(InvalidInspectorEndpoint::Host(host));
        }
        let port = match port {
            Some(text) if !text.is_empty() => {
                Some(parse_port(text).ok_or(InvalidInspectorEndpoint::Port(text))?)
            }
            _ => None,
        };
        Ok(Self::Listen {
            host: (!host.is_empty()).then_some(host),
            port,
            path: (!path.is_empty()).then_some(path),
        })
    }
}

/// `scheme://` at the start, as RFC 3986 spells a scheme.
fn has_scheme(value: &[u8]) -> bool {
    let scheme_len = value
        .iter()
        .take_while(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'-' | b'.'))
        .count();
    value.first().is_some_and(u8::is_ascii_alphabetic) && value[scheme_len..].starts_with(b"://")
}

/// A host that a resolver can take and that `URL` can show: an IPv6 address in brackets, or text with no
/// byte that ends or splits a host in a URL. The resolver decides the rest.
fn is_host(host: &[u8]) -> bool {
    if let [b'[', address @ .., b']'] = host {
        return bun_core::ip_address::is_ipv6_address(address);
    }
    host.iter().all(|&byte| {
        byte > b' '
            && byte != 0x7f
            && !matches!(
                byte,
                b'%' | b':' | b'<' | b'>' | b'@' | b'[' | b'\\' | b']' | b'^' | b'|'
            )
    })
}

fn parse_port(text: &[u8]) -> Option<u16> {
    let mut port: u16 = 0;
    for &byte in text {
        if !byte.is_ascii_digit() {
            return None;
        }
        port = port.checked_mul(10)?.checked_add(u16::from(byte - b'0'))?;
    }
    Some(port)
}

fn parse_fd(text: &[u8]) -> Option<i32> {
    if text.is_empty() {
        return None;
    }
    let mut fd: i32 = 0;
    for &byte in text {
        if !byte.is_ascii_digit() {
            return None;
        }
        fd = fd.checked_mul(10)?.checked_add(i32::from(byte - b'0'))?;
    }
    Some(fd)
}

#[cfg(test)]
mod tests {
    use super::InspectorEndpoint::{Fd, ListenUrl, Tcp};
    use super::*;

    /// A part that is `""` was not typed.
    fn listen<'a>(host: &'a str, port: Option<u16>, path: &'a str) -> InspectorEndpoint<'a> {
        let typed = |part: &'a str| (!part.is_empty()).then_some(part.as_bytes());
        InspectorEndpoint::Listen {
            host: typed(host),
            port,
            path: typed(path),
        }
    }

    fn unix(path: &str) -> InspectorEndpoint<'_> {
        InspectorEndpoint::Unix {
            path: path.as_bytes(),
            is_percent_encoded: false,
        }
    }

    fn parse(value: &str) -> Result<InspectorEndpoint<'_>, InvalidInspectorEndpoint<'_>> {
        InspectorEndpoint::parse(value.as_bytes())
    }

    #[test]
    fn host_port_path_by_position() {
        for (value, expected) in [
            ("", listen("", None, "")),
            ("0", listen("", Some(0), "")),
            ("4000", listen("", Some(4000), "")),
            ("65535", listen("", Some(65535), "")),
            ("localhost", listen("localhost", None, "")),
            ("localhost/", listen("localhost", None, "/")),
            ("localhost:0", listen("localhost", Some(0), "")),
            ("localhost:0/", listen("localhost", Some(0), "/")),
            (
                "localhost:4000/prefix",
                listen("localhost", Some(4000), "/prefix"),
            ),
            ("localhost/foo/bar", listen("localhost", None, "/foo/bar")),
            ("127.0.0.1", listen("127.0.0.1", None, "")),
            ("127.0.0.1/", listen("127.0.0.1", None, "/")),
            ("127.0.0.1:0/", listen("127.0.0.1", Some(0), "/")),
            ("[::1]", listen("[::1]", None, "")),
            ("[::1]:0", listen("[::1]", Some(0), "")),
            ("[::1]:0/", listen("[::1]", Some(0), "/")),
            (
                "[::ffff:127.0.0.1]:9229",
                listen("[::ffff:127.0.0.1]", Some(9229), ""),
            ),
            ("/", listen("", None, "/")),
            ("/foo", listen("", None, "/foo")),
            ("/foo/baz/", listen("", None, "/foo/baz/")),
            (":0", listen("", Some(0), "")),
            (":0/", listen("", Some(0), "/")),
            // A part that is there and empty is the default, as in a URL.
            (":", listen("", None, "")),
            ("localhost:", listen("localhost", None, "")),
            ("[::1]:", listen("[::1]", None, "")),
            // The host is what stands before the port.
            ("0:4000", listen("0", Some(4000), "")),
            ("localhost:04000", listen("localhost", Some(4000), "")),
            ("localhost:80", listen("localhost", Some(80), "")),
            // Only the authority has a port.
            ("localhost:0/a:b", listen("localhost", Some(0), "/a:b")),
            ("localhost/a:0", listen("localhost", None, "/a:0")),
            ("//", listen("", None, "//")),
            ("localhost:0/a\\b", listen("localhost", Some(0), "/a\\b")),
            ("LOCALHOST:0", listen("LOCALHOST", Some(0), "")),
            ("127.1:0", listen("127.1", Some(0), "")),
        ] {
            assert_eq!(parse(value), Ok(expected), "{value:?}");
        }
    }

    #[test]
    fn query_and_fragment_are_not_part_of_the_address() {
        for tail in [
            "?wait=1",
            "?break=1",
            "?",
            "#x",
            "?foo=1",
            "?wait=1&x=1",
            "?a#b",
            "#a?b",
        ] {
            for (address, expected) in [
                ("127.0.0.1:0", listen("127.0.0.1", Some(0), "")),
                ("localhost:0", listen("localhost", Some(0), "")),
                ("[::1]:0", listen("[::1]", Some(0), "")),
                (":0", listen("", Some(0), "")),
                ("4000", listen("", Some(4000), "")),
                ("127.0.0.1", listen("127.0.0.1", None, "")),
                (
                    "localhost:4000/prefix",
                    listen("localhost", Some(4000), "/prefix"),
                ),
                ("localhost:0/", listen("localhost", Some(0), "/")),
                ("/foo", listen("", None, "/foo")),
                ("", listen("", None, "")),
            ] {
                let value = format!("{address}{tail}");
                assert_eq!(parse(&value), Ok(expected), "{value:?}");
            }
        }
    }

    #[test]
    fn parts_are_slices_of_the_value() {
        let value = "localhost:4000/prefix?wait=1";
        let InspectorEndpoint::Listen {
            host: Some(host),
            path: Some(path),
            ..
        } = parse(value).unwrap()
        else {
            panic!("expected a host and a path");
        };
        let range = value.as_bytes().as_ptr_range();
        assert!(range.contains(&host.as_ptr()) && range.contains(&path.as_ptr()));
    }

    #[test]
    fn text_that_is_no_port_or_no_host_is_an_error() {
        use InvalidInspectorEndpoint::{Host, Port};
        for (value, expected) in [
            ("127.0.0.1:0x0", Port(b"0x0".as_slice())),
            ("127.0.0.1:0.", Port(b"0.")),
            ("127.0.0.1:0\r", Port(b"0\r")),
            ("127.0.0.1:0\t", Port(b"0\t")),
            ("127.0.0.1:0 ", Port(b"0 ")),
            ("127.0.0.1:0@0", Port(b"0@0")),
            ("127.0.0.1:0\\", Port(b"0\\")),
            ("localhost:0\\foo", Port(b"0\\foo")),
            ("localhost\\foo", Host(b"localhost\\foo")),
            ("localhost:abc", Port(b"abc")),
            ("localhost:65536", Port(b"65536")),
            ("localhost:99999", Port(b"99999")),
            ("localhost:-1", Port(b"-1")),
            ("localhost:+1", Port(b"+1")),
            ("4000:localhost", Port(b"localhost")),
            ("99999", Port(b"99999")),
            ("[::1]:x", Port(b"x")),
            (" 127.0.0.1:0", Host(b" 127.0.0.1")),
            ("exa mple:0", Host(b"exa mple")),
            ("a@b:0", Host(b"a@b")),
            ("user:pw@localhost:0", Host(b"user:pw@localhost")),
            ("localhost:0:0", Host(b"localhost:0")),
            ("::1", Host(b":")),
            ("%6cocalhost:0", Host(b"%6cocalhost")),
            ("[::1", Host(b"[::1")),
            ("[::1]x:0", Host(b"[::1]x:0")),
            ("[::1]0", Host(b"[::1]0")),
            ("[]:0", Host(b"[]")),
            ("[localhost]:0", Host(b"[localhost]")),
            ("[fe80::1%eth0]:0", Host(b"[fe80::1%eth0]")),
            ("::1]:0", Host(b"::1]")),
        ] {
            assert_eq!(parse(value), Err(expected), "{value:?}");
        }
    }

    #[test]
    fn urls_and_sockets() {
        for (value, expected) in [
            ("ws://localhost/", ListenUrl(b"ws://localhost/".as_slice())),
            (
                "ws://127.0.0.1:6499?wait=1",
                ListenUrl(b"ws://127.0.0.1:6499?wait=1"),
            ),
            ("ws+unix:///tmp/a.sock", ListenUrl(b"ws+unix:///tmp/a.sock")),
            ("tcp://127.0.0.1:4000", Tcp(b"tcp://127.0.0.1:4000")),
            ("unix:/tmp/a.sock", unix("/tmp/a.sock")),
            ("unix:a.sock", unix("a.sock")),
            ("unix:///tmp/a.sock", unix("/tmp/a.sock")),
            ("unix://a.sock", unix("a.sock")),
            // A socket file can have any name.
            ("unix:/tmp/a?b#c", unix("/tmp/a?b#c")),
            ("fd:3", Fd(3)),
            ("fd://3", Fd(3)),
        ] {
            assert_eq!(parse(value), Ok(expected), "{value:?}");
        }
        assert_eq!(
            parse("unix://%2Ftmp%2Fa.sock"),
            Ok(InspectorEndpoint::Unix {
                path: b"%2Ftmp%2Fa.sock",
                is_percent_encoded: true,
            })
        );
    }

    #[test]
    fn other_schemes_and_file_descriptors_that_are_no_number_are_errors() {
        use InvalidInspectorEndpoint::{Fd, Scheme};
        for value in [
            "wss://localhost:0/x",
            "ws+tcp://localhost:0",
            "http://localhost:4000",
            "WS://localhost:0/",
            "localhost://",
        ] {
            assert_eq!(parse(value), Err(Scheme(value.as_bytes())), "{value:?}");
        }
        for (value, text) in [
            ("fd:", ""),
            ("fd:abc", "abc"),
            ("fd:3.5", "3.5"),
            ("fd:-1", "-1"),
            ("fd: 3", " 3"),
            ("fd:3?wait=1", "3?wait=1"),
            ("fd://", ""),
            ("fd:99999999999", "99999999999"),
        ] {
            assert_eq!(parse(value), Err(Fd(text.as_bytes())), "{value:?}");
        }
        // Not a scheme: the text before `://` has a byte that no scheme has.
        assert_eq!(
            parse("localhost:0/a://b"),
            Ok(listen("localhost", Some(0), "/a://b"))
        );
    }

    #[test]
    fn start_suffix_is_split_off_every_form() {
        use StartSuffix::{Break, Wait};
        for (value, address, suffix) in [
            ("127.0.0.1:0?wait=1", "127.0.0.1:0", Some(Wait)),
            (
                "localhost:4000/prefix?break=1",
                "localhost:4000/prefix",
                Some(Break),
            ),
            (
                "ws://127.0.0.1:6499?wait=1",
                "ws://127.0.0.1:6499",
                Some(Wait),
            ),
            (
                "ws+unix:///tmp/a.sock?break=1",
                "ws+unix:///tmp/a.sock",
                Some(Break),
            ),
            ("unix:/tmp/a.sock?wait=1", "unix:/tmp/a.sock", Some(Wait)),
            (
                "unix:///tmp/a.sock?break=1",
                "unix:///tmp/a.sock",
                Some(Break),
            ),
            ("fd:3?wait=1", "fd:3", Some(Wait)),
            (
                "tcp://127.0.0.1:4000?wait=1",
                "tcp://127.0.0.1:4000",
                Some(Wait),
            ),
            ("?wait=1", "", Some(Wait)),
            ("?break=1", "", Some(Break)),
            ("127.0.0.1:0", "127.0.0.1:0", None),
            // Only the exact text at the end is the suffix.
            ("127.0.0.1:0?wait=1&x=1", "127.0.0.1:0?wait=1&x=1", None),
            (
                "127.0.0.1:0?wait=1?break=1",
                "127.0.0.1:0?wait=1",
                Some(Break),
            ),
            ("127.0.0.1:0?wait=10", "127.0.0.1:0?wait=10", None),
            ("", "", None),
        ] {
            assert_eq!(
                InspectorEndpoint::split_start_suffix(value.as_bytes()),
                (address.as_bytes(), suffix),
                "{value:?}"
            );
        }
    }

    #[test]
    fn connect_takes_an_address_or_nothing() {
        for (value, expected) in [
            ("unix:///tmp/a.sock", Some(unix("/tmp/a.sock"))),
            ("unix:/tmp/a.sock", Some(unix("/tmp/a.sock"))),
            ("/tmp/a.sock", Some(unix("/tmp/a.sock"))),
            (
                "tcp://127.0.0.1:4000",
                Some(Tcp(b"tcp://127.0.0.1:4000".as_slice())),
            ),
            ("tcp:x", Some(Tcp(b"tcp:x"))),
            ("fd:3", Some(Fd(3))),
            ("fd:abc", None),
            (" ", None),
            ("", None),
            ("127.0.0.1:4000", None),
            ("ws://127.0.0.1:4000/", None),
        ] {
            assert_eq!(
                InspectorEndpoint::parse_connect(value.as_bytes()),
                expected,
                "{value:?}"
            );
        }
    }
}
