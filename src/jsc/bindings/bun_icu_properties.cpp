// The Unicode properties of the ICU that JavaScriptCore uses, for Rust.

#include "root.h"
#include <unicode/uchar.h>

extern "C" bool Bun__isIDStart(uint32_t codePoint)
{
    return u_hasBinaryProperty(codePoint, UCHAR_ID_START);
}

extern "C" bool Bun__isIDContinue(uint32_t codePoint)
{
    return u_hasBinaryProperty(codePoint, UCHAR_ID_CONTINUE);
}

extern "C" bool Bun__isMark(uint32_t codePoint)
{
    return U_GET_GC_MASK(codePoint) & U_GC_M_MASK;
}

extern "C" bool Bun__isRightToLeftOrArabicNumber(uint32_t codePoint)
{
    auto direction = u_charDirection(codePoint);
    return direction == U_RIGHT_TO_LEFT || direction == U_RIGHT_TO_LEFT_ARABIC || direction == U_ARABIC_NUMBER;
}
