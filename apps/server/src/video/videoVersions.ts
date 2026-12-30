import type { VideoVersion, VideoVersionSource } from "@t3tools/contracts/video";

/** A Git object that holds the video's folder as it was. */
export interface RecordedVersion {
  readonly ref: string;
  readonly tree: string;
  readonly source: VideoVersionSource;
  readonly createdAtMs: number;
}

/**
 * The versions of a video, newest first, starting with what is on disk. Neighbours with the same
 * content are one version, named after whatever produced that content first.
 */
export function videoVersions(
  recorded: ReadonlyArray<RecordedVersion>,
  current: { readonly tree: string; readonly nowMs: number },
): ReadonlyArray<VideoVersion> {
  const versions: Array<VideoVersion> = [];
  const add = (version: VideoVersion) => {
    if (versions.at(-1)?.tree !== version.tree) versions.push(version);
  };
  for (const { tree, source, createdAtMs } of recorded.toSorted(
    (left, right) => left.createdAtMs - right.createdAtMs,
  )) {
    add({ tree, source, createdAtMs });
  }
  add({ tree: current.tree, source: { _tag: "unsaved" }, createdAtMs: current.nowMs });
  return versions.reverse();
}

const ROOT_TAG = /<[a-z][\w-]*\b[^>]*\sdata-composition-id\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/i;

/**
 * The id of the composition an HTML file plays on its own, or null. Files that wrap theirs in a
 * `<template>` are parts of another video.
 */
export function standaloneCompositionId(html: string): string | null {
  const match = ROOT_TAG.exec(html);
  if (match === null) return null;
  if (/<template\b/i.test(html.slice(0, match.index))) return null;
  return (match[1] ?? match[2] ?? "").trim() || null;
}
