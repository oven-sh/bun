/*
 * Copyright (C) 2004, 2005, 2006, 2007, 2008, 2013 Apple Inc. All rights reserved.
 * Copyright (C) 2010 Patrick Gansterer <paroga@paroga.com>
 * Copyright (C) 2012 Google Inc. All rights reserved.
 *
 * This library is free software; you can redistribute it and/or
 * modify it under the terms of the GNU Library General Public
 * License as published by the Free Software Foundation; either
 * version 2 of the License, or (at your option) any later version.
 *
 * This library is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 * Library General Public License for more details.
 *
 * You should have received a copy of the GNU Library General Public License
 * along with this library; see the file COPYING.LIB.  If not, write to
 * the Free Software Foundation, Inc., 51 Franklin Street, Fifth Floor,
 * Boston, MA 02110-1301, USA.
 *
 */

#pragma once

#include <wtf/text/UniquedStringTable.h>

namespace WTF {

#if USE(BUN_JSC_ADDITIONS)
// The atoms of the process are in 64 shards. Every VM adds, looks up and removes its atoms here on its own thread, and
// with one lock around one table the threads of several VMs spend their time waiting for it. With 16 shards, eight
// threads that add new names take about twice as long as with 64. With 256 they gain little, and a thread that is
// alone pays for the cache lines of more tables.
using AtomStringTable = StripedUniquedStringTable<AtomStringImpl, 6>;

template<> AtomStringTable::StripedUniquedStringTable();
#else
using AtomStringTable = UniquedStringTable<AtomStringImpl>;

template<> AtomStringTable::UniquedStringTable();
#endif

}
using WTF::AtomStringTable;
