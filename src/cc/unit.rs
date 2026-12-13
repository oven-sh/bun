use crate::ir::*;
use crate::lex::*;
use crate::pp::*;
use crate::program::{Diagnostic, Global, Res};
use crate::target::{Convention, System};
use crate::types::*;
use crate::util::*;
use crate::{asm, builtin, decl, features, init, sequence, sroa, stmt, vector};
use std::collections::{BTreeMap, BTreeSet};

pub(crate) const SY_TYPEDEF: u8 = 1;
pub(crate) const SY_ENUM: u8 = 2;
pub(crate) const SY_VAR: u8 = 3; // a scalar in the frame or in a register
pub(crate) const SY_AGG: u8 = 4; // anything else in the frame
pub(crate) const SY_VLA: u8 = 5;
pub(crate) const SY_GLOBAL: u8 = 6;
pub(crate) const SY_TAG: u8 = 7;
pub(crate) const SY_REGISTER: u8 = 8;
pub(crate) const SY_BUILTIN: u8 = 9;
pub(crate) const SY_TLS: u8 = 10;
pub(crate) const SY_VALUE: u8 = 11; // an argument of a builtin function
pub(crate) const SF_STATIC: u8 = 1;
pub(crate) const SF_NORETURN: u8 = 2;
pub(crate) const SF_TWICE: u8 = 4;
pub(crate) const SF_ALWAYS_INLINE: u8 = 8;
pub(crate) const SF_WEAK: u8 = 16;
pub(crate) const SF_SAW_EXTERN: u8 = 32;
pub(crate) const SF_NOINLINE: u8 = 64;
pub(crate) const SF_INLINE_ONLY: u8 = 128;
/// Of a variable.
pub(crate) const SF_HAS_STORAGE: u8 = 128;

#[derive(Copy, Clone)]
pub(crate) struct Sym {
    pub(crate) ident: u32,
    pub(crate) prev: u32,
    pub(crate) ty: Ty,
    pub(crate) v: u32,
    pub(crate) val: i64, // of an enumerator; the node that a constant scalar is set to; the assembler name of a global
    pub(crate) kind: u8,
    pub(crate) fl: u8,
    pub(crate) depth: u16,
    pub(crate) body: u32, // of a variable: one more than the logarithm of the alignment it has been declared with
}
#[derive(Copy, Clone)]
pub(crate) struct Param {
    pub(crate) ty: Ty,
    pub(crate) name: u32,
    pub(crate) var: u32,
}

const MOST_IDENTIFIERS: usize = 1 << 24;
const MOST_SYMBOLS: usize = 1 << 24;
const MOST_NODES: usize = 1 << 23;
const MOST_VARIABLES: usize = 1 << 22;
const MOST_EXPANSIONS: u32 = 1 << 26;
pub(crate) const MOST_BYTES_OF_TEXT: usize = 1 << 30;
pub(crate) const MOST_TOKENS: usize = 1 << 24;

