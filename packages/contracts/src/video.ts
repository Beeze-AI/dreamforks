import * as Schema from "effect/Schema";

import { NonNegativeInt, PositiveInt, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

const VIDEO_PATH_MAX_LENGTH = 4096;

/** The Git tree of a video's folder. The same tree is the same content. */
export const VideoTree = Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u));
export type VideoTree = typeof VideoTree.Type;

/** Workspace-relative path of a HyperFrames composition. */
export const VideoPath = TrimmedNonEmptyString.check(Schema.isMaxLength(VIDEO_PATH_MAX_LENGTH));

export const VideoSummary = Schema.Struct({
  path: VideoPath,
  compositionId: TrimmedNonEmptyString,
});
export type VideoSummary = typeof VideoSummary.Type;

export const VideoListInput = Schema.Struct({ threadId: ThreadId });
export type VideoListInput = typeof VideoListInput.Type;

export const VideoListResult = Schema.Struct({ videos: Schema.Array(VideoSummary) });
export type VideoListResult = typeof VideoListResult.Type;

export const VideoVersionSource = Schema.Union([
  /** What an agent turn left behind. */
  Schema.TaggedStruct("turn", { turn: PositiveInt }),
  /** The folder when the thread began. */
  Schema.TaggedStruct("start", {}),
  /** Changed between turns, by hand or by a restore. */
  Schema.TaggedStruct("edit", {}),
  /** Kept by a restore, because no turn had recorded it. */
  Schema.TaggedStruct("saved", {}),
  /** The checked-out commit. */
  Schema.TaggedStruct("commit", {}),
  /** On disk now and recorded nowhere yet. */
  Schema.TaggedStruct("unsaved", {}),
]);
export type VideoVersionSource = typeof VideoVersionSource.Type;

export const VideoVersion = Schema.Struct({
  tree: VideoTree,
  source: VideoVersionSource,
  createdAtMs: NonNegativeInt,
});
export type VideoVersion = typeof VideoVersion.Type;

export const VideoVersionsInput = Schema.Struct({ threadId: ThreadId, path: VideoPath });
export type VideoVersionsInput = typeof VideoVersionsInput.Type;

export const VideoVersionsResult = Schema.Union([
  /** The workspace is not a Git repository, so nothing records its versions. */
  Schema.TaggedStruct("no-git", {}),
  /** Newest first. The first entry is what is on disk. */
  Schema.TaggedStruct("versions", { versions: Schema.Array(VideoVersion) }),
]);
export type VideoVersionsResult = typeof VideoVersionsResult.Type;

export const VideoRestoreInput = Schema.Struct({
  threadId: ThreadId,
  path: VideoPath,
  tree: VideoTree,
});
export type VideoRestoreInput = typeof VideoRestoreInput.Type;

export const VideoRestoreResult = Schema.Struct({});
export type VideoRestoreResult = typeof VideoRestoreResult.Type;

export class VideoError extends Schema.TaggedError<VideoError>()("VideoError", {
  reason: Schema.Literals(["thread-not-found", "video-not-found", "version-not-found", "git"]),
  message: TrimmedNonEmptyString,
  cause: Schema.optional(Schema.Defect()),
}) {}
