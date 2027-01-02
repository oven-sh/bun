//! Mozilla's root CAs (NSS certdata.txt, via packages/bun-usockets/generate-root-certs.mjs), embedded as DER.
//! `root_certs.cpp` hands them to BoringSSL as an `X509_LAZY_CERT_SET`, so a root is parsed only when a chain names
//! it, and `NodeTLS.cpp` re-encodes them for `tls.rootCertificates`.

use bun_core::bytes_at;

/// `u32 count`, `u32 offsets[count + 1]`, then the certificates back to back; little-endian.
fn blob() -> &'static [u8] {
    bun_removable_features::call_removable_or!(
        BundledRootCerts,
        ReturnDefault,
        { &[0; 4] },
        embedded_blob
    )
}

#[inline(never)]
fn embedded_blob() -> &'static [u8] {
    // Without it the optimizer hands callers the address, and they keep the bytes in a trimmed executable.
    core::hint::black_box(include_bytes!(
        "../../../packages/bun-usockets/root_certs.der"
    ))
}

fn u32_at(blob: &[u8], i: usize) -> usize {
    u32::from_le_bytes(bytes_at(blob, i * 4)) as usize
}

#[unsafe(no_mangle)]
extern "C" fn us_bundled_root_cert_count() -> usize {
    u32_at(blob(), 0)
}

/// The `index`th bundled root's DER (in static memory) and its length, or null past the end.
#[unsafe(no_mangle)]
extern "C" fn us_bundled_root_cert(index: usize, out_len: &mut usize) -> *const u8 {
    let blob = blob();
    let count = u32_at(blob, 0);
    if index >= count {
        return core::ptr::null();
    }
    let data = &blob[4 + 4 * (count + 1)..];
    let (start, end) = (u32_at(blob, 1 + index), u32_at(blob, 2 + index));
    *out_len = end - start;
    data[start..end].as_ptr()
}

/// # Safety
/// `der` has `len` readable bytes.
#[unsafe(no_mangle)]
unsafe extern "C" fn us_is_bundled_root_cert(der: *const u8, len: usize) -> bool {
    // SAFETY: the caller's contract.
    let der = unsafe { bun_core::ffi::slice(der, len) };
    let blob = blob();
    let (offsets, data) = match u32_at(blob, 0) {
        0 => return false,
        count => blob[4..].split_at(4 * (count + 1)),
    };
    let mut end = 0;
    offsets[4..].as_chunks().0.iter().any(|next| {
        let start = core::mem::replace(&mut end, u32::from_le_bytes(*next) as usize);
        end - start == len && data[start..end] == *der
    })
}
