/*
 * Copyright (C) 2006-2025 Apple Inc. All rights reserved.
 * Copyright (C) 2007-2009 Torch Mobile, Inc.
 * Copyright (C) 2010, 2011 Research In Motion Limited. All rights reserved.
 * Copyright (C) 2013 Samsung Electronics. All rights reserved.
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

#pragma once

#ifndef WTF_PLATFORM_GUARD_AGAINST_INDIRECT_INCLUSION
#error "Please #include <wtf/Platform.h> instead of this file directly."
#endif

#define ENABLE(WTF_FEATURE) (defined ENABLE_##WTF_FEATURE && ENABLE_##WTF_FEATURE)

/* Use this file to list _all_ ENABLE() macros. Define the macros to be one of the following values:
 *  - "0" disables the feature by default. The feature can still be enabled for a specific port or environment.
 *  - "1" enables the feature by default. The feature can still be disabled for a specific port or environment.
 *
 * The feature defaults in this file are only taken into account if the (port specific) build system
 * has not enabled or disabled a particular feature.
 *
 * Use this file to define ENABLE() macros only. Do not use this file to define USE() or macros !
 *
 * Only define a macro if it was not defined before - always check for !defined first.
 *
 * Keep the file sorted by the name of the defines. As an exception you can change the order
 * to allow interdependencies between the default values.
 *
 * Below are a few potential commands to take advantage of this file running from the Source/WTF directory
 *
 * Get the list of feature defines: grep -o "ENABLE_\(\w\+\)" wtf/PlatformEnable.h | sort | uniq
 * Get the list of features enabled by default for a PLATFORM(XXX): gcc -E -dM -I. -DWTF_PLATFORM_XXX "wtf/Platform.h" | grep "ENABLE_\w\+ 1" | cut -d' ' -f2 | sort
 */

/* FIXME: This should be renamed to ENABLE_ASSERTS for consistency and so it can be used as ENABLE(ASSERTS). */
/* ASSERT_ENABLED should be true if we want the current compilation unit to
   do debug assertion checks unconditionally (e.g. treat a debug ASSERT
   like a RELEASE_ASSERT.
*/
#ifndef ASSERT_ENABLED
#ifdef NDEBUG
#define ASSERT_ENABLED 0
#else
#define ASSERT_ENABLED 1
#endif
#endif

#ifndef BACKTRACE_DISABLED
#define BACKTRACE_DISABLED !ASSERT_ENABLED
#endif

#ifndef ASSERT_MSG_DISABLED
#define ASSERT_MSG_DISABLED !ASSERT_ENABLED
#endif

#ifndef ASSERT_ARG_DISABLED
#define ASSERT_ARG_DISABLED !ASSERT_ENABLED
#endif

#ifndef FATAL_DISABLED
#define FATAL_DISABLED !ASSERT_ENABLED
#endif

#ifndef ERROR_DISABLED
#define ERROR_DISABLED !ASSERT_ENABLED
#endif

#ifndef LOG_DISABLED
#define LOG_DISABLED !ASSERT_ENABLED
#endif


/* ==== Platform additions: additions to PlatformEnable.h from outside the main repository ==== */

#if USE(APPLE_INTERNAL_SDK) && __has_include(<WebKitAdditions/AdditionalFeatureDefines.h>)
/* FIXME: Properly support using WKA in modules. */
#if defined(__clang__) && defined(__has_feature) && __has_feature(modules)
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wnon-modular-include-in-module"
#endif
#include <WebKitAdditions/AdditionalFeatureDefines.h>
#if defined(__clang__) && defined(__has_feature) && __has_feature(modules)
#pragma clang diagnostic pop
#endif
#endif

/* ==== Platform specific defaults ==== */

/* --------- Apple Cocoa platforms --------- */
#if PLATFORM(COCOA)
#include <wtf/PlatformEnableCocoa.h>
#endif

/* --------- Windows port --------- */
#if PLATFORM(WIN)
#include <wtf/PlatformEnableWin.h>
#endif

/* --------- PlayStation port --------- */
#if PLATFORM(PLAYSTATION)
#include <wtf/PlatformEnablePlayStation.h>
#endif

/* --------- GTK/WPE port --------- */
#if PLATFORM(GTK) || PLATFORM(WPE)
#include <wtf/PlatformEnableGlib.h>
#endif

/* ---------  ENABLE macro defaults --------- */

/* Do not use PLATFORM() tests in this section ! */

#if !defined(ENABLE_ACCESSIBILITY_ANIMATION_CONTROL)
#define ENABLE_ACCESSIBILITY_ANIMATION_CONTROL 0
#endif

#if !defined(ENABLE_ACCESSIBILITY_LOCAL_FRAME)
#define ENABLE_ACCESSIBILITY_LOCAL_FRAME 0
#endif

#if !defined(ENABLE_ACCESSIBILITY_NON_BLINKING_CURSOR)
#define ENABLE_ACCESSIBILITY_NON_BLINKING_CURSOR 0
#endif

#if !defined(ENABLE_ACCESSIBILITY_VIDEO_AUTOPLAY_CONTROL)
#define ENABLE_ACCESSIBILITY_VIDEO_AUTOPLAY_CONTROL 0
#endif

#if !defined(ENABLE_ACCESSIBILITY_THREAD_DISPATCHING)
#define ENABLE_ACCESSIBILITY_THREAD_DISPATCHING 0
#endif

#if !defined(ENABLE_ADVANCED_PRIVACY_PROTECTIONS)
#define ENABLE_ADVANCED_PRIVACY_PROTECTIONS 0
#endif

#if !defined(ENABLE_AIRPLAY_PICKER)
#define ENABLE_AIRPLAY_PICKER 0
#endif

#if !defined(ENABLE_APP_HIGHLIGHTS)
#define ENABLE_APP_HIGHLIGHTS 0
#endif

#if !defined(ENABLE_APPLE_PAY_REMOTE_UI)
#define ENABLE_APPLE_PAY_REMOTE_UI 0
#endif

#if !defined(ENABLE_ASYNC_SCROLLING)
#define ENABLE_ASYNC_SCROLLING 0
#endif

#if !defined(ENABLE_AUTOCORRECT)
#define ENABLE_AUTOCORRECT 0
#endif

#if !defined(ENABLE_AUTOCAPITALIZE)
#define ENABLE_AUTOCAPITALIZE 0
#endif

#if !defined(ENABLE_COCOA_WEBM_PLAYER)
#define ENABLE_COCOA_WEBM_PLAYER 0
#endif

#if !defined(ENABLE_CONJECTURE_ASSERT)
#define ENABLE_CONJECTURE_ASSERT 0
#endif

#if !defined(ENABLE_CONNECTED_VOLUMETRIC_SCENE)
#define ENABLE_CONNECTED_VOLUMETRIC_SCENE 0
#endif

#if !defined(ENABLE_CONTENT_CHANGE_OBSERVER)
#define ENABLE_CONTENT_CHANGE_OBSERVER 0
#endif

#if !defined(ENABLE_TWO_PHASE_CLICKS)
#define ENABLE_TWO_PHASE_CLICKS 0
#endif

#if !defined(ENABLE_CONTENT_EXTENSIONS)
#define ENABLE_CONTENT_EXTENSIONS 0
#endif

#if !defined(ENABLE_CONTEXT_MENUS)
#define ENABLE_CONTEXT_MENUS 1
#endif

#if !defined(ENABLE_CONTEXT_MENU_EVENT)
#define ENABLE_CONTEXT_MENU_EVENT 1
#endif

#if !defined(ENABLE_CUSTOM_CURSOR_SUPPORT)
#define ENABLE_CUSTOM_CURSOR_SUPPORT 1
#endif

#if !defined(ENABLE_CURSOR_VISIBILITY)
#define ENABLE_CURSOR_VISIBILITY 0
#endif

