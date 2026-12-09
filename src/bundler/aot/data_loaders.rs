use std::borrow::Cow;

use bstr::BStr;
use bun_alloc::Arena;
use bun_aot::diagnostic_codes::Code;
use bun_aot::diagnostics::log_diagnostic;
use bun_aot::load::source_provider::{DataFailure, SourceFile, is_short_blank_text};
use bun_ast::{Expr, Loader, Loc, Log, Source};
use bun_core::strings;
use bun_sema::atom::Interner;
use bun_sema::hir_from_data::{DataModule, DataValue, DatabasePlace};

use super::assets::EmbeddedFiles;
use super::css_modules;
use super::data_values::{data_value_from_expr, report_not_data};
use super::services::{BuildContext, with_ast_scope};

const REPLACEMENT_CHARACTER: &[u8] = "\u{FFFD}".as_bytes();

#[derive(Copy, Clone)]
enum StructuredFormat {
    Json,
    Jsonc,
    Json5,
    Toml,
    Yaml,
    Xml,
}

pub(crate) fn parse_data<'s>(
    context: &BuildContext,
    embedded: &EmbeddedFiles,
    file: &SourceFile<'_>,
    arena: &'s Arena,
    atoms: &Interner<'s>,
    log: &mut Log,
) -> Result<DataModule<'s>, DataFailure> {
    let source = Source::init_path_string(file.path, file.contents);
    match file.loader {
        Loader::Json => parse_structured(StructuredFormat::Json, &source, arena, atoms, log),
        Loader::Jsonc => parse_structured(StructuredFormat::Jsonc, &source, arena, atoms, log),
        Loader::Json5 => parse_structured(StructuredFormat::Json5, &source, arena, atoms, log),
        Loader::Toml => parse_structured(StructuredFormat::Toml, &source, arena, atoms, log),
        Loader::Yaml => parse_structured(StructuredFormat::Yaml, &source, arena, atoms, log),
        Loader::Xml => parse_structured(StructuredFormat::Xml, &source, arena, atoms, log),
        Loader::Text => Ok(create_string_module(
            &decode_utf8_lossy(file.contents),
            arena,
            atoms,
        )),
        Loader::Md => match bun_md::root::render_to_html(file.contents) {
            Ok(html) => Ok(create_string_module(
                &decode_utf8_lossy(&html),
                arena,
                atoms,
            )),
            Err(_) => {
                log.add_error(
                    Some(&source),
                    Loc::EMPTY,
                    b"Failed to render markdown to HTML",
                );
                Err(DataFailure::InvalidText)
            }
        },
        Loader::Dataurl | Loader::Base64 | Loader::Bunsh => {
            Ok(create_string_module(b"", arena, atoms))
        }
        Loader::Css if css_modules::is_module_path(file.path) => Ok(DataModule::Value {
            default: css_modules::exported_names(context, file, arena, atoms, log)?,
            exports_keys: true,
        }),
        Loader::Css => Ok(DataModule::MarkedDefault(
            arena.alloc(DataValue::Object(&[])),
        )),
        Loader::File | Loader::Wasm => {
            let path = embedded.embed_file(context, file, log)?;
            let runs_in_place = context.module_prefix.is_empty();
            match runs_in_place {
                true => Ok(DataModule::FileInPlace(
                    arena.alloc(DataValue::String(atoms.intern(&path))),
                )),
                false => Ok(DataModule::EmbeddedFile {
                    path: atoms.intern(&path),
                }),
            }
        }
        Loader::Napi => {
            let path = atoms.intern(&embedded.embed_file(context, file, log)?);
            Ok(DataModule::NativeAddon { path })
        }
        Loader::SqliteEmbedded => Ok(DataModule::Database {
            path: atoms.intern(&embedded.embed_file(context, file, log)?),
            place: DatabasePlace::Executable,
        }),
        Loader::Sqlite => Ok(DataModule::Database {
            path: atoms.intern(file.path),
            place: match bun_paths::is_absolute(file.path) && bun_sys::exists(file.path) {
                true => DatabasePlace::Disk,
                false => DatabasePlace::WorkingDirectory,
            },
        }),
        Loader::Html => Ok(DataModule::Page),
        Loader::Jsx | Loader::Js | Loader::Ts | Loader::Tsx => {
            debug_assert!(false, "the host never asks for a script loader as data");
            log_diagnostic(log, Code::UnsupportedOption, &[b"a script loader as data"]);
            Err(DataFailure::Build)
        }
    }
}

