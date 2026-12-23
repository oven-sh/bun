//! The metafile of a build with `--aot`, in the format of `linker_context::metafile_builder`.
//!
//! Nothing is bundled, so there is one output, the executable. Its "bytes" are those of the compiled program in it, and the
//! "bytesInOutput" of an input are those of the machine code of its functions, and of what the bundles of pages have of it.

use std::io::Write;

use bun_aot::module_list::{ImportTarget, ModuleFormat, ModuleImport, ModuleInput, ModuleList};
use bun_ast::{ExportsKind, ImportKind, ImportRecord, ImportRecordFlags};
use bun_core::fmt::push_json_string;
use bun_sema::util::FxHashMap;

use crate::bundle_v2::write_metafile_output;
use crate::linker_context::metafile_builder::generate_markdown;
use crate::mal_prelude::*;
use crate::options::{Loader, OutputFile, OutputKind};
use crate::{Chunk, Index, LinkerContext};

pub struct MetafileOutput<'a> {
    pub file_name: &'a [u8],
    pub byte_count: u64,
}

/// Where `Bun.build` writes a metafile. An empty path: nowhere.
pub struct MetafileFiles<'a> {
    pub output_directory: &'a [u8],
    pub json_path: &'a [u8],
    pub markdown_path: &'a [u8],
}

pub fn write_metafile(modules: &ModuleList, output: &MetafileOutput<'_>) -> Vec<u8> {
    let mut json = b"{\n  \"inputs\": {".to_vec();
    for (index, input) in modules.inputs.iter().enumerate() {
        json.extend_from_slice(if index == 0 { b"\n    " } else { b",\n    " });
        write_input(&mut json, modules, input);
    }
    json.extend_from_slice(b"\n  },\n  \"outputs\": {\n    ");
    push_json_string(&mut json, &[b"./", output.file_name].concat());
    let _ = write!(json, ": {{\n      \"bytes\": {}", output.byte_count);

    json.extend_from_slice(b",\n      \"inputs\": {");
    for (index, input) in modules.inputs.iter().enumerate() {
        json.extend_from_slice(if index == 0 {
            b"\n        "
        } else {
            b",\n        "
        });
        push_json_string(&mut json, &input.path);
        let _ = write!(
            json,
            ": {{\n          \"bytesInOutput\": {}\n        }}",
            input.code_byte_count
        );
    }
    // `metafile_builder` lists the external imports that a printer wrote. No code is printed for this output.
    json.extend_from_slice(b"\n      },\n      \"imports\": [\n      ],\n      \"exports\": ");
    write_strings(&mut json, &modules.exports);
    json.extend_from_slice(b",\n      \"inlinedStrings\": ");
    write_strings(&mut json, &modules.inlined_strings);
    if let Some(entry_point) = modules.entry_point {
        json.extend_from_slice(b",\n      \"entryPoint\": ");
        push_json_string(&mut json, &modules.inputs[entry_point as usize].path);
    }
    json.extend_from_slice(b"\n    }\n  }\n}\n");
    json
}

/// Writes the files that the build asks for, and answers the markdown where it asks for that.
pub fn write_metafile_files(json: &[u8], files: &MetafileFiles<'_>) -> Option<Box<[u8]>> {
    let markdown = match files.markdown_path.is_empty() {
        true => None,
        false => match generate_markdown(json) {
            Ok(markdown) => Some(markdown),
            Err(error) => {
                bun_core::warn!("Failed to generate metafile markdown: {}", error);
                None
            }
        },
    };
    // An executable is the only artifact of its build, as without `--aot`.
    let mut artifacts = Vec::new();
    let directory = files.output_directory;
    if !files.json_path.is_empty() {
        let kind = OutputKind::MetafileJson;
        write_metafile_output(&mut artifacts, directory, files.json_path, json, kind);
    }
    if let Some(markdown) = &markdown {
        let kind = OutputKind::MetafileMarkdown;
        let path = files.markdown_path;
        write_metafile_output(&mut artifacts, directory, path, markdown, kind);
    }
    markdown
}

