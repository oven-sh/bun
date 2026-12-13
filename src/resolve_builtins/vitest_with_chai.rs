//! The module that [`VITEST_WITH_CHAI`] resolves to under `bun test`. The module loader makes it for a file that it
//! transpiles, and `bun test --aot` compiles it for a file that it compiles. Both take its key and its text from
//! here, so that the two kinds of file share one module.

use bun_ast::import_record::VITEST_WITH_CHAI;

/// Whether "chai" resolved to the installed package. A project can give the name to a file of its own.
pub fn is_installed_chai(path: &[u8]) -> bool {
    bun_core::strings::contains(path, b"/node_modules/chai/")
        || bun_core::strings::contains(path, b"\\node_modules\\chai\\")
}

/// The module key for an importing file whose chai is the file at the absolute path `chai`. The path is
/// percent-encoded: a key that contains `/node_modules/` is a file of a package to the module mocks, and the
/// `&actual` that they add to a key must end the path.
pub fn key(chai: &[u8]) -> Vec<u8> {
    let mut key = Vec::with_capacity(VITEST_WITH_CHAI.len() + 1 + chai.len());
    key.extend_from_slice(VITEST_WITH_CHAI);
    key.push(b'?');
    bun_core::strings::percent_encode_uri_component(chai, &mut key);
    key
}

/// The path of chai in a key that [`key`] made, also after the module mocks added to it.
pub fn chai_of_key(key: &[u8]) -> Option<Vec<u8>> {
    let path = key.strip_prefix(VITEST_WITH_CHAI)?.strip_prefix(b"?")?;
    let mut path = bun_core::strings::split(path, b"&").next()?;
    let mut chai = Vec::with_capacity(path.len());
    while let [first, rest @ ..] = path {
        match (first, rest) {
            (b'%', [high, low, rest @ ..]) => {
                chai.push(bun_core::fmt::hex_pair_value(*high, *low)?);
                path = rest;
            }
            (b'%', _) => return None,
            _ => {
                chai.push(*first);
                path = rest;
            }
        }
    }
    Some(chai)
}

/// The text of the module: "bun:test/vitest", and the `assert` and `should` of the chai at the absolute path `chai`.
pub fn source(chai: &[u8]) -> Vec<u8> {
    let mut text = b"export * from \"bun:test/vitest\";export { default } from \"bun:test/vitest\";export { assert, should } from ".to_vec();
    bun_core::printer::json_stringify(chai, &mut text);
    text.push(b';');
    text
}