fn decode_utf8_lossy(contents: &[u8]) -> Cow<'_, [u8]> {
    if strings::is_valid_utf8(contents) {
        return Cow::Borrowed(contents);
    }
    let mut decoded = Vec::with_capacity(contents.len() + REPLACEMENT_CHARACTER.len());
    for chunk in contents.utf8_chunks() {
        decoded.extend_from_slice(chunk.valid().as_bytes());
        // The bundler puts the character in the place of each byte, of a sequence that is cut off too.
        for _ in chunk.invalid() {
            decoded.extend_from_slice(REPLACEMENT_CHARACTER);
        }
    }
    Cow::Owned(decoded)
}

fn parse_structured<'s>(
    format: StructuredFormat,
    source: &Source,
    arena: &'s Arena,
    atoms: &Interner<'s>,
    log: &mut Log,
) -> Result<DataModule<'s>, DataFailure> {
    let is_blank = is_short_blank_text(source.contents());
    let default: &'s DataValue<'s> = if is_blank && !matches!(format, StructuredFormat::Json) {
        arena.alloc(DataValue::Object(&[]))
    } else {
        parse_structured_value(format, source, arena, atoms, log)?
    };
    Ok(DataModule::Value {
        default,
        exports_keys: true,
    })
}

fn parse_structured_value<'s>(
    format: StructuredFormat,
    source: &Source,
    arena: &'s Arena,
    atoms: &Interner<'s>,
    log: &mut Log,
) -> Result<&'s DataValue<'s>, DataFailure> {
    let errors_before = log.errors.get();
    with_ast_scope(|scratch| {
        let Some(root) = parse_tree(format, source, log, scratch) else {
            if log.errors.get() == errors_before {
                let path = BStr::new(source.path.text);
                log.add_error_fmt(
                    Some(source),
                    Loc::EMPTY,
                    format_args!("\"{path}\" could not be parsed"),
                );
            }
            return Err(DataFailure::InvalidText);
        };
        data_value_from_expr(&root, scratch, arena, atoms).map_err(|error| {
            report_not_data(log, source.path.text, "the value", error);
            DataFailure::Build
        })
    })
}

fn parse_tree<'a>(
    format: StructuredFormat,
    source: &'a Source,
    log: &mut Log,
    scratch: &'a Arena,
) -> Option<Expr> {
    match format {
        StructuredFormat::Json => {
            bun_parsers::json::parse_json_text_into_arena(source, log, scratch).ok()
        }
        StructuredFormat::Jsonc => {
            bun_parsers::json::parse_jsonc_into_arena(source, log, scratch).ok()
        }
        StructuredFormat::Json5 => {
            bun_parsers::json5::JSON5Parser::parse(source, log, scratch).ok()
        }
        StructuredFormat::Toml => bun_parsers::toml::TOML::parse(source, log, scratch, false).ok(),
        StructuredFormat::Yaml => bun_parsers::yaml::YAML::parse(
            source,
            log,
            scratch,
            bun_parsers::yaml::CyclicAliases::Reject,
        )
        .ok(),
        StructuredFormat::Xml => {
            bun_core::analytics::Features::xml_parse_inc();
            let options = bun_parsers::xml::Options {
                compact: true,
                encoding: bun_parsers::xml::InputEncoding::File,
            };
            let rows = bun_parsers::xml::XML::parse(source, log, scratch, options).ok()?;
            bun_parsers::json::materialize(&rows, source, log, scratch).ok()
        }
    }
}

fn create_string_module<'s>(text: &[u8], arena: &'s Arena, atoms: &Interner<'s>) -> DataModule<'s> {
    DataModule::Value {
        default: arena.alloc(DataValue::String(atoms.intern(text))),
        exports_keys: false,
    }
}

#[cfg(test)]
mod tests {
    use bun_sema::atom::Atom;
    use bun_sema::session::Session;

    use super::super::assets::{embedded_name, embedded_path};
    use super::super::services::with_test_context;
    use super::*;
    use crate::ContentHasher;

    const PATH: &[u8] = b"/project/data.bin";

    struct Outcome<'c, 's> {
        context: &'c BuildContext,
        atoms: &'c Interner<'s>,
        log: &'c Log,
        embedded: EmbeddedFiles,
        result: Result<DataModule<'s>, DataFailure>,
    }

