//! BoringSSL rejects a whole CA file over one entry that it can't parse. npm loads each certificate on its own.

use bun_core::{SensitiveCString, ZStr, strings};
use bun_sys::{File, O};
use bun_uws as uws;

const BEGIN: &[u8] = b"-----BEGIN ";
const BEGIN_CERTIFICATE: [&[u8]; 2] = [
    b"-----BEGIN CERTIFICATE-----",
    b"-----BEGIN X509 CERTIFICATE-----",
];
const END_CERTIFICATE: &[u8] = b"-----END CERTIFICATE-----";

#[derive(Default)]
pub(crate) struct CaFile {
    pub(crate) certificates: Vec<SensitiveCString>,
    /// The line on which each certificate that does not parse starts.
    pub(crate) skipped_lines: Vec<usize>,
}

impl CaFile {
    /// `None` if the file can't be read, no certificate parses, or a list of certificates can't stand in for it.
    #[cold]
    pub(crate) fn read(path: &ZStr) -> Option<Self> {
        // BoringSSL has already drained a pipe, and a device can be endless.
        if !bun_sys::is_regular_file(bun_sys::stat(path).ok()?.st_mode as bun_sys::Mode) {
            return None;
        }
        let pem: &[u8] = &File::open(path, O::RDONLY, 0).ok()?.read_to_end().ok()?;
        // Its trust settings can rule out a certificate.
        if strings::contains(pem, b"-----BEGIN TRUSTED CERTIFICATE-----") {
            return None;
        }

        let mut file = Self::default();
        let mut at = 0;
        let (mut line, mut line_counted_to) = (1, 0);
        while let Some(offset) = strings::index_of(&pem[at..], BEGIN) {
            let start = at + offset;
            let body = start + BEGIN.len();
            at = strings::index_of(&pem[body..], BEGIN).map_or(pem.len(), |i| body + i);

            let (before, block) = pem[..at].split_at(start);
            if is_comment(before)
                || !BEGIN_CERTIFICATE
                    .iter()
                    .any(|begin| block.starts_with(begin))
            {
                continue;
            }
            line += strings::count_char(&before[line_counted_to..], b'\n');
            line_counted_to = start;
            match parse(block) {
                Some(certificate) => file.certificates.push(certificate),
                None => file.skipped_lines.push(line),
            }
        }
        (!file.certificates.is_empty()).then_some(file)
    }
}

/// Whether the `BEGIN` that follows `before` is behind other text on its line, such as a `#`.
fn is_comment(before: &[u8]) -> bool {
    let before = strings::trim_right(before, b" \t");
    let before = before
        .strip_suffix(&strings::BOM::UTF8_BYTES)
        .unwrap_or(before);
    !(before.is_empty() || before.ends_with(b"\n") || before.ends_with(END_CERTIFICATE))
}

/// `block` as an entry of the `ca` option, if that option takes it for a certificate.
fn parse(block: &[u8]) -> Option<SensitiveCString> {
    // The option also accepts an entry in which it finds no certificate.
    let (first_line, _) = strings::split_once_char(block, b'\n')?;
    if !BEGIN_CERTIFICATE.contains(&first_line.trim_ascii_end()) {
        return None;
    }
    let certificate = SensitiveCString::new(block);
    uws::SocketContext::BunSocketContextOptions {
        ca: Some(core::slice::from_ref(&certificate)).into(),
        ..Default::default()
    }
    .create_ssl_context(&mut uws::create_bun_socket_error_t::none)?;
    Some(certificate)
}