#if !defined(ENABLE_DARK_MODE_CSS)
#define ENABLE_DARK_MODE_CSS 0
#endif

#if !defined(ENABLE_DATA_DETECTION)
#define ENABLE_DATA_DETECTION 0
#endif

#if !defined(ENABLE_DATACUE_VALUE)
#define ENABLE_DATACUE_VALUE 0
#endif

#if !defined(ENABLE_DECLARATIVE_WEB_PUSH)
#define ENABLE_DECLARATIVE_WEB_PUSH 0
#endif

#if !defined(ENABLE_DEVICE_ORIENTATION)
#define ENABLE_DEVICE_ORIENTATION 0
#endif

#if !defined(ENABLE_DESTINATION_COLOR_SPACE_ARBITRARY_CONVERSION)
#define ENABLE_DESTINATION_COLOR_SPACE_ARBITRARY_CONVERSION 0
#endif

#if !defined(ENABLE_DESTINATION_COLOR_SPACE_DISPLAY_P3)
#define ENABLE_DESTINATION_COLOR_SPACE_DISPLAY_P3 0
#endif

#if !defined(ENABLE_DESTINATION_COLOR_SPACE_EXTENDED_SRGB)
#define ENABLE_DESTINATION_COLOR_SPACE_EXTENDED_SRGB 0
#endif

#if !defined(ENABLE_DESTINATION_COLOR_SPACE_EXTENDED_REC_2020)
#define ENABLE_DESTINATION_COLOR_SPACE_EXTENDED_REC_2020 0
#endif

#if !defined(ENABLE_DRAG_SUPPORT)
#define ENABLE_DRAG_SUPPORT 1
#endif

#if !defined(ENABLE_EMOJI_POLICY_CHECKS_EMOJI_PROPERTIES)
#define ENABLE_EMOJI_POLICY_CHECKS_EMOJI_PROPERTIES 1
#endif

#if !defined(ENABLE_EMOJI_POLICY_FONT_MATCHING)
#define ENABLE_EMOJI_POLICY_FONT_MATCHING 1
#endif

#if !defined(ENABLE_ENCRYPTED_MEDIA)
#define ENABLE_ENCRYPTED_MEDIA 0
#endif

#if !defined(ENABLE_FILE_REPLACEMENT)
#define ENABLE_FILE_REPLACEMENT 0
#endif

#if !defined(ENABLE_FULL_KEYBOARD_ACCESS)
#define ENABLE_FULL_KEYBOARD_ACCESS 0
#endif

#if !defined(ENABLE_MEDIA_SESSION_CALL_TO_ACTION) && PLATFORM(IOS)
#define ENABLE_MEDIA_SESSION_CALL_TO_ACTION 1
#endif

#if !defined(ENABLE_FULLSCREEN_API)
#define ENABLE_FULLSCREEN_API 0
#endif

#if !defined(ENABLE_GAMEPAD)
#define ENABLE_GAMEPAD 0
#endif

#if !defined(ENABLE_GEOLOCATION)
#define ENABLE_GEOLOCATION 0
#endif

#if !defined(ENABLE_GPU_PROCESS_MODEL)
#define ENABLE_GPU_PROCESS_MODEL 0
#endif

#if !defined(ENABLE_HDR_FOR_WEBGPU)
#define ENABLE_HDR_FOR_WEBGPU 0
#endif

#if !defined(ENABLE_IMAGE_ANALYSIS)
#define ENABLE_IMAGE_ANALYSIS 0
#endif

#if !defined(ENABLE_IMAGE_ANALYSIS_FOR_MACHINE_READABLE_CODES)
#define ENABLE_IMAGE_ANALYSIS_FOR_MACHINE_READABLE_CODES 0
#endif

#if !defined(ENABLE_INPUT_TYPE_WEEK_PICKER)
#define ENABLE_INPUT_TYPE_WEEK_PICKER 0
#endif

#if !defined(ENABLE_IOS_GESTURE_EVENTS)
#define ENABLE_IOS_GESTURE_EVENTS 0
#endif

#if !defined(ENABLE_IOS_TOUCH_EVENTS)
#define ENABLE_IOS_TOUCH_EVENTS 0
#endif

#if !defined(ENABLE_IPC_TESTING_API)
/* Enable IPC testing on all ASAN builds and debug builds. Enable it in GLib ports when assertions are enabled. */
#if ((ASAN_ENABLED || !defined(NDEBUG)) && PLATFORM(COCOA)) || (ASSERT_ENABLED && (PLATFORM(GTK) || PLATFORM(WPE)))
#define ENABLE_IPC_TESTING_API 1
#endif
#endif

#if !defined(ENABLE_INSPECTOR_ALTERNATE_DISPATCHERS)
#define ENABLE_INSPECTOR_ALTERNATE_DISPATCHERS 0
#endif

#if !defined(ENABLE_INSPECTOR_EXTENSIONS)
#define ENABLE_INSPECTOR_EXTENSIONS 0
#endif

#if !defined(ENABLE_INSPECTOR_TELEMETRY)
#define ENABLE_INSPECTOR_TELEMETRY 0
#endif

#if !defined(ENABLE_KINETIC_SCROLLING)
#define ENABLE_KINETIC_SCROLLING 0
#endif

#if !defined(ENABLE_RESPONSIVE_LIVE_RESIZE_UPDATE)
#define ENABLE_RESPONSIVE_LIVE_RESIZE_UPDATE 0
#endif

#if !defined(ENABLE_LETTER_SPACING_DISABLES_CONTEXTUAL_ALTERNATES)
#define ENABLE_LETTER_SPACING_DISABLES_CONTEXTUAL_ALTERNATES 1
#endif

#if !defined(ENABLE_LLVM_PROFILE_GENERATION)
#define ENABLE_LLVM_PROFILE_GENERATION 0
#endif

#if !defined(ENABLE_MAC_GESTURE_EVENTS)
#define ENABLE_MAC_GESTURE_EVENTS 0
#endif

#if !defined(ENABLE_MATHML)
#define ENABLE_MATHML 1
#endif

#if !defined(ENABLE_MEDIA_CAPTURE)
#define ENABLE_MEDIA_CAPTURE 0
#endif

#if !defined(ENABLE_MEDIA_RECORDER)
#define ENABLE_MEDIA_RECORDER 0
#endif

#if !defined(ENABLE_MEDIA_RECORDER_WEBM)
#define ENABLE_MEDIA_RECORDER_WEBM 0
#endif

#if !defined(ENABLE_MEDIA_SOURCE)
#define ENABLE_MEDIA_SOURCE 0
#endif

#if !defined(ENABLE_MEDIA_SOURCE_IN_WORKERS)
#define ENABLE_MEDIA_SOURCE_IN_WORKERS 0
#endif

#if !defined(ENABLE_MEDIA_STATISTICS)
#define ENABLE_MEDIA_STATISTICS 0
#endif

#if !defined(ENABLE_MEDIA_STREAM)
#define ENABLE_MEDIA_STREAM 0
#endif

#if !defined(ENABLE_META_VIEWPORT)
#define ENABLE_META_VIEWPORT 0
#endif

#if !defined(ENABLE_MHTML)
#define ENABLE_MHTML 0
#endif

#if !defined(ENABLE_MODEL_CONTEXT)
#define ENABLE_MODEL_CONTEXT 0
#endif

#if !defined(ENABLE_MODEL_ELEMENT)
#define ENABLE_MODEL_ELEMENT 0
#endif

#if !defined(ENABLE_MODEL_ELEMENT_ACCESSIBILITY)
#define ENABLE_MODEL_ELEMENT_ACCESSIBILITY 0
#endif

#if !defined(ENABLE_MODEL_ELEMENT_ANIMATIONS_CONTROL)
#define ENABLE_MODEL_ELEMENT_ANIMATIONS_CONTROL 0
#endif

