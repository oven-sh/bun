/*
 * Copyright (C) 2013-2021 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE. 
 */

#include "config.h"
#include "DFGNode.h"

#if ENABLE(DFG_JIT)

#include "CacheableIdentifierInlines.h"
#include "DFGGraph.h"
#include "DFGPromotedHeapLocation.h"
#include "DOMJITSignature.h"
#include "JSBigInt.h"
#include "JSCellButterfly.h"

#if USE(BUN_JSC_ADDITIONS)
#include "FFISignature.h"
#include "JSFFIFunction.h"
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::DFG {

const char Node::HashSetTemplateInstantiationString[] = "::JSC::DFG::Node*";

DEFINE_ALLOCATOR_WITH_HEAP_IDENTIFIER(DFGNode);

bool MultiPutByOffsetData::writesStructures() const
{
    for (unsigned i = variants.size(); i--;) {
        if (variants[i].writesStructures())
            return true;
    }
    return false;
}

bool MultiPutByOffsetData::reallocatesStorage() const
{
    for (unsigned i = variants.size(); i--;) {
        if (variants[i].reallocatesStorage())
            return true;
    }
    return false;
}

bool MultiDeleteByOffsetData::writesStructures() const
{
    for (unsigned i = variants.size(); i--;) {
        if (variants[i].writesStructures())
            return true;
    }
    return false;
}

bool MultiDeleteByOffsetData::allVariantsStoreEmpty() const
{
    for (unsigned i = variants.size(); i--;) {
        if (!variants[i].newStructure())
            return false;
    }
    return true;
}

void BranchTarget::dump(PrintStream& out) const
{
    if (!block)
        return;
    
    out.print(*block);
    
    if (count == count) // If the count is not NaN, then print it.
        out.print("/w:", count);
}

bool Node::hasVariableAccessData(Graph& graph)
{
    switch (op()) {
    case Phi:
        return graph.m_form != SSA;
    case GetLocal:
    case SetLocal:
    case SetArgumentDefinitely:
    case SetArgumentMaybe:
    case Flush:
    case PhantomLocal:
        return true;
    default:
        return false;
    }
}

bool Node::isHeapBigIntZeroConstant(Graph& graph)
{
    return isConstant() && constant()->value() == JSValue(graph.m_vm.heapBigIntConstantZero.get());
}

void Node::remove(Graph& graph)
{
    switch (op()) {
    case MultiGetByOffset: {
        MultiGetByOffsetData& data = multiGetByOffsetData();
        StructureSet set;
        for (MultiGetByOffsetCase& getCase : data.cases) {
            getCase.set().forEach(
                [&] (RegisteredStructure structure) {
                    set.add(structure.get());
                });
        }
        convertToCheckStructure(graph.addStructureSet(set));
        return;
    }
        
    case MatchStructure: {
        MatchStructureData& data = matchStructureData();
        RegisteredStructureSet set;
        for (MatchStructureVariant& variant : data.variants)
            set.add(variant.structure);
        convertToCheckStructure(graph.addStructureSet(set));
        return;
    }
        
    default:
        if (flags() & NodeHasVarArgs) {
            unsigned targetIndex = 0;
            for (unsigned i = 0; i < numChildren(); ++i) {
                Edge& edge = graph.varArgChild(this, i);
                if (!edge)
                    continue;
                if (edge.willHaveCheck()) {
                    Edge& dst = graph.varArgChild(this, targetIndex++);
                    std::swap(dst, edge);
                    continue;
                }
                edge = Edge();
            }
            setOpAndDefaultFlags(CheckVarargs);
            children.setNumChildren(targetIndex);
        } else {
            children = children.justChecks();
            setOpAndDefaultFlags(Check);
        }
        return;
    }
}

void Node::removeWithoutChecks()
{
    children = AdjacencyList();
    setOpAndDefaultFlags(Check);
}

void Node::replaceWith(Graph& graph, Node* other)
{
    // The other node takes over the uses of this node, so it must not be narrowed further than they allow.
    other->mergeFlags(m_flags & NodeBytecodeBackPropMask);
    remove(graph);
    setReplacement(other);
}

void Node::replaceWithWithoutChecks(Node* other)
{
    removeWithoutChecks();
    setReplacement(other);
}

void Node::convertToIdentity()
{
    RELEASE_ASSERT(child1());
    RELEASE_ASSERT(!child2());
    NodeFlags result = canonicalResultRepresentation(this->result());
    setOpAndDefaultFlags(Identity);
    setResult(result);
}

void Node::convertToIdentityOn(Node* child)
{
    children.reset();
    clearFlags(NodeHasVarArgs);
    child1() = child->defaultEdge();
    NodeFlags output = canonicalResultRepresentation(this->result());
    NodeFlags input = canonicalResultRepresentation(child->result());
    if (output == input) {
        setOpAndDefaultFlags(Identity);
        setResult(output);
        return;
    }
    switch (output) {
    case NodeResultDouble:
        setOpAndDefaultFlags(DoubleRep);
        switch (input) {
        case NodeResultInt52:
            child1().setUseKind(Int52RepUse);
            return;
        case NodeResultJS:
            child1().setUseKind(NumberUse);
            return;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            return;
        }
    case NodeResultInt52:
        setOpAndDefaultFlags(Int52Rep);
        switch (input) {
        case NodeResultDouble:
            child1().setUseKind(DoubleRepAnyIntUse);
            return;
        case NodeResultJS:
            child1().setUseKind(AnyIntUse);
            return;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            return;
        }
    case NodeResultJS:
        setOpAndDefaultFlags(ValueRep);
        switch (input) {
        case NodeResultDouble:
            child1().setUseKind(DoubleRepUse);
            return;
        case NodeResultInt52:
            child1().setUseKind(Int52RepUse);
            return;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            return;
        }
    default:
        RELEASE_ASSERT_NOT_REACHED();
        return;
    }
}

void Node::convertToLazyJSConstant(Graph& graph, LazyJSValue value)
{
    if (value.kind() == LazyJSValue::KnownValue) {
        graph.convertToConstant(this, value.value());
        return;
    }
    m_op = LazyJSConstant;
    m_flags &= ~NodeMustGenerate;
    m_opInfo = graph.m_lazyJSValues.add(value);
    children.reset();
    m_prediction = value.speculatedType();
}

void Node::convertToNewArrayBuffer(FrozenValue* immutableButterfly)
{
    setOpAndDefaultFlags(NewArrayBuffer);
    NewArrayBufferData data { };
    data.indexingMode = immutableButterfly->cast<JSCellButterfly*>()->indexingMode();
    data.vectorLengthHint = immutableButterfly->cast<JSCellButterfly*>()->toButterfly()->vectorLength();
    children.reset();
    m_opInfo = immutableButterfly;
    m_opInfo2 = data.asQuadWord;
}

void Node::convertToNewArrayWithSize()
{
    ASSERT(op() == NewArrayWithSpecies);
    IndexingType indexingType = this->indexingType();
    unsigned vectorLengthHint = this->vectorLengthHint();
    setOpAndDefaultFlags(NewArrayWithSize);
    children.child2() = Edge();
    m_opInfo = indexingType;
    m_opInfo2 = vectorLengthHint;
}

void Node::convertToNewArrayWithButterfly(Edge size, Node* butterfly)
{
    ASSERT(op() == NewArray || op() == NewArrayWithSize);
    ASSERT(size.useKind() == Int32Use);
    ASSERT(size->asInt32() < MIN_ARRAY_STORAGE_CONSTRUCTION_LENGTH);
    IndexingType indexingType = this->indexingType();
    setOpAndDefaultFlags(NewArrayWithButterfly);
    children = AdjacencyList(AdjacencyList::Fixed, size, Edge(butterfly, KnownStorageUse));
    ASSERT_UNUSED(indexingType, indexingType == this->indexingType());
}

void Node::convertToNewArrayWithSizeAndStructure(Graph& graph, RegisteredStructure structure)
{
    ASSERT(op() == Construct);
    Node* node = graph.child(this, 2).node();
    setOpAndDefaultFlags(NewArrayWithSizeAndStructure);
    children.reset();
    children.child1() = Edge(node, Int32Use);
    children.child2() = Edge();
    children.child3() = Edge();
    m_opInfo = structure;
}

void Node::convertToNewBoundFunction(FrozenValue* executable)
{
    m_op = NewBoundFunction;
    m_opInfo = executable;
}

void Node::convertToDirectCall(FrozenValue* executable)
{
    NodeType newOp = LastNodeType;
    switch (op()) {
    case Call:
        newOp = DirectCall;
        break;
    case Construct:
        newOp = DirectConstruct;
        break;
    case TailCallInlinedCaller:
        newOp = DirectTailCallInlinedCaller;
        break;
    case TailCall:
        newOp = DirectTailCall;
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
        break;
    }
    
    m_op = newOp;
    m_opInfo = executable;
}

void Node::convertToCallWasm(FrozenValue* callee)
{
    m_op = m_op == Call ? CallWasm : TailCallInlinedCallerWasm;
    m_opInfo = callee;
}

#if ENABLE(FFI)
void Node::convertToCallFFI(FrozenValue* callee)
{
    ASSERT(m_op == Call);
    m_op = CallFFI;
    m_opInfo = callee;
}

JSFFIFunction* Node::ffiFunction()
{
    ASSERT(op() == CallFFI);
    return castOperand<JSFFIFunction*>();
}

FFI::Signature& Node::ffiSignature()
{
    return ffiFunction()->signature();
}
#endif

void Node::convertToCallDOM(Graph& graph)
{
    ASSERT(op() == Call);
    ASSERT(signature());

    Edge edges[3];
    // Skip the first one. This is callee.
    RELEASE_ASSERT(numChildren() <= 4);
    for (unsigned i = 1; i < numChildren(); ++i)
        edges[i - 1] = graph.varArgChild(this, i);

    setOpAndDefaultFlags(CallDOM);
    children.setChild1(edges[0]);
    children.setChild2(edges[1]);
    children.setChild3(edges[2]);

    if (!signature()->effect.mustGenerate())
        clearFlags(NodeMustGenerate);
}

void Node::convertToRegExpExecNonGlobalOrStickyWithoutChecks(FrozenValue* regExp)
{
    ASSERT(op() == RegExpExec);
    setOpAndDefaultFlags(RegExpExecNonGlobalOrSticky);
    children.child1() = Edge(children.child1().node(), KnownCellUse);
    children.child2() = Edge(children.child3().node(), KnownStringUse);
    children.child3() = Edge();
    m_opInfo = regExp;
}

void Node::convertToRegExpExecStickyWithoutChecks(FrozenValue* regExp)
{
    ASSERT(op() == RegExpExec);
    setOpAndDefaultFlags(RegExpExecSticky);
    children.child1() = Edge(children.child1().node(), KnownCellUse);
    children.child2() = Edge(children.child2().node(), RegExpObjectUse);
    children.child3() = Edge(children.child3().node(), KnownStringUse);
    m_opInfo = regExp;
}

void Node::convertToRegExpMatchFastGlobalWithoutChecks(FrozenValue* regExp)
{
    ASSERT(op() == RegExpMatchFast);
    setOpAndDefaultFlags(RegExpMatchFastGlobal);
    children.child1() = Edge(children.child1().node(), KnownCellUse);
    children.child2() = Edge(children.child3().node(), KnownStringUse);
    children.child3() = Edge();
    m_opInfo = regExp;
}

void Node::convertToRegExpMatchFast(Node* globalObjectNode)
{
    ASSERT(op() == StringMatch);
    Edge stringEdge = child1();
    Edge regExpEdge = child2();
    setOpAndDefaultFlags(RegExpMatchFast);
    children = AdjacencyList(AdjacencyList::Fixed, Edge(globalObjectNode), regExpEdge, stringEdge);
}

void Node::convertToRegExpSearch(Node* globalObjectNode)
{
    ASSERT(op() == StringSearch);
    Edge stringEdge = child1();
    Edge regExpEdge = child2();
    setOpAndDefaultFlags(RegExpSearch);
    children = AdjacencyList(AdjacencyList::Fixed, Edge(globalObjectNode), regExpEdge, stringEdge);
}

void Node::convertToDefineDataProperty(Graph& graph, Edge base, Edge property, Edge value, Edge attributes)
{
    ASSERT(op() == ObjectDefinePropertyFromFields);
    setOpAndDefaultFlags(DefineDataProperty);

    unsigned firstChild = graph.m_varArgChildren.size();
    graph.m_varArgChildren.append(base);
    graph.m_varArgChildren.append(property);
    graph.m_varArgChildren.append(value);
    graph.m_varArgChildren.append(attributes);
    children = AdjacencyList(AdjacencyList::Variable, firstChild, 4);
}

void Node::convertToDefineAccessorProperty(Graph& graph, Edge base, Edge property, Edge getter, Edge setter, Edge attributes)
{
    ASSERT(op() == ObjectDefinePropertyFromFields);
    setOpAndDefaultFlags(DefineAccessorProperty);

    unsigned firstChild = graph.m_varArgChildren.size();
    graph.m_varArgChildren.append(base);
    graph.m_varArgChildren.append(property);
    graph.m_varArgChildren.append(getter);
    graph.m_varArgChildren.append(setter);
    graph.m_varArgChildren.append(attributes);
    children = AdjacencyList(AdjacencyList::Variable, firstChild, 5);
}

void Node::convertToEnumeratorHasOwnProperty(Graph& graph, Edge base, Edge propertyName, Edge index, Edge mode, Edge enumerator, ArrayMode arrayMode, unsigned enumeratorMetadata)
{
    ASSERT(op() == HasOwnProperty);
    setOpAndDefaultFlags(EnumeratorHasOwnProperty);
    m_opInfo = arrayMode.asWord();
    m_opInfo2 = enumeratorMetadata;

    unsigned firstChild = graph.m_varArgChildren.size();
    graph.m_varArgChildren.append(base);
    graph.m_varArgChildren.append(propertyName);
    graph.m_varArgChildren.append(index);
    graph.m_varArgChildren.append(mode);
    graph.m_varArgChildren.append(enumerator);
    children = AdjacencyList(AdjacencyList::Variable, firstChild, 5);
}

void Node::convertToObjectDefinePropertyFromFields(Graph& graph, Edge target, Edge key, Edge enumerable, Edge configurable, Edge value, Edge writable, Edge getter, Edge setter)
{
    ASSERT(op() == ObjectDefineProperty);
    setOpAndDefaultFlags(ObjectDefinePropertyFromFields);

    unsigned firstChild = graph.m_varArgChildren.size();
    graph.m_varArgChildren.append(target);
    graph.m_varArgChildren.append(key);
    graph.m_varArgChildren.append(enumerable);
    graph.m_varArgChildren.append(configurable);
    graph.m_varArgChildren.append(value);
    graph.m_varArgChildren.append(writable);
    graph.m_varArgChildren.append(getter);
    graph.m_varArgChildren.append(setter);
    children = AdjacencyList(AdjacencyList::Variable, firstChild, 8);
}

void Node::convertToPutByIdDirect(Graph& graph, Edge base, Edge value, CacheableIdentifier identifier, ECMAMode ecmaMode)
{
    ASSERT(op() == DefineDataProperty || op() == PutByValDirect);
    for (unsigned i = 0; i < numChildren(); ++i)
        graph.varArgChild(this, i) = Edge();

    children.reset();
    clearFlags(NodeHasVarArgs);
    setOpAndDefaultFlags(PutByIdDirect);
    child1() = base;
    child2() = value;
    m_opInfo = identifier;
    m_opInfo2 = ecmaMode.value();
}

void Node::convertToRegExpTestInline(FrozenValue* globalObject, FrozenValue* regExp)
{
    ASSERT(op() == RegExpTest);
    setOpAndDefaultFlags(RegExpTestInline);
    children.child1() = Edge(children.child1().node(), KnownCellUse);
    children.child2() = Edge(children.child2().node(), RegExpObjectUse);
    // We keep the existing child3.
    m_opInfo = globalObject;
    m_opInfo2 = regExp;
}

void Node::convertToGetByIdMaybeMegamorphic(Graph& graph, CacheableIdentifier identifier)
{
    ASSERT(op() == GetByVal || op() == GetByValMegamorphic);
    bool isMegamorphic = op() == GetByValMegamorphic && canUseMegamorphicGetById(identifier.uid());
    Edge base = graph.varArgChild(this, 0);
    ASSERT(base.useKind() == ObjectUse || (op() == GetByValMegamorphic && base.useKind() == CellUse));
    for (unsigned i = 0; i < numChildren(); ++i) {
        Edge& edge = graph.varArgChild(this, i);
        edge = Edge();
    }
    setOpAndDefaultFlags(isMegamorphic ? GetByIdMegamorphic : GetById);
    children.child1() = Edge(base.node(), CellUse);
    children.child2() = Edge();
    children.child3() = Edge();
    auto* data = graph.m_getByIdData.add(GetByIdData { identifier, CacheType::GetByIdSelf });
    m_opInfo = data;
}

void Node::convertToPutByIdMaybeMegamorphic(Graph& graph, CacheableIdentifier identifier)
{
    ASSERT(op() == PutByVal || op() == PutByValMegamorphic);
    bool isMegamorphic = op() == PutByValMegamorphic && canUseMegamorphicPutById(identifier.uid());
    Edge base = graph.child(this, 0);
    Edge value = graph.child(this, 2);
    ASSERT(base.useKind() == CellUse);
    for (unsigned i = 0; i < numChildren(); ++i) {
        Edge& edge = graph.varArgChild(this, i);
        edge = Edge();
    }

    setOpAndDefaultFlags(isMegamorphic ? PutByIdMegamorphic : PutById);
    children.child1() = Edge(base.node(), CellUse);
    children.child2() = Edge(value.node());
    children.child3() = Edge();
    m_opInfo = identifier;
}

void Node::convertToInByIdMaybeMegamorphic(Graph& graph, CacheableIdentifier identifier)
{
    ASSERT(op() == InByVal || op() == InByValMegamorphic);
    bool isMegamorphic = op() == InByValMegamorphic && canUseMegamorphicInById(identifier.uid());
    Edge base = graph.child(this, 0);
    ASSERT(base.useKind() == CellUse);
    setOpAndDefaultFlags(isMegamorphic ? InByIdMegamorphic : InById);
    children.setChild1(Edge(base.node(), CellUse));
    children.setChild2(Edge());
    m_opInfo = identifier;
}

void Node::convertToDeleteById(CacheableIdentifier identifier)
{
    ASSERT(op() == DeleteByVal);
    ECMAMode mode = ecmaMode();
    Edge base = child1();
    setOpAndDefaultFlags(DeleteById);
    children.setChild1(base);
    children.setChild2(Edge());
    m_opInfo = identifier;
    m_opInfo2 = mode.value();
}

String Node::tryGetString(unsigned maxLength)
{
    if (hasConstant())
        return constant()->tryGetString(maxLength);
    if (hasLazyJSValue())
        return lazyJSValue().tryGetString(maxLength);
    return String();
}

PromotedLocationDescriptor Node::promotedLocationDescriptor()
{
    return PromotedLocationDescriptor(static_cast<PromotedLocationKind>(m_opInfo.as<uint32_t>()), m_opInfo2.as<uint32_t>());
}

} // namespace JSC::DFG

namespace WTF {

using namespace JSC;
using namespace JSC::DFG;

void printInternal(PrintStream& out, SwitchKind kind)
{
    switch (kind) {
    case SwitchImm:
        out.print("SwitchImm");
        return;
    case SwitchChar:
        out.print("SwitchChar");
        return;
    case SwitchString:
        out.print("SwitchString");
        return;
    case SwitchCell:
        out.print("SwitchCell");
        return;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

void printInternal(PrintStream& out, JSC::DFG::Node* node)
{
    if (!node) {
        out.print("-");
        return;
    }
    out.print("D@", node->index());
    if (node->hasDoubleResult())
        out.print("<Double>");
    else if (node->hasInt52Result())
        out.print("<Int52>");
}

} // namespace WTF

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(DFG_JIT)
