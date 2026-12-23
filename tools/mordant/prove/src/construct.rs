//! What the prover doesn't support.
use crate::ir::Keyword;
use crate::refusal::Failure;

#[derive(Clone, Debug, thiserror::Error)]
pub enum Construct {
    /// Found while reading this function.
    #[error("{0}, in `{1}`")]
    In(Box<Construct>, String),
    /// Reached by calling this function of std.
    #[error("{0}, inside `{1}`")]
    Inside(Box<Construct>, String),
    /// A call that its model doesn't describe.
    #[error("{0}")]
    BeyondModel(Failure),

    // Values and places
    #[error("a value that contains a `&mut` or was moved")]
    MovedValue,
    #[error("a field of a value that was moved")]
    FieldOfMovedValue,
    #[error("a value that the prover lost track of, such as a `&mut` that depends on a branch")]
    LostValue,
    #[error("this value")]
    Value,
    #[error("this array")]
    Array,
    #[error("a text")]
    Text,
    #[error("this cast")]
    Cast,
    #[error("this constant")]
    Constant,
    #[error("a constant of type `{0}`")]
    ConstantOf(String),
    #[error("a field of `{0}`")]
    FieldOf(String),
    #[error("building a value of `{0}`")]
    ValueOf(String),
    #[error("a cast from `{0}` to `{1}`")]
    CastBetween(String, String),
    #[error("casting a function or closure to a pointer or `dyn`")]
    CastToPointer,
    #[error("a conversion of a value that the prover doesn't track")]
    ConversionOfUntracked,
    #[error("taking the length of this value")]
    LengthOfValue,
    #[error("reading the variant of this value")]
    VariantOfValue,
    #[error("an enum that is initialized field by field")]
    EnumByField,
    #[error("a union, a raw pointer or an `async` block")]
    UnionPointerOrAsync,
    #[error("a thread-local value")]
    ThreadLocal,
    #[error("the fields of a standard library type that the prover replaces with a model")]
    FieldsOfModel,
    #[error(
        "the private fields of `{0}` in a `requires`, a type invariant or a `trusted` `ensures`"
    )]
    HiddenFields(String),
    #[error("this use of `MaybeUninit`")]
    UseOfMaybeUninit,
    #[error("reading a `MaybeUninit`")]
    ReadOfMaybeUninit,
    #[error("an unstable kind of place expression")]
    UnstablePlace,
    #[error("an unstable kind of expression")]
    UnstableExpression,
    #[error(
        "`{0}`, because it contains a `&mut`, a type that refers to itself through `&`, or an array that is too large"
    )]
    TypeWithoutSort(String),
    #[error("`{0}`, because it has too many fields, with those of the types in it")]
    TypeWithTooManyFields(String),
    #[error("dropping `{0}`")]
    DropOf(String),
    #[error("dropping a `dyn` value")]
    DropOfDyn,
    #[error("a drop behind a shared reference")]
    DropBehindShared,

    // Numbers
    #[error("arithmetic on `{0}`")]
    ArithmeticOn(String),
    #[error("saturating arithmetic on this type")]
    SaturatingArithmetic,
    #[error("`!` on this type")]
    Not,
    #[error("`pow` with an unknown base and an unknown exponent")]
    PowOfUnknowns,
    #[error("a float operation in a proof")]
    FloatInProof,

    // Lists
    #[error("this slice operation")]
    SliceOperation,
    #[error("this index expression")]
    Index,
    #[error("indexing by `{0}`")]
    IndexBy(String),
    #[error("chunks")]
    Chunks,
    #[error("a chunk size of zero")]
    EmptyChunks,
    #[error("a list of values that the prover doesn't track")]
    ListOfUntracked,
    #[error("allocating a `Vec` of standard library iterators")]
    VecOfIterators,
    #[error("growing a `Vec` in a proof, or one whose items are zero-sized or contain an iterator")]
    GrowingVec,
    #[error("building a `Vec` or slice from its raw parts")]
    ListFromRawParts,
    #[error("an item type of unknown size")]
    ItemOfUnknownSize,
    #[error("an array of unknown length")]
    ArrayOfUnknownLength,
    #[error("building an array of more than 64 items with a closure")]
    LongArrayFromClosure,
    #[error("moving items with a `Drop` impl out of an array")]
    MoveOutOfArray,
    #[error("this use of an array model")]
    UseOfArrayModel,

    // References, pointers and cells
    #[error("a raw pointer")]
    RawPointer,
    #[error("dereferencing a raw pointer")]
    DerefOfRawPointer,
    #[error("the metadata of a pointer")]
    PointerMetadata,
    #[error("a read through a reference that the prover lost track of")]
    ReadThroughLost,
    #[error("a write through a reference that the prover lost track of")]
    WriteThroughLost,
    #[error("a write through an untracked reference")]
    WriteThroughUntracked,
    #[error("a write through a reference that is shared or that the prover lost track of")]
    WriteThroughSharedOrLost,
    #[error("a `&mut` through a reference that is shared or that the prover lost track of")]
    BorrowThroughSharedOrLost,
    #[error("a `&mut`, `Box` or `Vec` of a type that isn't `Unpin`")]
    BorrowOfPinned,
    #[error("returning a value that contains a `&mut`")]
    ReturnedBorrow,
    #[error("passing a `&mut` to a function that may store it in a pointer")]
    BorrowToPointer,
    #[error("passing a `&mut` to a function that may store it in a cell or a pointer")]
    BorrowToCellOrPointer,
    #[error("a reference that outlives the local it points to")]
    DanglingReference,
    #[error("a call that may make a reference from a pointer or an `UnsafeCell`")]
    MadeReference,
    #[error("a reference that is read from a `Cell`")]
    ReferenceInCell,
    #[error("passing a `&mut` and a reference that may overlap it")]
    OverlappingArguments,
    #[error("this `Box`")]
    Box,
    #[error("a `Box` that contains a `&mut`")]
    BoxOfBorrow,
    #[error("a `Box` with a custom allocator")]
    BoxWithAllocator,
    #[error("this access to the contents of a `Box`")]
    AccessToBox,
    #[error("a pointer to the contents of a `Box`")]
    PointerIntoBox,
    #[error("a cell")]
    Cell,
    #[error("`{0}` (use `get`, `set`, `replace`, `take` or `update`)")]
    CellMethod(String),
    #[error(
        "this use of a cell (attributes can only call `get`, and specification functions can't use cells)"
    )]
    UseOfCell,
    #[error(
        "saving a value that contains a cell or a foreign object with `old(..)` or `let` (use `cell.get()`)"
    )]
    SavedCell,
    #[error("comparing cells or pointers")]
    ComparedCells,
    #[error("passing or returning a foreign object by value or by `&mut`")]
    ForeignObjectByValue,

    // Type invariants
    #[error("an invariant inside this type")]
    InvariantInType,
    #[error("an invariant inside `{0}`, which is recursive or contains a cell or a pointer")]
    InvariantInside(String),
    #[error("a cell that contains a type with an invariant")]
    InvariantInCell,
    #[error("a `&mut` into a `ManuallyDrop` of a type with an invariant")]
    InvariantInManuallyDrop,
    #[error("this access to a field of a value with an invariant")]
    AccessToInvariantField,
    #[error("creating a value that has an invariant in an unsupported way")]
    CreationOfInvariant,

    // Calls
    #[error("this call of `{0}`")]
    CallOf(String),
    #[error("calling this value")]
    CallOfValue,
    #[error("a call through a function pointer or `dyn`")]
    CallThroughPointer,
    #[error("calling `{0}`, whose body isn't available")]
    CallWithoutBody(String),
    #[error(
        "calling `{0}`, which is trusted and has no contract. If it never panics and terminates, add `ensures(true)`, or call it through a trusted function that has a contract"
    )]
    CallWithoutContract(String),
    #[error("a call that doesn't resolve to one function")]
    UnresolvedCall,
    #[error("a call that doesn't return")]
    DivergingCall,
    #[error("`{0}` in this position")]
    MisplacedBuiltin(String),
    #[error("this closure call")]
    ClosureCall,
    #[error("passing or returning a closure or function to code that isn't inlined")]
    ClosureToUninlined,
    #[error("passing a closure to code that isn't analyzed")]
    ClosureToUnanalyzed,
    #[error("a closure that mutates what it captured by value")]
    ClosureWithState,
    #[error("a closure that always panics")]
    PanickingClosure,
    #[error("a `from_fn` closure that always panics")]
    PanickingFromFn,
    #[error("an expression that always panics")]
    PanickingExpression,
    #[error("recursion in `{0}`, which has no attributes or reads a cell")]
    RecursionIn(String),
    #[error("recursion without `decreases` in `{0}`")]
    RecursionWithoutMeasure(String),
    #[error("mutual recursion between a specification function and other code")]
    MutualRecursion,
    #[error("a body that is trusted or verified in its own crate")]
    BodyOfOtherCrate,
    #[error("the Unicode tables")]
    UnicodeTables,
    #[error("`unsafe`, `#[linkage]`, or a macro from another crate that may expand to them")]
    Unsafe,
    #[error("`const_eval_select`")]
    ConstEvalSelect,
    #[error("code that depends on which run-time checks are compiled in")]
    RuntimeChecks,
    #[error("`asm!`, `become` or `async`")]
    AsmBecomeOrAsync,
    #[error("`.use`")]
    Use,
    #[error("aborting")]
    Abort,

    // Loops
    #[error("this loop")]
    Loop,
    #[error("a long loop")]
    LongLoop,
    #[error("a loop in an attribute or specification function (use recursion or `forall`)")]
    LoopInProof,
    #[error("a loop with more than one entry")]
    LoopWithEntries,
    #[error("a loop that starts at the function's entry")]
    LoopAtEntry,
    #[error("this `return` inside a loop")]
    ReturnInLoop,
    #[error("a value that is moved inside a loop")]
    MoveInLoop,
    #[error("a `&mut` that is reassigned in a loop")]
    ReborrowInLoop,
    #[error("no loop can be unrolled")]
    NothingToUnroll,
    #[error("a loop that can't be unrolled")]
    LoopNotUnrolled,
    #[error("an inner loop that can't be unrolled")]
    InnerLoopNotUnrolled,

    // Attributes and proof modules
    #[error("this attribute")]
    Attribute,
    #[error("an empty attribute")]
    EmptyAttribute,
    #[error("an attribute whose body isn't available")]
    AttributeWithoutBody,
    #[error("an attribute inside a closure that captures a value with a destructor")]
    AttributeInClosure,
    #[error("an attribute that calls the function it is on")]
    RecursiveAttribute,
    #[error("`requires` on a trait method (use a type invariant)")]
    RequiresOnTraitMethod,
    #[error("`ensures` on a specification function (state it in a lemma)")]
    EnsuresOnSpecification,
    #[error("`ensures` on the specification function `{0}`")]
    EnsuresOnTrustedSpecification(String),
    #[error("this use of `old(..)`")]
    UseOfOld,
    #[error("`return`, `break` or `?` inside `old(..)`")]
    JumpInOld,
    #[error("a write inside `by(..)`")]
    WriteInBy,
    #[error(
        "a write in an attribute, a specification function or a closure passed to `any`, `all` or `position`"
    )]
    WriteInProof,
    #[error(
        "an operation with an unknown result in an attribute, a specification function or a closure passed to `any`, `all` or `position`"
    )]
    UnknownInProof,
    #[error(
        "calling `{0}`, which has attributes, in an attribute, a specification function or a closure passed to `any`, `all` or `position`"
    )]
    ContractInProof(String),
    #[error(
        "calling `{0}` in an attribute or proof, because it is not in a `#[cfg(proof)]` module"
    )]
    OrdinaryCodeInAttribute(String),
    #[error("calling `{0}` in a proof, because it is not in a `#[cfg(proof)]` module")]
    OrdinaryCodeInProof(String),
    #[error("calling proof-only code from ordinary code")]
    ProofInOrdinaryCode,
    #[error("a `decreases` value of this type")]
    MeasureOfType,
    #[error("a `decreases` value that always panics")]
    PanickingMeasure,
    #[error("a `decreases` value that calls the function it is on")]
    RecursiveMeasure,
    #[error("`{0}` in the signature of a specification function, because it may have no values")]
    EmptyTypeInSpecification(String),
    #[error("a cell or a pointer in the signature of `{0}`")]
    CellInSpecification(String),
    #[error("`{0}`, because it reads a cell or a foreign object and has attributes")]
    SpecificationReadsCell(String),
    #[error(
        "the parameters of the trusted function `{0}` (it needs at least one, each an `Int` or a `Seq` of primitive integers)"
    )]
    ParametersOfTrustedSpecification(String),
    #[error("the signature of `{0}` (it has to return `bool` and have no other attribute)")]
    SignatureOfForeignState(String),
    #[error("calling `{0}` in a type invariant or a recursive specification function")]
    ForeignStateInDefinition(String),
    #[error("the `{0:?}` attribute in this position")]
    MisplacedAttribute(Keyword),
    #[error("this attribute didn't expand to a closure")]
    AttributeWithoutClosure,
    #[error("`prove` doesn't support this attribute on a function with this signature")]
    AttributeOnSignature,
    #[error(
        "`prove` doesn't support `ensures` on functions with a `&mut` in the result or inside a parameter yet"
    )]
    EnsuresWithBorrow,
    #[error("the types that this attribute reads are too large for `prove`")]
    AttributeOnLargeTypes,

    // Limits
    #[error("a loop that changes too many fields")]
    TooManyFields,
    #[error("a function with too many paths. Split it")]
    TooManyPaths,
    #[error("this takes too many steps to check. Split it, or simplify its types")]
    TooManySteps,
}