#if !defined(ENABLE_MODEL_ELEMENT_BOUNDING_BOX)
#define ENABLE_MODEL_ELEMENT_BOUNDING_BOX 0
#endif

#if !defined(ENABLE_MODEL_ELEMENT_CONTEXT)
#define ENABLE_MODEL_ELEMENT_CONTEXT 0
#endif

#if !defined(ENABLE_MODEL_ELEMENT_ENTITY_TRANSFORM)
#define ENABLE_MODEL_ELEMENT_ENTITY_TRANSFORM 0
#endif

#if !defined(ENABLE_MODEL_ELEMENT_ENVIRONMENT_MAP)
#define ENABLE_MODEL_ELEMENT_ENVIRONMENT_MAP 0
#endif

#if !defined(ENABLE_MODEL_ELEMENT_PORTAL)
#define ENABLE_MODEL_ELEMENT_PORTAL 0
#endif

#if !defined(ENABLE_MODEL_ELEMENT_STAGE_MODE)
#define ENABLE_MODEL_ELEMENT_STAGE_MODE 0
#endif

#if !defined(ENABLE_MODEL_ELEMENT_STAGE_MODE_INTERACTION)
#define ENABLE_MODEL_ELEMENT_STAGE_MODE_INTERACTION 0
#endif

#if !defined(ENABLE_MODEL_PROCESS)
#define ENABLE_MODEL_PROCESS 0
#endif

#if !defined(ENABLE_SCENE_GEOMETRY_UPDATE)
#define ENABLE_SCENE_GEOMETRY_UPDATE 0
#endif

#if !defined(ENABLE_MONOSPACE_FONT_EXCEPTION)
#define ENABLE_MONOSPACE_FONT_EXCEPTION 0
#endif

#if !defined(ENABLE_MOUSE_CURSOR_SCALE)
#define ENABLE_MOUSE_CURSOR_SCALE 0
#endif

#if !defined(ENABLE_NOTIFICATION_EVENT)
#define ENABLE_NOTIFICATION_EVENT 0
#endif

#if !defined(ENABLE_NOTIFICATIONS)
#define ENABLE_NOTIFICATIONS 0
#endif

#if !defined(ENABLE_OFFSCREEN_CANVAS)
#define ENABLE_OFFSCREEN_CANVAS 1
#endif

#if !defined(ENABLE_OFFSCREEN_CANVAS_IN_WORKERS)
#define ENABLE_OFFSCREEN_CANVAS_IN_WORKERS 1
#endif

#if !defined(ENABLE_OPENTYPE_MATH)
#define ENABLE_OPENTYPE_MATH 0
#endif

#if !defined(ENABLE_OPENTYPE_VERTICAL)
#define ENABLE_OPENTYPE_VERTICAL 0
#endif

// ORIENTATION_EVENTS should never get enabled on Desktop, only Mobile.
#if !defined(ENABLE_ORIENTATION_EVENTS)
#define ENABLE_ORIENTATION_EVENTS 0
#endif

#if OS(WINDOWS)
#if !defined(ENABLE_PAN_SCROLLING)
#define ENABLE_PAN_SCROLLING 1
#endif
#endif

#if !defined(ENABLE_PAYMENT_REQUEST)
#define ENABLE_PAYMENT_REQUEST 0
#endif

#if !defined(ENABLE_PDFJS)
#define ENABLE_PDFJS 0
#endif

#if !defined(ENABLE_PENCIL_HOVER)
#define ENABLE_PENCIL_HOVER 0
#endif

#if !defined(ENABLE_PERIODIC_MEMORY_MONITOR)
#define ENABLE_PERIODIC_MEMORY_MONITOR 0
#endif

#if !defined(ENABLE_PIXEL_FORMAT_RGB10)
#define ENABLE_PIXEL_FORMAT_RGB10 0
#endif

#if !defined(ENABLE_PIXEL_FORMAT_RGB10A8)
#define ENABLE_PIXEL_FORMAT_RGB10A8 0
#endif

#if !defined(ENABLE_PIXEL_FORMAT_RGBA16F)
#define ENABLE_PIXEL_FORMAT_RGBA16F 0
#endif

#if !defined(ENABLE_PIXEL_FORMAT_RGBA16)
#define ENABLE_PIXEL_FORMAT_RGBA16 0
#endif

#if !defined(ENABLE_PLATFORM_DRIVEN_TEXT_CHECKING)
#define ENABLE_PLATFORM_DRIVEN_TEXT_CHECKING 0
#endif

#if !defined(ENABLE_POINTER_LOCK)
#define ENABLE_POINTER_LOCK 1
#endif

#if !defined(ENABLE_PREDEFINED_COLOR_SPACE_DISPLAY_P3)
#define ENABLE_PREDEFINED_COLOR_SPACE_DISPLAY_P3 0
#endif

#if !defined(ENABLE_PREDEFINED_COLOR_SPACE_REC2100)
#define ENABLE_PREDEFINED_COLOR_SPACE_REC2100 0
#endif

#if !defined(ENABLE_PREVIEW_CONVERTER)
#define ENABLE_PREVIEW_CONVERTER 0
#endif

#if !defined(ENABLE_PRIVATE_USE_APPLE_LOGO_FALLBACK)
#define ENABLE_PRIVATE_USE_APPLE_LOGO_FALLBACK 0
#endif

#if !defined(ENABLE_REMOTE_INSPECTOR)
#define ENABLE_REMOTE_INSPECTOR 0
#endif

#if !defined(ENABLE_REMOTE_LAYER_TREE_ON_MAC_BY_DEFAULT)
#define ENABLE_REMOTE_LAYER_TREE_ON_MAC_BY_DEFAULT 0
#endif

#if !defined(ENABLE_RESOURCE_USAGE)
#define ENABLE_RESOURCE_USAGE 0
#endif

#if !defined(ENABLE_SCROLLING_THREAD)
#define ENABLE_SCROLLING_THREAD 0
#endif

#if !defined(ENABLE_SEC_ITEM_SHIM)
#define ENABLE_SEC_ITEM_SHIM 0
#endif

#if !defined(ENABLE_SECURITY_ASSERTIONS)
/* Enable security assertions on all ASAN builds and debug builds. */
#if ASAN_ENABLED || !defined(NDEBUG)
#define ENABLE_SECURITY_ASSERTIONS 1
#endif
#endif

#if !defined(ENABLE_SEPARATED_WX_HEAP)
#define ENABLE_SEPARATED_WX_HEAP 0
#endif

#if !defined(ENABLE_SMALL_FONT_CASCADE_CACHE)
#define ENABLE_SMALL_FONT_CASCADE_CACHE 0
#endif

#if !defined(ENABLE_SPATIAL_PORTAL)
#define ENABLE_SPATIAL_PORTAL 0
#endif

#if !defined(ENABLE_SPEECH_SYNTHESIS)
#define ENABLE_SPEECH_SYNTHESIS 0
#endif

#if !defined(ENABLE_SPELLCHECK)
#define ENABLE_SPELLCHECK 0
#endif

#if !defined(ENABLE_STRING_TRUNCATION_TRIMS_SPACES_AROUND_ELLIPSIS)
#define ENABLE_STRING_TRUNCATION_TRIMS_SPACES_AROUND_ELLIPSIS 0
#endif

#if !defined(ENABLE_SYSTEM_FONT_FALLBACK_DURING_SHAPING)
#define ENABLE_SYSTEM_FONT_FALLBACK_DURING_SHAPING 0
#endif

#if !defined(ENABLE_TEXT_CARET)
#define ENABLE_TEXT_CARET 1
#endif

#if !defined(ENABLE_TEXT_JUSTIFICATION_AROUND_IDEOGRAPHS)
#define ENABLE_TEXT_JUSTIFICATION_AROUND_IDEOGRAPHS 0
#endif