fn write_input(json: &mut Vec<u8>, modules: &ModuleList, input: &ModuleInput) {
    push_json_string(json, &input.path);
    let _ = write!(json, ": {{\n      \"bytes\": {}", input.byte_count);
    json.extend_from_slice(b",\n      \"imports\": [");
    for (index, import) in input.imports.iter().enumerate() {
        if index > 0 {
            json.push(b',');
        }
        write_import(json, modules, import);
    }
    json.extend_from_slice(b"\n      ]");
    if let Some(format) = input.format {
        json.extend_from_slice(b",\n      \"format\": \"");
        json.extend_from_slice(match format {
            ModuleFormat::Esm => b"esm",
            ModuleFormat::Cjs => b"cjs",
            ModuleFormat::Json => b"json",
            ModuleFormat::Css => b"css",
        });
        json.push(b'"');
    }
    json.extend_from_slice(b"\n    }");
}

fn write_import(json: &mut Vec<u8>, modules: &ModuleList, import: &ModuleImport) {
    let (path, loader) = match &import.target {
        ImportTarget::Input(input, loader) => {
            (&modules.inputs[*input as usize].path, Some(*loader))
        }
        ImportTarget::External(path) => (path, None),
    };
    json.extend_from_slice(b"\n        {\n          \"path\": ");
    push_json_string(json, path);
    json.extend_from_slice(b",\n          \"kind\": \"");
    json.extend_from_slice(import.kind.label());
    json.push(b'"');
    if !import.original.is_empty() && import.original != *path {
        json.extend_from_slice(b",\n          \"original\": ");
        push_json_string(json, &import.original);
    }
    if matches!(import.target, ImportTarget::External(_)) {
        json.extend_from_slice(b",\n          \"external\": true");
    }
    let _ = crate::linker_context::metafile_builder::write_with(json, &import.attributes, loader);
    json.extend_from_slice(b"\n        }");
}

/// The files in a bundle of pages. An `ImportTarget::Input` of theirs is a place in the list.
pub(super) fn list_inputs_of_pages(
    linker: &LinkerContext<'_, '_>,
    chunks: &[Chunk<'_>],
    output_files: &[OutputFile],
    entry_point: Index,
) -> Vec<ModuleInput> {
    let graph = linker.parse_graph();
    let sources = graph.input_files.items_source();
    let loaders = graph.input_files.items_loader();
    let import_records = linker.graph.ast.items_import_records();
    let exports_kinds = linker.graph.ast.items_exports_kind();

    let input_of = |file: u32| linker.css_source_index(file).map_or(file, Index::get);

    let mut files: Vec<(u32, u64)> = Vec::new();
    let mut places: FxHashMap<u32, u32> = FxHashMap::default();
    for (chunk, compile_results) in linker.printed_chunks(chunks) {
        let in_chunk = &chunk.files_with_parts_in_chunk;
        if in_chunk.keys().contains(&entry_point.get()) {
            continue;
        }
        let printed = (compile_results.iter())
            .filter(|result| {
                !matches!(result, crate::CompileResult::Html { .. })
                    && (in_chunk.contains(&result.source_index())
                        || linker.is_copied_css_stub(result.source_index()))
            })
            .map(|result| (result.source_index(), result.code().len()));
        for (file, byte_count) in in_chunk.keys().iter().map(|&file| (file, 0)).chain(printed) {
            let file = input_of(file);
            if file == Index::RUNTIME.get() || sources[file as usize].path.pretty.is_empty() {
                continue;
            }
            let place = *places.entry(file).or_insert_with(|| {
                files.push((file, 0));
                files.len() as u32 - 1
            });
            files[place as usize].1 += byte_count as u64;
        }
    }

    // With `--splitting`, an `import()` names the chunk of its file.
    let entry_points = chunks
        .iter()
        .filter(|chunk| chunk.entry_point.is_entry_point());
    let files_of_chunks: FxHashMap<&[u8], u32> = entry_points
        .map(|chunk| (chunk.unique_key, chunk.entry_point.source_index()))
        .collect();

    let describe_import = |record: &ImportRecord<'_>| {
        if record.kind == ImportKind::Internal {
            return None;
        }
        let file = match record.flags.contains(ImportRecordFlags::IMPORTS_CHUNK) {
            true => files_of_chunks.get(record.path.text).copied(),
            false => record
                .source_index
                .is_valid()
                .then(|| record.source_index.get()),
        };
        Some(ModuleImport {
            target: match file {
                Some(file) => {
                    ImportTarget::Input(*places.get(&input_of(file))?, loaders[file as usize])
                }
                None => ImportTarget::External(record.path.text.to_vec()),
            },
            kind: record.kind,
            original: record.original_path.to_vec(),
            attributes: crate::bundle_v2::api::JSBundler::with_of(record.attributes),
        })
    };
    let described = files.iter().map(|&(file, code_byte_count)| {
        let source = &sources[file as usize];
        // The bundler gives up the bytes of a file that it copies.
        let byte_count = match source.contents.len() {
            0 if !source.path.is_file() => {
                let name = Some(source.path.pretty);
                let mut copied = output_files.iter();
                let copied = copied.find(|it| it.plugin_module.as_deref() == name);
                copied.map_or(0, |it| it.size as u64)
            }
            0 => {
                let stat = bun_sys::stat(&bun_core::ZBox::from_bytes(source.path.text));
                stat.map_or(0, |stat| stat.st_size as u64)
            }
            byte_count => byte_count as u64,
        };
        let records = import_records[file as usize].as_slice().iter();
        ModuleInput {
            path: source.path.pretty.to_vec(),
            byte_count,
            format: match loaders[file as usize] {
                Loader::Js | Loader::Jsx | Loader::Ts | Loader::Tsx => {
                    match exports_kinds[file as usize] {
                        ExportsKind::Cjs | ExportsKind::EsmWithDynamicFallbackFromCjs => {
                            Some(ModuleFormat::Cjs)
                        }
                        ExportsKind::Esm | ExportsKind::EsmWithDynamicFallback => {
                            Some(ModuleFormat::Esm)
                        }
                        ExportsKind::None => None,
                    }
                }
                Loader::Json => Some(ModuleFormat::Json),
                Loader::Css | Loader::LocalCss | Loader::GlobalCss => Some(ModuleFormat::Css),
                _ => None,
            },
            imports: records.filter_map(describe_import).collect(),
            code_byte_count,
        }
    });
    described.collect()
}

