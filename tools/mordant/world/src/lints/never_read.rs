use super::dead::{Claim, describe, is_written};
use crate::ir::*;
use crate::text::is_all_compiled;
use crate::uses::{Slot, Uses};
use crate::{FastMap, FastSet, Finding, Lint, World};

/// Flags a setting or an error that is stored and then dropped: a field of a type whose name ends
/// in `Options`, `Config` or the like, or of an error type, that is given a value and that no
/// target reads other than to copy it. The compiler's `dead_code` skips `pub` fields and takes a
/// copy for a read. Also flags a field that only goes from one of the `decoders` to one of the
/// `encoders`, and memory from an allocator that is only written.
///
/// Derived impls do not count as reads, but it is quiet about a type that is compared, hashed or
/// printed with them, except for the odd flag that the type's readers left out. Also quiet about
/// what works unread (a `Drop`, an owner of borrowed memory, a fixed layout, a leading `_`), a
/// type with many such fields, and a name that tests or other code that the run did not compile
/// mention.
pub const LINT: Lint = Lint {
    name: "never_read",
    group: "unused",
    summary: "a setting or an error is stored and nothing acts on it",
};

const SETTINGS: &[&str] = &["Options", "Opts", "Config", "Settings", "Features"];
const MANY_UNREAD: usize = 4;
/// For each that is unread.
const MANY_FIELDS: usize = 6;

/// Whether all that a value of the type does is to hold information.
fn is_data(world: &World, ty: Ty, seen: &mut FastSet<Ty>) -> bool {
    let mut all =
        |tys: Vec<Ty>| (tys.into_iter()).all(|it| !seen.insert(it) || is_data(world, it, seen));
    match world.ty(ty) {
        TyKind::Array(it, _) | TyKind::Slice(it) => all(vec![*it]),
        TyKind::Tuple(items) => !items.is_empty() && all(items.to_vec()),
        TyKind::Adt(def, _) if world.is_member(*def) => world.adt(*def).is_some_and(|adt| {
            let fields = adt.variants.iter().flat_map(|it| &it.fields);
            adt.drop.is_none() && adt.size != Some(0) && all(fields.map(|it| it.ty).collect())
        }),
        TyKind::Adt(def, _) => match world.name(*def) {
            "String" | "CString" | "PathBuf" | "OsString" => true,
            "Vec" | "Box" | "Option" | "Cell" => all(Vec::from_iter(world.first_arg(ty))),
            _ => false,
        },
        TyKind::Bool | TyKind::Char | TyKind::Int(..) | TyKind::Float(_) | TyKind::Str => true,
        TyKind::Ref(Mutability::Not, _) => true,
        _ => false,
    }
}

/// A type with many unread fields copies the interface of another program.
pub fn leave_out_mirrors(claims: &mut Vec<Claim>) {
    let owner = |it: &Claim| match &it.subject {
        Some(of) if it.finding.lint == LINT.name => Some([&of.home, &of.owner].map(String::clone)),
        _ => None,
    };
    let owners = Vec::from_iter(claims.iter().filter_map(owner));
    let count = |it| owners.iter().filter(|&of| *of == it).count();
    claims.retain(|it| owner(it).is_none_or(|it| count(it) < MANY_UNREAD));
}

/// For each generated type, the first function that a person wrote and that takes it.
fn taken_by(world: &World) -> FastMap<Def, Span> {
    let is_generated = |&it: &Def| world.def(it).flags.has(DefFlags::INCLUDED);
    let mut all = Vec::new();
    for func in world.funcs().filter(|it| is_written(world, it.def)) {
        let inputs = func.inputs.iter().map(|&it| world.peel_refs(it));
        let of = inputs.filter_map(|it| Some(world.as_adt(it)?.0));
        all.extend((of.filter(is_generated)).map(|it| (it, world.def(func.def).span)));
    }
    all.sort_by_key(|it| std::cmp::Reverse((world.str(it.1.file), it.1.lo)));
    all.into_iter().collect()
}

pub fn check(world: &World, uses: &Uses) -> Vec<Claim> {
    let (mut found, taken_by) = (Vec::new(), taken_by(world));
    let mut unread = FastMap::default();
    for (slot, _) in uses.of.iter().filter(|it| !it.1.is_read) {
        if let Slot::Field(id) = slot {
            *unread.entry(id.adt).or_insert(0) += 1;
        }
    }
    let is_left_out = |of: Def, ty| {
        let fields = |it: &Adt| it.variants.iter().map(|it| it.fields.len()).sum::<usize>();
        *world.ty(ty) == TyKind::Bool
            && (world.adt(of).zip(unread.get(&of)))
                .is_some_and(|it| fields(it.0) >= MANY_FIELDS * it.1)
    };
    let finding = |at: Span, message: String, note: Option<(Span, &str)>| Finding {
        lint: LINT.name,
        at: world.location(at),
        message,
        notes: Vec::from_iter(note.map(|it| (world.location(it.0), it.1.to_string()))),
        help: "act on the value where it was meant to count, or delete what computes it".into(),
    };
    for (&slot, it) in uses.of.iter().filter(|it| !it.1.is_read) {
        let varies = it.computed.or(it.constant.filter(|_| it.unset > 0));
        let (Slot::Field(id), Some(set)) = (slot, varies) else {
            continue;
        };
        let (Some(field), Some((name, mut subject))) = (world.field(id), describe(world, id))
        else {
            continue;
        };
        let comes_back = |to: &Slot| {
            let back = uses.of.get(to).map_or(&[][..], |it| &it.copied_to);
            !back.is_empty() && back.iter().all(|&it| it == slot)
        };
        let is_error = |it| world.adt_path(it).trim_end_matches('s').ends_with("Error");
        let is_error = world.mentions(field.ty, &is_error);
        let is_setting = SETTINGS.iter().any(|it| world.name(id.adt).ends_with(it))
            && (!it.may_own || world.flags(field.ty).has(TyFlags::COPY));
        if !(is_error || is_setting || it.is_decoded)
            || (uses.compared.contains(&id.adt) && !it.is_decoded && !is_left_out(id.adt, field.ty))
            || world.str(field.name).starts_with('_')
            || world.def(id.adt).span.expn != Expn::default()
            || !it.copied_to.iter().all(comes_back)
            || !is_data(world, field.ty, &mut FastSet::default())
        {
            continue;
        }
        let message = match it.is_decoded {
            true => format!("`{name}` is decoded, and only encoders and derived impls read it"),
            false => format!("`{name}` is set, and only copies and derived impls depend on it"),
        };
        let (at, note) = match (is_written(world, id.adt), taken_by.get(&id.adt)) {
            (true, _) => (field.span, (set, "set here")),
            (false, Some(&by)) => (by, (field.span, "in generated code")),
            (false, None) => continue,
        };
        subject.home = world.str(at.file).to_string();
        found.push(Claim {
            about: world.location(field.span),
            finding: finding(at, message, Some(note)),
            subject: Some(subject),
        });
    }
    for &(func, name, span) in &uses.filled {
        let name = world.str(name);
        if !name.starts_with('_')
            && span.expn == Expn::default()
            && (world.func(func)).is_some_and(|it| is_all_compiled(world, it))
        {
            let message = format!("`{name}` is new memory that nothing reads or hands on");
            found.push(Claim {
                about: world.location(span),
                finding: finding(span, message, None),
                subject: None,
            });
        }
    }
    found
}
