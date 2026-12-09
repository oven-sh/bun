// From lexer_tables.rs and defines_table.string-map.ts
export const KEYWORDS =
  "break case catch class const continue debugger default delete do else enum export extends false finally for function if import " +
  "in instanceof new null return super switch this throw true try typeof var void while with";

export const JSX_ENTITIES =
  "Aacute=193 aacute=225 Acirc=194 acirc=226 acute=180 AElig=198 aelig=230 Agrave=192 agrave=224 alefsym=8501 Alpha=913 alpha=945 " +
  "amp=38 and=8743 ang=8736 apos=39 Aring=197 aring=229 asymp=8776 Atilde=195 atilde=227 Auml=196 auml=228 bdquo=8222 Beta=914 " +
  "beta=946 brvbar=166 bull=8226 cap=8745 Ccedil=199 ccedil=231 cedil=184 cent=162 Chi=935 chi=967 circ=710 clubs=9827 cong=8773 " +
  "copy=169 crarr=8629 cup=8746 curren=164 dagger=8224 Dagger=8225 darr=8595 dArr=8659 deg=176 Delta=916 delta=948 diams=9830 " +
  "divide=247 Eacute=201 eacute=233 Ecirc=202 ecirc=234 Egrave=200 egrave=232 empty=8709 emsp=8195 ensp=8194 Epsilon=917 " +
  "epsilon=949 equiv=8801 Eta=919 eta=951 ETH=208 eth=240 Euml=203 euml=235 euro=8364 exist=8707 fnof=402 forall=8704 frac12=189 " +
  "frac14=188 frac34=190 frasl=8260 Gamma=915 gamma=947 ge=8805 gt=62 harr=8596 hArr=8660 hearts=9829 hellip=8230 Iacute=205 " +
  "iacute=237 Icirc=206 icirc=238 iexcl=161 Igrave=204 igrave=236 image=8465 infin=8734 int=8747 Iota=921 iota=953 iquest=191 " +
  "isin=8712 Iuml=207 iuml=239 Kappa=922 kappa=954 Lambda=923 lambda=955 lang=9001 laquo=171 larr=8592 lArr=8656 lceil=8968 " +
  "ldquo=8220 le=8804 lfloor=8970 lowast=8727 loz=9674 lrm=8206 lsaquo=8249 lsquo=8216 lt=60 macr=175 mdash=8212 micro=181 " +
  "middot=183 minus=8722 Mu=924 mu=956 nabla=8711 nbsp=160 ndash=8211 ne=8800 ni=8715 not=172 notin=8713 nsub=8836 Ntilde=209 " +
  "ntilde=241 Nu=925 nu=957 Oacute=211 oacute=243 Ocirc=212 ocirc=244 OElig=338 oelig=339 Ograve=210 ograve=242 oline=8254 " +
  "Omega=937 omega=969 Omicron=927 omicron=959 oplus=8853 or=8744 ordf=170 ordm=186 Oslash=216 oslash=248 Otilde=213 otilde=245 " +
  "otimes=8855 Ouml=214 ouml=246 para=182 part=8706 permil=8240 perp=8869 Phi=934 phi=966 Pi=928 pi=960 piv=982 plusmn=177 " +
  "pound=163 prime=8242 Prime=8243 prod=8719 prop=8733 Psi=936 psi=968 quot=34 radic=8730 rang=9002 raquo=187 rarr=8594 rArr=8658 " +
  "rceil=8969 rdquo=8221 real=8476 reg=174 rfloor=8971 Rho=929 rho=961 rlm=8207 rsaquo=8250 rsquo=8217 sbquo=8218 Scaron=352 " +
  "scaron=353 sdot=8901 sect=167 shy=173 Sigma=931 sigma=963 sigmaf=962 sim=8764 spades=9824 sub=8834 sube=8838 sum=8721 sup=8835 " +
  "sup1=185 sup2=178 sup3=179 supe=8839 szlig=223 Tau=932 tau=964 there4=8756 Theta=920 theta=952 thetasym=977 thinsp=8201 " +
  "THORN=222 thorn=254 tilde=732 times=215 trade=8482 Uacute=218 uacute=250 uarr=8593 uArr=8657 Ucirc=219 ucirc=251 Ugrave=217 " +
  "ugrave=249 uml=168 upsih=978 Upsilon=933 upsilon=965 Uuml=220 uuml=252 weierp=8472 Xi=926 xi=958 Yacute=221 yacute=253 yen=165 " +
  "yuml=255 Yuml=376 Zeta=918 zeta=950 zwj=8205 zwnj=8204";

