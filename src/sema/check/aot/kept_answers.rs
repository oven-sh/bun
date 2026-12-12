use super::answers::{
    ClassRef, FunctionRef, GaveUp, IndexSignature, ListedMember, ObjectMember, PositionTypes,
    SignatureShape, WrittenType,
};
use super::class_stores::StoreIndex;
use super::queries::AliasScan;
use super::type_identity::TypeIdentity;
use super::type_shape::{BuiltinShape, PrimitiveKinds, TypeShape};
use crate::atom::Atom;
use crate::check::links::ByType;
use crate::hir::TypeNodeId;
use crate::program::{FileId, Sym};
use crate::session::Arena;
use crate::types::{SigId, TypeId};
use crate::util::FxHashMap;

#[derive(Default)]
pub(crate) struct KeptAnswers {
    memo: KeptMemo<'static>,
    /// Holds what the task in progress has found.
    arena: Option<Box<Arena>>,
    pub(super) of_lowering: Option<Box<dyn core::any::Any + Send>>,
    pub(super) of_lowering_in_last_task: Option<Box<dyn core::any::Any + Send>>,
    pub(super) hand_on_of_lowering: Option<HandOn>,
}

pub type HandOn =
    fn(Box<dyn core::any::Any + Send>) -> Option<Box<dyn core::any::Any + Send>>;

impl KeptAnswers {
    pub(super) fn take<'c>(&mut self) -> (KeptMemo<'c>, Box<Arena>) {
        let arena = self.arena.take().unwrap_or_default();
        let mut memo = std::mem::take(&mut self.memo);
        memo.last_row = None;
        (memo, arena)
    }

    pub(super) fn put_back(&mut self, memo: KeptMemo<'static>, arena: Box<Arena>) {
        self.memo = memo;
        self.arena = Some(arena);
    }

    pub(crate) fn clear(&mut self) {
        self.memo = KeptMemo::default();
        self.arena = None;
        let state = self.of_lowering.take();
        if let Some(state) = state.or_else(|| self.of_lowering_in_last_task.take()) {
            let hand_on = self.hand_on_of_lowering;
            self.of_lowering_in_last_task = hand_on.and_then(|hand_on| hand_on(state));
        }
    }
}

const ROWS_IN_BLOCK: usize = 1 << 10;

pub struct Blocks<T> {
    blocks: Vec<Box<[T; ROWS_IN_BLOCK]>>,
    len: usize,
}

impl<T> Default for Blocks<T> {
    fn default() -> Blocks<T> {
        Blocks {
            blocks: Vec::new(),
            len: 0,
        }
    }
}

impl<T: Copy + Default> Blocks<T> {
    #[inline]
    pub fn len(&self) -> usize {
        self.len
    }

    #[inline]
    pub fn get(&self, index: usize) -> Option<&T> {
        match index < self.len {
            true => Some(&self[index]),
            false => None,
        }
    }

    #[inline]
    pub fn get_mut(&mut self, index: usize) -> Option<&mut T> {
        match index < self.len {
            true => Some(&mut self[index]),
            false => None,
        }
    }

    pub fn iter(&self) -> impl Iterator<Item = &T> {
        self.blocks
            .iter()
            .flat_map(|block| block.iter())
            .take(self.len)
    }

    pub fn iter_mut(&mut self) -> impl Iterator<Item = &mut T> {
        self.blocks
            .iter_mut()
            .flat_map(|block| block.iter_mut())
            .take(self.len)
    }

    #[inline]
    pub fn push(&mut self, value: T) {
        let index = self.len;
        self.grow_to(index + 1);
        self[index] = value;
    }

    #[inline]
    pub fn grow_to(&mut self, len: usize) {
        debug_assert!(self.len <= len);
        self.len = len;
        if self.blocks.len() * ROWS_IN_BLOCK < len {
            self.add_blocks();
        }
    }

