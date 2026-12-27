//! What the standard library, the operating system and `mordant.toml` say about ownership.

use crate::ir::*;
use crate::{Config, FastMap, FastSet, FieldId, World, parallel};

pub const RESULT: &str = "core::result::Result";
pub const OPTION: &str = "core::option::Option";
const SYSTEM_CRATES: &[&str] = &["libc", "windows_sys", "winapi"];

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Role {
    /// The caller has to release the result.
    Acquire,
    Release,
    /// Makes something to settle.
    Promise,
    /// Says that a failure needs no report.
    Observe,
    Settle,
    /// Disarms the destructor of its argument.
    Forget,
    /// Uses its arguments until it returns.
    Borrow,
}

pub struct Known {
    pub roles: FastMap<Def, Role>,
    handles: FastSet<Def>,
    /// What an acquiring function fails with. What it mentions, it does not own.
    errors: FastSet<Def>,
    /// What can be settled.
    pub promises: FastSet<Def>,
}

fn of_std(path: &str) -> Option<Role> {
    let (owner, name) = path.rsplit_once("::")?;
    Some(match (owner.rsplit("::").next()?, name) {
        ("Box" | "Rc" | "Arc" | "CString", "into_raw" | "into_non_null")
        | ("IntoRawFd" | "IntoRawHandle" | "IntoRawSocket", _)
        | ("alloc", "alloc" | "alloc_zeroed") => Role::Acquire,
        ("Box" | "Rc" | "Arc" | "CString", "from_raw" | "from_non_null")
        | ("Rc" | "Arc", "decrement_strong_count")
        | ("Vec" | "String", "from_raw_parts")
        | ("FromRawFd" | "FromRawHandle" | "FromRawSocket", _)
        | ("alloc" | "GlobalAlloc", "dealloc" | "realloc") => Role::Release,
        ("mem", "forget") | ("ManuallyDrop", "new") | ("Box" | "Vec", "leak") => Role::Forget,
        _ if path.trim_start_matches('<').starts_with("core::fmt::") => Role::Borrow,
        _ => return None,
    })
}

/// `None` for a call that can keep what it is given.
fn of_system(name: &str) -> Option<Role> {
    let is_in = |names: &str| names.split(' ').any(|it| it == name);
    if is_in("open open64 openat creat socket accept accept4 dup eventfd epoll_create1 kqueue")
        || is_in("inotify_init1 memfd_create timerfd_create opendir fopen malloc calloc strdup")
    {
        Some(Role::Acquire)
    } else if is_in("close closedir fclose fdopendir fdopen free realloc CloseHandle closesocket") {
        Some(Role::Release)
    } else if is_in("read write pread pwrite lseek fstat fsync ftruncate fchmod fcntl readdir")
        || is_in("bind listen connect send recv setsockopt getsockopt dup2 memcpy memset strlen")
    {
        Some(Role::Borrow)
    } else {
        None
    }
}

impl Known {
    pub fn new(world: &World, config: &Config) -> Known {
        let configured = [
            (&config.acquire_fns, Role::Acquire),
            (&config.release_fns, Role::Release),
            (&config.promise_fns, Role::Promise),
            (&config.promise_handled_fns, Role::Observe),
            (&config.settle_fns, Role::Settle),
        ];
        let keep = config.borrow_fns.negated();
        let role = |&def: &Def| {
            let (info, path) = (world.def(def), world.path(def));
            let role = if !matches!(info.kind, DefKind::Fn | DefKind::Method) {
                return None;
            } else if let Some(it) = configured.iter().find(|it| it.0.matches(path)) {
                Some(it.1)
            } else if SYSTEM_CRATES.contains(&world.str(info.krate)) {
                of_system(world.name(def))
            } else {
                of_std(path).filter(|_| !world.is_member(def))
            };
            let borrows =
                || (config.borrow_fns.matches(path) && !keep.matches(path)).then_some(Role::Borrow);
            Some((def, role.or_else(borrows)?))
        };
        let roles = parallel(&world.defs().collect::<Vec<_>>(), role);
        let roles: FastMap<Def, Role> = roles.into_iter().flatten().collect();
        let with = |role| {
            (roles.iter().filter(move |it| *it.1 == role)).filter_map(|it| world.func(*it.0))
        };
        let settled = with(Role::Settle).filter_map(|it| it.inputs.first());
        let settled = settled.filter_map(|&it| world.as_adt(world.peel_refs(it)));
        let errors = with(Role::Acquire).filter_map(|it| match world.as_adt(it.output)?.1 {
            [_, Arg::Ty(error)] => world.as_adt(*error),
            _ => None,
        });
        let handles = world.adts().map(|it| it.def);
        Known {
            promises: settled.map(|it| it.0).collect(),
            handles: (handles.filter(|&it| config.handle_types.matches(world.path(it)))).collect(),
            errors: errors.map(|it| it.0).collect(),
            roles,
        }
    }

    pub fn role(&self, callee: &Callee) -> Option<Role> {
        let of = |def: Option<Def>| self.roles.get(&def?).copied();
        of(callee.resolved()).or_else(|| of(callee.named()))
    }

    /// A pointer or a handle, which no destructor looks after.
    pub fn is_raw(&self, world: &World, ty: Ty) -> bool {
        world.is_raw_pointer(ty)
            || (world.as_adt(ty)).is_some_and(|it| self.handles.contains(&it.0))
    }

    pub fn is_error(&self, adt: Def) -> bool {
        self.errors.contains(&adt)
    }

    /// Whether the field is only wrapping, so that the whole value stands for what is in it.
    pub fn is_wrapping(&self, world: &World, id: FieldId) -> bool {
        let adt = world.adt(id.adt).filter(|_| world.is_member(id.adt));
        let variant = adt.and_then(|it| it.variants.get(id.variant as usize));
        let (Some(adt), Some(variant), Some(field)) = (adt, variant, world.field(id)) else {
            return true;
        };
        let is_param = |ty| matches!(world.ty(ty), TyKind::Param(_) | TyKind::Alias(..));
        let is_data = |it: &&Field| world.adt_path(it.ty) != "core::marker::PhantomData";
        let fields = variant.fields.iter().filter(is_data).count();
        adt.drop.is_none()
            && !self.is_error(id.adt)
            && (fields <= 2 && world.mentions(field.ty, &is_param)
                || fields == 1 && adt.variants.len() == 1
                || world.def(id.adt).kind == DefKind::Union)
    }
}

/// Whether a value of the type has room for a pointer or a descriptor.
pub fn carries(world: &World, ty: Ty) -> bool {
    match world.ty(ty) {
        TyKind::Bool | TyKind::Char | TyKind::Float(_) | TyKind::Never | TyKind::FnDef(..) => false,
        TyKind::Int(_, bits) => !matches!(bits, 8 | 16),
        TyKind::Tuple(items) => items.iter().any(|&it| carries(world, it)),
        TyKind::Array(item, _) => carries(world, *item),
        TyKind::Adt(def, _) => {
            (world.adt(*def)).is_none_or(|adt| adt.variants.iter().any(|it| !it.fields.is_empty()))
        }
        _ => true,
    }
}