#if !defined(ENABLE_TEXT_RENDERING_AND_LETTER_SPACING_FONT_FEATURES) && USE(CAIRO)
#define ENABLE_TEXT_RENDERING_AND_LETTER_SPACING_FONT_FEATURES 0
#endif

#if !defined(ENABLE_TEXT_RENDERING_AND_LETTER_SPACING_FONT_FEATURES)
#define ENABLE_TEXT_RENDERING_AND_LETTER_SPACING_FONT_FEATURES 1
#endif

#if !defined(ENABLE_TEXT_RENDERING_OVERRIDES_FONT_VARIANT_LIGATURES)
#define ENABLE_TEXT_RENDERING_OVERRIDES_FONT_VARIANT_LIGATURES 0
#endif

#if !defined(ENABLE_TEXT_SELECTION)
#define ENABLE_TEXT_SELECTION 1
#endif

#if !defined(ENABLE_THREADED_ANIMATIONS)
#define ENABLE_THREADED_ANIMATIONS 0
#endif

#if !defined(ENABLE_THUNDER)
#define ENABLE_THUNDER 0
#endif

#if !defined(ENABLE_TOUCH_EVENTS)
#define ENABLE_TOUCH_EVENTS 0
#endif

#if !defined(ENABLE_CSS_TAP_HIGHLIGHT_COLOR) && (ENABLE(TOUCH_EVENTS) || HAVE(APPKIT_GESTURES_SUPPORT))
#define ENABLE_CSS_TAP_HIGHLIGHT_COLOR 1
#endif

#if !defined(ENABLE_TOUCH_ACTION_REGIONS)
#define ENABLE_TOUCH_ACTION_REGIONS 0
#endif

#if !defined(ENABLE_UIPROCESS_PERIODIC_MEMORY_MONITOR)
#define ENABLE_UIPROCESS_PERIODIC_MEMORY_MONITOR 0
#endif

#if !defined(ENABLE_UI_SIDE_COMPOSITING)
#define ENABLE_UI_SIDE_COMPOSITING 0
#endif

#if !defined(ENABLE_UNIFIED_MODEL_RENDERING)
#define ENABLE_UNIFIED_MODEL_RENDERING 0
#endif

#if !defined(ENABLE_VERTICAL_ORIENTATION_FONT_MATCHING)
#define ENABLE_VERTICAL_ORIENTATION_FONT_MATCHING 0
#endif

#if !defined(ENABLE_VIDEO)
#define ENABLE_VIDEO 0
#endif

#if !defined(ENABLE_VIDEO_PRESENTATION_MODE)
#define ENABLE_VIDEO_PRESENTATION_MODE 0
#endif

#if !defined(ENABLE_WEBGL)
#define ENABLE_WEBGL 0
#endif

#if !defined(ENABLE_WEBGL_WEBGPU)
#define ENABLE_WEBGL_WEBGPU 0
#endif

#if !defined(ENABLE_WEB_ARCHIVE)
#define ENABLE_WEB_ARCHIVE 0
#endif

#if !defined(ENABLE_WEB_AUDIO)
#define ENABLE_WEB_AUDIO 0
#endif

#if !defined(ENABLE_WEB_PLAYBACK_CONTROLS_MANAGER)
#define ENABLE_WEB_PLAYBACK_CONTROLS_MANAGER 0
#endif

#if !defined(ENABLE_WEBKIT_OVERFLOW_SCROLLING_CSS_PROPERTY)
#define ENABLE_WEBKIT_OVERFLOW_SCROLLING_CSS_PROPERTY 0
#endif

#if !defined(ENABLE_WEBKIT_TOUCH_CALLOUT_CSS_PROPERTY)
#define ENABLE_WEBKIT_TOUCH_CALLOUT_CSS_PROPERTY 0
#endif

#if !defined(ENABLE_WEBXR)
#define ENABLE_WEBXR 0
#endif

#if !defined(ENABLE_WEBXR_AR)
#define ENABLE_WEBXR_AR 0
#endif

#if !defined(ENABLE_WEBXR_HANDS)
#define ENABLE_WEBXR_HANDS 0
#endif

#if !defined(ENABLE_WEBXR_WEBGPU_BY_DEFAULT)
#define ENABLE_WEBXR_WEBGPU_BY_DEFAULT 0
#endif

#if !defined(ENABLE_WEBGPU) && PLATFORM(COCOA)
#define ENABLE_WEBGPU 1
#endif

#if !defined(ENABLE_WEBGPU_BY_DEFAULT) && ((PLATFORM(MAC) && __MAC_OS_X_VERSION_MIN_REQUIRED >= 260000) || PLATFORM(IOS) || PLATFORM(VISION) || PLATFORM(WATCHOS) || PLATFORM(APPLETV))
#define ENABLE_WEBGPU_BY_DEFAULT 1
#endif

#if !defined(ENABLE_WEBXR_ANCHORS)
#define ENABLE_WEBXR_ANCHORS 0
#endif

#if !defined(ENABLE_WEBXR_HIT_TEST)
#define ENABLE_WEBXR_HIT_TEST 0
#endif

#if !defined(ENABLE_WEBXR_LAYERS) && (PLATFORM(VISION) || (PLATFORM(MAC) && HAVE(COMPOSITOR_SERVICES)))
#define ENABLE_WEBXR_LAYERS 1
#endif

#if !defined(ENABLE_WEBXR_WEBGPU) && ENABLE(WEBXR_LAYERS) && ENABLE(WEBGPU)
#define ENABLE_WEBXR_WEBGPU 1
#endif

#if !defined(ENABLE_WEBXR_PLANE_DETECTION)
#define ENABLE_WEBXR_PLANE_DETECTION 0
#endif

#if !defined(ENABLE_WHEEL_EVENT_LATCHING)
#define ENABLE_WHEEL_EVENT_LATCHING 0
#endif

#if !defined(ENABLE_WHEEL_EVENT_REGIONS)
#define ENABLE_WHEEL_EVENT_REGIONS 0
#endif

#if !defined(ENABLE_TOUCH_EVENT_REGIONS)
#define ENABLE_TOUCH_EVENT_REGIONS 0
#endif

#if !defined(ENABLE_WRITING_TOOLS)
#define ENABLE_WRITING_TOOLS 0
#endif

#if !defined(ENABLE_WK_WEB_EXTENSIONS)
#define ENABLE_WK_WEB_EXTENSIONS 0
#endif

#if !defined(ENABLE_XSLT)
#define ENABLE_XSLT 1
#endif

/*
 * Enable this to put each IsoHeap and other allocation categories into their own malloc heaps, so that tools like vmmap can show how big each heap is.
 * Turn BENABLE_MALLOC_HEAP_BREAKDOWN on in bmalloc together when using this.
 */
#if !defined(ENABLE_MALLOC_HEAP_BREAKDOWN)
#define ENABLE_MALLOC_HEAP_BREAKDOWN 0
#endif

/*
 * Enable this to allocate types which prefer, but do not require, compact-compatible allocation
 * (indicated by WTF_MAKE_PREFERABLY_COMPACT_TZONE_ALLOCATED and friends)
 * via the compact allocation path. If disabled, they are allocated like normal, non-compact types.
 */
#if !defined(ENABLE_COMPACT_ALLOCATION_FOR_PREFERABLY_COMPACT_TYPES)
#define ENABLE_COMPACT_ALLOCATION_FOR_PREFERABLY_COMPACT_TYPES 1
#endif

// See RefTrackerMixin.h
#if ASSERT_ENABLED
#undef ENABLE_REFTRACKER
#define ENABLE_REFTRACKER 1
#endif

#if !defined(ENABLE_REFTRACKER)
#define ENABLE_REFTRACKER 0
#endif

#if !defined(ENABLE_CFPREFS_DIRECT_MODE)
#define ENABLE_CFPREFS_DIRECT_MODE 0
#endif

