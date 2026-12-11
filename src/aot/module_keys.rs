use bun_ast::Loader;
use bun_paths::Path;
use bun_paths::fs::PathName;
use bun_sema::resolve::normalize_slashes;
use core::cmp::Ordering;
use std::hash::{DefaultHasher, Hasher};

pub fn stamp_of_file(written_seconds: i64, written_nanoseconds: i64, size: u64) -> u64 {
    let written = (written_seconds as u64)
        .wrapping_mul(1_000_000_000)
        .wrapping_add(written_nanoseconds as u64);
    (written ^ size.rotate_left(44)) | 1
}

pub const DEFAULT_LOADERS: &[(&[u8], Loader)] = &[
    (b".cjs", Loader::Js),
    (b".css", Loader::Css),
    (b".cts", Loader::Ts),
    (b".html", Loader::Html),
    (b".js", Loader::Jsx),
    (b".json", Loader::Json),
    (b".json5", Loader::Json5),
    (b".jsonc", Loader::Jsonc),
    (b".jsx", Loader::Jsx),
    (b".mjs", Loader::Js),
    (b".mts", Loader::Ts),
    (b".node", Loader::Napi),
    (b".text", Loader::Text),
    (b".toml", Loader::Toml),
    (b".ts", Loader::Ts),
    (b".tsx", Loader::Tsx),
    (b".txt", Loader::Text),
    (b".wasm", Loader::Wasm),
    (b".yaml", Loader::Yaml),
    (b".yml", Loader::Yaml),
];

pub fn loader_by_name(path: &[u8]) -> Loader {
    loader_by_path_or(DEFAULT_LOADERS, path, Loader::File)
}

/// Each ending that `table` reads with another loader than `DEFAULT_LOADERS` do, a zero byte, the type attribute of that loader, a zero byte.
pub fn encode_loaders_given_to_build<E: AsRef<[u8]>>(table: &[(E, Loader)]) -> Vec<u8> {
    let mut encoded = Vec::new();
    for (ending, loader) in table {
        if loader_named_by_path(DEFAULT_LOADERS, ending.as_ref()) != Some(*loader) {
            let fields = [
                ending.as_ref(),
                b"\0",
                type_attribute_of(*loader).as_bytes(),
                b"\0",
            ];
            encoded.extend_from_slice(&fields.concat());
        }
    }
    encoded
}

/// For a form whose path has `TYPE_PREFIX` in it: the path it would have without, a zero byte, its path, a zero byte. Behind
/// the loaders, whose endings have no slash. `query` is that of the module itself: what the path ends with if it's no form.
pub fn encode_prefixed_form(public_path: &[u8], query: &[u8]) -> Option<Vec<u8>> {
    let file = path_without_form(public_path)?;
    let suffix = &public_path[file.len()..];
    let mut word = suffix[1..].strip_prefix(TYPE_PREFIX)?;
    while let Some(rest) = word.strip_prefix(TYPE_PREFIX) {
        word = rest;
    }
    let is_form = file.ends_with(query);
    is_form.then(|| [file, b"?", word, b"\0", public_path, b"\0"].concat())
}

/// For code that a type attribute asked for, the same: `file_name` and `query` are those of the module.
pub fn encode_code_form(
    public_path: &[u8],
    file_name: &[u8],
    query: &[u8],
    loader: Loader,
) -> Vec<u8> {
    let has_suffix = has_form_suffix(public_path, file_name, query, loader);
    let file = path_without_form(public_path).filter(|_| has_suffix);
    let without_prefix = path_of_form(file.unwrap_or(public_path), loader);
    [&without_prefix[..], b"\0", public_path, b"\0"].concat()
}

fn find_form_in_build<'a>(
    loaders_given_to_build: &'a [u8],
    without_prefix: &[u8],
) -> Option<&'a [u8]> {
    let mut fields = bun_core::strings::split(loaders_given_to_build, b"\0");
    while let (Some(given), Some(public_path)) = (fields.next(), fields.next()) {
        if given == without_prefix {
            return Some(public_path);
        }
    }
    None
}

fn loader_by_name_in_build(loaders_given_to_build: &[u8], path: &[u8]) -> Loader {
    let ending = extension_of(path);
    let mut fields = bun_core::strings::split(loaders_given_to_build, b"\0");
    while let (Some(given), Some(type_attribute)) = (fields.next(), fields.next()) {
        if given == ending {
            return Loader::from_string(type_attribute).unwrap_or(Loader::File);
        }
    }
    loader_by_name(path)
}