    impl Outcome<'_, '_> {
        fn embedded_path_of(&self, contents: &[u8], loader: Loader) -> Vec<u8> {
            let file = SourceFile {
                path: PATH,
                contents,
                loader,
            };
            let name = embedded_name(self.context, &file, ContentHasher::run(contents));
            embedded_path(&self.context.module_prefix, &name)
        }
    }

    fn load<R>(
        loader: Loader,
        contents: &[u8],
        check: impl for<'c, 's> FnOnce(Outcome<'c, 's>) -> R,
    ) -> R {
        load_at(PATH, loader, contents, check)
    }

    fn load_at<R>(
        path: &[u8],
        loader: Loader,
        contents: &[u8],
        check: impl for<'c, 's> FnOnce(Outcome<'c, 's>) -> R,
    ) -> R {
        with_test_context(
            |_| {},
            |context| {
                let session = Session::new();
                let atoms = Interner::new_in(&session);
                let arena = Arena::new();
                let embedded = EmbeddedFiles::default();
                let mut log = Log::init();
                let file = SourceFile {
                    path,
                    contents,
                    loader,
                };
                let result = parse_data(context, &embedded, &file, &arena, &atoms, &mut log);
                check(Outcome {
                    context,
                    atoms: &atoms,
                    log: &log,
                    embedded,
                    result,
                })
            },
        )
    }

    fn assert_fails_with_error(loader: Loader, contents: &[u8]) {
        load(loader, contents, |outcome| {
            assert!(matches!(outcome.result, Err(DataFailure::InvalidText)));
            assert!(outcome.log.errors.get() >= 1);
        });
    }