/// `pages`: a list that `list_inputs_of_pages` has returned. A file of a page can be a file of the program too.
pub(super) fn add_inputs_of_pages(modules: &mut ModuleList, pages: Vec<ModuleInput>) {
    let inputs = &mut modules.inputs;
    let listed = inputs.iter().map(|input| input.path.clone());
    let mut places: FxHashMap<Vec<u8>, u32> = listed.zip(0..).collect();
    let places: Vec<u32> = pages
        .iter()
        .map(|page| {
            *places.entry(page.path.clone()).or_insert_with(|| {
                inputs.push(ModuleInput {
                    imports: Vec::new(),
                    code_byte_count: 0,
                    ..page.clone()
                });
                inputs.len() as u32 - 1
            })
        })
        .collect();
    for (page, &place) in pages.into_iter().zip(&places) {
        let input = &mut inputs[place as usize];
        input.code_byte_count += page.code_byte_count;
        for mut import in page.imports {
            if let ImportTarget::Input(target, _) = &mut import.target {
                *target = places[*target as usize];
            }
            if !input.imports.contains(&import) {
                input.imports.push(import);
            }
        }
    }
}

fn write_strings(json: &mut Vec<u8>, strings: &[Vec<u8>]) {
    json.push(b'[');
    for (index, string) in strings.iter().enumerate() {
        json.extend_from_slice(if index == 0 {
            b"\n        "
        } else {
            b",\n        "
        });
        push_json_string(json, string);
    }
    if !strings.is_empty() {
        json.extend_from_slice(b"\n      ");
    }
    json.push(b']');
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(path: &str, imports: Vec<ModuleImport>) -> ModuleInput {
        ModuleInput {
            path: path.as_bytes().to_vec(),
            byte_count: 10,
            format: Some(ModuleFormat::Esm),
            imports,
            code_byte_count: 64,
        }
    }

    #[test]
    fn program_without_imports() {
        let modules = ModuleList {
            inputs: vec![input("a.ts", Vec::new())],
            entry_point: Some(0),
            exports: Vec::new(),
            inlined_strings: Vec::new(),
        };
        let output = MetafileOutput {
            file_name: b"a",
            byte_count: 4096,
        };
        let expected = r#"{
  "inputs": {
    "a.ts": {
      "bytes": 10,
      "imports": [
      ],
      "format": "esm"
    }
  },
  "outputs": {
    "./a": {
      "bytes": 4096,
      "inputs": {
        "a.ts": {
          "bytesInOutput": 64
        }
      },
      "imports": [
      ],
      "exports": [],
      "inlinedStrings": [],
      "entryPoint": "a.ts"
    }
  }
}
"#;
        assert_eq!(
            bstr::BStr::new(&write_metafile(&modules, &output)),
            bstr::BStr::new(expected)
        );
    }

    fn import_of(place: u32, kind: ImportKind) -> ModuleImport {
        ModuleImport {
            target: ImportTarget::Input(place, Loader::Js),
            kind,
            original: Vec::new(),
            attributes: Vec::new(),
        }
    }

    #[test]
    fn files_of_pages() {
        let page_of_program = vec![import_of(1, ImportKind::HtmlManifest)];
        let mut modules = ModuleList {
            inputs: vec![
                input("main.ts", page_of_program.clone()),
                input("page.html", Vec::new()),
                input("shared.ts", vec![import_of(0, ImportKind::Stmt)]),
            ],
            ..ModuleList::default()
        };
        let pages = vec![
            input("shared.ts", vec![import_of(1, ImportKind::Stmt)]),
            input("deep.ts", Vec::new()),
            input(
                "page.html",
                vec![import_of(0, ImportKind::Stmt), import_of(3, ImportKind::At)],
            ),
            input("style.css", Vec::new()),
        ];
        add_inputs_of_pages(&mut modules, pages);
        let expected = [
            ("main.ts", 64, page_of_program),
            (
                "page.html",
                128,
                vec![import_of(2, ImportKind::Stmt), import_of(4, ImportKind::At)],
            ),
            (
                "shared.ts",
                128,
                vec![
                    import_of(0, ImportKind::Stmt),
                    import_of(3, ImportKind::Stmt),
                ],
            ),
            ("deep.ts", 64, Vec::new()),
            ("style.css", 64, Vec::new()),
        ];
        let expected = expected.map(|(path, code_byte_count, imports)| ModuleInput {
            code_byte_count,
            ..input(path, imports)
        });
        assert_eq!(modules.inputs, expected);
    }

    #[test]
    fn members_of_an_import() {
        let imports = vec![
            ModuleImport {
                target: ImportTarget::Input(1, Loader::Json),
                kind: ImportKind::Stmt,
                original: b"./\"b\".json".to_vec(),
                attributes: Vec::new(),
            },
            ModuleImport {
                target: ImportTarget::External(b"fs".to_vec()),
                kind: ImportKind::Require,
                original: b"fs".to_vec(),
                attributes: Vec::new(),
            },
        ];
        let modules = ModuleList {
            inputs: vec![input("a.ts", imports), input("\"b\".json", Vec::new())],
            entry_point: Some(0),
            exports: vec![b"first".to_vec(), b"second".to_vec()],
            inlined_strings: vec![b"one \"quoted\"".to_vec(), b"\xED\xA0\x80".to_vec()],
        };
        let output = MetafileOutput {
            file_name: b"a",
            byte_count: 4096,
        };
        let json = write_metafile(&modules, &output);
        let contains = |text: &str| bun_core::strings::contains(&json, text.as_bytes());
        assert!(contains(
            r#"        {
          "path": "\"b\".json",
          "kind": "import-statement",
          "original": "./\"b\".json",
          "with": { "type": "json" }
        },
        {
          "path": "fs",
          "kind": "require-call",
          "external": true
        }
      ]"#
        ));
        assert!(contains(
            "\"exports\": [\n        \"first\",\n        \"second\"\n      ],"
        ));
        assert!(contains(
            r#""inlinedStrings": [
        "one \"quoted\"",
        "\uD800"
      ],"#
        ));
        assert!(generate_markdown(&json).is_ok());
    }
}
