use std::borrow::Cow;

use bun_options_types::aot_options::AotOptions;
use bun_sema::atom::Interner;
use bun_sema::bind::{BindOptions, RuntimeBindOptions, bind};
use bun_sema::hir::FnId;
use bun_sema::program::FileId;
use bun_sema::session::Session;
use bun_sema_parser::{CompileParseOptions, parse_for_compile};
use bun_trim::{UsedFeatures, UsedLocales};

use super::{Links, ModuleOrigin, ModuleSource, Outline, ReportInput, SourceTexts};
use crate::engine::testing::ResultRecords;
use crate::engine::{
    FunctionNameRecord, LayoutNameRecord, Position, SourceLocation, TextRange, Witness,
};
use crate::ir::ids::{ABSENT_WORD, FunctionId, ModuleId};
use crate::ir::parallel::run_serially;
use crate::statistics::Statistics;

pub(super) const PROGRAM: u32 = 0;
pub(super) const DEPENDENCY: u32 = 1;
pub(super) const RUNTIME: u32 = 2;
pub(super) const NO_LOCATION: SourceLocation = SourceLocation {
    module: ABSENT_WORD,
    position: 0,
};

const PROGRAM_PATH: &[u8] = b"src/a.ts";
const PROGRAM_TEXT: &[u8] = b"let first = 1;\nlet second = first.size;\nexport {};\n";
pub(super) const LINE_1_COLUMN_5: u32 = 4;
pub(super) const LINE_2_COLUMN_14: u32 = 28;
const DEPENDENCY_PATH: &[u8] = b"node_modules/b/b.js";
const DEPENDENCY_TEXT: &[u8] = b"module.exports = {};\n";
const RUNTIME_PATH: &[u8] = b"node:fs";

pub(super) const BODY_OF_PROGRAM: u32 = 2;
const FUNCTIONS: [(u32, u32, &[u8]); 3] = [
    (0, PROGRAM, b"double"),
    (1, RUNTIME, b"readFile"),
    (BODY_OF_PROGRAM, PROGRAM, b""),
];
pub(super) const LAYOUT_WITHOUT_NAME: u32 = 2;
const LAYOUTS: [(u32, &[u8]); 3] = [(0, b"Item"), (1, b"Order"), (LAYOUT_WITHOUT_NAME, b"")];

pub(super) fn location(module: u32, position: u32) -> SourceLocation {
    SourceLocation { module, position }
}

pub(super) fn at(module: u32, offset: u32) -> Option<Position> {
    Some(Position {
        module: ModuleId::from_word(module),
        offset,
    })
}

pub(super) fn witness(function: u32, location: SourceLocation) -> Witness {
    Witness {
        function,
        value: ABSENT_WORD,
        location,
    }
}

fn source(path: &[u8], text: &[u8], origin: ModuleOrigin) -> Option<ModuleSource> {
    Some(ModuleSource::new(path, text).with_origin(origin))
}

fn texts() -> SourceTexts {
    let mut texts = SourceTexts::new(vec![
        source(PROGRAM_PATH, PROGRAM_TEXT, ModuleOrigin::Program),
        source(DEPENDENCY_PATH, DEPENDENCY_TEXT, ModuleOrigin::Dependency)
            .map(|source| source.with_package_name(Some(Box::from(*b"b")))),
        source(RUNTIME_PATH, b"", ModuleOrigin::Runtime),
    ]);
    texts.set_module_bodies(vec![FunctionId::from_word(BODY_OF_PROGRAM)]);
    let module = |module| Some(ModuleId::from_word(module));
    let classes = [
        (&b"Item"[..], module(PROGRAM)),
        (b"Order", module(RUNTIME)),
        (b"Order", module(DEPENDENCY)),
        (b"Response", module(RUNTIME)),
        (b"Window", None),
        (b"", module(RUNTIME)),
    ];
    for (name, module) in classes {
        texts.add_layout(name, module, [&b"size"[..]].into_iter());
    }
    let outlines = unlinked_outlines_of(&[PROGRAM_TEXT, DEPENDENCY_TEXT], &[]);
    texts.set_outlines(outlines, &run_serially);
    texts
}

/// The name of each class, interface and type alias that a text declares, where it is, and whether it's a class.
pub(super) fn declared_types(text: &[u8]) -> Vec<(&[u8], u32, bool)> {
    let mut words = words_of(text).peekable();
    let mut declared = Vec::new();
    while let Some((_, keyword)) = words.next() {
        let is_class = keyword == b"class";
        if (is_class || matches!(keyword, b"interface" | b"type"))
            && let Some(&(at, name)) = words.peek()
        {
            declared.push((name, at, is_class));
        }
    }
    declared
}

/// The check of a file leaves the type that a name stands for. Here each word that is the name of a type stands for it.
/// The places come with the index of the type in `declared`.
pub(super) fn types_named_in<'a>(
    text: &'a [u8],
    declared: &'a [(&'a [u8], u32, bool)],
) -> impl Iterator<Item = (u32, usize)> + 'a {
    words_of(text).filter_map(|(at, word)| Some((at, declared.iter().position(|it| it.0 == word)?)))
}