pub fn loader_by_path_or<E: AsRef<[u8]>>(
    table: &[(E, Loader)],
    path: &[u8],
    unnamed: Loader,
) -> Loader {
    match loader_named_by_path(table, path) {
        Some(loader) => loader,
        None if extension_of(path).is_empty() => Loader::Tsx,
        None => unnamed,
    }
}

#[inline]
fn extension_of(path: &[u8]) -> &[u8] {
    for (index, &byte) in path.iter().enumerate().rev() {
        match byte {
            b'.' => return &path[index..],
            b'/' | b'\\' => break,
            _ => {}
        }
    }
    PathName::init(path).ext
}

#[inline]
fn compare_bytes(first: &[u8], second: &[u8]) -> Ordering {
    let shared = first.len().min(second.len());
    for at in 0..shared {
        if first[at] != second[at] {
            return first[at].cmp(&second[at]);
        }
    }
    first.len().cmp(&second.len())
}

pub fn loader_named_by_path<E: AsRef<[u8]>>(table: &[(E, Loader)], path: &[u8]) -> Option<Loader> {
    let extension = extension_of(path);
    let place = table.binary_search_by(|(other, _)| compare_bytes(other.as_ref(), extension));
    let found = match place {
        Ok(index) => Some(table[index].1),
        Err(_) => Loader::from_string(extension),
    };
    let may_be_jsonc = matches!(found, None | Some(Loader::Json));
    match may_be_jsonc && is_jsonc_file_name(PathName::init(path).filename) {
        true => Some(Loader::Jsonc),
        false => found,
    }
}

fn is_jsonc_file_name(file_name: &[u8]) -> bool {
    let is_typescript_config =
        file_name.starts_with(b"tsconfig.") || file_name.starts_with(b"jsconfig.");
    file_name == b"package.json"
        || file_name == b"bun.lock"
        || file_name.ends_with(b".jsonc")
        || (is_typescript_config && file_name.ends_with(b".json"))
}

pub fn loader_name(loader: Loader) -> &'static str {
    loader.into()
}

pub fn type_attribute_of(loader: Loader) -> &'static str {
    match loader {
        Loader::Bunsh => "sh",
        Loader::SqliteEmbedded => "sqlite",
        _ => loader_name(loader),
    }
}

pub fn path_of_form(path: &[u8], loader: Loader) -> Vec<u8> {
    [path, b"?", loader_name(loader).as_bytes()].concat()
}

pub fn path_of_form_with_prefixes(path: &[u8], loader: Loader, prefix_count: usize) -> Vec<u8> {
    let prefixes = TYPE_PREFIX.repeat(prefix_count);
    [path, b"?", &prefixes, loader_name(loader).as_bytes()].concat()
}

const TYPE_PREFIX: &[u8] = b"type=";

pub fn path_without_form(path: &[u8]) -> Option<&[u8]> {
    let mark = bun_core::strings::last_index_of_char(path, b'?')?;
    Some(&path[..mark])
}

pub fn has_form_suffix(path: &[u8], file_name: &[u8], query: &[u8], loader: Loader) -> bool {
    path_without_form(path).is_some_and(|file| {
        let suffix = &path[file.len()..];
        let mut word = &suffix[1..];
        while let Some(rest) = word.strip_prefix(TYPE_PREFIX) {
            word = rest;
        }
        *word == *loader_name(loader).as_bytes()
            && !file_name.ends_with(suffix)
            && file.ends_with(query)
    })
}

pub fn is_code(loader: Loader) -> bool {
    matches!(loader, Loader::Js | Loader::Jsx | Loader::Ts | Loader::Tsx)
}

pub fn parses_text_as_data(loader: Loader) -> bool {
    matches!(
        loader,
        Loader::Json
            | Loader::Jsonc
            | Loader::Json5
            | Loader::Toml
            | Loader::Yaml
            | Loader::Xml
            | Loader::Text
    )
}

pub fn makes_values_at_load(loader: Loader) -> bool {
    matches!(
        loader,
        Loader::Json
            | Loader::Jsonc
            | Loader::Json5
            | Loader::Toml
            | Loader::Yaml
            | Loader::Xml
            | Loader::File
            | Loader::Wasm
            | Loader::Css
            | Loader::Html
    )
}

#[derive(PartialEq, Eq, Debug)]
pub struct PlacesOfForm {
    pub path_of_form: Vec<u8>,
    pub is_form_without_attributes: bool,
}

pub const DATABASE_NAMESPACE: &[u8] = b"database";

