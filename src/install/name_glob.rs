//! Package names that `bun update` and `minimumReleaseAgeExcludes` take as globs, such as `@types/*`.

use bun_core::strings;

pub(crate) fn is_glob(arg: &[u8]) -> bool {
    strings::contains_char(arg, b'*')
}

pub(crate) fn matches(glob: &bun_glob::Prepared<&[u8]>, name: &[u8]) -> bool {
    if glob.pattern() == b"*" {
        // The glob's `*` does not cross the `/` of a scoped name.
        true
    } else if is_glob(glob.pattern()) {
        glob.r#match(name).matches()
    } else {
        glob.pattern() == name
    }
}