#if !defined(ENABLE_UNPREFIXED_BACKDROP_FILTER)
#define ENABLE_UNPREFIXED_BACKDROP_FILTER 0
#endif

/* FIXME: This section of the file has not been cleaned up yet and needs major work. */

/* FIXME: JSC_OBJC_API_ENABLED does not match the normal ENABLE naming convention. */
// #if !PLATFORM(COCOA)
// #if !defined(JSC_OBJC_API_ENABLED)
#define JSC_OBJC_API_ENABLED 0
// #endif
// #endif

/* The JIT is enabled by default on all x86-64 & ARM64 platforms. */
#if !defined(ENABLE_JIT) && (CPU(X86_64) || (CPU(ARM64) && CPU(ADDRESS64)))
#define ENABLE_JIT 1
#endif

#if !CPU(ADDRESS64)
#undef ENABLE_JIT
#define ENABLE_JIT 0
#endif

#if CPU(RISCV64)
#undef ENABLE_WEBASSEMBLY
#define ENABLE_WEBASSEMBLY 1
#undef ENABLE_WEBASSEMBLY_OMGJIT
#define ENABLE_WEBASSEMBLY_OMGJIT 0
#undef ENABLE_WEBASSEMBLY_BBQJIT
#define ENABLE_WEBASSEMBLY_BBQJIT 0
#endif

#if !defined(ENABLE_C_LOOP)
#if ENABLE(JIT) || CPU(X86_64) || CPU(ARM64)
#define ENABLE_C_LOOP 0
#else
#define ENABLE_C_LOOP 1
#endif
#endif

#if !defined(ENABLE_JUMP_ISLANDS) && ENABLE(JIT) && CPU(ARM64) && CPU(ADDRESS64)
#define ENABLE_JUMP_ISLANDS 1
#endif

/* FIXME: This should be turned into an #error invariant */
/* The FTL *does not* work on 32-bit platforms. Disable it even if someone asked us to enable it. */
#if !CPU(ADDRESS64)
#undef ENABLE_FTL_JIT
#define ENABLE_FTL_JIT 0
#undef ENABLE_DFG_JIT
#define ENABLE_DFG_JIT 0
#endif

/* The ShadowRealm class, its global and the functions that wrap a callable of another realm. */
#if !defined(ENABLE_SHADOW_REALM)
#define ENABLE_SHADOW_REALM 1
#endif

/* Calls of native functions by a signature: JSFFIFunction, JSFFICallback, and CallFFI in the DFG and the FTL. */
#if !defined(ENABLE_FFI)
#if USE(BUN_JSC_ADDITIONS)
#define ENABLE_FFI 1
#else
#define ENABLE_FFI 0
#endif
#endif

#if !defined(ENABLE_AOT)
#if ENABLE(FTL_JIT) && (CPU(ARM64) || CPU(X86_64)) && (OS(DARWIN) || OS(LINUX) || OS(FREEBSD) || OS(WINDOWS))
#define ENABLE_AOT 1
#else
#define ENABLE_AOT 0
#endif
#endif

/* The JIT disassembler is a debugging-only facility: it is reached solely by
   diagnostic options such as dumpDisassembly, dumpDFGDisassembly,
   dumpFTLDisassembly and logJIT. Its instruction tables are large - the
   x86_64 Zydis tables and the ARM64 Binja tables each add well over 1MB of
   code - so compile it out of release builds. ASSERT_ENABLED is on only in
   debug builds, where the size cost does not matter. With the disassembler
   off, tryToDisassemble() becomes a no-op and disassemble() prints the code
   range instead, which is the configuration WebKit already supports on CPUs
   that lack a disassembler backend. Define BUN_ENABLE_JIT_DISASSEMBLER=1 (via
   a compiler flag) to force it on in an optimized build for JIT debugging. */
#if !defined(BUN_ENABLE_JIT_DISASSEMBLER)
#define BUN_ENABLE_JIT_DISASSEMBLER ASSERT_ENABLED
#endif
#if !BUN_ENABLE_JIT_DISASSEMBLER
#if !defined(ENABLE_ZYDIS)
#define ENABLE_ZYDIS 0
#endif
#if !defined(ENABLE_ARM64_DISASSEMBLER)
#define ENABLE_ARM64_DISASSEMBLER 0
#endif
#if !defined(ENABLE_RISCV64_DISASSEMBLER)
#define ENABLE_RISCV64_DISASSEMBLER 0
#endif
#if !defined(ENABLE_DISASSEMBLER)
#define ENABLE_DISASSEMBLER 0
#endif
#endif

/* JSDollarVM ($vm) is a debugging-only object reached via the restricted
   JSC_useDollarVM option. It is large (~4600 lines that pull in many runtime
   internals) and has no production use, so compile it out of release builds.
   Like the disassembler above this defaults to ASSERT_ENABLED, and can be
   forced on via a compiler flag. The jsc shell compiles it separately (see
   tools/JSDollarVMShell.cpp) so $vm keeps working there regardless. */
#if !defined(BUN_ENABLE_JSDOLLARVM)
#define BUN_ENABLE_JSDOLLARVM ASSERT_ENABLED
#endif

/* If possible, try to enable a disassembler. This is optional. We proceed in two
   steps: first we try to find some disassembler that we can use, and then we
   decide if the high-level disassembler API can be enabled. */
#if !defined(ENABLE_ZYDIS) && ENABLE(JIT) && CPU(X86_64) && !USE(CAPSTONE)
#define ENABLE_ZYDIS 1
#endif

#if !defined(ENABLE_ARM64_DISASSEMBLER) && ENABLE(JIT) && CPU(ARM64) && !USE(CAPSTONE)
#define ENABLE_ARM64_DISASSEMBLER 1
#endif

#if !defined(ENABLE_RISCV64_DISASSEMBLER) && ENABLE(JIT) && CPU(RISCV64) && !USE(CAPSTONE)
#define ENABLE_RISCV64_DISASSEMBLER 1
#endif

#if !defined(ENABLE_DISASSEMBLER) && (ENABLE(ZYDIS) || ENABLE(ARM64_DISASSEMBLER) || ENABLE(RISCV64_DISASSEMBLER) || (ENABLE(JIT) && USE(CAPSTONE)))
#define ENABLE_DISASSEMBLER 1
#endif

#if !defined(ENABLE_DFG_JIT) && ENABLE(JIT)

/* Enable the DFG JIT on X86 and X86_64. */
#if CPU(X86_64) && (OS(DARWIN) || OS(LINUX) || OS(FREEBSD) || OS(HAIKU) || OS(HURD) || OS(WINDOWS))
#define ENABLE_DFG_JIT 1
#endif

#if CPU(ARM64) && (OS(DARWIN) || OS(LINUX) || OS(FREEBSD))
#define ENABLE_DFG_JIT 1
#endif

#endif /* !defined(ENABLE_DFG_JIT) && ENABLE(JIT) */

#if ENABLE(DFG_JIT) && ASSERT_ENABLED
#define ENABLE_DFG_DOES_GC_VALIDATION 1
#else
#define ENABLE_DFG_DOES_GC_VALIDATION 0
#endif

#if ENABLE(JIT) || ENABLE(AOT)
#define ENABLE_CONCURRENT_JS 1
#endif

#if ENABLE(JIT) && (CPU(X86_64) || CPU(ARM64)) && HAVE(FAST_TLS)
#define ENABLE_FAST_TLS_JIT 1
#endif

/* Ensure that upper tiers are disabled if baseline JIT is not available */
#if !ENABLE(JIT) && (ENABLE(DFG_JIT) || ENABLE(FTL_JIT))
#error "DFG and FTL JIT require baseline JIT to be enabled"
#endif

/* Ensure that FTL JIT is disabled if DFG JIT is not available */
#if !ENABLE(DFG_JIT) && ENABLE(FTL_JIT)
#error "FTL JIT requires DFG JIT to be enabled"
#endif

