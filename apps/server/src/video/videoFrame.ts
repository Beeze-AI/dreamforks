import { rawAsset } from "../rawAsset.ts";

/** Requested below a video's signed URL. Dot folders and this name never reach the workspace. */
const RUNTIME_PATH = "__dreamforks/runtime.js";
const BRIDGE_PATH = "__dreamforks/bridge.js";

const encoder = new TextEncoder();
let runtime: Uint8Array | undefined;
let bridge: Uint8Array | undefined;

export function videoFrameScript(relativePath: string): Uint8Array | null {
  if (relativePath === RUNTIME_PATH) {
    return (runtime ??= encoder.encode(rawAsset("video/vendor/hyperframesRuntime.raw.js")));
  }
  if (relativePath === BRIDGE_PATH) {
    return (bridge ??= encoder.encode(rawAsset("video/videoBridge.raw.js")));
  }
  return null;
}

/** A composition may load its own runtime; a second one would fight it over the timeline. */
const OWN_RUNTIME = /<script\b[^>]*\bsrc\s*=\s*["'][^"']*hyperframes?[.-][^"']*runtime[^"']*["']/i;

/** The scripts a video's page needs, after everything the page itself declares. */
export function videoFrameTags(html: string): string {
  const tag = (path: string) => `<script src="${path}"></script>`;
  return `\n${OWN_RUNTIME.test(html) ? "" : tag(RUNTIME_PATH)}${tag(BRIDGE_PATH)}\n`;
}
