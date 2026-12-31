use std::sync::OnceLock;

pub(crate) use bun_builtin_sources::TYPE_ROOT;
pub(crate) use bun_builtin_sources::type_packages::{entries, is_dir, is_file, read, read_all};

use crate::builtins::{BuiltinName, table};

pub(crate) const GLOBALS_OF_TEST_RUNNER: &[u8] =
    b"/$bun/packages/node_modules/bun-types/test-globals.d.ts";

pub(crate) const OTHER_NAMES_OF_TEST_RUNNER_PATH: &[u8] = b"/$bun/types/test-runner.d.ts";
pub(crate) const OTHER_NAMES_OF_TEST_RUNNER: &[u8] = b"declare module \"@jest/globals\" {
  export * from \"bun:test\";
}
declare module \"vitest\" {
  export * from \"bun:test\";
}
";

pub(crate) const GLOBALS_THAT_NOTHING_DECLARES_PATH: &[u8] = b"/$bun/types/globals.d.ts";

// Each global of the run time, of type `any`. It counts for a name that nothing else declares: `self`, `onerror`.
pub(crate) fn globals_that_nothing_declares() -> &'static [u8] {
    static TEXT: OnceLock<Vec<u8>> = OnceLock::new();
    TEXT.get_or_init(|| {
        let is_start = |byte: u8| byte.is_ascii_alphabetic() || matches!(byte, b'_' | b'$');
        let mut text = Vec::new();
        for name in (0..BuiltinName::COUNT).map(BuiltinName) {
            let written = table::text_of_name(name);
            let is_identifier = written.first().is_some_and(|&first| is_start(first))
                && (written.iter()).all(|&byte| is_start(byte) || byte.is_ascii_digit());
            let is_known_by_itself = matches!(written, b"undefined" | b"globalThis");
            if is_identifier
                && !is_known_by_itself
                && !table::is_symbol_name(name)
                && table::global(name).is_some()
            {
                text.extend_from_slice(&[b"declare var ", written, b": any;\n"].concat());
            }
        }
        text
    })
}

/// The module "bun" of a project that has not installed Bun's types. `tsc` finds no such module, and `any` in place of what
/// is imported from it. `int32` is a promise to the build, so a value that breaks it is an error there too.
pub(crate) const PROMISED_TYPES_PATH: &[u8] = b"/$bun/types/promised.d.ts";
pub(crate) const PROMISED_TYPES: &[u8] = b"declare module \"bun\" {
  export type int32 = number;
}
";

#[cfg(test)]
mod tests {
    use bstr::BStr;
    use bun_ast::import_record::is_test_module;
    use bun_builtin_sources::TYPE_PACKAGES as PACKAGES;
    use bun_core::strings::contains;
    use bun_sema::resolve::is_declaration_file_name;

    use super::*;
    use crate::load::is_host_path;

    #[test]
    fn globals_of_test_runner_are_a_file_of_the_packages() {
        assert!(GLOBALS_OF_TEST_RUNNER.starts_with(PACKAGES));
        assert!(is_file(GLOBALS_OF_TEST_RUNNER));
        assert!(is_dir(TYPE_ROOT) && TYPE_ROOT.starts_with(PACKAGES));
    }

    #[test]
    fn other_names_of_test_runner_re_export_bun_test() {
        let path = OTHER_NAMES_OF_TEST_RUNNER_PATH;
        assert!(is_host_path(path) && is_declaration_file_name(path));
        assert!(!is_file(path));
        for name in [&b"@jest/globals"[..], b"vitest"] {
            assert!(is_test_module(name), "{}", BStr::new(name));
            let module = [
                &b"declare module \""[..],
                name,
                b"\" {\n  export * from \"bun:test\";\n}\n",
            ]
            .concat();
            assert!(
                contains(OTHER_NAMES_OF_TEST_RUNNER, &module),
                "{}",
                BStr::new(name)
            );
        }
    }

    #[test]
    fn keeps_copyright_notices() {
        for file in [
            "@types/node/index.d.ts",
            "bun-types/test.d.ts",
            "bun-types/vendor/expect-type/index.d.ts",
        ] {
            let text = read(&[PACKAGES, file.as_bytes()].concat()).unwrap();
            assert!(text.windows(9).any(|word| word == b"Copyright"), "{file}");
        }
    }
}