/* This controls whether B3 is built. B3 is needed for FTL JIT and WebAssembly */
#if ENABLE(FTL_JIT) || ENABLE(AOT)
#define ENABLE_B3_JIT 1
#endif

#if CPU(ARM)
#undef ENABLE_WEBASSEMBLY
#define ENABLE_WEBASSEMBLY 0
#undef ENABLE_B3_JIT
#define ENABLE_B3_JIT 0
#undef ENABLE_WEBASSEMBLY_OMGJIT
#define ENABLE_WEBASSEMBLY_OMGJIT 0
#undef ENABLE_WEBASSEMBLY_BBQJIT
#define ENABLE_WEBASSEMBLY_BBQJIT 0
#endif

#if !defined(ENABLE_WEBASSEMBLY) && (ENABLE(B3_JIT) && PLATFORM(COCOA) && CPU(ADDRESS64))
#define ENABLE_WEBASSEMBLY 1
#define ENABLE_WEBASSEMBLY_OMGJIT 1
#define ENABLE_WEBASSEMBLY_BBQJIT 1
#endif

#if !defined(ENABLE_WEBASSEMBLY) && CPU(ADDRESS64) && PLATFORM(COCOA) && !ENABLE(C_LOOP)
#define ENABLE_WEBASSEMBLY 1
#endif

/* WebAssembly Debugger - GDB Remote Protocol debugging for WebAssembly.
 * Restricted to macOS only. Supports JSC shell TCP socket mode and WebKit RWI integration. */
#if !defined(ENABLE_WEBASSEMBLY_DEBUGGER) && PLATFORM(MAC) && ENABLE(WEBASSEMBLY)
#define ENABLE_WEBASSEMBLY_DEBUGGER 1
#endif

/* The SamplingProfiler is the probabilistic and low-overhead profiler used by
 * JSC to measure where time is spent inside a JavaScript program.
 * In configurations other than Windows and Darwin, because layout of mcontext_t depends on standard libraries (like glibc),
 * sampling profiler is enabled if WebKit uses pthreads and glibc. */
#if !defined(ENABLE_SAMPLING_PROFILER) && (!ENABLE(C_LOOP) && (OS(WINDOWS) || HAVE(MACHINE_CONTEXT)))
#define ENABLE_SAMPLING_PROFILER 1
#endif

/* Counts uses of write barriers using sampling counters. Be sure to also
   set ENABLE_SAMPLING_COUNTERS to 1. */
#if !defined(ENABLE_WRITE_BARRIER_PROFILING)
#define ENABLE_WRITE_BARRIER_PROFILING 0
#endif

/* Logs all allocation-related activity that goes through fastMalloc or the
   JSC GC (both cells and butterflies). Also logs marking. Note that this
   isn't a completely accurate view of the heap since it doesn't include all
   butterfly resize operations, doesn't tell you what is going on with weak
   references (other than to tell you when they're marked), and doesn't
   track direct mmap() allocations or things like JIT allocation. */
#if !defined(ENABLE_ALLOCATION_LOGGING)
#define ENABLE_ALLOCATION_LOGGING 0
#endif

/* Enable verification that that register allocations are not made within generated control flow.
   Turned on for debug builds. */
#if !defined(ENABLE_DFG_REGISTER_ALLOCATION_VALIDATION) && ENABLE(DFG_JIT) && !defined(NDEBUG)
#define ENABLE_DFG_REGISTER_ALLOCATION_VALIDATION 1
#endif

/* Determine if we need to enable Computed Goto Opcodes or not: */
#if HAVE(COMPUTED_GOTO) || !ENABLE(C_LOOP)
#define ENABLE_COMPUTED_GOTO_OPCODES 1
#endif

#if (OS(DARWIN) && USE(BUN_JSC_ADDITIONS)) || PLATFORM(COCOA)
#define ENABLE_OFFLINE_ASM_ALT_ENTRY 1
#endif

/* Regular Expression Tracing - Set to 1 to trace RegExp's in jsc.  Results dumped at exit */
#if !defined(ENABLE_REGEXP_TRACING)
#define ENABLE_REGEXP_TRACING 0
#endif

/* Yet Another Regex Runtime - turned on by default for JIT enabled ports. */
#if !defined(ENABLE_YARR_JIT) && (ENABLE(JIT) || ENABLE(AOT))
#define ENABLE_YARR_JIT 1
#endif

/* Setting this flag compares JIT results with interpreter results. */
#if !defined(ENABLE_YARR_JIT) && ENABLE(JIT)
#define ENABLE_YARR_JIT_DEBUG 0
#endif

/* Upstream removed these flags in 318417@main (every remaining JIT platform has them on) and
   dropped the #if's from its YarrJIT. This fork's YarrJIT still carries them, so they stay
   defined here until the fork's Yarr changes have landed upstream. */
#if ENABLE(YARR_JIT) && (CPU(ARM64) || CPU(X86_64))
#define ENABLE_YARR_JIT_ALL_PARENS_EXPRESSIONS 1
#define ENABLE_YARR_JIT_REGEXP_TEST_INLINE 1
#define ENABLE_YARR_JIT_BACKREFERENCES 1
#define ENABLE_YARR_JIT_BACKREFERENCES_FOR_16BIT_EXPRS 1
#define ENABLE_YARR_JIT_UNICODE_EXPRESSIONS 1
#endif

/* Enables an optimiztion to advance two codepoints when we fail to match a non-BMP character */
#if ENABLE(YARR_JIT) && CPU(ARM64)
#define ENABLE_YARR_JIT_UNICODE_CAN_INCREMENT_INDEX_FOR_NON_BMP 1
#endif

/* Something emits machine code through jit/'s helpers: a JIT tier, or the back end of the ahead-of-time compiler. */
#if ENABLE(JIT) || ENABLE(B3_JIT) || ENABLE(YARR_JIT)
#define ENABLE_CODE_GENERATION 1
#endif

/* If either the JIT or the RegExp JIT is enabled, then the Assembler must be
   enabled as well: */
#if ENABLE(JIT) || ENABLE(YARR_JIT) || !ENABLE(C_LOOP)
#if defined(ENABLE_ASSEMBLER) && !ENABLE_ASSEMBLER
#error "Cannot enable the JIT or RegExp JIT without enabling the Assembler"
#else
#undef ENABLE_ASSEMBLER
#define ENABLE_ASSEMBLER 1
#endif
#endif

/* If the Disassembler is enabled, then the Assembler must be enabled as well: */
#if ENABLE(DISASSEMBLER)
#if defined(ENABLE_ASSEMBLER) && !ENABLE_ASSEMBLER
#error "Cannot enable the Disassembler without enabling the Assembler"
#else
#undef ENABLE_ASSEMBLER
#define ENABLE_ASSEMBLER 1
#endif
#endif

#if !defined(ENABLE_EXCEPTION_SCOPE_VERIFICATION) && (ASSERT_ENABLED || ASAN_ENABLED)
#define ENABLE_EXCEPTION_SCOPE_VERIFICATION 1
#endif

#if ENABLE(DFG_JIT) && HAVE(MACHINE_CONTEXT) && (CPU(X86_64) || CPU(ARM64) || CPU(RISCV64))
#define ENABLE_SIGNAL_BASED_VM_TRAPS 1
#endif

#if !defined(ENABLE_MPROTECT_RX_TO_RWX)
#define ENABLE_MPROTECT_RX_TO_RWX 0
#endif

/* CSS Selector JIT Compiler */
#if !defined(ENABLE_CSS_SELECTOR_JIT) && ((CPU(X86_64) || CPU(ARM64)) && ENABLE(JIT))
#define ENABLE_CSS_SELECTOR_JIT 1
#endif

#if ENABLE(JIT)
#if CPU(ARM64)
#define ENABLE_BRANCH_COMPACTION 1
#endif
#endif