/// A translation unit.
pub(crate) struct Tu {
    /// Only the one that is being read has it, as `ir`.
    pub(crate) g: Global,
    pub(crate) p: usize,
    /// The tokens that are next lie from here to `ce` in `toks`, where one is that is not `DONE`.
    pub(crate) cp: u32,
    pub(crate) ce: u32,
    pub(crate) tok: Tok,
    /// A stack: the tokens from the text at `batch`, and from `sbase` on what macros are replaced by.
    pub(crate) toks: UVec<Tok>,
    pub(crate) batch: u32,
    pub(crate) block: usize,
    pub(crate) block_solid: u64,
    pub(crate) block_goes_on: u64,
    pub(crate) id_brace: u32,
    pub(crate) macro_at: usize,
    /// Of the body that is read late, behind which nothing is wanted.
    pub(crate) end_of_body: usize,
    pub(crate) sp: u8,
    pub(crate) in_directive: bool,
    pub(crate) pack: u8,
    pub(crate) is_type_of_member: bool,
    /// By pragmas, for variables and for constants.
    pub(crate) sections: [decl::Section; 2],
    /// What holds for all further declarations of a name with linkage.
    pub(crate) said_of: BTreeMap<u32, decl::Said>,
    /// The symbols for the linker of names that have been declared in a block.
    pub(crate) bound_in_blocks: BTreeMap<u32, u32>,
    /// Code counts on their addresses not being zero.
    pub(crate) taken_for_present: BTreeSet<u32>,
    /// Of what another unit has defined. They are all right if they turn out to be weak.
    pub(crate) second_definitions: Vec<(u32, Diagnostic)>,
    pub(crate) functions_for_sets: Vec<(u16, u32)>,
    /// But for the bodies that have been skipped.
    pub(crate) has_been_read: bool,
    pub(crate) table_mask: u32,
    pub(crate) mac_limit: u32,
    pub(crate) hide0: u32,
    pub(crate) hide_n: u32,
    pub(crate) last_table: u32,
    pub(crate) room: u32,
    pub(crate) idents: UVec<Ident>,
    pub(crate) long_names: Vec<u8>,
    pub(crate) macros: UVec<Macro>,
    pub(crate) macro_toks: UVec<Tok>,
    pub(crate) ctxs: UVec<Ctx>,
    pub(crate) ends_seen: u32,
    pub(crate) expansions: u32,
    pub(crate) sbase: u32,
    pub(crate) collecting: u32,
    pub(crate) xout: UVec<Tok>,
    pub(crate) ptok: Tok,
    pub(crate) frames: UVec<Frame>,
    /// Those that had been there for the body that is read late.
    pub(crate) levels_left: u32,
    pub(crate) conds: UVec<u8>,
    /// Around the part of an `#if` that is being read, so that its value does not count.
    pub(crate) conditions_decided: u32,
    pub(crate) builtins_being_read: u32,
    /// The names of functions that are not static.
    pub(crate) declared_inline: Vec<u32>,
    pub(crate) start_of_alternative: Tok,
    /// By a choice that is itself one of the alternatives of another one.
    pub(crate) chosen_builtin: Option<Tok>,
    /// All that have ever been pushed, each with the number of the one below it.
    pub(crate) packs: UVec<(u8, u32, u32)>,
    pub(crate) pack_pushed: u32,
    /// Where a token starts whose space has been read.
    pub(crate) spaced_at: usize,
    /// Of the body that is being read late.
    pub(crate) was_expanded: bool,
    pub(crate) once: UVec<u32>,
    pub(crate) once_hidden: [u32; 2],
    pub(crate) unbalanced: UVec<u32>,
    pub(crate) pushed: Vec<[u32; 2]>,
    pub(crate) main: u32,
    pub(crate) file: u32,
    pub(crate) dir: i32,
    pub(crate) guard: u32,
    pub(crate) guard_depth: u32,
    pub(crate) at_file_start: usize,
    pub(crate) presumed: Presumed,
    pub(crate) counter: u32,
    pub(crate) includes: u32,
    pub(crate) id_va_args: u32,
    pub(crate) index: u32,

