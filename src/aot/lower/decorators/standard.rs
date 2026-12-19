use bun_sema::atom::known;
use bun_sema::check::aot::{AnythingReason, ObjectMemberKind, ShapeKind};
use bun_sema::hir::{self, ClassId, ClassSide, Flags, MemberId, MemberKind, PropKey};
use smallvec::SmallVec;

use super::access::PrivateState;
use super::{DecoratedKind, Decoration, DecorationGroup, StandardDecorationResult};
use crate::builtins::id::BuiltinId;
use crate::ir::generated::{ECMAMode, FunctionFlags, FunctionKind};
use crate::ir::{
    BlockId, ClassSlot, DeclaredType, Edge, FunctionId, FunctionKey, PropertyKeyId, TypeTable,
    ValueId,
};
use crate::lower::call;
use crate::lower::class::{self, AccessorFunction, ClassEvaluation, ClassPlan, find_member_value};
use crate::lower::function;
use crate::lower::layouts;
use crate::lower::member::PropertyName;
use crate::lower::object;
use crate::lower::{FileLowering, FunctionLowering};

/// What a decorator of a member is told of it. `access` is made for each call.
#[derive(Copy, Clone)]
struct DecoratedMember {
    member: MemberId,
    kind: DecoratedKind,
    is_static: ValueId,
    is_private: ValueId,
    private: Option<PrivateState>,
}

/// The members of the `context` that a decorator is called with.
#[derive(Copy, Clone)]
struct ContextFields {
    class: ClassId,
    kind: ValueId,
    name: ValueId,
    metadata: ValueId,
    member: Option<DecoratedMember>,
}

/// What a decorator may return: a function, or for an accessor an object.
#[derive(Copy, Clone)]
enum DecoratorResult {
    Function,
    Object,
}