#if !defined(ENABLE_THREADING_LIBDISPATCH) && HAVE(DISPATCH_H)
#define ENABLE_THREADING_LIBDISPATCH 1
#elif !defined(ENABLE_THREADING_OPENMP) && defined(_OPENMP)
#define ENABLE_THREADING_OPENMP 1
#elif !defined(THREADING_GENERIC)
#define ENABLE_THREADING_GENERIC 1
#endif

#if !defined(ENABLE_GC_VALIDATION) && !defined(NDEBUG)
#define ENABLE_GC_VALIDATION 1
#endif

#if OS(DARWIN) && ENABLE(JIT) && USE(APPLE_INTERNAL_SDK) && CPU(ARM64E) && HAVE(JIT_CAGE)
#if    HAVE(JIT_CAGE_RELAXATION) && !(PLATFORM(MAC) || PLATFORM(MACCATALYST))
#define ENABLE_JIT_CAGE 1
#define ENABLE_JIT_CAGE_RELAXATION 1
#elif  HAVE(JIT_CAGE_RELAXATION) &&  (PLATFORM(MAC) || PLATFORM(MACCATALYST))
#define ENABLE_JIT_CAGE 1
#define ENABLE_JIT_CAGE_RELAXATION 1
#elif !HAVE(JIT_CAGE_RELAXATION) && !(PLATFORM(MAC) || PLATFORM(MACCATALYST))
#define ENABLE_JIT_CAGE 1
#define ENABLE_JIT_CAGE_RELAXATION 0
#elif !HAVE(JIT_CAGE_RELAXATION) &&  (PLATFORM(MAC) || PLATFORM(MACCATALYST))
#define ENABLE_JIT_CAGE 0
#define ENABLE_JIT_CAGE_RELAXATION 0
#else
#error "Should not be reached"
#endif
#endif // OS(DARWIN) && ENABLE(JIT) && USE(APPLE_INTERNAL_SDK) && CPU(ARM64E) && HAVE(JIT_CAGE)

#if !ENABLE(JIT_CAGE_RELAXATION) && (ENABLE(JIT_CAGE) \
    || (ENABLE(JIT) && OS(DARWIN) && CPU(ADDRESS64) && ASSERT_ENABLED))
#define ENABLE_JIT_OPERATION_VALIDATION 1
#endif

#if USE(APPLE_INTERNAL_SDK) && ENABLE(DISASSEMBLER) && CPU(ARM64E) && HAVE(DLADDR)
#define ENABLE_JIT_OPERATION_DISASSEMBLY 1
#endif

#if CPU(ARM64E) && ENABLE(JIT)
#define ENABLE_JIT_SIGN_ASSEMBLER_BUFFER 1
#endif

/* LLInt and the code that the JITs generate sign the return address at the places where they do for CPU(ARM64E), and with the same key,
   but nothing else of that ABI: no other pointer is signed. Every instruction is a hint, which a processor without pointer
   authentication ignores. C++ is signed by the compiler (-mbranch-protection=pac-ret), with the other key. What ENABLE(AOT) compiles
   saves the same word in its frame records as the JITs do (aot/README.md, "Signed return addresses"). */
#if !defined(ENABLE_RETURN_ADDRESS_SIGNING) && defined(BUN_HARDENED) && CPU(ARM64) && !CPU(ARM64E) && OS(LINUX)
#define ENABLE_RETURN_ADDRESS_SIGNING 1
#endif

#if !defined(ENABLE_RETURN_ADDRESS_SIGNING)
#define ENABLE_RETURN_ADDRESS_SIGNING 0
#endif

#if ENABLE(RETURN_ADDRESS_SIGNING) && (!CPU(ARM64) || CPU(ARM64E) || !OS(LINUX))
#error "ENABLE(RETURN_ADDRESS_SIGNING) is for ARM64 Linux"
#endif

/* In LLInt and in what ENABLE(AOT) compiles the targets of indirect branches start with BTI, and the code of an image is mapped with PROT_BTI
   (aot/README.md, "Branch target identification"). C++ gets BTI from the compiler (-mbranch-protection=bti). What the JITs generate has none.
   BTI is a hint, which a processor without FEAT_BTI ignores. */
#if !defined(ENABLE_BRANCH_TARGET_IDENTIFICATION)
#define ENABLE_BRANCH_TARGET_IDENTIFICATION 0
#endif

#if ENABLE(BRANCH_TARGET_IDENTIFICATION) && !ENABLE(RETURN_ADDRESS_SIGNING)
#error "ENABLE(BRANCH_TARGET_IDENTIFICATION) needs ENABLE(RETURN_ADDRESS_SIGNING): BTI does not check returns"
#endif

#if !defined(ENABLE_JIT_SCAN_ASSEMBLER_BUFFER_FOR_ZEROES) && CPU(X86_64) && PLATFORM(MAC)
#define ENABLE_JIT_SCAN_ASSEMBLER_BUFFER_FOR_ZEROES 1
#endif

#if !defined(ENABLE_BINDING_INTEGRITY) && !OS(WINDOWS)
#define ENABLE_BINDING_INTEGRITY 1
#endif

#if !defined(ENABLE_TREE_DEBUGGING) && !defined(NDEBUG)
#define ENABLE_TREE_DEBUGGING 1
#endif

/* This feature works by embedding the OpcodeID in the 32 bit just before the generated LLint code
   that executes each opcode. It cannot be supported by the CLoop since there's no way to embed the
   OpcodeID word in the CLoop's switch statement cases. It is also currently not implemented for MSVC.
*/
#if !defined(ENABLE_LLINT_EMBEDDED_OPCODE_ID) && !ENABLE(C_LOOP) && (CPU(X86) || CPU(X86_64) || CPU(ARM64) || CPU(RISCV64))
#define ENABLE_LLINT_EMBEDDED_OPCODE_ID 1
#endif

#if !defined(ENABLE_LIB_JSC_TOOLS)
#if (OS(MACOS) || USE(APPLE_INTERNAL_SDK)) && !PLATFORM(MACCATALYST) && !PLATFORM(IOS_FAMILY_SIMULATOR)
#define ENABLE_LIB_JSC_TOOLS 1
#endif
#endif

/* Asserts, invariants for macro definitions */

#if ENABLE(COCOA_WEBM_PLAYER) && !ENABLE(MEDIA_SOURCE)
#error "ENABLE(COCOA_WEBM_PLAYER) requires ENABLE(MEDIA_SOURCE)"
#endif

#if ENABLE(DECLARATIVE_WEB_PUSH) && !ENABLE(NOTIFICATION_EVENT)
#error "ENABLE(DECLARATIVE_WEB_PUSH) requires ENABLE(NOTIFICATION_EVENT)"
#endif

#if ENABLE(INSPECTOR_ALTERNATE_DISPATCHERS) && !ENABLE(REMOTE_INSPECTOR)
#error "ENABLE(INSPECTOR_ALTERNATE_DISPATCHERS) requires ENABLE(REMOTE_INSPECTOR)"
#endif

#if ENABLE(GPU_PROCESS_SPATIAL_PORTAL) && (!ENABLE(SPATIAL_PORTAL) || !ENABLE(GPU_PROCESS_MODEL))
#error "ENABLE(GPU_PROCESS_SPATIAL_PORTAL) requires ENABLE(SPATIAL_PORTAL) and ENABLE(GPU_PROCESS_MODEL)"
#endif

#if ENABLE(IOS_TOUCH_EVENTS) && !ENABLE(TOUCH_EVENTS)
#error "ENABLE(IOS_TOUCH_EVENTS) requires ENABLE(TOUCH_EVENTS)"
#endif

#if ENABLE(OFFSCREEN_CANVAS_IN_WORKERS) && !ENABLE(OFFSCREEN_CANVAS)
#error "ENABLE(OFFSCREEN_CANVAS_IN_WORKERS) requires ENABLE(OFFSCREEN_CANVAS)"
#endif