fn words_of(text: &[u8]) -> impl Iterator<Item = (u32, &[u8])> {
    let is_in_word =
        |byte: &u8| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$' | 0x80..);
    let mut rest = 0;
    core::iter::from_fn(move || {
        let start = rest + text[rest..].iter().position(is_in_word)?;
        let len = text[start..].iter().take_while(|it| is_in_word(it)).count();
        rest = start + len;
        Some((start as u32, &text[start..rest]))
    })
}

/// A place has a `$` at the start of its name, or a `^` in front of it, which isn't part of the text.
pub(super) fn text_and_places(marked: &str) -> (String, Vec<u32>) {
    let (mut text, mut places) = (String::new(), Vec::new());
    for character in marked.chars() {
        if matches!(character, '$' | '^') {
            places.push(text.len() as u32);
        }
        if character != '^' {
            text.push(character);
        }
    }
    (text, places)
}

pub(super) fn outline_of(text: impl AsRef<[u8]>, inner_modules: &[FnId]) -> Outline {
    let mut outlines = unlinked_outlines_of(&[text.as_ref()], inner_modules);
    Outline::link(&mut outlines, &run_serially);
    outlines.remove(0).expect("an outline")
}

/// The first text is the program's, and the others are in packages.
pub(super) fn unlinked_outlines_of(
    texts: &[&[u8]],
    inner_modules: &[FnId],
) -> Vec<Option<Outline>> {
    let session = Session::new();
    let atoms = Interner::new_in(&session);
    let options = CompileParseOptions {
        path: b"/p/a.ts",
        script_kind: None,
        experimental_decorators: false,
        every_file_is_a_module: true,
        reads_jsdoc: false,
        ignores_pure_comments: false,
        accepts_legacy_octal: false,
    };
    let outline_of = |(file, &text): (u32, &&[u8])| {
        let mut hir = parse_for_compile(session.arena(), &options, text, &atoms);
        hir.text = Cow::Owned(text.into());
        let runtime = RuntimeBindOptions {
            jsx_factory_root: None,
            jsx_fragment_root: None,
            jsx_paths: [None; 2],
            emits_decorator_metadata: false,
            hoists_top_level_variables: false,
            object_prototype_takes_names: false,
        };
        let options = BindOptions {
            runtime: Some(runtime),
            ..BindOptions::default()
        };
        let bound = bind(&hir, options, &atoms, session.arena());
        let links = Links {
            file: FileId(file),
            is_in_program: file == 0,
            inner_modules,
            export_behind_import: &|_| None,
            export_behind_member: &|_| None,
            exports_read_from_object: &[],
        };
        Some(Outline::of(&hir, &bound, &links))
    };
    (0..).zip(texts).map(outline_of).collect()
}

fn append_name(text: &mut Vec<u8>, name: &[u8]) -> TextRange {
    let offset = text.len() as u32;
    text.extend_from_slice(name);
    let length = name.len() as u32;
    TextRange { offset, length }
}

pub(super) struct ReportFixture<'a> {
    pub records: ResultRecords<'a>,
    pub statistics: Statistics,
    pub options: AotOptions,
    pub used_features: UsedFeatures,
}

impl<'a> ReportFixture<'a> {
    pub(super) fn new(records: ResultRecords<'a>) -> ReportFixture<'a> {
        ReportFixture {
            records,
            statistics: Statistics::default(),
            // The thread pool has no threads in a unit test.
            options: AotOptions {
                thread_count: std::num::NonZero::new(1),
                ..AotOptions::default()
            },
            used_features: UsedFeatures {
                features: Vec::new(),
                causes: Vec::new(),
                locales: UsedLocales::Listed(Vec::new()),
                starts_workers_from_unseen_code: false,
                names_bun_build: false,
                can_reach_test_runner: false,
            },
        }
    }

    pub(super) fn with_input<R>(&self, then: impl FnOnce(&ReportInput<'_>) -> R) -> R {
        let texts = texts();
        let mut text = self.records.text.to_vec();
        let function_names = FUNCTIONS.map(|(function, module, name)| FunctionNameRecord {
            function,
            module,
            name: append_name(&mut text, name),
        });
        let layout_names = LAYOUTS.map(|(layout, name)| LayoutNameRecord {
            layout,
            name: append_name(&mut text, name),
        });
        let mut records = self.records;
        records.text = &text;
        if records.function_names.is_empty() {
            records.function_names = &function_names;
        }
        if records.layout_names.is_empty() {
            records.layout_names = &layout_names;
        }
        records.with_result(|engine| {
            then(&ReportInput {
                engine,
                texts: &texts,
                statistics: &self.statistics,
                options: &self.options,
                used_features: &self.used_features,
                decision: None,
            })
        })
    }
}