    fn assert_string_module(loader: Loader, contents: &[u8], expected: &[u8]) {
        load(loader, contents, |outcome| {
            let text = DataValue::String(outcome.atoms.intern(expected));
            let module = DataModule::Value {
                default: &text,
                exports_keys: false,
            };
            assert_eq!(outcome.result.unwrap(), module);
        });
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn structured_formats_export_keys() {
        for (loader, contents) in [
            (Loader::Json, &b"{\"a\":1}"[..]),
            (Loader::Jsonc, &b"// comment\n{\"a\":1,}"[..]),
            (Loader::Json5, &b"{\"a\":1}"[..]),
            (Loader::Toml, &b"a = 1\n"[..]),
            (Loader::Yaml, &b"a: 1\n"[..]),
        ] {
            load(loader, contents, |outcome| {
                let properties = [(outcome.atoms.intern(b"a"), DataValue::Number(1.0))];
                let value = DataValue::Object(&properties);
                let module = DataModule::Value {
                    default: &value,
                    exports_keys: true,
                };
                assert_eq!(outcome.result.unwrap(), module);
            });
        }
        load(Loader::Xml, b"<a>1</a>", |outcome| {
            let text = DataValue::String(outcome.atoms.intern(b"1"));
            let properties = [(outcome.atoms.intern(b"a"), text)];
            let value = DataValue::Object(&properties);
            let module = DataModule::Value {
                default: &value,
                exports_keys: true,
            };
            assert_eq!(outcome.result.unwrap(), module);
        });
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn scalar_keys_are_property_keys() {
        for (loader, contents, names) in [
            (
                Loader::Yaml,
                &b"404: 0\ntrue: 1\n~: 2\n"[..],
                [&b"404"[..], b"true", b"null"],
            ),
            (
                Loader::Json5,
                &b"{ a: 0, true: 1, null: 2 }"[..],
                [&b"a"[..], b"true", b"null"],
            ),
        ] {
            load(loader, contents, |outcome| {
                let properties: Vec<(Atom, DataValue<'_>)> = names
                    .iter()
                    .enumerate()
                    .map(|(index, name)| {
                        (outcome.atoms.intern(name), DataValue::Number(index as f64))
                    })
                    .collect();
                let value = DataValue::Object(&properties);
                let module = DataModule::Value {
                    default: &value,
                    exports_keys: true,
                };
                assert_eq!(outcome.result.unwrap(), module);
            });
        }
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn structured_data_replaces_ill_formed_bytes() {
        for (loader, contents) in [
            (Loader::Json, &b"{\"a\":\"caf\xE9\"}"[..]),
            (Loader::Yaml, &b"a: caf\xE9\n"[..]),
        ] {
            load(loader, contents, |outcome| {
                let text = DataValue::String(outcome.atoms.intern("caf\u{FFFD}".as_bytes()));
                let properties = [(outcome.atoms.intern(b"a"), text)];
                let expected = DataValue::Object(&properties);
                let module = DataModule::Value {
                    default: &expected,
                    exports_keys: true,
                };
                assert_eq!(outcome.result.unwrap(), module);
            });
        }
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn css_is_empty_object_without_embedded_file() {
        load(Loader::Css, b".c { color: red }", |outcome| {
            let module = DataModule::MarkedDefault(&DataValue::Object(&[]));
            assert_eq!(outcome.result.unwrap(), module);
            assert!(outcome.embedded.into_output_files().is_empty());
        });
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn html_is_a_page() {
        load(
            Loader::Html,
            b"<script src=\"./client.ts\"></script>",
            |outcome| {
                assert_eq!(outcome.result.unwrap(), DataModule::Page);
                assert_eq!(outcome.log.errors.get(), 0);
                assert!(outcome.embedded.into_output_files().is_empty());
            },
        );
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn empty_and_short_blank_files_are_empty_objects() {
        for contents in [&b""[..], &b" \n\r"[..], &[b' '; 32][..]] {
            for loader in [
                Loader::Jsonc,
                Loader::Json5,
                Loader::Toml,
                Loader::Yaml,
                Loader::Xml,
            ] {
                load(loader, contents, |outcome| {
                    let module = DataModule::Value {
                        default: &DataValue::Object(&[]),
                        exports_keys: true,
                    };
                    assert_eq!(outcome.result.unwrap(), module);
                });
            }
        }
    }

    const NOT_JSON: &[&[u8]] = &[
        b"",
        b" \n\r",
        &[b' '; 32],
        b" \n\t",
        &[b' '; 33],
        b"{\"a\": 0x10}",
        b"[0123]",
        b"[1_000]",
        b"[.5]",
        b"[5.]",
        b"[- 1]",
        b"{'a': 1}",
        b"[\"\\x41\"]",
        b"[\"\\v\"]",
        b"[\\u0074rue]",
        "[\u{a0}1]".as_bytes(),
        b"[\x0b1]",
        "\u{feff}[1]".as_bytes(),
        b"[1] [2]",
        b"[1],",
        b"[1]\0",
    ];

    #[test]
    #[cfg_attr(miri, ignore)]
    fn json_is_the_text_that_json_parse_takes() {
        for contents in NOT_JSON {
            assert_fails_with_error(Loader::Json, contents);
        }
        load(Loader::Json, b" \t\r\n[0.5, -1e2]\r\n ", |outcome| {
            let items = [DataValue::Number(0.5), DataValue::Number(-100.0)];
            let module = DataModule::Value {
                default: &DataValue::Array(&items),
                exports_keys: true,
            };
            assert_eq!(outcome.result.unwrap(), module);
        });
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn jsonc_keeps_the_javascript_literals() {
        let contents =
            "{'a': 0x10, \"b\": .5, \"c\": 1_0, \"d\": \"\\x41\", \"e\": \\u0074rue,\u{a0}} x";
        load(Loader::Jsonc, contents.as_bytes(), |outcome| {
            let properties = [
                (outcome.atoms.intern(b"a"), DataValue::Number(16.0)),
                (outcome.atoms.intern(b"b"), DataValue::Number(0.5)),
                (outcome.atoms.intern(b"c"), DataValue::Number(10.0)),
                (
                    outcome.atoms.intern(b"d"),
                    DataValue::String(outcome.atoms.intern(b"A")),
                ),
                (outcome.atoms.intern(b"e"), DataValue::Boolean(true)),
            ];
            let module = DataModule::Value {
                default: &DataValue::Object(&properties),
                exports_keys: true,
            };
            assert_eq!(outcome.result.unwrap(), module);
        });
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn only_the_entries_of_a_json_module_refuse_javascript_literals() {
        use bun_parsers::json;
        let text = b"{'name': 'n', \"version\": \"1.0.0\", \"a\": 0x10, \"b\": .5, \"c\": \"\\x41\", \"d\": \\u0074rue}";
        with_ast_scope(|scratch| {
            let source = Source::init_path_string(b"/project/package.json", text);
            let errors = |parse: &dyn Fn(&Log) -> bool| {
                let log = Log::init();
                (parse(&log), log.errors.get())
            };

            assert_eq!(
                errors(&|log| json::parse_json_text(&source, log, scratch).is_ok()),
                (false, 1)
            );
            assert_eq!(
                errors(&|log| json::parse_json_text_into_arena(&source, log, scratch).is_ok()),
                (false, 1)
            );

            assert_eq!(
                errors(&|log| json::parse_utf8(&source, log, scratch).is_ok()),
                (true, 0)
            );
            assert_eq!(
                errors(&|log| json::ParsedJson::parse_json(&source, log).is_ok()),
                (true, 0)
            );
            assert_eq!(
                errors(&|log| json::ParsedJson::parse_npm_manifest(&source, log).is_ok()),
                (true, 0)
            );
            assert_eq!(
                errors(&|log| json::parse_ts_config(&source, log, scratch).is_ok()),
                (true, 0)
            );
            assert_eq!(
                errors(&|log| json::parse_package_json_utf8(&source, log, scratch).is_ok()),
                (true, 0)
            );
            assert_eq!(
                errors(&|log| json::parse_for_macro(text, log, scratch).is_ok()),
                (true, 0)
            );
            assert_eq!(
                errors(&|log| json::parse_env_json(&source, log, scratch).is_ok()),
                (true, 0)
            );
            assert_eq!(
                errors(&|log| json::ParsedJson::parse_jsonc(&source, log).is_ok()),
                (true, 0)
            );
            assert_eq!(
                errors(&|log| json::ParsedJson::parse_package_json(&source, log).is_ok()),
                (true, 0)
            );
            let log = Log::init();
            let mut checker = json::PackageJSONVersionChecker::init(&source, &log);
            assert!(checker.parse().is_ok() && !checker.has_errors());
            assert_eq!(
                (checker.found_name(), checker.found_version()),
                (&b"n"[..], &b"1.0.0"[..])
            );
        });
    }

    /// The number grammar of RFC 8259.
    fn is_json_number(t: &[u8]) -> bool {
        let digits = |mut i: usize| {
            while t.get(i).is_some_and(u8::is_ascii_digit) {
                i += 1;
            }
            i
        };
        let mut i = usize::from(t.first() == Some(&b'-'));
        i = match t.get(i) {
            Some(b'0') => i + 1,
            Some(b'1'..=b'9') => digits(i),
            _ => return false,
        };
        if t.get(i) == Some(&b'.') {
            let end = digits(i + 1);
            if end == i + 1 {
                return false;
            }
            i = end;
        }
        if matches!(t.get(i), Some(b'e' | b'E')) {
            let first = i + 1 + usize::from(matches!(t.get(i + 1), Some(b'+' | b'-')));
            let end = digits(first);
            if end == first {
                return false;
            }
            i = end;
        }
        i == t.len()
    }

    fn only_number(array: Option<Expr>) -> Option<u64> {
        let number = match array?.data {
            bun_ast::ExprData::EArray(array) => match array.slice() {
                [item] => item.data.as_e_number()?.value(),
                _ => return None,
            },
            bun_ast::ExprData::EArrayJSON(array) => match array.get().items() {
                [bun_ast::E::JsonValue::Number(number)] => number.value(),
                _ => return None,
            },
            _ => return None,
        };
        Some(number.to_bits())
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn a_json_module_reads_the_numbers_of_the_json_grammar() {
        use bun_parsers::json;
        const SYMBOLS: &[u8] = b"019.eE+-_x";
        let mut text = Vec::new();
        for len in 1..=5 {
            for mut n in 0..SYMBOLS.len().pow(len) {
                text.clear();
                text.push(b'[');
                for _ in 0..len {
                    text.push(SYMBOLS[n % SYMBOLS.len()]);
                    n /= SYMBOLS.len();
                }
                text.push(b']');
                let number = std::str::from_utf8(&text[1..text.len() - 1]).unwrap();
                let want = is_json_number(number.as_bytes())
                    .then(|| number.parse::<f64>().unwrap().to_bits());
                with_ast_scope(|scratch| {
                    let source = Source::init_path_string(b"/project/data.json", &text[..]);
                    let parsed = |parse: &dyn Fn(&Log) -> Option<Expr>| {
                        let log = Log::init();
                        only_number(parse(&log).filter(|_| log.errors.get() == 0))
                    };
                    let classic = parsed(&|log| json::parse_json_text(&source, log, scratch).ok());
                    let rows =
                        parsed(&|log| json::parse_json_text_into_arena(&source, log, scratch).ok());
                    assert_eq!((classic, rows), (want, want), "{number}");
                    if want.is_some() {
                        let lenient = parsed(&|log| json::parse_utf8(&source, log, scratch).ok());
                        let jsonc =
                            parsed(&|log| json::parse_ts_config(&source, log, scratch).ok());
                        assert_eq!((lenient, jsonc), (want, want), "{number}");
                    }
                });
            }
        }
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn text_replaces_ill_formed_sequences() {
        assert_string_module(Loader::Text, b"plain", b"plain");
        assert_string_module(Loader::Text, b"a\xFFb", "a\u{FFFD}b".as_bytes());
        let replaced = "a\u{FFFD}\u{FFFD}b\u{FFFD}\u{FFFD}\u{FFFD}".as_bytes();
        assert_eq!(&*decode_utf8_lossy(b"a\xE2\x82b\xF0\x9F\x98"), replaced);
        assert!(matches!(decode_utf8_lossy(b"valid"), Cow::Borrowed(_)));
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn markdown_is_rendered_html() {
        let html = bun_md::root::render_to_html(b"# a").unwrap();
        assert_string_module(Loader::Md, b"# a", &html);
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn unimplemented_loaders_are_empty_strings() {
        for loader in [Loader::Dataurl, Loader::Base64, Loader::Bunsh] {
            assert_string_module(loader, b"contents", b"");
        }
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn embedded_files_are_paths_under_prefix() {
        for loader in [Loader::File, Loader::Wasm] {
            load(loader, b"contents", |outcome| {
                let path = outcome.embedded_path_of(b"contents", loader);
                assert!(path.starts_with(&outcome.context.module_prefix));
                let module = DataModule::EmbeddedFile {
                    path: outcome.atoms.intern(&path),
                };
                assert_eq!(outcome.result.unwrap(), module);
                assert_eq!(outcome.embedded.into_output_files().len(), 1);
            });
        }
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn napi_loads_embedded_file() {
        load(Loader::Napi, b"addon", |outcome| {
            let path = outcome.embedded_path_of(b"addon", Loader::Napi);
            let module = DataModule::NativeAddon {
                path: outcome.atoms.intern(&path),
            };
            assert_eq!(outcome.result.unwrap(), module);
        });
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn embedded_sqlite_opens_embedded_file() {
        load(Loader::SqliteEmbedded, b"database", |outcome| {
            let path = outcome.embedded_path_of(b"database", Loader::SqliteEmbedded);
            let module = DataModule::Database {
                path: outcome.atoms.intern(&path),
                place: DatabasePlace::Executable,
            };
            assert_eq!(outcome.result.unwrap(), module);
        });
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn sqlite_opens_original_path() {
        let file_that_exists = std::env::current_exe().unwrap();
        let path = file_that_exists.to_str().unwrap().as_bytes();
        load_at(path, Loader::Sqlite, b"database", |outcome| {
            let module = DataModule::Database {
                path: outcome.atoms.intern(path),
                place: DatabasePlace::Disk,
            };
            assert_eq!(outcome.result.unwrap(), module);
        });
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn sqlite_absent_at_the_build_is_looked_up_at_the_run() {
        load(Loader::Sqlite, b"", |outcome| {
            let module = DataModule::Database {
                path: outcome.atoms.intern(PATH),
                place: DatabasePlace::WorkingDirectory,
            };
            assert_eq!(outcome.result.unwrap(), module);
        });
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn broken_documents_fail_with_error() {
        assert_fails_with_error(Loader::Json, b"{");
        assert_fails_with_error(Loader::Toml, b"a = ");
        assert_fails_with_error(Loader::Yaml, b"a: [");
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn toml_time_below_a_list_is_carried() {
        load(Loader::Toml, b"list = [{ at = 07:32:00 }]\n", |outcome| {
            let time = DataValue::Temporal {
                class: outcome.atoms.intern(b"PlainTime"),
                text: outcome.atoms.intern(b"07:32:00"),
            };
            let inner = [(outcome.atoms.intern(b"at"), time)];
            let list = [DataValue::Object(&inner)];
            let properties = [(outcome.atoms.intern(b"list"), DataValue::Array(&list))];
            let module = DataModule::Value {
                default: &DataValue::Object(&properties),
                exports_keys: true,
            };
            assert_eq!(outcome.result.unwrap(), module);
        });
    }

    #[test]
    #[cfg_attr(miri, ignore)]
    fn yaml_alias_cycle_is_syntax_error() {
        assert_fails_with_error(Loader::Yaml, b"a: &x\n  b: *x\n");
    }
}
