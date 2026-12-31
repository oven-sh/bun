//! Checks what qualifiers say: `T by P`, `T throws E`, `T needs F`, `T gives F` and `T when C`.
//!
//! A qualifier isn't part of a type, so nothing else in the checker knows about them. This pass runs at the end of a
//! file's check, and only in a program that has a qualifier somewhere. It walks each function from top to bottom with a
//! [`State`] and asks the checker which function a call calls and what a name refers to.
//!
//! What a function does with its parameters is summarized once (`Summary`), from its annotations where it has them and
//! from its body otherwise. A function without either passes on the origins of its arguments.

mod annotations;
mod state;
mod value;
mod vocabulary;
mod walk;

use super::sink::Arg;
use super::*;
use crate::hir::{FnBody, FnId, Qualifier, StmtKind};
use crate::util::FxHashSet;
pub(super) use annotations::TypesWithOrigins;
use state::State;
use std::rc::Rc;
use value::{Source, Sources, Value};
pub(super) use vocabulary::{Declared, Vocabulary};
use vocabulary::{Origins, qualifiers_of};

/// What a call of a function does, as far as qualifiers can express it.
/// A fact, and the functions between here and the one that declares the need.
type Need = (Box<[u8]>, Vec<Box<[u8]>>);

#[derive(Clone, Default, PartialEq)]
struct Summary {
    result: Value,
    /// Where what it throws comes from. `None`: nothing says that it throws.
    thrown: Option<Value>,
    /// The facts that have to hold when it's called.
    needs: Vec<Need>,
    gives: Vec<Box<[u8]>>,
    /// The parameters that reach a place that only takes values from some origins.
    sinks: Vec<Sink>,
    /// The calls that only trusted values may decide about.
    decisions: Vec<Decision>,
    /// The parameters that an operation runs code of, if they're opaque.
    touched: Sources,
    /// The result also comes from the arguments, because nothing says what it comes from.
    passes_on_arguments: bool,
}

#[derive(Clone, PartialEq)]
struct Sink {
    source: Source,
    least: Origins,
    /// The type at that place, without qualifiers.
    name: Box<[u8]>,
}

/// A call of a function that returns `void by P`, here or in a function that's called.
#[derive(Clone, PartialEq)]
struct Decision {
    function: Box<[u8]>,
    least: Origins,
    /// The parameters that decide about it, besides what decides about calling this function.
    sources: Sources,
}

/// What has a summary. That of a variable is its value.
#[derive(Copy, Clone, PartialEq, Eq, Hash)]
enum Subject {
    Function(FileId, FnId),
    Variable(Sym),
    /// What the initializers of the fields of a class do.
    Fields(FileId, hir::ClassId),
    /// What functions around or in the one that declares a variable assign to it.
    AssignedElsewhere(Sym),
}

/// What a checker keeps from one file to the next. It's the same in whichever order files are checked.
#[derive(Default)]
pub(super) struct Known {
    summaries: FxHashMap<Subject, Rc<Summary>>,
}

/// The part that one file's check keeps.
pub(super) struct Analysis<'v> {
    vocabulary: &'v Vocabulary<'v>,
    known: Known,
    summaries: Summaries,
    reported: FxHashSet<(u32, u32)>,
}

/// What is being summarized. Functions that call each other are summarized again until nothing changes.
#[derive(Default)]
struct Summaries {
    stack: Vec<Subject>,
    /// What is assumed about one that depends on itself, and the outermost one of `stack` that the assumption depends
    /// on.
    assumed: FxHashMap<Subject, (Rc<Summary>, usize)>,
    /// Those of `assumed` that this pass has computed.
    done: FxHashSet<Subject>,
    /// The outermost one of `stack` that the summary in progress depends on.
    lowest: usize,
    /// This pass has changed something of `assumed`.
    has_changed: bool,
}

impl<'p, 's> Checker<'p, 's> {
    /// Whether the reference `node` to `Promise` can have a second type argument. It doesn't depend on which other files
    /// are checked.
    #[optimize(size)]
    pub(super) fn takes_rejection(&self, file: FileId, node: TypeNodeId) -> bool {
        let mut all = self.hir(file).qualifiers_of(node).iter();
        if !all.any(|it| it.kind == hir::QualifierKind::Rejects) {
            return false;
        }
        let Some(vocabulary) = &self.p.vocabulary else {
            return false;
        };
        let is_used = |it: &Qualifier| {
            !matches!(
                it.kind,
                hir::QualifierKind::Rejects
                    | hir::QualifierKind::That
                    | hir::QualifierKind::Refines
            )
        };
        !vocabulary.origins.is_empty() || self.hir(file).qualifiers.iter().any(is_used)
    }

    #[optimize(size)]
    pub(super) fn check_qualifiers(&mut self, file: FileId) {
        let program = self.p;
        let Some(vocabulary) = &program.vocabulary else {
            return;
        };
        if self.hir(file).kind == FileKind::Declaration {
            self.check_origin_declarations(file, vocabulary);
            self.check_origin_names(file, vocabulary);
            return;
        }
        self.check_origin_declarations(file, vocabulary);
        self.check_origin_names(file, vocabulary);
        let mut analysis = Analysis {
            vocabulary,
            known: std::mem::take(&mut self.known_about_qualifiers),
            summaries: Summaries {
                lowest: usize::MAX,
                ..Summaries::default()
            },
            reported: FxHashSet::default(),
        };
        let mut walk = walk::Walk::new(self, &mut analysis, file, true);
        walk.file_body();
        let hir = self.hir(file);
        // The others are walked where they are written.
        let mut open: Vec<hir::StmtId> = hir.ids(hir.body).collect();
        while let Some(s) = open.pop() {
            match hir[s].kind {
                StmtKind::Fn(function) if !matches!(hir[function].body, FnBody::None) => {
                    let mut walk = walk::Walk::new(self, &mut analysis, file, true);
                    walk.function(function);
                }
                StmtKind::Module(module) => open.extend(hir.ids(hir[module].body)),
                _ => {}
            }
        }
        // Something was left out for lack of stack, so nothing of this file's may serve another.
        if !self.ran_out_of_stack() {
            self.known_about_qualifiers = analysis.known;
        }
    }

    fn check_origin_declarations(&mut self, file: FileId, vocabulary: &Vocabulary<'_>) {
        for &(of, start, end) in vocabulary.redeclared {
            if of == file {
                self.error_at((file, start, end), 100807, &[]);
            }
        }
        if let Some((of, start, end)) = vocabulary.too_many
            && of == file
        {
            self.error_at((file, start, end), 100808, &[]);
        }
    }

    fn check_origin_names(&mut self, file: FileId, vocabulary: &Vocabulary<'_>) {
        let hir = self.hir(file);
        for it in hir.qualifiers.iter() {
            let (start, end) = it.operand;
            let name = &hir.text[start as usize..end as usize];
            if it.kind == hir::QualifierKind::By && vocabulary.find(name).is_none() {
                self.error_at((file, start, end), 100806, &[Arg::Bytes(name)]);
            }
        }
    }
}