/// What the decorations of one class share.
struct ClassDecorations<'l> {
    metadata: ValueId,
    static_method_initializers: Option<ValueId>,
    lists: &'l [ValueId],
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    pub(in crate::lower) fn emit_standard_decorations(
        &mut self,
        plan: &ClassPlan,
        evaluation: &ClassEvaluation,
    ) -> StandardDecorationResult {
        if evaluation.class_decorators.is_none() && plan.decorations.is_empty() {
            return StandardDecorationResult::default();
        }
        let class_position = self.file.hir[evaluation.class].start;
        self.set_position(class_position);
        let heritage = match evaluation.heritage {
            Some(heritage) => heritage,
            None => self.builder.undefined(),
        };
        let inputs = self.file.inputs;
        let helper = if inputs.may_set_symbol_metadata || inputs.may_make_key_of_metadata {
            BuiltinId::CompilerHelpersCreateDecoratorMetadataUnderAnySymbol
        } else {
            BuiltinId::CompilerHelpersCreateDecoratorMetadata
        };
        let metadata = self.emit_builtin_call(helper, &[heritage]);
        let lists: SmallVec<[ValueId; 8]> = (0..plan.initializer_list_count)
            .map(|_| self.emit_empty_list())
            .collect();
        if !lists.is_empty() {
            let state = self.builder.new_array(TypeTable::ANYTHING, &[], &lists);
            self.set_class_slot(evaluation.class, ClassSlot::DecoratorState, state);
        }
        let has_static_methods = plan
            .decorations
            .iter()
            .any(|decoration| decoration.group() == DecorationGroup::StaticMethod);
        let static_method_initializers = has_static_methods.then(|| self.emit_empty_list());
        let class_initializers = evaluation
            .class_decorators
            .as_ref()
            .map(|_| self.emit_empty_list());
        let context = ClassDecorations {
            metadata,
            static_method_initializers,
            lists: &lists,
        };
        for &decoration in &plan.decorations {
            self.emit_decoration(plan, evaluation, &context, decoration);
        }
        self.set_position(class_position);
        let class_object = evaluation.class_object;
        let decorators = evaluation.class_decorators.as_ref();
        let decorated_class = match decorators.zip(class_initializers) {
            Some((decorators, initializers)) => {
                let name = self.builder.string(evaluation.name);
                if self.class_name_may_differ(evaluation) {
                    let helper = BuiltinId::CompilerHelpersNameDecorated;
                    self.emit_builtin_call(helper, &[class_object, name]);
                }
                let text = self.file.intern_bytes(b"class");
                let state = ContextFields {
                    class: evaluation.class,
                    kind: self.builder.string(text),
                    name,
                    metadata,
                    member: None,
                };
                let mut target = class_object;
                let mut returned = self.builder.undefined();
                // The last decorator written is called first, and each one gets what the one before it left.
                for &decorator in decorators.iter().rev() {
                    let expected = DecoratorResult::Function;
                    let result =
                        self.emit_decorator_call(state, decorator, target, initializers, expected);
                    let kept = [target, returned];
                    [target, returned] =
                        self.emit_replacement(result, kept, |_, replaced| [replaced; 2]);
                }
                self.emit_decorator_metadata(class_object, Some(returned), metadata);
                Some(target)
            }
            None => {
                self.emit_decorator_metadata(class_object, None, metadata);
                None
            }
        };
        if let Some(initializers) = static_method_initializers {
            self.emit_initializer_run(initializers, class_object);
        }
        StandardDecorationResult {
            decorated_class,
            class_initializers,
        }
    }

    /// A static member can have taken `name` since the class was made, and so can a computed one.
    fn class_name_may_differ(&mut self, evaluation: &ClassEvaluation) -> bool {
        if evaluation.name == self.file.intern_bytes(b"") {
            return true;
        }
        let (hir, queries) = (self.file.hir, &*self.file.queries);
        class::runtime_members(hir, evaluation.class).any(|member| {
            hir[member].flags.contains(Flags::STATIC)
                && match hir.runtime_member_key(member) {
                    PropKey::Name(name) => queries.atom_bytes(name) == b"name",
                    PropKey::Computed(_) => true,
                    PropKey::None | PropKey::Private(_) => false,
                }
        })
    }

    /// `decorator(target, context)` as a call of the program, then the check of what it returned.
    fn emit_decorator_call(
        &mut self,
        state: ContextFields,
        decorator: ValueId,
        target: ValueId,
        initializers: ValueId,
        expected: DecoratorResult,
    ) -> ValueId {
        // `addInitializer` throws once this holds true.
        let no = self.builder.boolean(false);
        let done = self.builder.new_array(TypeTable::ANYTHING, &[], &[no]);
        let context = self.emit_decorator_context(state, done, initializers);
        let result = call::emit_call(self, decorator, None, &[target, context]);
        let (first, yes) = (self.builder.integer(0), self.builder.boolean(true));
        self.builder.elem_set(done, first, ECMAMode::Strict, yes);
        let helper = match expected {
            DecoratorResult::Function => BuiltinId::CompilerHelpersRequireFunction,
            DecoratorResult::Object => BuiltinId::CompilerHelpersRequireObject,
        };
        self.emit_builtin_call(helper, &[result]);
        result
    }

    /// `kept` where `result` is undefined, else what `replace` gives: a type test, which is pruned.
    fn emit_replacement<const N: usize>(
        &mut self,
        result: ValueId,
        kept: [ValueId; N],
        replace: impl FnOnce(&mut Self, ValueId) -> [ValueId; N],
    ) -> [ValueId; N] {
        let join = self.create_block();
        let left = kept.map(|_| self.builder.add_parameter(join, None));
        let split = self.split_on_type(result, TypeTable::UNDEFINED);
        self.builder.switch_to(split.taken);
        self.jump_with(join, &kept);
        self.builder.switch_to(split.not_taken);
        let replaced = replace(self, split.not_taken_value);
        self.jump_with(join, &replaced);
        self.continue_in(join);
        left
    }

    /// `{ kind, name, metadata, addInitializer }`, with `static`, `private`, `access` for a member.
    fn emit_decorator_context(
        &mut self,
        state: ContextFields,
        done: ValueId,
        initializers: ValueId,
    ) -> ValueId {
        let adder = declare_initializer_adder(self.file, state.class);
        let adder = self.builder.new_closure(adder, &[done, initializers]);
        let mut values: SmallVec<[(&[u8], ValueId); 7]> = SmallVec::new();
        values.push((b"kind", state.kind));
        values.push((b"name", state.name));
        values.push((b"metadata", state.metadata));
        values.push((b"addInitializer", adder));
        if let Some(member) = state.member {
            let access = self.emit_access(member.member, member.kind, state.name, member.private);
            values.push((b"static", member.is_static));
            values.push((b"private", member.is_private));
            values.push((b"access", access));
        }
        self.emit_object(&values)
    }

    /// An object with these members, in this order, as an object literal of the program.
    pub(super) fn emit_object(&mut self, values: &[(&[u8], ValueId)]) -> ValueId {
        let keys: SmallVec<[PropertyKeyId; 7]> = values
            .iter()
            .map(|&(name, _)| {
                let text = self.file.intern_bytes(name);
                self.file.text_key(text)
            })
            .collect();
        let members: SmallVec<[(PropertyKeyId, ObjectMemberKind); 7]> = keys
            .iter()
            .map(|&key| (key, ObjectMemberKind::Field))
            .collect();
        let layout = self.file.untyped_layout(&members);
        let mut object = self.begin_object(layout);
        for (&key, &(_, value)) in keys.iter().zip(values) {
            self.add_property(&mut object, PropertyName::Constant(key), value, None);
        }
        object::finish_object(self, object)
    }

    /// Puts the results in the list in the order in which the decorators are written.
    fn emit_initializers_kept(&mut self, list: ValueId, results: &[ValueId]) {
        for &result in results.iter().rev() {
            self.emit_replacement(result, [], |this, initializer| {
                this.builder.append_element(list, initializer);
                []
            });
        }
    }

    /// A static field of the layout, or a helper on `returned` and where `Symbol.metadata` is set.
    fn emit_decorator_metadata(
        &mut self,
        class_object: ValueId,
        returned: Option<ValueId>,
        metadata: ValueId,
    ) {
        let join = self.create_block();
        if let Some(returned) = returned {
            let split = self.split_on_type(returned, TypeTable::UNDEFINED);
            self.builder.switch_to(split.not_taken);
            let helper = BuiltinId::CompilerHelpersSetDecoratorMetadata;
            self.emit_builtin_call(helper, &[split.not_taken_value, metadata]);
            self.jump_with(join, &[]);
            self.builder.switch_to(split.taken);
        }
        if self.file.inputs.may_set_symbol_metadata {
            let helper = BuiltinId::CompilerHelpersSetDecoratorMetadataUnderSetSymbol;
            let is_held = self.emit_builtin_call(helper, &[class_object, metadata]);
            let split = self.split_on_truthiness(is_held);
            self.builder.switch_to(split.taken);
            self.jump_with(join, &[]);
            self.builder.switch_to(split.not_taken);
        }
        let key = self.file.decorator_metadata_key();
        self.file.fragment.note_write(key);
        self.builder.prop_define(class_object, key, metadata);
        self.jump_with(join, &[]);
        self.continue_in(join);
    }

    /// Calls the initializers that decorators added to the list on the receiver.
    pub(in crate::lower) fn emit_initializer_run(
        &mut self,
        initializers: ValueId,
        receiver: ValueId,
    ) {
        self.emit_initializer_loop(initializers, receiver, None);
    }

    /// `value = initializer.call(receiver, value)` for each initializer where there is a value.
    fn emit_initializer_loop(
        &mut self,
        initializers: ValueId,
        receiver: ValueId,
        value: Option<ValueId>,
    ) -> Option<ValueId> {
        let length = PropertyName::Constant(self.file.atom_key(known::length));
        let count = self.emit_get(initializers, length);
        let (header, body, exit) = (
            self.create_block(),
            self.create_block(),
            self.create_block(),
        );
        self.builder.declare_loop_header(header, &[]);
        let index = self.builder.add_parameter(header, None);
        let current = value.map(|_| self.builder.add_parameter(header, None));
        let first = self.builder.integer(0);
        match value {
            Some(value) => self.jump_with(header, &[first, value]),
            None => self.jump_with(header, &[first]),
        }
        self.builder.switch_to(header);
        self.builder.loop_hint();
        let is_left = self.builder.less(index, count);
        self.builder.branch(is_left, Edge::to(body), Edge::to(exit));
        self.continue_in(body);
        let initializer = self.builder.elem_get(initializers, index);
        let next = self.builder.increment(index);
        // The test prunes the call where the compiler reads that no decorator adds a function.
        let split = self.split_on_type(initializer, TypeTable::UNDEFINED);
        self.builder.switch_to(split.taken);
        match current {
            Some(current) => self.jump_with(header, &[next, current]),
            None => self.jump_with(header, &[next]),
        }
        self.builder.switch_to(split.not_taken);
        let initializer = split.not_taken_value;
        match current {
            Some(current) => {
                let result = call::emit_call(self, initializer, Some(receiver), &[current]);
                self.jump_with(header, &[next, result]);
            }
            None => {
                call::emit_call(self, initializer, Some(receiver), &[]);
                self.jump_with(header, &[next]);
            }
        }
        self.builder.seal(header);
        self.continue_in(exit);
        current
    }

    /// Drops the lists that stayed empty, so an instance tests one value where nothing was added.
    pub(in crate::lower) fn drop_empty_initializer_lists(&mut self, class: ClassId, count: u32) {
        let lists = self.get_class_slot(class, ClassSlot::DecoratorState);
        let length = PropertyName::Constant(self.file.atom_key(known::length));
        let undefined = self.builder.undefined();
        let zero = self.builder.integer(0);
        let mut kept = undefined;
        for index in 0..count {
            let (full, empty, join) = (
                self.create_block(),
                self.create_block(),
                self.create_block(),
            );
            let next = self.builder.add_parameter(join, None);
            let index = self.builder.integer(i64::from(index));
            let list = self.builder.elem_get(lists, index);
            let count = self.emit_get(list, length);
            let has_any = self.builder.less(zero, count);
            self.builder
                .branch(has_any, Edge::to(full), Edge::to(empty));
            self.continue_in(full);
            self.jump_with(join, &[lists]);
            self.continue_in(empty);
            self.builder
                .elem_set(lists, index, ECMAMode::Strict, undefined);
            self.jump_with(join, &[kept]);
            self.continue_in(join);
            kept = next;
        }
        self.set_class_slot(class, ClassSlot::DecoratorState, kept);
    }

    /// A list is undefined where it was empty when the class was made, and so are the lists where all were.
    fn split_on_initializers(
        &mut self,
        class: ClassId,
        initializers: u32,
        join: BlockId,
        unchanged: &[ValueId],
    ) -> ValueId {
        let lists = self.get_class_slot(class, ClassSlot::DecoratorState);
        let split = self.split_on_type(lists, TypeTable::UNDEFINED);
        self.builder.switch_to(split.taken);
        self.jump_with(join, unchanged);
        self.builder.switch_to(split.not_taken);
        let index = self.builder.integer(i64::from(initializers));
        let list = self.builder.elem_get(split.not_taken_value, index);
        let split = self.split_on_type(list, TypeTable::UNDEFINED);
        self.builder.switch_to(split.taken);
        self.jump_with(join, unchanged);
        self.builder.switch_to(split.not_taken);
        split.not_taken_value
    }

    pub(in crate::lower) fn emit_listed_initializer_run(
        &mut self,
        class: ClassId,
        initializers: u32,
        receiver: ValueId,
    ) {
        let join = self.create_block();
        let list = self.split_on_initializers(class, initializers, join, &[]);
        self.emit_initializer_run(list, receiver);
        self.jump_with(join, &[]);
        self.continue_in(join);
    }

    pub(in crate::lower) fn emit_listed_value_initializer_run(
        &mut self,
        class: ClassId,
        initializers: u32,
        receiver: ValueId,
        value: ValueId,
    ) -> ValueId {
        let join = self.create_block();
        let result = self.builder.add_parameter(join, None);
        let list = self.split_on_initializers(class, initializers, join, &[value]);
        let initialized = self
            .emit_initializer_loop(list, receiver, Some(value))
            .expect("a loop with a value gives one back");
        self.jump_with(join, &[initialized]);
        self.continue_in(join);
        result
    }

    fn emit_empty_list(&mut self) -> ValueId {
        self.builder.new_array(TypeTable::ANYTHING, &[], &[])
    }

    fn emit_decoration(
        &mut self,
        plan: &ClassPlan,
        evaluation: &ClassEvaluation,
        context: &ClassDecorations<'_>,
        decoration: Decoration,
    ) {
        let member = decoration.member;
        self.set_position(self.file.hir[member].name_pos);
        let decorators = (evaluation.member_decorators.iter())
            .find(|entry| entry.0 == member)
            .map(|entry| &entry.1)
            .expect("class evaluation lists the decorators of every decorated member");
        let (name, property, private_key) = self.emit_element_name(evaluation, member);
        debug_assert_eq!(
            decoration.is_private,
            private_key.is_some(),
            "the plan and the tree agree on private names"
        );
        let kind: &[u8] = match decoration.kind {
            DecoratedKind::Method => b"method",
            DecoratedKind::Getter => b"getter",
            DecoratedKind::Setter => b"setter",
            DecoratedKind::Accessor => b"accessor",
            DecoratedKind::Field => b"field",
        };
        let kind = self.file.intern_bytes(kind);
        let private = private_key.map(|key| self.emit_private_state(evaluation, decoration, key));
        let state = ContextFields {
            class: evaluation.class,
            kind: self.builder.string(kind),
            name,
            metadata: context.metadata,
            member: Some(DecoratedMember {
                member,
                kind: decoration.kind,
                is_static: self.builder.boolean(decoration.side == ClassSide::Static),
                is_private: self.builder.boolean(decoration.is_private),
                private: private.map(|private| private.state),
            }),
        };
        let slot = ClassSlot::PrivateMethod(member);
        let is_function =
            decoration.kind != DecoratedKind::Field && decoration.kind != DecoratedKind::Accessor;
        if is_function && private.is_none() && !self.returns_nothing(member) {
            let member = state.member.expect("a decoration has a member");
            let arguments = [state.kind, name, member.is_static, member.is_private];
            let element =
                self.emit_builtin_call(BuiltinId::CompilerHelpersCreateElement, &arguments);
            let decorators = (self.builder).new_array(TypeTable::ANYTHING, &[], decorators);
            let initializers = find_method_initializers(plan, context, decoration);
            let holder = self.emit_holder(evaluation.class_object, decoration.side);
            let arguments = [decorators, holder, element, context.metadata, initializers];
            self.emit_builtin_call(BuiltinId::CompilerHelpersApplyMethodDecorators, &arguments);
            return;
        }
        match (decoration.kind, private) {
            (DecoratedKind::Field, _) => {
                let [values, extra] = find_value_initializers(context, decoration);
                let undefined = self.builder.undefined();
                let mut results: SmallVec<[ValueId; 4]> = SmallVec::new();
                for &decorator in decorators.iter().rev() {
                    let expected = DecoratorResult::Function;
                    results.push(
                        self.emit_decorator_call(state, decorator, undefined, extra, expected),
                    );
                }
                self.emit_initializers_kept(values, &results);
            }
            (DecoratedKind::Method, None) => {
                let initializers = find_method_initializers(plan, context, decoration);
                let holder = self.emit_holder(evaluation.class_object, decoration.side);
                let method = self.emit_get(holder, property);
                let [_, returned] =
                    self.emit_function_decorators(state, decorators, initializers, method, None);
                self.emit_replacement(returned, [], |this, method| {
                    this.emit_set_in_mode(holder, property, method, ECMAMode::Strict);
                    []
                });
            }
            (DecoratedKind::Getter | DecoratedKind::Setter, None) => {
                let initializers = find_method_initializers(plan, context, decoration);
                let holder = self.emit_holder(evaluation.class_object, decoration.side);
                let (read, half): (_, &[u8]) = match decoration.kind {
                    DecoratedKind::Getter => (BuiltinId::CompilerHelpersGetterOfHolder, b"get"),
                    _ => (BuiltinId::CompilerHelpersSetterOfHolder, b"set"),
                };
                // A decorator gets the function that the name has now: another member can set it.
                let is_decorated =
                    |other| (evaluation.member_decorators.iter()).any(|entry| entry.0 == other);
                let own = find_member_value(&evaluation.accessor_functions, member).filter(|_| {
                    keeps_own_function(self.file.hir, evaluation.class, decoration, is_decorated)
                });
                let function = match own {
                    Some(function) => function,
                    None => self.emit_builtin_call(read, &[holder, name]),
                };
                let [_, returned] =
                    self.emit_function_decorators(state, decorators, initializers, function, None);
                self.emit_replacement(returned, [], |this, function| {
                    this.emit_member_definition(holder, name, (half, function));
                    []
                });
            }
            (
                DecoratedKind::Method | DecoratedKind::Getter | DecoratedKind::Setter,
                Some(private),
            ) => {
                let initializers = find_method_initializers(plan, context, decoration);
                let latest = Some(private.state.latest);
                let [function, _] = self.emit_function_decorators(
                    state,
                    decorators,
                    initializers,
                    private.first,
                    latest,
                );
                self.set_class_slot(evaluation.class, slot, function);
            }
            (DecoratedKind::Accessor, private) => {
                let lists = find_value_initializers(context, decoration);
                let holder = match private {
                    Some(_) => None,
                    None => Some(self.emit_holder(evaluation.class_object, decoration.side)),
                };
                let functions = match private {
                    Some(private) => [
                        private.first,
                        private.second.expect("an accessor has a setter"),
                    ],
                    None => self.find_accessor_pair(evaluation, member),
                };
                let latest = private.map(|private| private.state.latest);
                let [[get, set], returned] =
                    self.emit_accessor_decorators(state, decorators, lists, functions, latest);
                match holder {
                    Some(holder) => {
                        let [get, set] = returned;
                        // Plain Bun lists a decorated accessor among the keys of its holder.
                        let yes = self.builder.boolean(true);
                        self.emit_member_definition(holder, name, (b"enumerable", yes));
                        self.emit_replacement(get, [], |this, get| {
                            this.emit_member_definition(holder, name, (b"get", get));
                            []
                        });
                        self.emit_replacement(set, [], |this, set| {
                            this.emit_member_definition(holder, name, (b"set", set));
                            []
                        });
                    }
                    None => {
                        let pair = self.emit_object(&[(b"get", get), (b"set", set)]);
                        self.set_class_slot(evaluation.class, slot, pair);
                    }
                }
            }
        }
    }

    /// Whether each decorator of the member is declared to return nothing, so none replaces it.
    fn returns_nothing(&mut self, member: MemberId) -> bool {
        let hir = self.file.hir;
        let queries = &mut *self.file.queries;
        class::decorators_of(hir, hir[member].modifiers).all(|decorator| {
            let Ok(ShapeKind::Function(signatures)) = (queries.expression_type(decorator))
                .and_then(|ty| queries.type_shape(ty))
                .map(|shape| shape.kind)
            else {
                return false;
            };
            let result = (queries.only_signature(signatures))
                .map(|signature| queries.signature_result(signature));
            let Some(Ok(result)) = result else {
                return false;
            };
            let nothing = ShapeKind::Anything(AnythingReason::Void);
            queries
                .type_shape(result)
                .is_ok_and(|shape| shape.kind == ShapeKind::Undefined || shape.kind == nothing)
        })
    }

    /// `Object.defineProperty(holder, name, { [key]: value })`, which the compiler follows.
    fn emit_member_definition(&mut self, holder: ValueId, name: ValueId, part: (&[u8], ValueId)) {
        let descriptor = self.emit_object(&[part]);
        let define = self.emit_builtin_itself(BuiltinId::ObjectDefineProperty);
        let object = self.emit_builtin_itself(BuiltinId::Object);
        call::emit_call(self, define, Some(object), &[holder, name, descriptor]);
    }

    /// Gives the function that is left, and the last one returned or undefined. Fills `latest`.
    fn emit_function_decorators(
        &mut self,
        state: ContextFields,
        decorators: &[ValueId],
        initializers: ValueId,
        mut function: ValueId,
        latest: Option<ValueId>,
    ) -> [ValueId; 2] {
        let mut returned = self.builder.undefined();
        for &decorator in decorators.iter().rev() {
            let expected = DecoratorResult::Function;
            let result =
                self.emit_decorator_call(state, decorator, function, initializers, expected);
            let kept = [function, returned];
            [function, returned] = self.emit_replacement(result, kept, |this, replaced| {
                if let Some(latest) = latest {
                    let first = this.builder.integer(0);
                    this.builder
                        .elem_set(latest, first, ECMAMode::Strict, replaced);
                }
                [replaced; 2]
            });
        }
        [function, returned]
    }

    /// Gives the getter and setter that are left, then the last ones returned or undefined.
    fn emit_accessor_decorators(
        &mut self,
        state: ContextFields,
        decorators: &[ValueId],
        [values, extra]: [ValueId; 2],
        [mut get, mut set]: [ValueId; 2],
        latest: Option<ValueId>,
    ) -> [[ValueId; 2]; 2] {
        let nothing = self.builder.undefined();
        let mut returned = [nothing; 2];
        let mut initializers: SmallVec<[ValueId; 4]> = SmallVec::new();
        for &decorator in decorators.iter().rev() {
            let target = self.emit_object(&[(b"get", get), (b"set", set)]);
            let expected = DecoratorResult::Object;
            let result = self.emit_decorator_call(state, decorator, target, extra, expected);
            let kept = [get, set, nothing, returned[0], returned[1]];
            let initializer;
            [get, set, initializer, returned[0], returned[1]] =
                self.emit_replacement(result, kept, |this, result| {
                    let getter = latest.map(|latest| (latest, 0));
                    let [get, got] =
                        this.emit_result_function(result, b"get", [get, returned[0]], getter);
                    let setter = latest.map(|latest| (latest, 1));
                    let [set, sat] =
                        this.emit_result_function(result, b"set", [set, returned[1]], setter);
                    let [initializer, _] =
                        this.emit_result_function(result, b"init", [nothing; 2], None);
                    [get, set, initializer, got, sat]
                });
            initializers.push(initializer);
        }
        self.emit_initializers_kept(values, &initializers);
        [[get, set], returned]
    }

    /// `result[name]` checked as a function, or `kept` where it is not given.
    fn emit_result_function(
        &mut self,
        result: ValueId,
        name: &[u8],
        kept: [ValueId; 2],
        latest: Option<(ValueId, i64)>,
    ) -> [ValueId; 2] {
        let text = self.file.intern_bytes(name);
        let key = PropertyName::Constant(self.file.text_key(text));
        let given = self.emit_get(result, key);
        self.emit_builtin_call(BuiltinId::CompilerHelpersRequireFunction, &[given]);
        self.emit_replacement(given, kept, |this, function| {
            if let Some((latest, position)) = latest {
                let position = this.builder.integer(position);
                this.builder
                    .elem_set(latest, position, ECMAMode::Strict, function);
            }
            [function; 2]
        })
    }

    /// The functions of a private member, made here, and what `access` reaches them through.
    fn emit_private_state(
        &mut self,
        evaluation: &ClassEvaluation,
        decoration: Decoration,
        key: PropertyKeyId,
    ) -> PrivateFunctions {
        let member = decoration.member;
        let test = self.emit_accessor_closure(member, AccessorFunction::PrivateNameTest);
        let (first, second) = match decoration.kind {
            DecoratedKind::Field | DecoratedKind::Accessor => (
                self.emit_accessor_closure(member, AccessorFunction::Getter),
                Some(self.emit_accessor_closure(member, AccessorFunction::Setter)),
            ),
            DecoratedKind::Method | DecoratedKind::Getter | DecoratedKind::Setter => {
                let source = self.file.hir[member].func;
                let name = PropertyName::Constant(key);
                let made = self.lower_method(source, name, evaluation.class_object);
                let given = self.emit_private_function_name(decoration.kind, key);
                let helper = BuiltinId::CompilerHelpersNameDecorated;
                self.emit_builtin_call(helper, &[made, given]);
                (made, None)
            }
        };
        let listed: SmallVec<[ValueId; 2]> = std::iter::once(first).chain(second).collect();
        let latest = self.builder.new_array(TypeTable::ANYTHING, &[], &listed);
        PrivateFunctions {
            state: PrivateState { test, latest },
            first,
            second,
        }
    }

    fn find_accessor_pair(
        &mut self,
        evaluation: &ClassEvaluation,
        member: MemberId,
    ) -> [ValueId; 2] {
        let mut functions = (evaluation.accessor_functions.iter())
            .filter(|entry| entry.0 == member)
            .map(|entry| entry.1);
        let pair = functions.next().zip(functions.next());
        let (get, set) =
            pair.expect("class evaluation lists the getter and the setter of an accessor");
        [get, set]
    }

    /// `#name`, with `get ` or `set ` in front for a getter or a setter.
    fn emit_private_function_name(&mut self, kind: DecoratedKind, key: PropertyKeyId) -> ValueId {
        let text = self.file.find_key_text(key);
        let text = text.expect("the key of a private name has a text");
        let prefix: &[u8] = match kind {
            DecoratedKind::Getter => b"get ",
            DecoratedKind::Setter => b"set ",
            DecoratedKind::Method | DecoratedKind::Accessor | DecoratedKind::Field => b"",
        };
        let mut name = prefix.to_vec();
        name.extend_from_slice(self.file.fragment.strings.get(text));
        let name = self.file.intern_bytes(&name);
        self.builder.string(name)
    }

    fn emit_element_name(
        &mut self,
        evaluation: &ClassEvaluation,
        member: MemberId,
    ) -> (ValueId, PropertyName, Option<PropertyKeyId>) {
        let name = match self.file.hir.runtime_member_key(member) {
            PropKey::Private(_) => {
                let name = self.file.bound.private_name_of_member(member);
                let name = name.expect("the binder records the name of a private member");
                let key = layouts::private_key(self.file, evaluation.layout, name);
                let text = self.file.intern_decorator_context_name(name);
                return (
                    self.builder.string(text),
                    PropertyName::Constant(key),
                    Some(key),
                );
            }
            PropKey::Name(name) => PropertyName::Constant(self.file.name_key(name)),
            PropKey::Computed(_) => find_member_value(&evaluation.member_names, member)
                .expect("class evaluation lists the name of every member with a computed key"),
            PropKey::None => {
                debug_assert!(false, "a decorated member has a key");
                let text = self.file.intern_bytes(b"");
                PropertyName::Constant(self.file.text_key(text))
            }
        };
        (self.emit_name_value(name), name, None)
    }

    pub(super) fn emit_holder(&mut self, class_object: ValueId, side: ClassSide) -> ValueId {
        if side == ClassSide::Static {
            return class_object;
        }
        let prototype = self.file.name_key(known::prototype);
        self.emit_get(class_object, PropertyName::Constant(prototype))
    }

    fn emit_accessor_closure(&mut self, member: MemberId, function: AccessorFunction) -> ValueId {
        let function = class::declare_accessor_function(self.file, member, function);
        self.emit_closure(function, None)
    }
}

