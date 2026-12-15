/*
 * Copyright (C) 2012 Patrick Gansterer <paroga@paroga.com>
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
 * THIS SOFTWARE IS PROVIDED BY APPLE AND ITS CONTRIBUTORS "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL APPLE OR ITS CONTRIBUTORS BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
 * THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "DateConversion.h"

#include "JSDateMath.h"
#include <wtf/Assertions.h>
#include <wtf/DateMath.h>
#include <wtf/text/IntegerToStringConversion.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/WTFString.h>

namespace JSC {

static ALWAYS_INLINE void writeTwoDigits(std::span<Latin1Character>& destination, int value)
{
    ASSERT(value >= 0 && value <= 99);
    WTF::writeDecimalDigitPair(consumeSpan(destination, 2).first<2>(), value);
}

static ALWAYS_INLINE void writeCharacters(std::span<Latin1Character>& destination, std::span<const Latin1Character> characters)
{
    memcpySpan(consumeSpan(destination, characters.size()), characters);
}

static ALWAYS_INLINE void writeYear(std::span<Latin1Character>& destination, int year)
{
    if (year < 0) {
        consume(destination) = '-';
        year = -year;
    }
    if (year <= 9999) [[likely]]
        WTF::writeFourDecimalDigits(consumeSpan(destination, 4).first<4>(), year);
    else
        skip(destination, writeIntegerToBuffer(year, destination));
}

String formatDateTime(PlainGregorianDateTime t, DateTimeFormat format, bool asUTCVariant, DateCache& dateCache)
{
    bool appendDate = static_cast<int>(format) & static_cast<int>(DateTimeFormat::Date);
    bool appendTime = static_cast<int>(format) & static_cast<int>(DateTimeFormat::Time);

    constexpr size_t maxLength = "Tue Apr 20 -271821 00:00:00 GMT+0000"_s.length();
    static_assert(PlainGregorianDateTime::minYear >= -999999 && PlainGregorianDateTime::maxYear <= 999999);
    std::array<Latin1Character, maxLength> buffer;
    std::span<Latin1Character> destination { buffer };

    if (appendDate) {
        auto month = WTF::monthName[t.month()].span8().first<3>();

        writeCharacters(destination, WTF::weekdayName[(t.weekDay() + 6) % 7].span8().first<3>());
        if (asUTCVariant) {
            writeCharacters(destination, ", "_span8);
            writeTwoDigits(destination, t.monthDay());
            consume(destination) = ' ';
            writeCharacters(destination, month);
        } else {
            consume(destination) = ' ';
            writeCharacters(destination, month);
            consume(destination) = ' ';
            writeTwoDigits(destination, t.monthDay());
        }
        consume(destination) = ' ';
        writeYear(destination, t.year());
    }

    if (appendDate && appendTime)
        consume(destination) = ' ';

    String timeZoneName;
    if (appendTime) {
        writeTwoDigits(destination, t.hour());
        consume(destination) = ':';
        writeTwoDigits(destination, t.minute());
        consume(destination) = ':';
        writeTwoDigits(destination, t.second());
        writeCharacters(destination, " GMT"_span8);

        if (!asUTCVariant) {
            int offset = std::abs(t.utcOffsetInMinute());
            consume(destination) = t.utcOffsetInMinute() < 0 ? '-' : '+';
            writeTwoDigits(destination, offset / 60);
            writeTwoDigits(destination, offset % 60);
            timeZoneName = dateCache.timeZoneDisplayName(t.isDST());
        }
    }

    auto result = std::span<const Latin1Character> { buffer }.first(buffer.size() - destination.size());
    if (timeZoneName.isEmpty())
        return result;
    return makeStringSpecialized(result, " ("_s, timeZoneName, ')');
}

} // namespace JSC
