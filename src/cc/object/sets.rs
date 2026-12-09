//! What is put into sections of the same name lies side by side, and has names for where it begins and ends.
use super::{Assembled, Contents};
use crate::decl::Section;
use crate::link::{
    AREAS, ASIDE, BSS, DATA, G_DEFINED, G_FUNC, G_IMPORT, G_LOCAL, G_OF_OBJECT, LITERALS, Link,
    SLOTS, area_of,
};
use crate::target::System;
use crate::util::lossy;
use bun_sort::SharedSort;
use std::collections::BTreeMap;

/// It waits in `ASIDE` until all are known.
struct Member {
    set: u16,
    at: u32,
    size: u32,
    align: u32,
}

#[derive(Default)]
pub(crate) struct Sets {
    names: Vec<Vec<u8>>,
    /// By ascending place.
    members: Vec<Member>,
    /// With the symbol.
    left_out: Vec<(u16, u32)>,
    pub(crate) functions: Vec<(u16, u32)>,
    /// With their bounds, when they have been optimized.
    pub(crate) to_gather: Vec<[u32; 3]>,
    /// For those that are optimized ahead of their first call.
    pub(crate) room_left: BTreeMap<u32, (u32, u64)>,
    pub(crate) gathers_code: bool,
    are_gathered: bool,
}

const BOUNDS_IN_ELF: [&[u8]; 2] = [b"__start_", b"__stop_"];
const BOUNDS_IN_MACH_O: [&[u8]; 2] = [b"section$start$", b"section$end$"];

fn is_identifier(name: &[u8]) -> bool {
    let is_part = |c: &u8| c.is_ascii_alphanumeric() || *c == b'_';
    name.first().is_some_and(|c| !c.is_ascii_digit()) && name.iter().all(is_part)
}

/// Up to the part that only decides on the order.
fn without_order(name: &[u8]) -> &[u8] {
    &name[..bun_highway::index_of_char(name, b'$').unwrap_or(name.len())]
}

impl Link {
    fn name_of_set(&self, section: &[u8]) -> Option<Vec<u8>> {
        match self.target.system {
            System::LinuxGnu | System::LinuxMusl => {
                is_identifier(section).then(|| section.to_vec())
            }
            System::Windows => (without_order(section) != section).then(|| section.to_vec()),
            System::MacOs => {
                let comma = bun_highway::index_of_char(section, b',')?;
                let rest = section[comma + 1..].iter().skip_while(|&&c| c == b' ');
                let rest = rest.take_while(|&&c| c != b',');
                Some(
                    section[..comma]
                        .iter()
                        .chain(b"$")
                        .chain(rest)
                        .copied()
                        .collect(),
                )
            }
        }
    }

    pub(crate) fn section_named(&mut self, name: &[u8]) -> Section {
        let (section, set) = (Section::named(name), self.name_of_set(name));
        let (Section::Other, Some(set), false) = (section, set, self.sets.are_gathered) else {
            return section;
        };
        let names = &mut self.sets.names;
        let known = names.iter().position(|it| *it == set);
        let number = known.unwrap_or_else(|| {
            names.push(set);
            names.len() - 1
        });
        u16::try_from(number).map_or(section, Section::OfSet)
    }

    /// But for Linux, compilers give such names to all that they make.
    fn is_set_in_object(&self, name: &[u8], contents: Contents) -> bool {
        let is_known = |set: Vec<u8>| {
            let is_same = |it: &Vec<u8>| match self.target.system {
                System::Windows => without_order(it) == without_order(&set),
                _ => *it == set,
            };
            self.target.is_linux() || self.sets.names.iter().any(is_same)
        };
        matches!(contents, Contents::Constants | Contents::Data)
            && self.name_of_set(name).is_some_and(is_known)
    }

    pub(super) fn section_of_object(&mut self, name: &[u8], contents: Contents) -> Section {
        match self.is_set_in_object(name, contents) {
            true => self.section_named(name),
            false => Section::named(name),
        }
    }

    pub(crate) fn would_add_to_set(&self, code: &Assembled) -> bool {
        (code.sections.iter()).any(|it| self.is_set_in_object(&it.name, it.contents))
    }