    pub(crate) types: UVec<Type>,
    pub(crate) members: UVec<Member>,
    pub(crate) member_names: UVec<u32>,
    pub(crate) member_stack: UVec<Member>,
    pub(crate) params: UVec<Param>,
    pub(crate) param_stack: UVec<Param>,
    pub(crate) ops: UVec<decl::DeclOp>,
    pub(crate) syms: UVec<Sym>,
    pub(crate) t_voidp: Ty,
    pub(crate) t_nullptr: Ty,
    pub(crate) t_valist: Ty,
    pub(crate) t_wchar: Ty,
    pub(crate) t_size: Ty,
    pub(crate) t_ptrdiff: Ty,
    /// By the type of the parts.
    pub(crate) complex_types: [Ty; BASIC_TYPES],
    /// The unsigned kind with values that the signed one of the next rank does not have.
    pub(crate) as_large_as_next: u8,
    pub(crate) convention: Convention,
    pub(crate) depth: u16,
    pub(crate) labels_behind_cleanups: Vec<u32>,
    pub(crate) tentative: Vec<(u32, decl::Attr)>,
    /// Of the parameter that is being read.
    pub(crate) qualifiers_in_brackets: u32,
    /// Attributes from within declarators.
    pub(crate) embedded: Vec<decl::Attr>,
    pub(crate) inline_without_extern: BTreeSet<u32>,
    /// When the function is used. With the symbol of what lies behind.
    pub(crate) bridges_to_build: BTreeMap<u32, u32>,
    /// By pragmas: which one it is, its label, and the section.
    pub(crate) sections_pushed: Vec<(usize, u32, decl::Section)>,
    /// Tags and constants, by the first parameter.
    pub(crate) declared_among_parameters: BTreeMap<u32, Vec<(Sym, Type)>>,
    /// That declarations ask for, by the symbol and the first body that knows.
    pub(crate) alignments: BTreeMap<[u32; 2], u32>,
    /// That are being read, so far: the body, the symbol for the linker and the alignment.
    pub(crate) alignments_in_bodies: Vec<[u32; 3]>,
    /// Of the arguments of calls that are being read.
    pub(crate) turns: UVec<sequence::Turn>,
    pub(crate) copies_of_arguments: UVec<u32>,
    /// To another one in the same unit.
    pub(crate) definitions_that_yield: BTreeSet<u32>,
    /// The variables for the values of `?:`, in a function that returns less than an `int`.
    pub(crate) choices: Vec<u32>,
    pub(crate) initialized: UVec<init::Piece>,

    pub(crate) ir: Ir,
    pub(crate) f: stmt::FnState,
    pub(crate) held: UVec<Stmt>,
    pub(crate) cases: UVec<stmt::Case>,
    pub(crate) args: UVec<u32>,
    pub(crate) init_depth: u32,
    /// Outside of code, and what had been noted ahead of it.
    pub(crate) last_literal: (u32, crate::link::Noted),
    pub(crate) in_static: u32,
    pub(crate) levels: UVec<init::Level>,
    pub(crate) labels: UVec<stmt::Label>,
    pub(crate) local_labels: UVec<u32>,
    pub(crate) unwind: UVec<stmt::Unwind>,
    pub(crate) gotos: UVec<[u32; 3]>,
    pub(crate) captured: UVec<Tok>,
    /// Those of the body that has been skipped last follow if it is read again from the text.
    pub(crate) tokens_of_bodies: u32,
    pub(crate) subst: UVec<u32>,
    pub(crate) cuts: UVec<sroa::Cut>,
    pub(crate) pieces: UVec<sroa::Piece>,
    /// Two of `cuts` with offsets, and a size.
    pub(crate) copies_between_cuts: Vec<[u32; 5]>,
    pub(crate) named: UVec<u32>,
    pub(crate) named_base: u32,
    pub(crate) user_labels: UVec<u32>,
    /// By the body and the types of what `...` stands for: the symbol and its type.
    pub(crate) copies_for_packs: BTreeMap<(u32, Vec<Ty>), (u32, Ty)>,
    /// Of the linker, among those that no other unit has named yet.
    pub(crate) first_symbol: u32,
    pub(crate) is_skipping_body: bool,
    pub(crate) meant_by_labels: BTreeSet<u32>,
    pub(crate) statics_by_label: BTreeMap<u32, u32>,
    /// By name: what has been there ahead of the declaration.
    pub(crate) declared_builtins: BTreeMap<u32, u32>,
    /// A header has been read in which other compilers do.
    pub(crate) declares_intrinsics: bool,
    /// By the symbol of the external one.
    pub(crate) inline_definitions: BTreeMap<u32, u32>,
    /// What `cp` is at those of which one begins the arguments of a call with `musttail`.
    pub(crate) last_parentheses: Vec<u32>,
    pub(crate) asm: asm::State,
    pub(crate) vectors: vector::State,
    pub(crate) intrinsics: crate::intrinsic::State,
    /// Of `#pragma weak`.
    pub(crate) weak_aliases: Vec<[u32; 2]>,
    /// What is defined, and the name of what it stands for.
    pub(crate) aliases: Vec<[u32; 2]>,
    pub(crate) weak_references: BTreeMap<u32, u32>,
    /// By the name of the function. False once it has been noted.
    pub(crate) calls_announced: BTreeMap<(u32, decl::When), (decl::Turn, bool)>,
    /// Among the files of the program.
    pub(crate) position: u32,
    pub(crate) external_names: Vec<[u32; 2]>,
    pub(crate) variants_of_incomplete: BTreeMap<u32, Vec<(Ty, u32)>>,
    pub(crate) features: features::State,
    /// The variables that lie somewhat behind their place in the frame.
    pub(crate) realigned: Vec<u32>,
}

