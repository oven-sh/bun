//! UTS #46 with ICU, which the URL parser of JavaScriptCore uses. [`crate::idna`] is built on it.

use std::sync::LazyLock;

bun_opaque::opaque_handle! {
    struct UIDNA;
    struct UNormalizer2;
}

// SAFETY: neither changes once it is made, and ICU documents both as safe to share.
unsafe impl Sync for UIDNA {}
// SAFETY: as above.
unsafe impl Sync for UNormalizer2 {}

unsafe extern "C" {
    safe fn Bun__UIDNA__open(options: u32) -> Option<&'static UIDNA>;
    fn Bun__UIDNA__convert(
        idna: &UIDNA,
        to_ascii: bool,
        name: *const u16,
        length: i32,
        out: *mut u16,
        capacity: i32,
        errors: &mut u32,
        status: &mut i32,
    ) -> i32;
    safe fn Bun__UNormalizer2__uts46() -> Option<&'static UNormalizer2>;
    fn Bun__UNormalizer2__isNormalized(
        normalizer: &UNormalizer2,
        text: *const u16,
        length: i32,
    ) -> i8;
}

const CHECK_BIDI: u32 = 4;
const CHECK_CONTEXTJ: u32 = 8;
const NONTRANSITIONAL_TO_ASCII: u32 = 0x10;
const NONTRANSITIONAL_TO_UNICODE: u32 = 0x20;

const U_MEMORY_ALLOCATION_ERROR: i32 = 7;
const U_BUFFER_OVERFLOW_ERROR: i32 = 15;

fn open(options: u32) -> &'static UIDNA {
    Bun__UIDNA__open(options).expect("ICU has the data of UTS #46")
}

fn uts46_normalizer() -> Option<&'static UNormalizer2> {
    Bun__UNormalizer2__uts46()
}

static TO_ASCII: LazyLock<&UIDNA> =
    LazyLock::new(|| open(CHECK_BIDI | CHECK_CONTEXTJ | NONTRANSITIONAL_TO_ASCII));
static TO_UNICODE: LazyLock<&UIDNA> = LazyLock::new(|| open(NONTRANSITIONAL_TO_UNICODE));
static NORMALIZER: LazyLock<Option<&UNormalizer2>> = LazyLock::new(uts46_normalizer);

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Form {
    Ascii,
    Unicode,
}

pub(crate) enum Outcome {
    /// `errors` are `UIDNA_ERROR_*` bits.
    Written {
        length: usize,
        errors: u32,
    },
    NeedsRoomFor(usize),
    OutOfMemory,
    Failed,
}

/// `uidna_nameToASCII` or `uidna_nameToUnicode`
pub(crate) fn convert_name(form: Form, name: &[u16], out: &mut [u16]) -> Outcome {
    let (Ok(length), Ok(capacity)) = (i32::try_from(name.len()), i32::try_from(out.len())) else {
        return Outcome::OutOfMemory;
    };
    let idna = match form {
        Form::Ascii => *TO_ASCII,
        Form::Unicode => *TO_UNICODE,
    };
    let (mut errors, mut status) = (0, 0);
    // SAFETY: `name` is only read, `out` is written up to its length, and the callee keeps neither pointer.
    let length = unsafe {
        Bun__UIDNA__convert(
            idna,
            form == Form::Ascii,
            name.as_ptr(),
            length,
            out.as_mut_ptr(),
            capacity,
            &mut errors,
            &mut status,
        )
    } as usize;
    match status {
        ..=0 => Outcome::Written { length, errors },
        U_BUFFER_OVERFLOW_ERROR => Outcome::NeedsRoomFor(length),
        U_MEMORY_ALLOCATION_ERROR => Outcome::OutOfMemory,
        _ => Outcome::Failed,
    }
}

/// Whether the mapping of UTS #46 leaves `text` as it is. `None` if ICU cannot tell.
pub(crate) fn is_mapped_for_idna(text: &[u16]) -> Option<bool> {
    let (normalizer, length) = ((*NORMALIZER)?, i32::try_from(text.len()).ok()?);
    // SAFETY: `text` is read and not kept.
    let result = unsafe { Bun__UNormalizer2__isNormalized(normalizer, text.as_ptr(), length) };
    (result >= 0).then_some(result > 0)
}
