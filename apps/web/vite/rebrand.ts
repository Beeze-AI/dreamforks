import type { Plugin } from "vite-plus";

const UPSTREAM_NAME = /\bT3 Code\b/g;

/**
 * Renames the product in built modules and leaves the source alone, so merges from upstream do not
 * conflict on every string. Runs after the GT compiler: translations are looked up by a hash of the
 * original English. Dev has no GT compiler, so renamed strings there show in English.
 */
export function rebrandPlugin(): Plugin {
  return {
    name: "dreamforks:rebrand",
    enforce: "post",
    transform(code, id) {
      if (id.includes("/node_modules/") || !code.includes("T3 Code")) return null;
      return { code: code.replace(UPSTREAM_NAME, "DreamForks"), map: null };
    },
  };
}