#if ENABLE(MEDIA_RECORDER) && !ENABLE(MEDIA_STREAM)
#error "ENABLE(MEDIA_RECORDER) requires ENABLE(MEDIA_STREAM)"
#endif

#if ENABLE(NOTIFICATION_EVENT) && !ENABLE(NOTIFICATIONS)
#error "ENABLE(NOTIFICATION_EVENT) requires ENABLE(NOTIFICATIONS)"
#endif

#if ENABLE(PREDEFINED_COLOR_SPACE_DISPLAY_P3) && !ENABLE(DESTINATION_COLOR_SPACE_DISPLAY_P3)
#error "ENABLE(PREDEFINED_COLOR_SPACE_DISPLAY_P3) requires ENABLE(DESTINATION_COLOR_SPACE_DISPLAY_P3)"
#endif

#if ENABLE(PREDEFINED_COLOR_SPACE_REC2100) && !USE(CG)
#error "ENABLE(PREDEFINED_COLOR_SPACE_REC2100) requires USE(CG)"
#endif

#if ENABLE(PHONE_NUMBER_POSSESSION) && !ENABLE(WEB_AUTHN)
#error "ENABLE(PHONE_NUMBER_POSSESSION) requires ENABLE(WEB_AUTHN)"
#endif

#if ENABLE(WEBXR_AR) && !ENABLE(WEBXR)
#error "ENABLE(WEBXR_AR) requires ENABLE(WEBXR)"
#endif

#if ENABLE(WEBXR_HANDS) && !ENABLE(WEBXR)
#error "ENABLE(WEBXR_HANDS) requires ENABLE(WEBXR)"
#endif

#if ENABLE(WEBXR_ANCHORS) && !ENABLE(WEBXR)
#error "ENABLE(WEBXR_ANCHORS) requires ENABLE(WEBXR)"
#endif

#if ENABLE(WEBXR_HIT_TEST) && !ENABLE(WEBXR)
#error "ENABLE(WEBXR_HIT_TEST) requires ENABLE(WEBXR)"
#endif

#if ENABLE(WEBXR_LAYERS) && !ENABLE(WEBXR)
#error "ENABLE(WEBXR_LAYERS) requires ENABLE(WEBXR)"
#endif

#if ENABLE(WEBXR_PLANE_DETECTION) && !ENABLE(WEBXR)
#error "ENABLE(WEBXR_PLANE_DETECTION) requires ENABLE(WEBXR)"
#endif

#if !defined(ENABLE_WEBPROCESS_CACHE)
#define ENABLE_WEBPROCESS_CACHE 0
#endif

#if !defined(ENABLE_FEATURE_DEFAULT_VALIDATION) && PLATFORM(MAC)
// FIXME: Check feature flag default values on other platforms once it's
// possible to make feature status conditional.
#define ENABLE_FEATURE_DEFAULT_VALIDATION 1
#endif

#if !defined(ENABLE_EXTENSION_CAPABILITIES) \
    && USE(EXTENSIONKIT)
#define ENABLE_EXTENSION_CAPABILITIES 1
#endif

// BrowserEngineKit's media capabilities (BEMediaEnvironment) are not available on macOS.
#if !defined(ENABLE_EXTENSION_MEDIA_CAPABILITIES) \
    && ENABLE(EXTENSION_CAPABILITIES) && PLATFORM(IOS)
#define ENABLE_EXTENSION_MEDIA_CAPABILITIES 1
#endif

#if !defined(ENABLE_LINEAR_MEDIA_PLAYER) \
    && USE(LINEARMEDIAKIT)
#define ENABLE_LINEAR_MEDIA_PLAYER 1
#endif

#if !defined(ENABLE_VIDEO_TARGET) \
    && (ENABLE(LINEAR_MEDIA_PLAYER) || HAVE(SWIFT_MEDIA_FRAMEWORK))
#define ENABLE_VIDEO_TARGET 1
#endif

#if !defined(ENABLE_WRITING_SUGGESTIONS) \
    && (PLATFORM(COCOA) && HAVE(INLINE_PREDICTIONS) && !PLATFORM(MACCATALYST))
#define ENABLE_WRITING_SUGGESTIONS 1
#endif

#if !defined(ENABLE_ALL_LEGACY_REGISTERED_SPECIAL_URL_SCHEMES) && !PLATFORM(COCOA)
#define ENABLE_ALL_LEGACY_REGISTERED_SPECIAL_URL_SCHEMES 1
#endif

#if !defined(ENABLE_ALLOW_MULTIPLE_COMMIT_LAYER_TREE_PENDING)
#define ENABLE_ALLOW_MULTIPLE_COMMIT_LAYER_TREE_PENDING 0
#endif

#if !defined(ENABLE_TLS_1_2_DEFAULT_MINIMUM) \
    && ((PLATFORM(MAC) && __MAC_OS_X_VERSION_MIN_REQUIRED >= 260000) \
    || PLATFORM(IOS) || PLATFORM(MACCATALYST) || PLATFORM(VISION) \
    || PLATFORM(WATCHOS) || PLATFORM(APPLETV))
#define ENABLE_TLS_1_2_DEFAULT_MINIMUM 1
#endif

#if PLATFORM(MAC) && __MAC_OS_X_VERSION_MIN_REQUIRED >= 270000
#define ENABLE_SCROLL_POCKET_IN_FULLSCREEN 1
#endif

#if !defined(ENABLE_BACK_FORWARD_LIST_SWIFT) \
    && ((PLATFORM(MAC) && __MAC_OS_X_VERSION_MAX_ALLOWED >= 260500) \
    || ((PLATFORM(IOS) || PLATFORM(MACCATALYST)) && __IPHONE_OS_VERSION_MAX_ALLOWED >= 260500) \
    || (PLATFORM(VISION) && __VISION_OS_VERSION_MAX_ALLOWED >= 270000) \
    || (PLATFORM(WATCHOS) && __WATCH_OS_VERSION_MAX_ALLOWED >= 270000) \
    || (PLATFORM(APPLETV) && __TV_OS_VERSION_MAX_ALLOWED >= 270000))
#define ENABLE_BACK_FORWARD_LIST_SWIFT 1
#endif

#if !defined(ENABLE_IPC_TESTING_SWIFT) && ENABLE(BACK_FORWARD_LIST_SWIFT)
#define ENABLE_IPC_TESTING_SWIFT 1
#endif

// Non-Cocoa ports set this from CMake, based on the Swift compiler version.
#if !defined(ENABLE_SWIFT_BASE_CLASS_ANNOTATIONS) \
    && ((PLATFORM(MAC) && __MAC_OS_X_VERSION_MAX_ALLOWED >= 270000) \
    || ((PLATFORM(IOS) || PLATFORM(MACCATALYST)) && __IPHONE_OS_VERSION_MAX_ALLOWED >= 270000) \
    || (PLATFORM(VISION) && __VISION_OS_VERSION_MAX_ALLOWED >= 270000) \
    || (PLATFORM(WATCHOS) && __WATCH_OS_VERSION_MAX_ALLOWED >= 270000) \
    || (PLATFORM(APPLETV) && __TV_OS_VERSION_MAX_ALLOWED >= 270000))
#define ENABLE_SWIFT_BASE_CLASS_ANNOTATIONS 1
#endif

#if !defined(ENABLE_DOCUMENT_PIP) \
    && PLATFORM(MAC)
#define ENABLE_DOCUMENT_PIP 1
#endif

/* A plain 0 or 1, so that generate-platform-args can pass it on to Swift. */
#ifndef RELEASE_LOG_DISABLED
#if ENABLE(RELEASE_LOG) || USE(OS_LOG) || ENABLE(JOURNALD_LOG) || OS(ANDROID)
#define RELEASE_LOG_DISABLED 0
#else
#define RELEASE_LOG_DISABLED 1
#endif
#endif
