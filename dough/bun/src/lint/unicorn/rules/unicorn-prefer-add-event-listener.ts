"use on demand";
"use among threads";
import { orderOfTextAndBytes, stripPrefix } from "../../../../rust/buf.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { searchBy } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefer `.addEventListener()` and `.removeEventListener()` over `on`-functions. */
export class PreferAddEventListener implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-add-event-listener", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]);
  }

  static new(given: Lasting<Json[]>): PreferAddEventListener {
    return new PreferAddEventListener();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferAddEventListener>>): void {
    const left = e.left();
    const name = left !== null ? left.memberName() : null;
    if (name === null) return;
    const event = stripPrefix(name.bytes(), "on");
    if (event === null) return;
    let event2 = event;
    for (;;) {
      const rest = stripPrefix(event2, "on");
      if (rest === null) break;
      event2 = rest;
    }
    const isEvent = !(searchBy(DOM_EVENT_TYPE_NAMES, it => orderOfTextAndBytes(it, event2)) instanceof ThrownUsize);
    // A default value in a pattern isn't an assignment.
    if (isEvent && !e.isAssignmentTarget()) cx.report(name, PREFER_ADD_EVENT_LISTENER).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_ADD_EVENT_LISTENER: Message = Message.new("", "Prefer `addEventListener()` over their `on`-function counterparts.");

/** Sorted. */
const DOM_EVENT_TYPE_NAMES: Lasting<string[]> = [
  "AnimationEnd",
  "AnimationIteration",
  "AnimationStart",
  "DOMAttrModified",
  "DOMCharacterDataModified",
  "DOMContentLoaded",
  "DOMNodeInserted",
  "DOMNodeInsertedIntoDocument",
  "DOMNodeRemoved",
  "DOMNodeRemovedFromDocument",
  "DOMSubtreeModified",
  "MSGestureChange",
  "MSGestureEnd",
  "MSGestureHold",
  "MSGestureStart",
  "MSGestureTap",
  "MSGotPointerCapture",
  "MSInertiaStart",
  "MSLostPointerCapture",
  "MSPointerCancel",
  "MSPointerDown",
  "MSPointerEnter",
  "MSPointerHover",
  "MSPointerLeave",
  "MSPointerMove",
  "MSPointerOut",
  "MSPointerOver",
  "MSPointerUp",
  "abort",
  "activate",
  "afterblur",
  "afterprint",
  "animationcancel",
  "animationend",
  "animationiteration",
  "animationstart",
  "appinstalled",
  "auxclick",
  "beforeblur",
  "beforecopy",
  "beforecut",
  "beforeinput",
  "beforeinstallprompt",
  "beforematch",
  "beforepaste",
  "beforeprint",
  "beforetoggle",
  "beforeunload",
  "blur",
  "cancel",
  "canplay",
  "canplaythrough",
  "change",
  "click",
  "close",
  "compositionend",
  "compositionstart",
  "compositionupdate",
  "connect",
  "consolemessage",
  "contextlost",
  "contextmenu",
  "contextrestored",
  "controllerchange",
  "copy",
  "cuechange",
  "cut",
  "dblclick",
  "deactivate",
  "devicechange",
  "devicemotion",
  "deviceorientation",
  "drag",
  "dragend",
  "dragenter",
  "dragexit",
  "dragleave",
  "dragover",
  "dragstart",
  "drop",
  "durationchange",
  "emptied",
  "encrypted",
  "ended",
  "error",
  "exit",
  "fetch",
  "focus",
  "focusin",
  "focusout",
  "foreignfetch",
  "formdata",
  "fullscreenchange",
  "gotpointercapture",
  "hashchange",
  "help",
  "input",
  "install",
  "invalid",
  "keydown",
  "keypress",
  "keyup",
  "load",
  "loadabort",
  "loadcommit",
  "loadeddata",
  "loadedmetadata",
  "loadredirect",
  "loadstart",
  "loadstop",
  "losecapture",
  "lostpointercapture",
  "message",
  "messageerror",
  "mousecancel",
  "mousedown",
  "mouseenter",
  "mouseleave",
  "mousemove",
  "mouseout",
  "mouseover",
  "mouseup",
  "oanimationend",
  "oanimationiteration",
  "oanimationstart",
  "offline",
  "online",
  "open",
  "orientationchange",
  "otransitionend",
  "pagehide",
  "pageshow",
  "paste",
  "pause",
  "play",
  "playing",
  "pointercancel",
  "pointerdown",
  "pointerenter",
  "pointerleave",
  "pointermove",
  "pointerout",
  "pointerover",
  "pointerrawupdate",
  "pointerup",
  "popstate",
  "progress",
  "propertychange",
  "ratechange",
  "readystatechange",
  "reset",
  "resize",
  "responsive",
  "rightclick",
  "scroll",
  "scrollend",
  "search",
  "securitypolicyviolation",
  "seeked",
  "seeking",
  "select",
  "selectionchange",
  "selectstart",
  "show",
  "sizechanged",
  "slotchange",
  "sourceclosed",
  "sourceended",
  "sourceopen",
  "stalled",
  "statechange",
  "storage",
  "submit",
  "suspend",
  "text",
  "textInput",
  "textinput",
  "timeupdate",
  "toggle",
  "touchcancel",
  "touchend",
  "touchmove",
  "touchstart",
  "transitioncancel",
  "transitionend",
  "transitionrun",
  "transitionstart",
  "unload",
  "unresponsive",
  "update",
  "updateend",
  "updatefound",
  "updatestart",
  "visibilitychange",
  "volumechange",
  "waiting",
  "webkitTransitionEnd",
  "wheel",
];
