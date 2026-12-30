// Runs inside a video's sandboxed frame, after the HyperFrames runtime. The Video panel cannot
// reach into the frame, so it plays, picks elements and compares versions through these messages.
(() => {
  const declared = document.querySelector("[data-composition-id]");
  if (!declared || window.parent === window) return;
  const root = declared.tagName === "META" ? document.body : declared;
  const SKIPPED = new Set([
    "SCRIPT",
    "STYLE",
    "TEMPLATE",
    "LINK",
    "META",
    "BR",
    "NOSCRIPT",
    "TITLE",
  ]);
  const MEDIA = new Set(["IMG", "VIDEO", "CANVAS", "PICTURE", "IFRAME"]);
  const MAX_ELEMENTS = 1500;
  const FRAMES_PER_CHUNK = 6;

  const post = (type, data) =>
    window.parent.postMessage({ source: "dreamforks-frame", type, ...data }, "*");
  const player = () => window.__player;
  const number = (value) => {
    const parsed = Number.parseFloat(value ?? "");
    return Number.isFinite(parsed) ? parsed : null;
  };

  // Compositions switch pointer events off on overlays, which would hide them from the picker.
  const pickable = document.createElement("style");
  pickable.textContent = "*{pointer-events:auto!important}";
  document.head.append(pickable);

  const elements = () =>
    [...root.querySelectorAll("*")]
      .filter((element) => !SKIPPED.has(element.tagName) && !element.closest("defs"))
      .slice(0, MAX_ELEMENTS);

  /** Names an element the same way in two versions of one video. */
  const keyOf = (element) => {
    const steps = [];
    let at = element;
    while (at && at !== root && !at.id) {
      let position = 1;
      for (let before = at.previousElementSibling; before; before = before.previousElementSibling) {
        if (before.tagName === at.tagName) position += 1;
      }
      steps.unshift(`${at.tagName.toLowerCase()}:nth-of-type(${position})`);
      at = at.parentElement;
    }
    if (at && at !== root) steps.unshift(`#${CSS.escape(at.id)}`);
    else steps.unshift(declared === root ? "[data-composition-id]" : "body");
    return steps.join(" > ");
  };
  const labelOf = (element) => {
    if (element.id) return `#${element.id}`;
    const tag = element.tagName.toLowerCase();
    const named = element.closest("[id]");
    return named && named !== root && root.contains(named) ? `#${named.id} ${tag}` : tag;
  };
  const elementFor = (key) => {
    try {
      return document.querySelector(key);
    } catch {
      return null;
    }
  };

  const isShown = (element) =>
    element.checkVisibility
      ? element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      : element.getClientRects().length > 0;
  const rectOf = (element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  };
  const ownText = (element) => {
    let text = "";
    for (const node of element.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) text += node.data;
    }
    return text.replace(/\s+/g, " ").trim();
  };
  const describe = (element) => ({
    key: keyOf(element),
    id: element.id || null,
    tag: element.tagName.toLowerCase(),
    text: (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80),
    html: element.cloneNode(false).outerHTML.slice(0, 1500),
    rect: rectOf(element),
  });

  const CLEAR = /^(?:transparent|rgba\(.*,\s*0\)|none)$/;
  const paints = (element) => {
    if (MEDIA.has(element.tagName) || element.ownerSVGElement || ownText(element)) return true;
    const style = getComputedStyle(element);
    return (
      !CLEAR.test(style.backgroundColor) ||
      style.backgroundImage !== "none" ||
      style.boxShadow !== "none" ||
      (style.borderStyle !== "none" && number(style.borderWidth) > 0)
    );
  };
  const hitOf = (element) => {
    const chain = [];
    for (let at = element; at && at !== root; at = at.parentElement) chain.push(at);
    const named = chain.findIndex((candidate) => candidate.id);
    return chain.length === 0 ? null : { chain: chain.map(describe), selected: Math.max(0, named) };
  };
  const pick = (x, y) => {
    const under = document
      .elementsFromPoint(x, y)
      .filter((element) => element !== root && root.contains(element) && isShown(element));
    // A full-size wrapper covers what is drawn below it, so prefer something with ink.
    return hitOf(under.find(paints) ?? under[0] ?? null);
  };

  const clips = (total) =>
    [...root.querySelectorAll("[data-start], .clip")]
      .filter((element) => !SKIPPED.has(element.tagName))
      .map((element) => {
        let start = number(element.dataset.start) ?? 0;
        for (let at = element.parentElement; at && at !== root; at = at.parentElement) {
          start += number(at.dataset.start) ?? 0;
        }
        const length =
          number(element.dataset.duration) ??
          (Number.isFinite(element.duration) ? element.duration : null) ??
          total - start;
        return {
          key: keyOf(element),
          label: element.dataset.label || element.id || element.tagName.toLowerCase(),
          kind: element.tagName.toLowerCase(),
          start,
          duration: Math.max(0, Math.min(length, total - start)),
          track: number(element.dataset.trackIndex) ?? 0,
        };
      });

  const STYLE = [
    "color",
    "backgroundColor",
    "backgroundImage",
    "backgroundPosition",
    "backgroundSize",
    "opacity",
    "rotate",
    "filter",
    "backdropFilter",
    "mixBlendMode",
    "clipPath",
    "maskImage",
    "fontFamily",
    "fontSize",
    "fontWeight",
    "fontStyle",
    "letterSpacing",
    "lineHeight",
    "textAlign",
    "textDecoration",
    "textTransform",
    "textShadow",
    "borderColor",
    "borderStyle",
    "borderWidth",
    "borderRadius",
    "boxShadow",
    "outline",
    "objectFit",
    "objectPosition",
    "zIndex",
    "fill",
    "stroke",
    "strokeWidth",
    "strokeDasharray",
    "strokeDashoffset",
  ];
  /** GSAP writes one position as `none`, `matrix()` or `matrix3d()`, by what it played before. */
  const transformText = ({ transform }) =>
    transform === "none"
      ? ""
      : new DOMMatrix(transform)
          .toFloat64Array()
          .map((value, index) => Math.round((value - (index % 5 === 0 ? 1 : 0)) * 1000) || 0)
          .join(",")
          .replace(/^0(?:,0)*$/, "");
  const styleText = (style) =>
    `${transformText(style)}|${STYLE.map((name) => style[name]).join("|")}`;
  const hash = (text) => {
    let high = 0xdeadbeef;
    let low = 0x41c6ce57;
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      high = Math.imul(high ^ code, 2654435761);
      low = Math.imul(low ^ code, 1597334677);
    }
    high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
    low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
    return 4294967296 * (2097151 & low) + (high >>> 0);
  };
  /** Hashes of an element's paint and of its box at the current time; null while it is hidden. */
  const lookOf = (element) => {
    if (!isShown(element)) return null;
    const rect = rectOf(element);
    const box = [rect.x, rect.y, rect.width, rect.height].map((value) => Math.round(value * 2));
    const parts = [ownText(element), styleText(getComputedStyle(element))];
    for (const name of ["src", "href", "d", "points", "viewBox"]) {
      parts.push(element.getAttribute(name) ?? "");
    }
    for (const pseudo of ["::before", "::after"]) {
      const style = getComputedStyle(element, pseudo);
      if (style.content !== "none" && style.content !== "normal") {
        parts.push(style.content, style.width, style.height, styleText(style));
      }
    }
    return [hash(parts.join("\n")), hash(box.join(","))];
  };

  /**
   * Reads every element's look at each time. A chunk seeks, reads and seeks back within one task,
   * so nothing is painted in between.
   */
  let survey = 0;
  const sample = async (requestId, times) => {
    const mine = ++survey;
    await document.fonts.ready;
    const looks = new Map(elements().map((element) => [element, []]));
    for (let index = 0; index < times.length;) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (mine !== survey) return;
      if (player().isPlaying()) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        continue;
      }
      const shownAt = player().getTime();
      for (const time of times.slice(index, index + FRAMES_PER_CHUNK)) {
        player().renderSeek(time);
        for (const [element, list] of looks) list.push(lookOf(element));
      }
      player().renderSeek(shownAt);
      index += FRAMES_PER_CHUNK;
    }
    post("sampled", {
      requestId,
      elements: [...looks].map(([element, list]) => ({
        key: keyOf(element),
        parent: element.parentElement === root ? null : keyOf(element.parentElement),
        label: labelOf(element),
        looks: list,
      })),
    });
  };

  let tracked = null;
  let last = "";
  const report = () => {
    const element = tracked === null ? null : elementFor(tracked);
    const state = {
      time: player().getTime(),
      playing: player().isPlaying(),
      trackedRect: element && isShown(element) ? rectOf(element) : null,
    };
    const next = JSON.stringify(state);
    if (next !== last) {
      last = next;
      post("state", state);
    }
  };
  const tick = () => {
    report();
    requestAnimationFrame(tick);
  };

  const commands = {
    play: () => player().play(),
    pause: () => player().pause(),
    seek: ({ time }) => player().seek(time),
    mute: ({ muted }) =>
      window.postMessage({ source: "hf-parent", type: "control", action: "set-muted", muted }, "*"),
    pick: ({ requestId, x, y }) => post("picked", { requestId, hit: pick(x, y) }),
    "pick-key": ({ requestId, key }) => post("picked", { requestId, hit: hitOf(elementFor(key)) }),
    track: ({ key }) => {
      tracked = key;
      report();
    },
    sample: ({ requestId, times }) => void sample(requestId, times),
  };

  let waited = 0;
  const start = () => {
    const total = player()?.getDuration?.() ?? 0;
    if (!(total > 0)) {
      waited += 50;
      if (waited > 15_000) post("failed", {});
      else setTimeout(start, 50);
      return;
    }
    window.addEventListener("message", ({ source, data }) => {
      if (source !== window.parent || data?.source !== "dreamforks-panel") return;
      commands[data.type]?.(data);
    });
    post("ready", {
      width: number(declared.dataset.width) ?? root.offsetWidth,
      height: number(declared.dataset.height) ?? root.offsetHeight,
      fps: number(declared.dataset.fps) ?? 30,
      duration: total,
      clips: clips(total),
    });
    tick();
  };
  window.addEventListener("error", (event) => {
    if (event.message) post("trouble", { message: String(event.message).slice(0, 300) });
  });
  start();
})();
