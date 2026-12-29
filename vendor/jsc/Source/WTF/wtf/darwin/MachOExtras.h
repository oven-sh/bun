/*
 * Copyright (C) 2026 Apple Inc. All rights reserved.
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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include <wtf/Platform.h>

#if OS(DARWIN)

#include <mach-o/loader.h>
#include <span>
#include <uuid/uuid.h>
#include <wtf/StdLibExtras.h>

namespace WTF {

// Reads the UUID from the LC_UUID load command of a loaded Mach-O image.
inline bool machOImageUUID(const mach_header* header, uuid_t& uuid)
{
    if (!header)
        return false;

    size_t headerSize;
    if (header->magic == MH_MAGIC_64)
        headerSize = sizeof(mach_header_64);
    else if (header->magic == MH_MAGIC)
        headerSize = sizeof(mach_header);
    else
        return false;

    auto loadCommands = unsafeMakeSpan(reinterpret_cast<const uint8_t*>(header), headerSize + header->sizeofcmds).subspan(headerSize);
    for (uint32_t i = 0; i < header->ncmds; ++i) {
        if (loadCommands.size() < sizeof(load_command))
            return false;

        auto& command = reinterpretCastSpanStartTo<const load_command>(loadCommands);
        if (command.cmdsize < sizeof(load_command) || command.cmdsize > loadCommands.size())
            return false;

        if (command.cmd == LC_UUID) {
            if (command.cmdsize < sizeof(uuid_command))
                return false;
            auto& uuidCommand = reinterpretCastSpanStartTo<const uuid_command>(loadCommands);
            memcpySpan(std::span { uuid }, std::span { uuidCommand.uuid });
            return true;
        }

        loadCommands = loadCommands.subspan(command.cmdsize);
    }
    return false;
}

} // namespace WTF

using WTF::machOImageUUID;

#endif // OS(DARWIN)
