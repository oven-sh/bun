use bun_sema::hir::{MemberId, PropKey};
use smallvec::SmallVec;

use super::DecoratedKind;
use super::plan::create_decoration;
use crate::builtins::id::BuiltinId;
use crate::ir::generated::{ECMAMode, FunctionFlags, FunctionKind};
use crate::ir::{AccessPart, DeclaredType, Edge, FunctionId, FunctionKey, ValueId};
use crate::lower::member::PropertyName;
use crate::lower::{FileLowering, FunctionLowering, call, function};

/// What `access` holds of a private member: the test of its name, and its latest functions.
#[derive(Copy, Clone)]
pub(super) struct PrivateState {
    pub(super) test: ValueId,
    pub(super) latest: ValueId,
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    /// `context.access`. A setter has no `get`, and a method or a getter has no `set`.
    pub(super) fn emit_access(
        &mut self,
        member: MemberId,
        kind: DecoratedKind,
        name: ValueId,
        private: Option<PrivateState>,
    ) -> ValueId {
        let key = self.file.hir.runtime_member_key(member);
        let mut captures: SmallVec<[ValueId; 2]> = SmallVec::new();
        match private {
            Some(private) => captures.extend([private.test, private.latest]),
            None if matches!(key, PropKey::Computed(_)) => captures.push(name),
            None => {}
        }
        let parts: [(&[u8], AccessPart); 3] = [
            (b"has", AccessPart::Has),
            (b"get", AccessPart::Get),
            (b"set", AccessPart::Set),
        ];
        let mut values: SmallVec<[(&[u8], ValueId); 3]> = SmallVec::new();
        for (text, part) in parts {
            let is_there = match part {
                AccessPart::Has => true,
                AccessPart::Get => kind != DecoratedKind::Setter,
                AccessPart::Set => matches!(
                    kind,
                    DecoratedKind::Field | DecoratedKind::Accessor | DecoratedKind::Setter
                ),
            };
            if is_there {
                let function = declare_access_function(self.file, member, part, captures.len());
                values.push((text, self.builder.new_closure(function, &captures)));
            }
        }
        self.emit_object(&values)
    }

    /// The helpers throw what plain Bun throws where the object lacks the private name.
    fn emit_private_access(
        &mut self,
        kind: DecoratedKind,
        part: AccessPart,
        object: ValueId,
    ) -> ValueId {
        let test = self.builder.capture(0);
        let latest = self.builder.capture(1);
        if part == AccessPart::Has {
            let helper = BuiltinId::CompilerHelpersRequireObjectOfPrivateTest;
            self.emit_builtin_call(helper, &[object]);
            return call::emit_call(self, test, Some(object), &[]);
        }
        let is_object = self.emit_builtin_call(BuiltinId::CompilerHelpersIsObject, &[object]);
        let (tested, untested, join) = (
            self.create_block(),
            self.create_block(),
            self.create_block(),
        );
        let found = self.builder.add_parameter(join, None);
        self.builder
            .branch(is_object, Edge::to(tested), Edge::to(untested));
        self.continue_in(tested);
        let has_name = call::emit_call(self, test, Some(object), &[]);
        self.jump_with(join, &[has_name]);
        self.continue_in(untested);
        let lacks_name = self.builder.boolean(false);
        self.jump_with(join, &[lacks_name]);
        self.continue_in(join);
        let action: &[u8] = match (kind, part) {
            (DecoratedKind::Method, _) => b"access private method",
            (_, AccessPart::Set) => b"write to private field",
            (_, AccessPart::Has | AccessPart::Get) => b"read from private field",
        };
        let action = self.file.intern_bytes(action);
        let action = self.builder.string(action);
        let helper = BuiltinId::CompilerHelpersRequirePrivateState;
        self.emit_builtin_call(helper, &[found, action]);
        let has_pair = matches!(kind, DecoratedKind::Field | DecoratedKind::Accessor);
        let index = i64::from(has_pair && part == AccessPart::Set);
        let index = self.builder.integer(index);
        let function = self.builder.elem_get(latest, index);
        match (kind, part) {
            (DecoratedKind::Method, _) => function,
            (_, AccessPart::Set) => {
                let value = self.builder.parameter(1);
                call::emit_call(self, function, Some(object), &[value]);
                value
            }
            (_, AccessPart::Has | AccessPart::Get) => {
                call::emit_call(self, function, Some(object), &[])
            }
        }
    }
}

/// The functions of `access` are anonymous in plain Bun, and so are these.
fn declare_access_function(
    file: &mut FileLowering<'_, '_, '_, '_>,
    member: MemberId,
    part: AccessPart,
    captures: usize,
) -> FunctionId {
    let key = FunctionKey::DecoratorAccess {
        file: file.file,
        member,
        part,
    };
    file.declare_function(key, |file| {
        let position = file.hir[member].name_pos;
        let mut header = function::create_header(file, key, FunctionKind::Arrow, position);
        header.flags |= FunctionFlags::IS_HIDDEN_IN_STACK_TRACES;
        header.captures = (0..captures)
            .map(|_| DeclaredType::untyped().into())
            .collect();
        let parameters = if part == AccessPart::Set { 2 } else { 1 };
        for _ in 0..parameters {
            header.parameters.push(DeclaredType::untyped());
        }
        header.length = parameters;
        header
    })
}

impl FileLowering<'_, '_, '_, '_> {
    pub(in crate::lower) fn lower_decorator_access(
        &mut self,
        function: FunctionId,
        member: MemberId,
        part: AccessPart,
    ) {
        let hir = self.hir;
        let position = hir[member].name_pos;
        let decoration = create_decoration(hir, member);
        let decoration =
            decoration.expect("only a decorated member has the functions of an access");
        let constant = match hir.runtime_member_key(member) {
            PropKey::Name(name) => Some(PropertyName::Constant(self.name_key(name))),
            PropKey::Computed(_) | PropKey::Private(_) | PropKey::None => None,
        };
        let mut lowering = FunctionLowering::begin(self, function);
        lowering.set_position(position);
        let object = lowering.builder.parameter(0);
        let result = if decoration.is_private {
            lowering.emit_private_access(decoration.kind, part, object)
        } else {
            let name =
                constant.unwrap_or_else(|| PropertyName::Computed(lowering.builder.capture(0)));
            match part {
                AccessPart::Has => lowering.emit_has(object, name),
                AccessPart::Get => lowering.emit_get(object, name),
                AccessPart::Set => {
                    let value = lowering.builder.parameter(1);
                    lowering.emit_set_in_mode(object, name, value, ECMAMode::Strict);
                    value
                }
            }
        };
        lowering.emit_return(result, None);
        lowering.finish();
    }
}