pub fn name_of_database(specifier: &[u8]) -> Vec<u8> {
    let normalized = Path::resolve(&[&normalize_slashes(specifier)]).into_portable();
    match matches!(
        normalized.as_bytes(),
        [b'/', ..] | [b'.', b'/', ..] | [b'.', b'.', b'/', ..]
    ) {
        true => normalized.to_vec(),
        false => [b"./", normalized.as_bytes()].concat(),
    }
}

pub fn places_of_form(
    path: &[u8],
    type_attribute: &[u8],
    loaders_given_to_build: &[u8],
) -> Option<PlacesOfForm> {
    let has_form =
        |it: Loader| parses_text_as_data(it) || it == Loader::Sqlite || it == Loader::File;
    let loader = Loader::from_string(type_attribute)?;
    if is_code(loader) {
        let found = find_form_in_build(loaders_given_to_build, &path_of_form(path, loader))?;
        return Some(PlacesOfForm {
            path_of_form: found.to_vec(),
            is_form_without_attributes: false,
        });
    }
    if !has_form(loader) {
        return None;
    }
    if path.starts_with(b"./") || path.starts_with(b"../") {
        return (loader == Loader::Sqlite).then(|| PlacesOfForm {
            path_of_form: [DATABASE_NAMESPACE, b":", &name_of_database(path)].concat(),
            is_form_without_attributes: false,
        });
    }
    let has_query = bun_core::strings::contains_char(path, b'?');
    let read_by_build_with = loader_by_name_in_build(loaders_given_to_build, path);
    let without_prefix = path_of_form(path, loader);
    let found = find_form_in_build(loaders_given_to_build, &without_prefix).map(<[u8]>::to_vec);
    Some(PlacesOfForm {
        path_of_form: found.unwrap_or(without_prefix),
        is_form_without_attributes: !is_url_with_text(path)
            && !has_query
            && loader == read_by_build_with,
    })
}

pub fn path_of_default_form(path: &[u8]) -> Option<Vec<u8>> {
    let loader = loader_by_name(path);
    let has_form = !is_url_with_text(path) && parses_text_as_data(loader);
    has_form.then(|| path_of_form(path, loader))
}

pub fn is_url_with_text(path: &[u8]) -> bool {
    path.starts_with(b"data:")
}

pub fn is_name_of_text(path: &[u8]) -> bool {
    path.starts_with(b"data:") || path.starts_with(b"blob:")
}

