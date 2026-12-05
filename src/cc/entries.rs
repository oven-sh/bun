//! The host functions through which an engine without a JIT calls what is exported.
use crate::ir::Ir;
use crate::pp::OWN_HEADERS;
use crate::program::{Res, Signature, Source, ValueType};
use crate::target::Arch;
use crate::unit::Tu;
use core::fmt::Write;

/// Where JavaScriptCore keeps what they read.
#[derive(Copy, Clone)]
pub struct Engine {
    pub slot_of_callee: u32,
    pub slot_of_count: u32,
    pub slot_of_arguments: u32,
    pub offset_of_type: u32,
    pub offset_of_vector: u32,
    pub offset_of_target: u32,
    pub types_of_views: [u8; 2],
    pub most_parameters: usize,
}

/// Of text. It is inlined there.
const MOST_BYTES_WITH_OWN_ENTRY: u32 = 100;

/// The type, and the macros for an argument and for a result.
fn spelling(value: ValueType) -> Option<[&'static str; 3]> {
    Some(match value {
        ValueType::Void => ["void", "", "NOTHING"],
        ValueType::Bool => ["unsigned char", "TRUTH", "BOOLEAN"],
        ValueType::I8 => ["signed char", "INTEGER", "SMALL"],
        ValueType::U8 => ["unsigned char", "INTEGER", "SMALL"],
        ValueType::I16 => ["short", "INTEGER", "SMALL"],
        ValueType::U16 => ["unsigned short", "INTEGER", "SMALL"],
        ValueType::I32 => ["int", "INTEGER", "SMALL"],
        ValueType::U32 => ["unsigned", "INTEGER", "UNSIGNED"],
        ValueType::I64 => ["long long", "INTEGER", "SIGNED"],
        ValueType::U64 => ["word", "INTEGER", "UNSIGNED"],
        ValueType::F32 => ["float", "REAL", "NUMBER"],
        ValueType::F64 => ["double", "REAL", "NUMBER"],
        ValueType::Pointer => ["void *", "ADDRESS", "POINTER"],
        ValueType::String => ["const char *", "TEXT", "STRING"],
        ValueType::NapiEnv
        | ValueType::NapiValue
        | ValueType::NapiCallbackInfo
        | ValueType::Other => return None,
    })
}

/// Without a `target` the function object has it.
fn write_entry(text: &mut String, entry: &str, target: Option<&str>, of: &Signature) -> Option<()> {
    let [result, _, give] = spelling(of.result)?;
    let parameters = of.parameters.iter().map(|&it| spelling(it));
    let parameters = parameters.collect::<Option<Vec<_>>>()?;
    let (mut types, mut takes, mut arguments) = (String::new(), String::new(), String::new());
    for (i, [ty, take, _]) in parameters.iter().enumerate() {
        let comma = if i == 0 { "" } else { "," };
        let _ = write!(types, "{comma}{ty}");
        let _ = write!(takes, "{take}({i})");
        let _ = write!(arguments, "{comma}({ty})a{i}");
    }
    let count = parameters.len();
    if count == 0 {
        types.push_str("void");
    }
    let _ = match target {
        Some(target) => writeln!(
            text,
            "{result} {target}({types}); BEGIN({entry},{count}) {takes} {give}({target}({arguments})) END"
        ),
        None => writeln!(
            text,
            "BEGIN({entry},{count}) {takes} {give}((({result}(*)({types}))TARGET)({arguments})) END"
        ),
    };
    Some(())
}

impl Tu {
    /// Their symbols, by export. Zero stands for none.
    pub(crate) fn define_entries(self: &mut Box<Tu>, engine: Engine) -> Res<Vec<u32>> {
        let target = self.g.options.target;
        let is_bridged = target.arch == Arch::X64 && target.follows_microsoft();
        let mut text = String::new();
        for (name, value) in [
            ("SLOT_OF_CALLEE", engine.slot_of_callee),
            ("SLOT_OF_COUNT", engine.slot_of_count),
            ("SLOT_OF_ARGUMENTS", engine.slot_of_arguments),
            ("OFFSET_OF_TYPE", engine.offset_of_type),
            ("OFFSET_OF_VECTOR", engine.offset_of_vector),
            ("OFFSET_OF_TARGET", engine.offset_of_target),
            ("FIRST_VIEW", engine.types_of_views[0].into()),
            ("LAST_VIEW", engine.types_of_views[1].into()),
        ] {
            let _ = writeln!(text, "#define {name} {value}");
        }
        text.push_str(include_str!("entries.h"));

        let exported = self.g.exported.n();
        let (mut entries, mut names) = (vec![0; exported as usize], Vec::new());
        let mut shared: Vec<(Signature, u32)> = Vec::new();
        for i in 0..exported {
            let [f, tu, ty] = self.g.exported[i];
            let signature = self.unit(tu).signature_for_export(ty);
            if signature.is_variadic || signature.parameters.len() > engine.most_parameters {
                continue;
            }
            let body = self.g.link.syms[f].body;
            let is_small = body != 0 && self.g.bodies[body].bytes <= MOST_BYTES_WITH_OWN_ENTRY;
            if !is_small && let Some(known) = shared.iter().find(|it| it.0 == signature) {
                entries[i as usize] = known.1;
                continue;
            }
            let entry = format!("__bun_cc_entry{i}");
            let inner = format!("{entry}{}", if is_bridged { "_" } else { "" });
            let callee = is_small.then(|| format!("target{i}"));
            if write_entry(&mut text, &inner, callee.as_deref(), &signature).is_none() {
                continue;
            }
            if is_bridged {
                let _ = writeln!(text, "FROM_SYSTEM_V({entry},{inner})");
            }
            entries[i as usize] = self.g.link.global(entry.as_bytes(), true);
            match callee {
                Some(callee) => names.push((callee, f)),
                None => shared.push((signature, entries[i as usize])),
            }
        }

        let (path, contents) = (&[OWN_HEADERS, b"entries.c"].concat(), Some(text.as_bytes()));
        let Some(file) = self.g.open_source(Source { path, contents }) else {
            return self.err("there are too many functions");
        };
        let (g, ir): (_, Ir) = (core::mem::take(&mut self.g), core::mem::take(&mut self.ir));
        let before = core::mem::replace(self, Tu::new(g, ir, text.len() as u32));
        let index = before.index as usize;
        self.g.tus[index] = Some(before);
        for (callee, f) in names {
            let name = self.g.link.name(f).to_vec();
            let pair = [self.intern_str(callee.as_bytes()), self.intern_str(&name)];
            self.external_names.push(pair);
        }
        self.start_without_prelude(file);
        self.translation_unit()?;
        self.g.exported.truncate(exported);
        Ok(entries)
    }
}