/// The functions of a private member: a getter and a setter, or the one function of a method.
#[derive(Copy, Clone)]
struct PrivateFunctions {
    state: PrivateState,
    first: ValueId,
    second: Option<ValueId>,
}

/// Whether no later member defines the name again and no earlier decorated one can replace it.
fn keeps_own_function(
    hir: &hir::File<'_>,
    class: ClassId,
    decoration: Decoration,
    is_decorated: impl Fn(MemberId) -> bool,
) -> bool {
    let PropKey::Name(name) = hir.runtime_member_key(decoration.member) else {
        return false;
    };
    let own = hir.runtime_member_kind(decoration.member);
    let mut is_later = false;
    class::runtime_members(hir, class)
        .filter(|&other| {
            let is_own = other == decoration.member;
            is_later |= is_own;
            !is_own && (is_later || is_decorated(other))
        })
        .filter(|&other| {
            hir[other].flags.contains(Flags::STATIC) == (decoration.side == ClassSide::Static)
        })
        .filter(|&other| match hir.runtime_member_kind(other) {
            MemberKind::Method => true,
            MemberKind::Property => class::is_auto_accessor(hir, other),
            kind => kind == own,
        })
        .all(|other| match hir.runtime_member_key(other) {
            PropKey::Name(other) => other != name,
            PropKey::Computed(_) => false,
            PropKey::Private(_) | PropKey::None => true,
        })
}