impl Tu {
    pub(crate) fn new(mut g: Global, ir: Ir, bytes: u32) -> Box<Tu> {
        const BYTES_PER_IDENTIFIER: u32 = 170;
        let entries = (bytes / BYTES_PER_IDENTIFIER + 6000)
            .next_power_of_two()
            .min(MOST_IDENTIFIERS as u32 / 32);
        // Room that is not used costs nothing, and to grow costs a copy.
        let one_in = |n: u32| 1024 + (bytes / n) as usize;
        g.bodies.reserve(one_in(2000));
        g.link.syms.reserve(one_in(2000));
        let mut tu = Box::new(Tu {
            index: g.tus.len() as u32,
            convention: g.options.target.convention(),
            pack: g.options.pack,
            features: features::State::new(g.options.features),
            first_symbol: g.link.syms.n(),
            is_skipping_body: false,
            meant_by_labels: BTreeSet::new(),
            statics_by_label: BTreeMap::new(),
            declared_builtins: BTreeMap::new(),
            declares_intrinsics: false,
            g,
            p: 0,
            cp: 0,
            ce: 0,
            tok: Tok::END,
            toks: UVec::new(1024),
            batch: 1,
            block: 0,
            block_solid: 0,
            block_goes_on: 0,
            id_brace: 0,
            macro_at: 0,
            end_of_body: 0,
            sp: 0,
            in_directive: false,
            is_type_of_member: false,
            sections: [decl::Section::Other; 2],
            said_of: BTreeMap::new(),
            bound_in_blocks: BTreeMap::new(),
            taken_for_present: BTreeSet::new(),
            second_definitions: Vec::new(),
            functions_for_sets: Vec::new(),
            has_been_read: false,
            table_mask: entries - 1,
            mac_limit: u32::MAX,
            hide0: 0,
            hide_n: 0,
            last_table: 0,
            room: entries / 8 * 5,
            idents: UVec::new(entries as usize),
            long_names: Vec::with_capacity(4 * one_in(256)),
            macros: UVec::new(2 * one_in(3000)),
            macro_toks: UVec::new(1024),
            ctxs: UVec::new(32),
            ends_seen: 0,
            expansions: 0,
            sbase: 1 + BATCH as u32,
            collecting: 0,
            xout: UVec::new(256),
            ptok: Tok::END,
            frames: UVec::new(16),
            levels_left: 0,
            conds: UVec::new(32),
            packs: UVec::new(4),
            pack_pushed: 0,
            spaced_at: 0,
            was_expanded: false,
            once: UVec::new(4),
            once_hidden: [0; 2],
            unbalanced: UVec::new(4),
            pushed: Vec::new(),
            main: 0,
            file: 0,
            dir: -1,
            guard: 0,
            guard_depth: 0,
            at_file_start: 0,
            presumed: Presumed::default(),
            counter: 0,
            includes: 0,
            id_va_args: 0,
            types: UVec::new(one_in(400)),
            members: UVec::new(512),
            member_names: UVec::new(512),
            member_stack: UVec::new(128),
            params: UVec::new(one_in(400)),
            param_stack: UVec::new(32),
            ops: UVec::new(16),
            syms: UVec::new(one_in(1000)),
            t_voidp: 0,
            t_nullptr: 0,
            t_valist: 0,
            t_wchar: 0,
            t_size: 0,
            t_ptrdiff: 0,
            complex_types: [0; BASIC_TYPES],
            as_large_as_next: 0,
            depth: 0,
            alignments: BTreeMap::new(),
            alignments_in_bodies: Vec::new(),
            turns: UVec::new(16),
            copies_of_arguments: UVec::new(4),
            definitions_that_yield: BTreeSet::new(),
            choices: Vec::new(),
            initialized: UVec::new(16),
            labels_behind_cleanups: Vec::new(),
            tentative: Vec::new(),
            qualifiers_in_brackets: 0,
            embedded: Vec::new(),
            inline_without_extern: BTreeSet::new(),
            bridges_to_build: BTreeMap::new(),
            sections_pushed: Vec::new(),
            declared_among_parameters: BTreeMap::new(),
            ir,
            f: stmt::FnState::default(),
            held: UVec::new(64),
            cases: UVec::new(64),
            args: UVec::new(64),
            init_depth: 0,
            last_literal: (u32::MAX, [0; 3]),
            in_static: 0,
            levels: UVec::new(16),
            labels: UVec::new(32),
            local_labels: UVec::new(4),
            unwind: UVec::new(4),
            gotos: UVec::new(4),
            tokens_of_bodies: 0,
            captured: UVec::default(),
            subst: UVec::new(64),
            cuts: UVec::new(8),
            pieces: UVec::new(16),
            copies_between_cuts: Vec::new(),
            named: UVec::new(32),
            named_base: 0,
            user_labels: UVec::new(8),
            copies_for_packs: BTreeMap::new(),
            inline_definitions: BTreeMap::new(),
            last_parentheses: Vec::new(),
            asm: asm::State::default(),
            vectors: vector::State::default(),
            intrinsics: crate::intrinsic::State::default(),
            conditions_decided: 0,
            builtins_being_read: 0,
            declared_inline: Vec::new(),
            start_of_alternative: Tok::new(K_GENERIC, 0, 0),
            chosen_builtin: None,
            weak_aliases: Vec::new(),
            aliases: Vec::new(),
            weak_references: BTreeMap::new(),
            calls_announced: BTreeMap::new(),
            position: 0,
            external_names: Vec::new(),
            variants_of_incomplete: BTreeMap::new(),
            realigned: Vec::new(),
        });
        tu.g.tus.push(None);
        tu.toks.resize(tu.sbase, Tok::END);
        tu.idents.resize(entries, Ident::FREE);
        tu.idents[0] = Ident::RESERVED;
        tu.idents[1] = Ident::RESERVED;
        tu.intern_punctuators();
        if tu.g.lazy {
            let brace = tu.id_brace;
            tu.idents[brace].stop_batch();
        }
        tu.macros.push(Macro {
            prev: 0,
            src: 0,
            body: 0,
            nbody: 0,
            nparams: 0,
            kind: M_UNDEF,
            ready: true,
            busy: false,
            variadic: false,
            uses_args: false,
            pastes: false,
        });
        tu.syms.push(Sym {
            ident: 0,
            prev: 0,
            ty: 0,
            v: 0,
            val: 0,
            kind: 0,
            fl: 0,
            depth: 0,
            body: 0,
        });
        if tu.g.known_names == 0 {
            let mut s = String::new();
            for n in KEYWORDS
                .iter()
                .copied()
                .chain(ALIASES.iter().map(|a| a.0))
                .chain(SPECIALS.iter().map(|a| a.0))
                .chain(builtin::BUILTINS.iter().copied())
                .chain(decl::ATTRIBUTES.iter().copied())
                .chain(builtin::LIBC.iter().map(|a| a.0))
                .chain(SOFT_KEYWORDS.iter().map(|a| a.0))
            {
                s.push_str(n);
                s.push(' ');
            }
            tu.g.known_names = tu.g.text.add(&[s.as_bytes()]);
        }
        let mut p = tu.g.known_names as usize;
        let mut next = |tu: &mut Tu| {
            let (id, q) = tu.lex_ident(p);
            p = q + 1;
            id
        };
        for i in 0..KEYWORDS.len() {
            let id = next(&mut tu);
            tu.idents[id].set_kind(KW0 + i as u8);
        }
        for a in ALIASES {
            let id = next(&mut tu);
            tu.idents[id].set_kind(a.1);
        }
        for a in SPECIALS {
            let id = next(&mut tu);
            tu.idents[id].special = a.1;
            if a.1 >= B_FILE && (a.1 != B_BLOCKS || tu.g.options.target.system == System::MacOs) {
                tu.add_macro(id, M_BUILTIN, 0);
            }
            if a.1 == S_VA_ARGS {
                tu.id_va_args = id;
            }
        }
        for i in 0..builtin::BUILTINS.len() {
            let id = next(&mut tu);
            tu.idents[id].sym = tu.syms.add(Sym {
                ident: id,
                prev: 0,
                ty: 0,
                v: i as u32,
                val: 0,
                kind: SY_BUILTIN,
                fl: 0,
                depth: 0,
                body: 0,
            });
        }
        for i in 0..decl::ATTRIBUTES.len() {
            let id = next(&mut tu);
            tu.idents[id].special = decl::ATTR0 + (i / 2) as u8;
        }
        for a in builtin::LIBC {
            let id = next(&mut tu);
            tu.idents[id].special = a.1;
        }
        for a in SOFT_KEYWORDS {
            let id = next(&mut tu);
            if !tu.g.options.is_older_than_c23() {
                tu.idents[id].special = SOFT;
                tu.declare(id, SY_TYPEDEF, T_VOID, a.1 as u32);
            }
        }
        for (word, is_name) in tu.g.options.words_that_may_be_names() {
            if is_name {
                let id = tu.intern_str(word);
                tu.idents[id].set_kind(IDENT);
            }
        }
        tu.init_types();
        tu
    }
    /// Becomes another translation unit. Returns the number of the one that it has been.
    pub(crate) fn turn_into(&mut self, index: u32) -> u32 {
        let before = self.index;
        if index != before {
            let mut other = self.g.tus[index as usize]
                .take()
                .expect("is not being read");
            std::mem::swap(self, &mut other);
            std::mem::swap(&mut self.g, &mut other.g);
            std::mem::swap(&mut self.ir, &mut other.ir);
            self.g.tus[before as usize] = Some(other);
        }
        self.g.link.position = self.position;
        before
    }
    pub(crate) fn unit(&self, index: u32) -> &Tu {
        self.g.tus[index as usize].as_deref().unwrap_or(self)
    }
    #[inline(always)]
    pub(crate) fn stack_is_exhausted(&self) -> bool {
        let here = 0u8;
        (&raw const here).addr() < self.g.stack_limit
    }
    #[inline(always)]
    pub(crate) fn count_expansion(&mut self) -> Res {
        self.expansions += 1;
        if self.expansions > MOST_EXPANSIONS {
            return self.err("macro expansion is too large");
        }
        self.check_sizes()
    }
    /// For everything that calls itself.
    #[inline(always)]
    pub(crate) fn check_depth(&mut self) -> Res {
        if self.stack_is_exhausted() {
            return self.err("nesting is too deep");
        }
        Ok(())
    }
    #[inline(always)]
    pub(crate) fn enter_scope(&mut self) -> Res {
        match self.depth.checked_add(1) {
            Some(depth) => self.depth = depth,
            None => return self.err("nesting is too deep"),
        }
        Ok(())
    }
    /// Nothing grows much between two calls.
    #[inline(always)]
    pub(crate) fn check_sizes(&mut self) -> Res {
        if self.toks.len() + self.xout.len() + self.captured.len() > MOST_TOKENS
            || self.g.text.len() > MOST_BYTES_OF_TEXT
            || self.idents.len() > MOST_IDENTIFIERS
            || self.syms.len() > MOST_SYMBOLS - BATCH
            || self.ir.nodes.len() + self.ir.stmts.len() > MOST_NODES
            || self.ir.vars.len() > MOST_VARIABLES
        {
            return self.err("the program is too large");
        }
        Ok(())
    }
    #[inline(always)]
    pub(crate) fn next(&mut self) -> Res {
        if let Some(&t) = self.toks.all().get(self.cp as usize)
            && t.has(DONE)
        {
            self.cp += 1;
            self.tok = t;
            return Ok(());
        }
        self.next_slow()
    }
    #[inline(never)]
    fn next_slow(&mut self) -> Res {
        self.check_sizes()?;
        let t = self.pp_next::<true>()?;
        if t.k() == EOF {
            self.ends_seen += 1;
            if self.ends_seen > 8 {
                return self.err("unexpected end of file");
            }
        }
        self.tok = t;
        Ok(())
    }
    /// The current token, which stays.
    #[inline(always)]
    pub(crate) fn identifier(&mut self) -> Res<u32> {
        if self.tok.k() != IDENT {
            return self.err("identifier expected");
        }
        Ok(self.tok.v())
    }
    pub(crate) fn identifier_or_keyword(&mut self) -> Res<u32> {
        if self.tok.k() >= KW0 {
            Ok(self.tok.v())
        } else {
            self.identifier()
        }
    }
    #[inline(always)]
    pub(crate) fn peek(&mut self) -> Res<Tok> {
        let t = self.toks[self.cp];
        if t.has(DONE) {
            return Ok(t);
        }
        self.peek_slow()
    }
    #[inline(never)]
    fn peek_slow(&mut self) -> Res<Tok> {
        let mut t = self.tok;
        if !self.ctxs.is_empty() {
            t = t.with_aux(self.macro_at as u16);
        }
        self.next_slow()?;
        let got = std::mem::replace(&mut self.tok, t);
        if got.has(DONE)
            && self.ctxs.is_empty()
            && self.cp > self.batch
            && self.toks[self.cp - 1] == got
        {
            self.cp -= 1;
            return Ok(got);
        }
        self.read_next(got);
        Ok(got)
    }
    pub(crate) fn read_next(&mut self, t: Tok) {
        if self.ctxs.is_empty() {
            self.macro_at = self.place_of(t);
        }
        let at = self.toks.add(t.plus(DONE));
        self.read_top(at, at, 0);
    }
    #[inline(always)]
    pub(crate) fn eat(&mut self, k: u8) -> Res<bool> {
        if self.tok.k() == k {
            self.next()?;
            return Ok(true);
        }
        Ok(false)
    }
    #[inline(always)]
    pub(crate) fn expect(&mut self, k: u8) -> Res {
        if self.tok.k() != k {
            return self.expected(k);
        }
        self.next()
    }
    #[cold]
    #[inline(never)]
    fn expected(&mut self, k: u8) -> Res {
        self.err(&format!(
            "'{}' expected",
            if k < KW0 {
                SPELL[k as usize]
            } else {
                KEYWORDS[(k - KW0) as usize]
            }
        ))
    }
    /// What an identifier means here. A body that is read late does not see what was declared behind it.
    #[inline(always)]
    pub(crate) fn lookup(&self, id: u32) -> u32 {
        self.visible_from(self.idents[id].sym)
    }
    #[inline(always)]
    pub(crate) fn visible_from(&self, mut s: u32) -> u32 {
        while self.is_hidden(s) {
            s = self.syms[s].prev;
        }
        s
    }
    #[inline(always)]
    pub(crate) fn is_hidden(&self, s: u32) -> bool {
        s.wrapping_sub(self.hide0) < self.hide_n
    }
    pub(crate) fn declare(&mut self, ident: u32, kind: u8, ty: Ty, v: u32) -> u32 {
        let s = self.syms.n();
        let d = &mut self.idents[ident];
        let prev = if kind == SY_TAG {
            d.tag()
        } else {
            std::mem::replace(&mut d.sym, s)
        };
        if kind == SY_TAG {
            d.set_tag(s);
        }
        self.syms.push(Sym {
            ident,
            prev,
            ty,
            v,
            val: 0,
            kind,
            fl: 0,
            depth: self.depth,
            body: 0,
        });
        s
    }
    pub(crate) fn pop_syms(&mut self, mark: u32) {
        while self.syms.n() > mark {
            let s = self.syms.pop();
            let d = &mut self.idents[s.ident];
            match s.kind {
                SY_TAG => d.set_tag(s.prev),
                _ => d.sym = s.prev,
            }
        }
    }
}