    #[cold]
    #[inline(never)]
    fn add_blocks(&mut self) {
        while self.blocks.len() * ROWS_IN_BLOCK < self.len {
            let block = vec![T::default(); ROWS_IN_BLOCK].into_boxed_slice();
            let block: Result<Box<[T; ROWS_IN_BLOCK]>, _> = block.try_into();
            let Ok(block) = block else {
                unreachable!("the list was made as long as a block");
            };
            self.blocks.push(block);
        }
    }
}

impl<T> core::ops::Index<usize> for Blocks<T> {
    type Output = T;

    #[inline]
    fn index(&self, index: usize) -> &T {
        debug_assert!(index < self.len);
        &self.blocks[index / ROWS_IN_BLOCK][index % ROWS_IN_BLOCK]
    }
}

impl<T> core::ops::IndexMut<usize> for Blocks<T> {
    #[inline]
    fn index_mut(&mut self, index: usize) -> &mut T {
        debug_assert!(index < self.len);
        &mut self.blocks[index / ROWS_IN_BLOCK][index % ROWS_IN_BLOCK]
    }
}

impl KeptMemo<'_> {
    pub(super) unsafe fn outliving_its_borrow(self) -> KeptMemo<'static> {
        // SAFETY: that arena is freed behind the memo, and `KeptAnswers::take` hands both out together.
        unsafe { std::mem::transmute::<KeptMemo<'_>, KeptMemo<'static>>(self) }
    }
}

#[derive(Copy, Clone, Default)]
pub(super) struct TypeAnswers<'c> {
    pub(super) shape: Option<TypeShape<'c>>,
    pub(super) identity: Option<TypeIdentity>,
    pub(super) awaited: Option<TypeId>,
    pub(super) reads_untrusted_declaration: Option<bool>,
    pub(super) facts: u8,
    object: u32,
}

#[derive(Copy, Clone, Default)]
pub(super) struct ObjectAnswers<'c> {
    pub(super) primitives: Option<PrimitiveKinds>,
    pub(super) builtin_base: Option<Option<TypeShape<'c>>>,
    pub(super) accepted_builtins: Option<&'c [BuiltinShape]>,
    pub(super) accepted_class_constructors: Option<&'c [ClassRef]>,
    pub(super) members: Option<&'c [ObjectMember]>,
    pub(super) listed_members: Option<&'c [ListedMember]>,
    pub(super) index_signatures: Option<&'c [IndexSignature]>,
    first_member_type: u32,
    member_type_count: u32,
}

#[derive(Default)]
pub(super) struct KeptMemo<'c> {
    rows: ByType,
    types: Blocks<TypeAnswers<'c>>,
    objects: Blocks<ObjectAnswers<'c>>,
    member_types: Blocks<Option<(Atom, PositionTypes)>>,
    pub(super) signatures: FxHashMap<SigId, SignatureShape<'c>>,
    pub(super) function_signatures: FxHashMap<FunctionRef, SignatureShape<'c>>,
    pub(super) signature_results: FxHashMap<SigId, TypeId>,
    pub(super) variables: FxHashMap<Sym, WrittenType>,
    pub(super) written_forms: FxHashMap<(FileId, TypeNodeId), TypeId>,
    pub(super) alias_scans: FxHashMap<Sym, AliasScan>,
    pub(super) alias_reads: FxHashMap<Sym, bool>,
    pub(super) store_indexes: FxHashMap<FileId, StoreIndex<'c>>,
    /// Of names that are published: the primitives with a property of that name.
    pub(super) primitives_with_property: FxHashMap<Atom, PrimitiveKinds>,
    /// The same of the subtypes of built-ins that the program declares, a bit each, and the list of those.
    pub(super) subtypes_with_property: (usize, FxHashMap<Atom, u64>),
    last_row: Option<(TypeId, TypeRow)>,
}

#[derive(Copy, Clone)]
pub(super) struct TypeRow(u32);

