//! `Bun.mdx` — compile MDX source to a JSX module via `bun_md::mdx`.

use crate::api::markdown_object::{apply_autolinks, parser_err_to_js, reject_oversized_buffer};
use crate::generated_bindgen::mdx_object::CompileOptions;
use bun_jsc::JsResult;
use bun_jsc::bindgen::{JsBytes, JsScope};
use bun_md::mdx;

/// `Bun.mdx.compile(source, options?)` — returns the compiled JSX module as a string.
pub(crate) fn compile<'a>(
    cx: &mut JsScope<'a>,
    input: JsBytes<'a>,
    options: Option<&CompileOptions<'a>>,
) -> JsResult<Vec<u8>> {
    let mut mdx_options = mdx::MdxOptions::default();
    if let Some(given) = options {
        let md_options = &mut mdx_options.md_options;
        if let Some(autolinks) = &given.autolinks {
            apply_autolinks(md_options, autolinks);
        }
        macro_rules! flags {
            ($($flag:ident),*) => {$(
                if let Some(value) = given.$flag {
                    md_options.$flag = value;
                }
            )*};
        }
        if given.strikethrough == Some(false) {
            md_options.strikethrough = bun_md::root::Strikethrough::Off;
        }
        flags!(
            tables,
            tasklists,
            hard_soft_breaks,
            wiki_links,
            underline,
            latex_math,
            collapse_whitespace,
            permissive_atx_headers,
            no_indented_code_blocks,
            no_html_blocks,
            no_html_spans
        );
        if let Some(source) = given.jsx_import_source {
            mdx_options.jsx_import_source = source;
        }
    }

    reject_oversized_buffer(cx.global(), input.to_js())?;
    let input = input.get_or_copy_if_buffer(&cx.heap)?;
    let input_len = input.len();
    let compiled = mdx::compile(&input, &mdx_options);
    let global = cx.global();
    compiled.map_err(|err| match err {
        mdx::MdxError::OutOfMemory => global.throw_out_of_memory(),
        mdx::MdxError::Parser(err) => parser_err_to_js(global, err, input_len),
        mdx::MdxError::UnresolvedPlaceholder => global.throw(format_args!(
            "MDX compile error: {}",
            mdx::MdxError::UnresolvedPlaceholder
        )),
        err @ (mdx::MdxError::YamlParse
        | mdx::MdxError::JavaScript(_)
        | mdx::MdxError::IncompleteJavaScript
        | mdx::MdxError::DuplicateLayout) => global.throw_value(
            global.create_syntax_error_instance(format_args!("MDX compile error: {err}")),
        ),
    })
}