export const PURE_GLOBALS =
  "Array Boolean Function Math Number Object RegExp String AbortController AbortSignal AggregateError ArrayBuffer BigInt DataView " +
  "Date Error EvalError Event EventTarget Float16Array Float32Array Float64Array Int16Array Int32Array Int8Array Intl JSON Map " +
  "MessageChannel MessageEvent MessagePort Promise Proxy RangeError ReferenceError Reflect Set Symbol SyntaxError TextDecoder " +
  "TextEncoder TypeError URIError URL URLSearchParams Uint16Array Uint32Array Uint8Array Uint8ClampedArray WeakMap WeakSet " +
  "WebAssembly clearInterval clearTimeout console decodeURI decodeURIComponent encodeURI encodeURIComponent escape globalThis " +
  "isFinite isNaN parseFloat parseInt queueMicrotask setInterval setTimeout unescape CSSAnimation CSSFontFaceRule CSSImportRule " +
  "CSSKeyframeRule CSSKeyframesRule CSSMediaRule CSSNamespaceRule CSSPageRule CSSRule CSSRuleList CSSStyleDeclaration CSSStyleRule " +
  "CSSStyleSheet CSSSupportsRule CSSTransition SVGAElement SVGAngle SVGAnimateElement SVGAnimateMotionElement " +
  "SVGAnimateTransformElement SVGAnimatedAngle SVGAnimatedBoolean SVGAnimatedEnumeration SVGAnimatedInteger SVGAnimatedLength " +
  "SVGAnimatedLengthList SVGAnimatedNumber SVGAnimatedNumberList SVGAnimatedPreserveAspectRatio SVGAnimatedRect SVGAnimatedString " +
  "SVGAnimatedTransformList SVGAnimationElement SVGCircleElement SVGClipPathElement SVGComponentTransferFunctionElement " +
  "SVGDefsElement SVGDescElement SVGElement SVGEllipseElement SVGFEBlendElement SVGFEColorMatrixElement " +
  "SVGFEComponentTransferElement SVGFECompositeElement SVGFEConvolveMatrixElement SVGFEDiffuseLightingElement " +
  "SVGFEDisplacementMapElement SVGFEDistantLightElement SVGFEDropShadowElement SVGFEFloodElement SVGFEFuncAElement " +
  "SVGFEFuncBElement SVGFEFuncGElement SVGFEFuncRElement SVGFEGaussianBlurElement SVGFEImageElement SVGFEMergeElement " +
  "SVGFEMergeNodeElement SVGFEMorphologyElement SVGFEOffsetElement SVGFEPointLightElement SVGFESpecularLightingElement " +
  "SVGFESpotLightElement SVGFETileElement SVGFETurbulenceElement SVGFilterElement SVGForeignObjectElement SVGGElement " +
  "SVGGeometryElement SVGGradientElement SVGGraphicsElement SVGImageElement SVGLength SVGLengthList SVGLineElement " +
  "SVGLinearGradientElement SVGMPathElement SVGMarkerElement SVGMaskElement SVGMatrix SVGMetadataElement SVGNumber SVGNumberList " +
  "SVGPathElement SVGPatternElement SVGPoint SVGPointList SVGPolygonElement SVGPolylineElement SVGPreserveAspectRatio " +
  "SVGRadialGradientElement SVGRect SVGRectElement SVGSVGElement SVGScriptElement SVGSetElement SVGStopElement SVGStringList " +
  "SVGStyleElement SVGSwitchElement SVGSymbolElement SVGTSpanElement SVGTextContentElement SVGTextElement SVGTextPathElement " +
  "SVGTextPositioningElement SVGTitleElement SVGTransform SVGTransformList SVGUnitTypes SVGUseElement SVGViewElement AnalyserNode " +
  "Animation AnimationEffect AnimationEvent AnimationPlaybackEvent AnimationTimeline Attr Audio AudioBuffer AudioBufferSourceNode " +
  "AudioDestinationNode AudioListener AudioNode AudioParam AudioProcessingEvent AudioScheduledSourceNode BarProp BeforeUnloadEvent " +
  "BiquadFilterNode Blob BlobEvent ByteLengthQueuingStrategy CDATASection CSS CanvasGradient CanvasPattern CanvasRenderingContext2D " +
  "ChannelMergerNode ChannelSplitterNode CharacterData ClipboardEvent CloseEvent Comment CompositionEvent ConvolverNode " +
  "CountQueuingStrategy Crypto CustomElementRegistry CustomEvent DOMException DOMImplementation DOMMatrix DOMMatrixReadOnly " +
  "DOMParser DOMPoint DOMPointReadOnly DOMQuad DOMRect DOMRectList DOMRectReadOnly DOMStringList DOMStringMap DOMTokenList " +
  "DataTransfer DataTransferItem DataTransferItemList DelayNode Document DocumentFragment DocumentTimeline DocumentType DragEvent " +
  "DynamicsCompressorNode Element ErrorEvent EventSource File FileList FileReader FocusEvent FontFace FormData GainNode Gamepad " +
  "GamepadButton GamepadEvent Geolocation GeolocationPositionError HTMLAllCollection HTMLAnchorElement HTMLAreaElement " +
  "HTMLAudioElement HTMLBRElement HTMLBaseElement HTMLBodyElement HTMLButtonElement HTMLCanvasElement HTMLCollection " +
  "HTMLDListElement HTMLDataElement HTMLDataListElement HTMLDetailsElement HTMLDirectoryElement HTMLDivElement HTMLDocument " +
  "HTMLElement HTMLEmbedElement HTMLFieldSetElement HTMLFontElement HTMLFormControlsCollection HTMLFormElement HTMLFrameElement " +
  "HTMLFrameSetElement HTMLHRElement HTMLHeadElement HTMLHeadingElement HTMLHtmlElement HTMLIFrameElement HTMLImageElement " +
  "HTMLInputElement HTMLLIElement HTMLLabelElement HTMLLegendElement HTMLLinkElement HTMLMapElement HTMLMarqueeElement " +
  "HTMLMediaElement HTMLMenuElement HTMLMetaElement HTMLMeterElement HTMLModElement HTMLOListElement HTMLObjectElement " +
  "HTMLOptGroupElement HTMLOptionElement HTMLOptionsCollection HTMLOutputElement HTMLParagraphElement HTMLParamElement " +
  "HTMLPictureElement HTMLPreElement HTMLProgressElement HTMLQuoteElement HTMLScriptElement HTMLSelectElement HTMLSlotElement " +
  "HTMLSourceElement HTMLSpanElement HTMLStyleElement HTMLTableCaptionElement HTMLTableCellElement HTMLTableColElement " +
  "HTMLTableElement HTMLTableRowElement HTMLTableSectionElement HTMLTemplateElement HTMLTextAreaElement HTMLTimeElement " +
  "HTMLTitleElement HTMLTrackElement HTMLUListElement HTMLUnknownElement HTMLVideoElement HashChangeEvent Headers History IDBCursor " +
  "IDBCursorWithValue IDBDatabase IDBFactory IDBIndex IDBKeyRange IDBObjectStore IDBOpenDBRequest IDBRequest IDBTransaction " +
  "IDBVersionChangeEvent Image ImageData InputEvent IntersectionObserver IntersectionObserverEntry KeyboardEvent KeyframeEffect " +
  "Location MediaCapabilities MediaElementAudioSourceNode MediaEncryptedEvent MediaError MediaList MediaQueryList " +
  "MediaQueryListEvent MediaRecorder MediaSource MediaStream MediaStreamAudioDestinationNode MediaStreamAudioSourceNode " +
  "MediaStreamTrack MediaStreamTrackEvent MimeType MimeTypeArray MouseEvent MutationEvent MutationObserver MutationRecord " +
  "NamedNodeMap Navigator Node NodeFilter NodeIterator NodeList Notification OfflineAudioCompletionEvent Option OscillatorNode " +
  "PageTransitionEvent Path2D Performance PerformanceEntry PerformanceMark PerformanceMeasure PerformanceNavigation " +
  "PerformanceObserver PerformanceObserverEntryList PerformanceResourceTiming PerformanceTiming PeriodicWave Plugin PluginArray " +
  "PointerEvent PopStateEvent ProcessingInstruction ProgressEvent PromiseRejectionEvent RTCCertificate RTCDTMFSender " +
  "RTCDTMFToneChangeEvent RTCDataChannel RTCDataChannelEvent RTCIceCandidate RTCPeerConnection RTCPeerConnectionIceEvent " +
  "RTCRtpReceiver RTCRtpSender RTCRtpTransceiver RTCSessionDescription RTCStatsReport RTCTrackEvent RadioNodeList Range " +
  "ReadableStream Request ResizeObserver ResizeObserverEntry Response Screen ScriptProcessorNode SecurityPolicyViolationEvent " +
  "Selection ShadowRoot SourceBuffer SourceBufferList SpeechSynthesisEvent SpeechSynthesisUtterance StaticRange Storage " +
  "StorageEvent StyleSheet StyleSheetList Text TextMetrics TextTrack TextTrackCue TextTrackCueList TextTrackList TimeRanges " +
  "TrackEvent TransitionEvent TreeWalker UIEvent VTTCue ValidityState VisualViewport WaveShaperNode WebGLActiveInfo WebGLBuffer " +
  "WebGLContextEvent WebGLFramebuffer WebGLProgram WebGLQuery WebGLRenderbuffer WebGLRenderingContext WebGLSampler WebGLShader " +
  "WebGLShaderPrecisionFormat WebGLSync WebGLTexture WebGLUniformLocation WebKitCSSMatrix WebSocket WheelEvent Window Worker " +
  "XMLDocument XMLHttpRequest XMLHttpRequestEventTarget XMLHttpRequestUpload XMLSerializer XPathEvaluator XPathExpression " +
  "XPathResult XSLTProcessor alert atob blur btoa cancelAnimationFrame captureEvents close closed confirm customElements " +
  "devicePixelRatio document event fetch find focus frameElement frames getComputedStyle getSelection history indexedDB " +
  "isSecureContext length location locationbar matchMedia menubar moveBy moveTo name navigator onabort onafterprint onanimationend " +
  "onanimationiteration onanimationstart onbeforeprint onbeforeunload onblur oncanplay oncanplaythrough onchange onclick " +
  "oncontextmenu oncuechange ondblclick ondrag ondragend ondragenter ondragleave ondragover ondragstart ondrop ondurationchange " +
  "onemptied onended onerror onfocus ongotpointercapture onhashchange oninput oninvalid onkeydown onkeypress onkeyup " +
  "onlanguagechange onload onloadeddata onloadedmetadata onloadstart onlostpointercapture onmessage onmousedown onmouseenter " +
  "onmouseleave onmousemove onmouseout onmouseover onmouseup onoffline ononline onpagehide onpageshow onpause onplay onplaying " +
  "onpointercancel onpointerdown onpointerenter onpointerleave onpointermove onpointerout onpointerover onpointerup onpopstate " +
  "onprogress onratechange onrejectionhandled onreset onresize onscroll onseeked onseeking onselect onstalled onstorage onsubmit " +
  "onsuspend ontimeupdate ontoggle ontransitioncancel ontransitionend ontransitionrun ontransitionstart onunhandledrejection " +
  "onunload onvolumechange onwaiting onwebkitanimationend onwebkitanimationiteration onwebkitanimationstart onwebkittransitionend " +
  "onwheel open opener origin outerHeight outerWidth parent performance personalbar postMessage print prompt releaseEvents " +
  "requestAnimationFrame resizeBy resizeTo screen screenLeft screenTop screenX screenY scroll scrollBy scrollTo scrollbars self " +
  "speechSynthesis status statusbar stop toolbar top webkitURL window crypto";
