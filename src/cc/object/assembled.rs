//! What the assembler has made.
use super::*;

pub(crate) struct OwnSection {
    pub(crate) name: Vec<u8>,
    pub(crate) contents: Contents,
    pub(crate) bytes: Vec<u8>,
    pub(crate) size: u64,
    pub(crate) align: u64,
    /// Empty if it is in none.
    pub(crate) group: Vec<u8>,
    pub(crate) relocations: Vec<Pending>,
}

pub(crate) struct OwnSymbol {
    pub(crate) name: Vec<u8>,
    pub(crate) binding: Binding,
    pub(crate) place: Place,
}

#[derive(Default)]
pub(crate) struct Assembled {
    pub(crate) sections: Vec<OwnSection>,
    pub(crate) symbols: Vec<OwnSymbol>,
    pub(crate) libraries: Vec<Vec<u8>>,
    /// A name, and what it stands for unless it is defined.
    pub(crate) alternates: Vec<[Vec<u8>; 2]>,
    /// The same, but that the host is not asked for the first one.
    pub(crate) versions: Vec<[Vec<u8>; 2]>,
    /// The index of a local symbol, and a symbol of the program that it defines as well.
    pub(crate) known_as: Vec<(usize, u32)>,
}

/// Of a statement, whose first section lies in a function.
pub(crate) struct Surroundings<'a> {
    pub(crate) at: u32,
    pub(crate) given: &'a dyn Fn(Place) -> Place,
}

/// By `%=`.
pub(crate) fn is_unique(name: &[u8]) -> bool {
    let mut parts = name.chunk_by(|a, b| a.is_ascii_digit() == b.is_ascii_digit());
    parts.any(|it| it.len() >= 8 && bun_highway::narrow::memmem(it, b"700").is_some())
}

impl OwnSymbol {
    pub(crate) fn may_be_named_elsewhere(&self) -> bool {
        !self.name.is_empty() && !is_unique(&self.name)
    }
}

impl Assembled {
    pub(crate) fn defines_for_others(&self) -> bool {
        let is_meant = |it: &OwnSymbol| match it.place {
            Place::Undefined => false,
            Place::In { .. } => it.may_be_named_elsewhere(),
            _ => it.binding != Binding::Local,
        };
        self.symbols.iter().any(is_meant) || self.has_other_names()
    }

    pub(crate) fn has_to_do_with_others(&self) -> bool {
        let is_open =
            |it: &OwnSymbol| it.binding == Binding::Weak || matches!(it.place, Place::Undefined);
        let adds_to = |it: &OwnSection| it.size != 0 && it.contents != Contents::Ignored;
        self.defines_for_others()
            || self.symbols.iter().any(is_open)
            || self.sections.iter().skip(1).any(adds_to)
    }

    fn has_other_names(&self) -> bool {
        !(self.alternates.is_empty() && self.versions.is_empty())
    }

    pub(crate) fn names_code(&self) -> bool {
        let is_code = |it: &OwnSymbol| matches!(it.place, Place::In { section: 0, .. });
        (self.known_as.iter()).any(|it| is_code(&self.symbols[it.0]))
            || (self.symbols.iter())
                .any(|it| it.binding != Binding::Local && matches!(it.place, Place::In { .. }))
    }
}

impl Link {
    /// With its alignment.
    pub(crate) fn code_of_statement(&mut self, index: u32) -> (&[u8], u32) {
        let it = &self.statements[index as usize];
        match &it.code {
            Ok(code) => (&code.sections[0].bytes, code.sections[0].align as u32),
            Err(message) => {
                if self.error.is_none() {
                    (self.error, self.origin_of_error) = (Some(message.clone()), it.origin);
                }
                (&[], 1)
            }
        }
    }

    pub(crate) fn complete_statement(&mut self, index: u32, within: Surroundings<'_>) {
        let all = core::mem::take(&mut self.statements);
        if let Ok(code) = &all[index as usize].code
            && (!code.symbols.is_empty() || code.sections.len() != 1 || code.has_other_names())
        {
            self.place_assembled(b"asm", code, Some(within));
        }
        self.statements = all;
    }

    pub(crate) fn place_assembled(
        &mut self,
        path: &[u8],
        it: &Assembled,
        within: Option<Surroundings<'_>>,
    ) {
        let mut object = Object::default();
        object.libraries.clone_from(&it.libraries);
        object.known_as = &it.known_as;
        it.versions.iter().for_each(|it| self.note_version(it));
        (object.alternates).extend(it.alternates.iter().map(|[name, to]| [&name[..], to]));
        for section in &it.sections {
            if section.name == b".drectve" {
                coff::read_directives(&section.bytes, &mut object);
            }
            object.sections.push(Section {
                name: section.name.clone(),
                contents: section.contents,
                bytes: &section.bytes,
                size: section.size,
                align: section.align,
                group: Some(&section.group[..]).filter(|it| !it.is_empty()),
                relocations: section.relocations.clone(),
            });
        }
        object.symbols.extend(it.symbols.iter().map(|it| {
            Symbol {
                name: &it.name,
                binding: it.binding,
                place: within
                    .as_ref()
                    .map_or(it.place, |within| (within.given)(it.place)),
            }
        }));
        self.objects.has_any = true;
        let result = self.place_object(&object, within.map(|it| it.at));
        self.note_libraries_of(object, path);
        if let Err(problem) = result {
            self.explain(path, problem);
        }
    }

    /// For a label that all assembly in a translation unit sees.
    pub(crate) fn symbol_of_unit(&mut self, name: &[u8], unit: u32) -> u32 {
        self.global(&[name, b"\n", &unit.to_le_bytes()].concat(), false)
    }

    pub(crate) fn local_or_global(&mut self, name: &[u8], unit: u32) -> u32 {
        let g = self.symbol_of_unit(name, unit);
        if !self.defines(g) && !self.objects.defaults.iter().any(|it| it[0] == g) {
            let to = self.global(name, false);
            self.objects.defaults.push([g, to]);
        }
        g
    }
}