impl TypeRow {
    #[inline]
    pub(super) fn number(self) -> u32 {
        self.0
    }
}

#[derive(Copy, Clone)]
pub(super) struct ObjectRow(u32);

impl<'c> KeptMemo<'c> {
    #[inline]
    pub(super) fn find_type(&self, ty: TypeId) -> Option<&TypeAnswers<'c>> {
        match self.rows.get(ty) {
            0 => None,
            row => Some(&self.types[row as usize - 1]),
        }
    }

    #[inline]
    pub(super) fn type_row(&mut self, ty: TypeId) -> TypeRow {
        if let Some((last, row)) = self.last_row
            && last == ty
        {
            return row;
        }
        let row = match self.rows.get(ty) {
            0 => self.add_type(ty),
            row => TypeRow(row - 1),
        };
        self.last_row = Some((ty, row));
        row
    }

    #[cold]
    #[inline(never)]
    fn add_type(&mut self, ty: TypeId) -> TypeRow {
        self.types.push(TypeAnswers::default());
        let count = self.types.len() as u32;
        self.rows.set(ty, count);
        TypeRow(count - 1)
    }

    #[inline]
    pub(super) fn object_row(&mut self, ty: TypeId) -> ObjectRow {
        let TypeRow(row) = self.type_row(ty);
        match self.types[row as usize].object {
            0 => self.add_object(row),
            object => ObjectRow(object - 1),
        }
    }

    #[cold]
    #[inline(never)]
    fn add_object(&mut self, row: u32) -> ObjectRow {
        self.objects.push(ObjectAnswers::default());
        let count = self.objects.len() as u32;
        self.types[row as usize].object = count;
        ObjectRow(count - 1)
    }

    /// Takes a mutable borrow for the sake of `Queries::kept_about_type`.
    #[inline]
    pub(super) fn type_at(&mut self, row: TypeRow) -> &mut TypeAnswers<'c> {
        &mut self.types[row.0 as usize]
    }

    #[inline]
    pub(super) fn object_at(&mut self, row: ObjectRow) -> &mut ObjectAnswers<'c> {
        &mut self.objects[row.0 as usize]
    }

    #[inline]
    pub(super) fn find_member_types(
        &self,
        row: ObjectRow,
        member: ListedMember,
    ) -> Option<PositionTypes> {
        let object = &self.objects[row.0 as usize];
        if member.property_index >= object.member_type_count {
            return None;
        }
        let kept = self.member_types[(object.first_member_type + member.property_index) as usize];
        kept.and_then(|(name, types)| (name == member.name.atom()).then_some(types))
    }

    #[inline]
    pub(super) fn has_room_for_member_types(&self, row: ObjectRow) -> bool {
        self.objects[row.0 as usize].member_type_count != 0
    }

    pub(super) fn make_room_for_member_types(&mut self, row: ObjectRow, count: u32) {
        let object = &mut self.objects[row.0 as usize];
        object.first_member_type = self.member_types.len() as u32;
        object.member_type_count = count;
        self.member_types
            .grow_to(self.member_types.len() + count as usize);
    }

    #[inline]
    pub(super) fn keep_member_types(
        &mut self,
        row: ObjectRow,
        member: ListedMember,
        types: PositionTypes,
    ) {
        let object = &self.objects[row.0 as usize];
        if member.property_index < object.member_type_count {
            self.member_types[(object.first_member_type + member.property_index) as usize] =
                Some((member.name.atom(), types));
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum KeptFact {
    ListsInt32,
    HasLayoutInEveryValue,
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
#[repr(u8)]
pub(super) enum TypeQuestion {
    Shape,
    Awaited,
    Primitives,
    BuiltinBase,
    AcceptedBuiltins,
    AcceptedClassConstructors,
    ListedMembers,
    IndexSignatures,
    Identity,
}

pub(super) type GaveUpAnswers = FxHashMap<(TypeId, TypeQuestion), GaveUp>;