    /// For an object that is about to be defined.
    pub(crate) fn can_join(&mut self, g: u32, set: u16, size: i64, align: u32) -> bool {
        let can = !self.defines(g) && self.has_room_in_sets(size.max(0) as u64, align as u64);
        if !can && !self.sets.are_gathered && self.place_aside_of(g).is_none() {
            self.sets.left_out.push((set, g));
        }
        can
    }

    fn place_aside_of(&self, g: u32) -> Option<u32> {
        let at = u32::try_from(self.syms[g].addr.wrapping_sub(self.base)).ok();
        at.filter(|it| (AREAS[ASIDE]..AREAS[ASIDE + 1]).contains(it))
    }

    pub(super) fn has_room_in_sets(&self, size: u64, align: u64) -> bool {
        !self.sets.are_gathered
            && size.saturating_add(align) < self.room_at(self.base + self.top[ASIDE] as u64) as u64
    }

    /// It is the latest in `ASIDE`.
    pub(crate) fn add_to_set(&mut self, set: u16, at: u32, size: u32, align: u32) {
        self.bump(ASIDE, 1, 1);
        self.sets.members.push(Member {
            set,
            at,
            size,
            align,
        });
    }

    /// None if members serve for that.
    fn prefixes_of_bounds(&self) -> Option<[&'static [u8]; 2]> {
        match self.target.system {
            System::LinuxGnu | System::LinuxMusl => Some(BOUNDS_IN_ELF),
            System::MacOs => Some(BOUNDS_IN_MACH_O),
            System::Windows => None,
        }
    }

    /// As far as names of sets in the text of the program, objects and archives tell.
    pub(crate) fn may_walk_through_sets(&self, text: &[u8]) -> bool {
        let Some([start, end]) = self.prefixes_of_bounds() else {
            return !self.sets.names.is_empty();
        };
        const MOST_NAMES_LOOKED_FOR: usize = 32;
        let mentions = |it: &[u8]| bun_highway::memmem(text, it).is_some();
        let is_bound = |g| [start, end].iter().any(|it| self.name(g).starts_with(it));
        let is_known = |name: &Vec<u8>| mentions(&[start, name].concat());
        (self.sets.names.iter().take(MOST_NAMES_LOOKED_FOR)).any(is_known)
            || (self.objects.has_any && (1..self.syms.n()).any(is_bound))
            || self.objects.archives.iter().any(|it| it.mentions(end))
    }

    pub(crate) fn take_members_for_what_has_been_named(&mut self) {
        let mut g = 1;
        while g < self.syms.n() && !self.objects.archives.is_empty() {
            if self.syms[g].fl & G_LOCAL == 0 && self.syms[g].alias == 0 {
                self.define_ahead_of_host(g);
            }
            g += 1;
        }
    }

    /// The bounds of a set, if they are named, and a function. Sorted.
    pub(crate) fn functions_between_bounds(&mut self) -> Vec<[u32; 3]> {
        let mut all = Vec::new();
        for (set, g) in core::mem::take(&mut self.sets.functions) {
            let Some(prefixes) = self.prefixes_of_bounds().filter(|_| self.defines(g)) else {
                continue;
            };
            let names = prefixes.map(|it| [it, &self.sets.names[set as usize]].concat());
            if names.iter().any(|it| self.has_global(it)) {
                let [start, end] = names.map(|it| self.global(&it, false));
                all.push([start, end, self.aliased(g)]);
            }
        }
        all.shared_sort_by_key(|&it| it);
        all.dedup();
        all
    }

