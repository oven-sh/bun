//! What one compilation records: its items, and each body as unoptimized MIR without the
//! unwind paths, the storage markers and the branches that a constant rules out.

use crate::codec::{Codec, Reader, Writer, facts};

macro_rules! ids {
    ($($(#[$m:meta])* $name:ident),*) => {$(
        $(#[$m])*
        #[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug, Default)]
        pub struct $name(pub u32);
    )*};
}
ids!(
    /// A string.
    Sym,
    /// An item of any crate.
    Def,
    Ty,
    /// The macros and desugarings that wrote a piece of code. The default is none.
    Expn
);

pub type Local = u32;
pub type Block = u32;

/// The local that a body returns. Its parameters are the locals after it.
pub const RETURN: Local = 0;

/// Byte offsets into a file. Code from a macro is at the outermost call of the macro.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug, Default)]
pub struct Span {
    pub file: Sym,
    pub lo: u32,
    pub hi: u32,
    pub expn: Expn,
}

impl Span {
    pub fn contains(self, at: u32) -> bool {
        (self.lo..self.hi).contains(&at)
    }

    pub fn is_within(self, lo: u32, hi: u32) -> bool {
        lo <= self.lo && self.hi <= hi
    }
}

impl Syntax {
    /// The code around `at` that a feature, a profile or a flag can leave out.
    pub fn set_around(&self, at: u32) -> impl Iterator<Item = &Gated> {
        (self.gated.iter()).filter(move |it| it.by == Gate::Setting && it.at.contains(at))
    }
}

macro_rules! flags {
    ($name:ident { $($(#[$m:meta])* $flag:ident = $bit:literal,)* }) => {
        #[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, Default)]
        pub struct $name(u32);
        impl $name {
            $($(#[$m])* pub const $flag: Self = Self(1 << $bit);)*
            pub fn has(self, flag: Self) -> bool {
                self.0 & flag.0 != 0
            }
            pub fn with(self, flag: Self, on: bool) -> Self {
                Self(self.0 | if on { flag.0 } else { 0 })
            }
        }
        impl std::ops::BitOr for $name {
            type Output = Self;
            fn bitor(self, other: Self) -> Self {
                Self(self.0 | other.0)
            }
        }
        impl Codec for $name {
            fn write(&self, w: &mut Writer) {
                self.0.write(w);
            }
            fn read(r: &mut Reader<'_>) -> Self {
                Self(u32::read(r))
            }
        }
    };
}

flags!(DefFlags {
    UNSAFE = 0,
    /// Declared in an `extern` block.
    FOREIGN = 1,
    /// Has an ABI other than Rust's.
    EXTERN_ABI = 2,
    /// Reached by its symbol, the entry point, or [`DefFlags::PUBLIC`] in a crate that has users
    /// outside the workspace.
    EXPORTED = 3,
    /// In an impl that `#[derive]` wrote.
    DERIVED = 4,
    /// In a file that `include!` brought in, which is generated code as a rule.
    INCLUDED = 5,
    MUTABLE_STATIC = 6,
    THREAD_LOCAL = 7,
    COLD = 8,
    /// Another crate can call the function, name the static, or build the type or change a field of it.
    PUBLIC = 9,
    INLINE_ALWAYS = 10,
    TRACK_CALLER = 11,
    TARGET_FEATURE = 12,
    /// A trait without `dyn` values, or a method that they lack.
    NO_DYN = 13,
});

flags!(TyFlags {
    /// Mentions a generic parameter. The other flags are then not set.
    GENERIC = 0,
    NEEDS_DROP = 1,
    COPY = 2,
    /// Cannot change behind a shared reference.
    FREEZE = 3,
});

flags!(Repr {
    C = 0,
    PACKED = 1,
    TRANSPARENT = 2,
    INT = 3,
    SIMD = 4,
});

facts! {
    #[derive(Clone, Debug)]
    pub struct Header {
        pub krate: String,
        pub target: String,
        pub pointer_bits: u8,
        /// The section of the baseline file that the unit's findings count in.
        pub section: String,
        pub is_test: bool,
        /// The level of a lint where no [`LevelAt`] covers the finding, for each lint that is not at `warn`.
        pub levels: Box<[(String, Level)]>,
    }

    #[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
    pub enum Level { Allow, Warn, Deny, }

    /// The level that an attribute gives a lint within `span`.
    #[derive(Clone, Debug)]
    pub struct LevelAt {
        pub span: Span,
        pub lint: Sym,
        pub level: Level,
    }

    /// What a file says before `#[cfg]` and macros are applied.
    #[derive(Clone, Debug)]
    pub struct Syntax {
        pub file: Sym,
        /// Whether a [`Gate::Setting`] can leave the whole file out.
        pub is_optional: bool,
        pub gated: Box<[Gated]>,
        /// Where the enums are named that have a gated variant.
        pub open_enums: Box<[u32]>,
        pub macro_calls: Box<[MacroCall]>,
        pub macros: Box<[MacroDef]>,
        pub branches: Box<[Branch]>,
        /// For each name that several functions have, where it is declared.
        pub namesakes: Box<[Box<[u32]>]>,
        /// Where a name is written whose meaning a [`Gate::Setting`] chooses among imports.
        pub chosen_names: Box<[u32]>,
        /// The path of what an import with such a name brings in, and whether it is exported again.
        pub chosen_items: Box<[(Sym, bool)]>,
    }

    /// Code that not every build has.
    #[derive(Clone, Debug)]
    pub struct Gated {
        pub at: Span,
        pub by: Gate,
        pub what: GatedCode,
        /// The functions, constants, statics and imports in it. For tokens, every name.
        pub declares: Box<[Sym]>,
    }

    #[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
    pub enum Gate {
        /// The other targets show what the code does.
        Platform,
        /// A feature, a profile or a flag.
        Setting,
    }

    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    pub enum GatedCode {
        Import,
        Module,
        /// Some part of a group of tokens for a macro.
        Tokens,
        Other,
    }

    #[derive(Clone, Debug)]
    pub struct MacroCall {
        pub name: Sym,
        pub at: Span,
        pub given: Box<[Sym]>,
    }

    #[derive(Clone, Debug)]
    pub struct MacroDef {
        pub name: Sym,
        pub body: Span,
    }

    /// An `if`, `while`, `match`, `let else`, guard, `&&` or `||`.
    #[derive(Clone, Debug)]
    pub struct Branch {
        pub condition: Span,
        pub decides: Span,
    }

    #[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
    pub enum DefKind {
        Fn, Method, Closure, Const, Static, InlineConst, Ctor, Struct, Enum, Union, Trait, Impl, Other,
    }

    #[derive(Clone, Debug)]
    pub struct DefInfo {
        /// The compiler's hash of the item's path, the same from every crate of one target.
        pub hash: u128,
        pub kind: DefKind,
        pub krate: Sym,
        pub name: Sym,
        /// `krate::module::Type::method`, `<krate::Type as krate::Trait>::method`, `slice::len`,
        /// `ptr::cast`: where the item is defined, without generics.
        pub path: Sym,
        /// The item's name.
        pub span: Span,
        pub flags: DefFlags,
    }

    #[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
    pub enum Mutability { Not, Mut, }

    #[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
    pub enum Sign { Unsigned, Signed, }

    #[derive(Clone, PartialEq, Eq, Hash, Debug)]
    pub enum TyKind {
        Bool,
        Char,
        /// `usize` and `isize` have 0 bits.
        Int(sign: Sign, bits: u8),
        Float(bits: u8),
        Str,
        Never,
        Ref(m: Mutability, to: Ty),
        Ptr(m: Mutability, to: Ty),
        Adt(def: Def, args: Box<[Arg]>),
        Tuple(items: Box<[Ty]>),
        Array(item: Ty, len: Option<u64>),
        Slice(item: Ty),
        FnDef(def: Def, args: Box<[Arg]>),
        FnPtr(inputs: Box<[Ty]>, output: Ty),
        /// With the arguments of the function that it is written in.
        Closure(def: Def, captures: Box<[Ty]>, args: Box<[Arg]>),
        Dyn(principal: Option<Def>),
        Param(name: Sym),
        /// An associated type that depends on a parameter.
        Alias(def: Def, args: Box<[Arg]>),
        Foreign(def: Def),
        Other,
    }

    #[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
    pub enum Arg {
        Ty(ty: Ty),
        Const(bits: u128),
        ConstParam(name: Sym),
        Unknown,
    }

    #[derive(Clone, Debug)]
    pub struct TyInfo {
        pub kind: TyKind,
        pub flags: TyFlags,
    }

    #[derive(Clone, Debug)]
    pub struct Adt {
        pub def: Def,
        pub repr: Repr,
        /// A struct or a union has one.
        pub variants: Box<[Variant]>,
        pub drop: Option<Def>,
        /// In bytes, if the type has no parameters.
        pub size: Option<u64>,
    }

    #[derive(Clone, Debug)]
    pub struct Variant {
        pub name: Sym,
        pub span: Span,
        /// What a switch on the discriminant compares with.
        pub discr: u128,
        pub fields: Box<[Field]>,
    }

    #[derive(Clone, Debug)]
    pub struct Field {
        pub name: Sym,
        pub span: Span,
        pub ty: Ty,
    }

    #[derive(Clone, Debug)]
    pub struct Impl {
        pub def: Def,
        pub of_trait: Def,
        pub trait_args: Box<[Arg]>,
        pub self_ty: Ty,
        pub is_negative: bool,
        pub assoc_tys: Box<[AssocTy]>,
    }

    #[derive(Clone, Debug)]
    pub struct AssocTy {
        /// The trait's item.
        pub item: Def,
        /// The item of the impl, or of the trait for a default, whose parameters `ty` names.
        pub owner: Def,
        pub ty: Ty,
    }

    /// The parameters of an item of any crate that has some, or that is in an impl or a trait.
    #[derive(Clone, Debug)]
    pub struct Generics {
        pub def: Def,
        /// The impl or the trait that the item is in.
        pub parent: Option<Def>,
        /// In the order of the arguments, so those of what is around the item come first.
        pub params: Box<[Sym]>,
        /// A trait and its arguments, of which the first is the type that implements it.
        /// Supertraits are listed too, `Sized` is not. A trait lists those of its associated types.
        pub bounds: Box<[(Def, Box<[Arg]>)]>,
    }

    /// A function, closure, constant or static of the workspace.
    #[derive(Clone, Debug)]
    pub struct Func {
        pub def: Def,
        /// From the signature to the end of the body.
        pub span: Span,
        pub inputs: Box<[Ty]>,
        pub output: Ty,
        /// The body that a closure or an inline constant is written in.
        pub parent: Option<Def>,
        /// The type of the impl block.
        pub self_ty: Option<Ty>,
        /// The trait's method that this one implements.
        pub implements: Option<Def>,
        /// The trait that declares this method.
        pub declared_by: Option<Def>,
        /// What the linker calls a foreign or an exported item.
        pub symbol: Option<Sym>,
        /// Where the body starts in the unit's bodies.
        pub body: Option<u32>,
    }

    #[derive(Clone, Debug)]
    pub struct Body {
        pub arg_count: u32,
        pub locals: Box<[LocalDecl]>,
        /// The name of each variable that a closure captures.
        pub captures: Box<[(Sym, Place)]>,
        pub blocks: Box<[BlockData]>,
        /// The borrowed constants that are more than a [`Value`] can say.
        pub promoted: Box<[Body]>,
    }

    #[derive(Clone, Debug)]
    pub struct LocalDecl {
        pub ty: Ty,
        /// A temporary has none.
        pub name: Option<Sym>,
        pub span: Span,
    }

    #[derive(Clone, Debug)]
    pub struct BlockData {
        pub stmts: Box<[Stmt]>,
        pub term: Term,
        pub span: Span,
    }

    #[derive(Clone, Debug)]
    pub struct Stmt {
        pub span: Span,
        pub kind: StmtKind,
    }

    #[derive(Clone, Debug)]
    pub enum StmtKind {
        Assign(to: Place, value: Rvalue),
        SetDiscriminant(place: Place, variant: u32),
        /// Only for a local that is borrowed.
        StorageDead(local: Local),
        CopyNonOverlapping(src: Operand, dst: Operand, count: Operand),
    }

    #[derive(Clone, Debug)]
    pub enum Term {
        Goto(to: Block, decided_by: Option<Decided>),
        Switch { on: Operand, arms: Box<[(u128, Block)]>, otherwise: Block, },
        Return,
        Unreachable,
        Drop { place: Place, to: Block, },
        Call { callee: Callee, args: Box<[Operand]>, dest: Place, to: Option<Block>, },
        Assert { cond: Operand, expected: bool, kind: AssertKind, to: Block, },
        /// A `yield` or inline assembly.
        Opaque(to: Box<[Block]>),
    }

    /// A switch on a constant, of which the facts keep the arm that is taken.
    #[derive(Clone, Copy, Debug)]
    pub struct Decided {
        pub condition: Span,
        pub value: u128,
    }

    #[derive(Clone, Debug)]
    pub enum AssertKind {
        Bounds { len: Operand, index: Operand, },
        Overflow,
        DivideByZero,
        Other,
    }

    #[derive(Clone, Debug)]
    pub enum Callee {
        Fn {
            /// As written: for a trait's method, the trait's.
            def: Def,
            args: Box<[Arg]>,
            /// What runs, where the types decide it.
            resolved: Option<Def>,
        },
        Pointer(to: Operand),
    }

    #[derive(Clone, PartialEq, Eq, Hash, Debug)]
    pub struct Place {
        pub local: Local,
        pub proj: Box<[Proj]>,
    }

    #[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
    pub enum Proj {
        Deref,
        Field(index: u32, ty: Ty),
        Index(by: Local),
        ConstIndex { offset: u64, from_end: bool, },
        Subslice { from: u64, to: u64, from_end: bool, },
        Downcast(variant: u32),
        Cast(ty: Ty),
    }

    #[derive(Clone, PartialEq, Eq, Hash, Debug)]
    pub enum Operand {
        Copy(place: Place),
        Move(place: Place),
        Const(value: Box<Const>),
    }

    #[derive(Clone, PartialEq, Eq, Hash, Debug)]
    pub struct Const {
        pub ty: Ty,
        /// The `const` item that the code names.
        pub item: Option<Def>,
        /// The arguments of `item`.
        pub args: Box<[Arg]>,
        pub value: Value,
    }

    #[derive(Clone, PartialEq, Eq, Hash, Debug)]
    pub enum Value {
        Unknown,
        /// The bits of an integer, `bool`, `char`, float or address.
        Int(bits: u128),
        /// The first bytes of a string or a byte string, its length and a hash of all of it.
        Bytes(start: Box<[u8]>, len: u64, hash: u64),
        Adt(def: Def, variant: u32, fields: Box<[Value]>),
        /// A tuple or an array.
        List(items: Box<[Value]>),
        Ref(to: Box<Value>),
        Fn(def: Def),
        /// The address of a static.
        Static(def: Def),
        Param(name: Sym),
        Promoted(index: u32),
    }

    #[derive(Clone, Debug)]
    pub enum Rvalue {
        Use(value: Operand),
        Repeat(value: Operand),
        Ref(m: Mutability, place: Place),
        RawPtr(m: Mutability, place: Place),
        ThreadLocal(def: Def),
        Cast(kind: Cast, value: Operand, to: Ty),
        Binary(op: BinOp, left: Operand, right: Operand),
        Unary(op: UnOp, value: Operand),
        Discriminant(place: Place),
        Aggregate(kind: Aggregate, items: Box<[Operand]>),
    }

    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    pub enum Cast {
        IntToInt, FloatToInt, IntToFloat, FloatToFloat, PtrToPtr, PtrToInt, IntToPtr,
        Unsize, ToFnPointer, Transmute,
        /// From the pointer inside a `Box`, to dereference the box.
        BoxDeref,
        Other,
    }

    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    pub enum Aggregate {
        Tuple,
        Array,
        /// A union names the field that it sets.
        Adt { def: Def, variant: u32, union_field: Option<u32>, },
        Closure(def: Def),
        RawPtr,
    }

    #[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
    pub enum BinOp {
        Add, Sub, Mul,
        /// These three give the result and whether it overflowed.
        CheckedAdd, CheckedSub, CheckedMul,
        Div, Rem, BitXor, BitAnd, BitOr, Shl, Shr, Eq, Lt, Le, Ne, Ge, Gt, Cmp, Offset,
    }

    #[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
    pub enum UnOp {
        Not, Neg,
        /// The length of a slice.
        PtrMetadata,
    }
}