pub fn name_of_text(loader: Loader, text: &[u8]) -> Vec<u8> {
    let half = |which: u8| {
        let mut hasher = DefaultHasher::new();
        hasher.write(&[which, loader as u8]);
        hasher.write(text);
        hasher.finish()
    };
    let (first, second) = (half(0), half(1));
    format!(
        "blob:{:08x}-{:04x}-{:04x}-{:04x}-{:012x}",
        first >> 32,
        (first >> 16) & 0xffff,
        first & 0xffff,
        second >> 48,
        second & 0xffff_ffff_ffff,
    )
    .into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;
    use bun_resolve_builtins::vitest_with_chai;

    #[test]
    fn the_key_of_vitest_with_chai_names_chai_and_no_folder_of_packages() {
        let chai = b"/p/node_modules/chai/a b&c?d%.js";
        let made = vitest_with_chai::key(chai);
        assert_eq!(
            made,
            b"bun:test/vitest-with-chai?%2Fp%2Fnode_modules%2Fchai%2Fa%20b%26c%3Fd%25.js"
        );
        assert_eq!(
            vitest_with_chai::chai_of_key(&made).as_deref(),
            Some(&chai[..])
        );
        let of_mock = [&made[..], b"&actual&spy"].concat();
        assert_eq!(
            vitest_with_chai::chai_of_key(&of_mock).as_deref(),
            Some(&chai[..])
        );
        let windows = b"C:\\p\\node_modules\\chai\\index.js";
        assert_eq!(
            vitest_with_chai::key(windows),
            b"bun:test/vitest-with-chai?C%3A%5Cp%5Cnode_modules%5Cchai%5Cindex.js"
        );
        assert_eq!(
            vitest_with_chai::chai_of_key(&vitest_with_chai::key(windows)).as_deref(),
            Some(&windows[..])
        );
    }

    #[test]
    fn another_key_names_no_chai_of_vitest() {
        assert_eq!(vitest_with_chai::chai_of_key(b"bun:test/vitest"), None);
        assert_eq!(
            vitest_with_chai::chai_of_key(b"bun:test/vitest-with-chai"),
            None
        );
        assert_eq!(
            vitest_with_chai::chai_of_key(b"bun:test/vitest-with-chai?%2"),
            None
        );
        assert_eq!(
            vitest_with_chai::chai_of_key(b"bun:test/vitest-with-chai?%zz"),
            None
        );
    }

    #[test]
    fn the_text_of_vitest_with_chai_quotes_the_path_of_chai() {
        assert_eq!(
            vitest_with_chai::source(b"/p/chai/\"index\".js"),
            b"export * from \"bun:test/vitest\";export { default } from \"bun:test/vitest\";export { assert, should } from \"/p/chai/\\\"index\\\".js\";"
        );
        assert!(
            vitest_with_chai::source(b"C:\\p\\chai.js").ends_with(b" from \"C:\\\\p\\\\chai.js\";")
        );
    }

    fn places(path: &[u8], type_attribute: &[u8]) -> Option<(Vec<u8>, bool)> {
        let places = places_of_form(path, type_attribute, b"")?;
        Some((places.path_of_form, places.is_form_without_attributes))
    }

    #[test]
    fn database_under_a_name_as_the_program_writes_it_has_the_module_made_for_that_name() {
        let made = |path: &[u8]| Some((path.to_vec(), false));
        assert_eq!(
            places(b"./data.sqlite", b"sqlite"),
            made(b"database:./data.sqlite")
        );
        assert_eq!(
            places(b"./sub/../data.sqlite", b"sqlite"),
            made(b"database:./data.sqlite")
        );
        assert_eq!(
            places(b"../data.sqlite", b"sqlite"),
            made(b"database:../data.sqlite")
        );
        assert_eq!(places(b"./data.json", b"json"), None);
    }

    #[test]
    fn type_attribute_round_trips_to_its_loader() {
        for loader in [
            Loader::Toml,
            Loader::Json,
            Loader::Text,
            Loader::Bunsh,
            Loader::Sqlite,
        ] {
            let written = type_attribute_of(loader).as_bytes();
            assert_eq!(Loader::from_string(written), Some(loader));
        }
        assert_eq!(type_attribute_of(Loader::SqliteEmbedded), "sqlite");
    }

    #[test]
    fn type_that_matches_the_file_extension_is_the_default_form() {
        let path = b"/$bunfs/root/a.json";
        let as_json = b"/$bunfs/root/a.json?json".to_vec();
        let as_text = b"/$bunfs/root/a.json?text".to_vec();
        assert_eq!(places(path, b"json"), Some((as_json, true)));
        assert_eq!(places(path, b"text"), Some((as_text.clone(), false)));
        assert_eq!(places(path, b"txt"), Some((as_text, false)));
    }

    #[test]
    fn default_form_uses_the_loader_for_the_extension() {
        let as_yaml = b"/$bunfs/root/a.yaml?yaml".to_vec();
        assert_eq!(path_of_default_form(b"/$bunfs/root/a.yaml"), Some(as_yaml));
        assert_eq!(path_of_default_form(b"/$bunfs/root/a.ts"), None);
        assert_eq!(path_of_default_form(b"/$bunfs/root/a.png"), None);
        assert_eq!(path_of_default_form(b"data:text/plain,a.json"), None);
    }

    #[test]
    fn name_of_text_is_shaped_like_an_object_url() {
        let name = name_of_text(Loader::Tsx, b"postMessage(1)");
        assert_eq!(name.len(), b"blob:".len() + 36);
        assert_eq!(name, name_of_text(Loader::Tsx, b"postMessage(1)"));
        assert_ne!(name, name_of_text(Loader::Js, b"postMessage(1)"));
        assert_ne!(name, name_of_text(Loader::Tsx, b"postMessage(2)"));
    }

    #[test]
    fn data_url_is_data_only_with_a_type_attribute() {
        let url = b"data:text/plain,a.json";
        let as_json = b"data:text/plain,a.json?json".to_vec();
        assert_eq!(places(url, b"json"), Some((as_json, false)));
    }

    #[test]
    fn type_that_is_not_a_data_format_is_left_to_the_run_time_loader() {
        for type_attribute in [&b"js"[..], b"ts", b"wasm", b"no loader"] {
            assert_eq!(places(b"/$bunfs/root/a.js", type_attribute), None);
        }
    }

    #[test]
    fn file_asked_for_as_a_file_is_keyed_by_that_type() {
        let as_file = |path: &[u8]| [path, b"?file"].concat();
        let (text, picture) = (b"/$bunfs/root/a.txt", b"/$bunfs/root/a.png");
        assert_eq!(places(text, b"file"), Some((as_file(text), false)));
        assert_eq!(places(picture, b"file"), Some((as_file(picture), true)));
        assert_eq!(places(b"./a.txt", b"file"), None);
    }

    #[test]
    fn code_that_a_type_attribute_asked_for_is_found_where_the_build_made_it() {
        let given = [
            encode_code_form(b"/a.mjs?ts", b"/a.mjs", b"", Loader::Ts),
            encode_code_form(b"/b.mjs", b"/b.mjs", b"", Loader::Js),
            encode_code_form(b"/c.mjs?type=ts", b"/c.mjs", b"", Loader::Ts),
            encode_code_form(b"/d.mjs?ts", b"/d.mjs?ts", b"?ts", Loader::Ts),
        ]
        .concat();
        let found = |path: &[u8], type_attribute: &[u8]| {
            let places = places_of_form(path, type_attribute, &given)?;
            assert!(!places.is_form_without_attributes);
            Some(places.path_of_form)
        };
        assert_eq!(found(b"/a.mjs", b"ts").as_deref(), Some(&b"/a.mjs?ts"[..]));
        assert_eq!(found(b"/a.mjs", b"tsx"), None);
        assert_eq!(found(b"/b.mjs", b"js").as_deref(), Some(&b"/b.mjs"[..]));
        assert_eq!(
            found(b"/c.mjs", b"ts").as_deref(),
            Some(&b"/c.mjs?type=ts"[..])
        );
        assert_eq!(found(b"/d.mjs", b"ts"), None);
        assert_eq!(
            found(b"/d.mjs?ts", b"ts").as_deref(),
            Some(&b"/d.mjs?ts"[..])
        );
    }

    #[test]
    fn form_beside_a_query_of_the_same_word_is_found() {
        let form = b"/$bunfs/root/a.mjs?type=type=json";
        let given = [
            &encode_loaders_given_to_build(&[(&b".x"[..], Loader::Text)])[..],
            &encode_prefixed_form(form, b"").unwrap(),
        ]
        .concat();
        let found = |path: &[u8], type_attribute: &[u8]| {
            places_of_form(path, type_attribute, &given)
                .unwrap()
                .path_of_form
        };
        assert_eq!(found(b"/$bunfs/root/a.mjs", b"json"), form);
        assert_eq!(
            found(b"/$bunfs/root/a.mjs", b"text"),
            b"/$bunfs/root/a.mjs?text"
        );
        assert_eq!(
            found(b"/$bunfs/root/b.mjs", b"json"),
            b"/$bunfs/root/b.mjs?json"
        );
        assert_eq!(encode_prefixed_form(b"/a.mjs?text", b""), None);
        assert_eq!(
            encode_prefixed_form(b"/a.mjs?type=text", b"?type=text"),
            None
        );
        assert_eq!(
            encode_prefixed_form(b"/a.mjs?q?type=text", b"?q").unwrap(),
            b"/a.mjs?q?text\0/a.mjs?q?type=text\0"
        );
    }

    #[test]
    fn module_under_a_query_answers_for_no_type() {
        let code = b"/$bunfs/root/a.js?x";
        assert_eq!(
            places(code, b"file"),
            Some((b"/$bunfs/root/a.js?x?file".to_vec(), false))
        );
    }

    #[test]
    fn module_without_attributes_is_what_the_loaders_given_to_the_build_made() {
        let table = [
            (&b".pic"[..], Loader::Text),
            (b".ts", Loader::Ts),
            (b".txt", Loader::File),
        ];
        let given = encode_loaders_given_to_build(&table);
        assert_eq!(given, b".pic\0text\0.txt\0file\0");
        let answers = |path: &[u8], type_attribute: &[u8]| {
            places_of_form(path, type_attribute, &given).map(|it| it.is_form_without_attributes)
        };
        assert_eq!(answers(b"/$bunfs/root/a.pic", b"file"), Some(false));
        assert_eq!(answers(b"/$bunfs/root/a.pic", b"text"), Some(true));
        assert_eq!(answers(b"/$bunfs/root/a.txt", b"file"), Some(true));
        assert_eq!(answers(b"/$bunfs/root/a.txt", b"text"), Some(false));
        assert_eq!(answers(b"/$bunfs/root/a.png", b"file"), Some(true));
        assert_eq!(encode_loaders_given_to_build(DEFAULT_LOADERS), b"");
    }

    #[test]
    fn database_is_keyed_by_its_type() {
        let as_database = b"/$bunfs/root/a.sqlite?sqlite".to_vec();
        assert_eq!(
            places(b"/$bunfs/root/a.sqlite", b"sqlite"),
            Some((as_database, true))
        );
    }
}