fn find_method_initializers(
    plan: &ClassPlan,
    context: &ClassDecorations<'_>,
    decoration: Decoration,
) -> ValueId {
    if decoration.side == ClassSide::Static {
        return context
            .static_method_initializers
            .expect("a decorated static method has a list of initializers");
    }
    let index = plan
        .instance_method_initializers
        .expect("the plan numbers the initializers of decorated instance methods");
    context.lists[index as usize]
}

fn find_value_initializers(context: &ClassDecorations<'_>, decoration: Decoration) -> [ValueId; 2] {
    let initializers = decoration
        .initializers
        .expect("the plan numbers the initializers of a decorated field or accessor");
    [
        context.lists[initializers.value as usize],
        context.lists[initializers.extra as usize],
    ]
}

/// `addInitializer` of a context, over the flag of its decorator and the list that it adds to.
fn declare_initializer_adder(
    file: &mut FileLowering<'_, '_, '_, '_>,
    class: ClassId,
) -> FunctionId {
    let key = FunctionKey::InitializerAdder(file.own_class(class));
    file.declare_function(key, |file| {
        let position = file.hir[class].name_pos;
        let mut header = function::create_header(file, key, FunctionKind::Arrow, position);
        header.flags |= FunctionFlags::IS_HIDDEN_IN_STACK_TRACES;
        header.name = Some(file.intern_bytes(b"addInitializer"));
        header.captures = vec![
            DeclaredType::untyped().into(),
            DeclaredType::untyped().into(),
        ];
        header.parameters.push(DeclaredType::untyped());
        header.length = 1;
        header
    })
}

impl FileLowering<'_, '_, '_, '_> {
    pub(in crate::lower) fn lower_initializer_adder(
        &mut self,
        function: FunctionId,
        class: ClassId,
    ) {
        let position = self.hir[class].name_pos;
        let length = PropertyName::Constant(self.atom_key(known::length));
        let mut lowering = FunctionLowering::begin(self, function);
        lowering.set_position(position);
        let done = lowering.builder.capture(0);
        let initializers = lowering.builder.capture(1);
        let initializer = lowering.builder.parameter(0);
        let first = lowering.builder.integer(0);
        let is_done = lowering.builder.elem_get(done, first);
        let helper = BuiltinId::CompilerHelpersCheckInitializer;
        lowering.emit_builtin_call(helper, &[is_done, initializer]);
        lowering.builder.append_element(initializers, initializer);
        let count = lowering.emit_get(initializers, length);
        lowering.emit_return(count, None);
        lowering.finish();
    }
}