    pub(crate) fn gather_sets(&mut self) {
        self.sets.are_gathered = true;
        let (names, members) = (
            core::mem::take(&mut self.sets.names),
            core::mem::take(&mut self.sets.members),
        );
        for (set, g) in core::mem::take(&mut self.sets.left_out) {
            let (name, prefixes) = (&names[set as usize][..], self.prefixes_of_bounds());
            let is_named = |it: &&[u8]| self.has_global(&[it, name].concat());
            if prefixes.is_none_or(|it| it.iter().any(is_named)) {
                let name = lossy(self.name(g));
                self.fail(format!(
                    "unsupported: \"{name}\" is too large for its section, or has first been defined without it"
                ));
            }
        }
        if members.is_empty() || self.error.is_some() {
            return;
        }
        let name = |i: usize| &names[members[i].set as usize][..];
        let mut order: Vec<usize> = (0..members.len()).collect();
        order.shared_sort_by_key(|&i| name(i));
        let mut places = vec![0; members.len()];
        for set in order.chunk_by(|&a, &b| name(a) == name(b)) {
            let align = set.iter().fold(8, |most, &i| members[i].align.max(most));
            self.bump(DATA, 0, align as u64);
            for &i in set {
                let it = &members[i];
                places[i] = self.bump(DATA, it.size as u64, it.align as u64);
                if self.error.is_some() {
                    return;
                }
                self.copy(it.at, places[i], it.size as usize);
            }
            let bounds = self.prefixes_of_bounds().into_iter().flatten();
            for (bound, at) in bounds.zip([places[set[0]], self.top[DATA]]) {
                let g = self.global(&[bound, name(set[0])].concat(), false);
                self.define_as_bound(g, at);
            }
        }
        self.bump(DATA, 1, 1);
        let moved = |at: u32| match area_of(at) {
            ASIDE => {
                let i = members.partition_point(|it| it.at <= at) - 1;
                Some(at - members[i].at + places[i])
            }
            _ => None,
        };
        for g in 1..self.syms.n() {
            if let Some(to) = self.place_aside_of(g).and_then(moved) {
                (self.syms[g].addr, self.syms[g].has_neighbours) = (self.base + to as u64, true);
            }
        }
        let noted = (self.absolute.all_mut().iter_mut())
            .chain(self.pending.all_mut().iter_mut().map(|it| &mut it[0]))
            .chain(self.objects.relocations.iter_mut().map(|it| &mut it.at));
        noted.for_each(|at| *at = moved(*at).unwrap_or(*at));
        self.empty_aside();
    }

    fn define_as_bound(&mut self, g: u32, at: u32) {
        if !self.defines(g) {
            self.define_at(g, at, false);
            self.syms[g].has_neighbours = true;
        }
    }

    pub(crate) fn refuse_section_to(&mut self, g: u32) {
        let name = lossy(self.name(g));
        self.fail(format!(
            "unsupported: \"{name}\" cannot be put into its section"
        ));
    }

    pub(crate) fn expect_bound(&mut self, g: u32) {
        if !self.defines(g) {
            self.syms[g].fl = self.syms[g].fl & !G_FUNC | G_DEFINED | G_OF_OBJECT;
            self.syms[g].has_neighbours = true;
        }
    }

    pub(crate) fn place_expected_bound(&mut self, g: u32, at: u32) {
        if self.syms[g].has_neighbours && self.syms[g].addr == 0 {
            self.define_at(g, at, false);
        }
    }

    pub(crate) fn leads_to_neighbours(&mut self, g: u32) -> bool {
        if self.syms[g].fl & (G_DEFINED | G_FUNC | G_IMPORT) == 0 && g != 0 {
            self.define_if_linker_does(g);
        }
        let s = &self.syms[self.aliased(g)];
        let may_be_of_object = s.fl & G_DEFINED == 0 && g != 0 && self.objects.may_define_more();
        s.has_neighbours
            || s.is_number
            || (s.fl & G_FUNC == 0 && (s.fl & G_OF_OBJECT != 0 || may_be_of_object))
    }

    /// Those by which a program tells itself from others, and finds all of its variables.
    pub(crate) fn define_if_linker_does(&mut self, g: u32) {
        let at = match self.name(g) {
            _ if self.defines(g) || self.syms[g].alias != 0 => return,
            b"__dso_handle" => {
                let word = self.bump(SLOTS, 8, 8);
                self.define_at(g, word, false);
                return self.pointer(word, g, 0);
            }
            name if !self.target.is_linux() => {
                match BOUNDS_IN_MACH_O.iter().any(|it| name.starts_with(it)) {
                    true => AREAS[DATA],
                    false => return,
                }
            }
            b"__executable_start" => AREAS[LITERALS],
            b"etext" | b"_etext" | b"__etext" | b"data_start" | b"__data_start" => AREAS[DATA],
            b"edata" | b"_edata" | b"__bss_start" => AREAS[BSS],
            b"end" | b"_end" => {
                self.leave_no_gap(AREAS[DATA]..AREAS[BSS]);
                self.top[BSS]
            }
            _ => return,
        };
        self.define_as_bound(g, at);
    }
}
