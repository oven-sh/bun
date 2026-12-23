//! The loaders that do not look into a file: `base64`, `dataurl`, `binary`, `empty` and `copy`.

use std::borrow::Cow;

use bun_ast::{E, Expr, Loader, Loc, Log, Source};
use bun_http_types::MimeType;
use bun_resolver::data_url::DataURL;
use bun_resolver::fs::{ByteOrderMark, PathName};

use crate::BundledAst;
use crate::options::{BundleOptions, Format};

const FROM_BASE64: &str = "Uint8Array.fromBase64";

pub(crate) fn byte_order_mark(loader: Loader) -> ByteOrderMark {
    if loader.reads_raw_bytes() {
        ByteOrderMark::Kept
    } else {
        ByteOrderMark::Converted
    }
}

pub(crate) fn guess_mime_type(path: &[u8], contents: &[u8]) -> Cow<'static, [u8]> {
    let mime_type =
        MimeType::by_extension_no_default(PathName::init(path).ext_without_leading_dot())
            .or_else(|| MimeType::sniff(contents))
            .unwrap_or_else(|| {
                // https://mimesniff.spec.whatwg.org/#binary-data-byte
                let is_binary =
                    |byte: &u8| matches!(byte, 0..=0x08 | 0x0B | 0x0E..=0x1A | 0x1C..=0x1F);
                if contents.iter().take(512).any(is_binary) {
                    MimeType::OTHER
                } else {
                    MimeType::TEXT
                }
            })
            .value;
    // The default of a data URL is US-ASCII.
    if mime_type.starts_with(b"text/") && !bun_core::strings::contains_char(&mime_type, b';') {
        return [&*mime_type, b";charset=utf-8"].concat().into();
    }
    mime_type
}

pub(crate) fn encode(loader: Loader, path: &[u8], contents: &[u8]) -> Vec<u8> {
    if loader == Loader::Dataurl {
        DataURL::encode_string_as_shortest_data_url(&guess_mime_type(path, contents), contents)
    } else {
        bun_base64::encode_alloc(contents)
    }
}

/// What a data URL keeps of the ignored suffix: a query would become a part of the data.
pub(crate) fn fragment<'a>(source: &Source<'a>) -> &'a [u8] {
    let suffix = source.path.ignored_suffix();
    (bun_core::strings::index_of_char_usize(suffix, b'#').and_then(|at| suffix.get(at..)))
        .unwrap_or_default()
}

pub(crate) fn get_ast(
    log: &Log,
    options: &BundleOptions,
    define: &'static bun_js_parser::Define,
    parser_options: bun_js_parser::ParserOptions<'static, '_>,
    bump: &'static bun_alloc::AstArena<'static>,
    source: &'static Source<'static>,
    loader: Loader,
) -> crate::Result<BundledAst<'static>> {
    let (path, contents) = (source.path.text, source.contents());
    let is_dev_server = options.output_format == Format::InternalBakeDev;
    let concat = |parts: &[&[u8]]| -> &'static [u8] { bump.alloc_slice_copy(&parts.concat()) };
    let string = |text| Expr::allocate(bump, E::String::init(text), Loc { start: 0 });

    let (value, url_for_css): (Expr, &[u8]) = match loader {
        Loader::Empty => (
            Expr::allocate(bump, E::Object::default(), Loc::EMPTY),
            b"data:,",
        ),
        Loader::Copy if is_dev_server => {
            let text = b"The development server does not support the \"copy\" loader";
            log.add_error(Some(source), Loc::EMPTY, text);
            return Err(crate::Error::ParserError);
        }
        Loader::Copy => (Expr::init(E::Undefined {}, Loc::EMPTY), b""),
        Loader::Dataurl => {
            let url = encode(loader, path, contents);
            let text = concat(&[&url, fragment(source)]);
            // The CSS printer adds the fragment itself.
            (string(text), &text[..url.len()])
        }
        _ => {
            let mime_type = match loader {
                Loader::Binary => MimeType::OTHER.value,
                _ => guess_mime_type(path, contents),
            };
            let base64 = encode(loader, path, contents);
            let url = concat(&[b"data:", &mime_type, b";base64,", &base64]);
            (string(&url[url.len() - base64.len()..]), url)
        }
    };

    // Elsewhere the method can be missing, and `generate_code_for_lazy_export` calls `__toBinary`.
    let helper_call = match loader {
        Loader::Binary if options.target.is_bun() || is_dev_server => FROM_BASE64.as_bytes(),
        _ => b"",
    };
    let ast = bun_js_parser::new_lazy_export_ast(
        bump,
        define,
        parser_options,
        log,
        value,
        source,
        helper_call,
    );
    let mut ast = BundledAst::init(ast.ok_or(crate::Error::ParserError)?);
    ast.url_for_css = url_for_css;
    if loader == Loader::Copy && options.compile_mode.is_standalone_html() {
        ast.add_url_for_css(bump, source, None, None, true);
    }
    Ok(ast)
}

/// The output of `--no-bundle`.
pub(crate) fn transform(
    loader: Loader,
    target: bun_ast::Target,
    path: &[u8],
    contents: &[u8],
) -> Vec<u8> {
    let encoded = match loader {
        Loader::Empty => return Vec::new(),
        _ => encode(loader, path, contents),
    };
    let quoted = bun_core::fmt::format_json_string_utf8(&encoded, Default::default());
    match loader {
        Loader::Binary if target.is_bun() => format!("export default {FROM_BASE64}({quoted});\n"),
        Loader::Binary => format!(
            "export default ((base64) => {{
  if ({FROM_BASE64}) return {FROM_BASE64}(base64);
  var text = atob(base64), bytes = new Uint8Array(text.length);
  for (var i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}})({quoted});
"
        ),
        _ => format!("export default {quoted};\n"),
    }
    .into_bytes()
}
