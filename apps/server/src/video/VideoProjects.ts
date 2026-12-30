import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  VideoError,
  type VideoListInput,
  type VideoListResult,
  type VideoRestoreInput,
  type VideoRestoreResult,
  type VideoVersionSource,
  type VideoVersionsInput,
  type VideoVersionsResult,
} from "@t3tools/contracts/video";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as WorkspaceEntries from "../workspace/WorkspaceEntries.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import { type RecordedVersion, standaloneCompositionId, videoVersions } from "./videoVersions.ts";

/** The composition root sits near the top; styles above it can run to a few thousand lines. */
const HEAD_BYTES = 256 * 1024;
const MAX_HTML_FILES = 400;
const MAX_VERSION_FOLDERS = 24;
const GIT_TIMEOUT_MS = 120_000;
const SAVED_REFS = "refs/dreamforks/videos";

const IDENTITY = {
  GIT_AUTHOR_NAME: "DreamForks",
  GIT_AUTHOR_EMAIL: "dreamforks@localhost",
  GIT_COMMITTER_NAME: "DreamForks",
  GIT_COMMITTER_EMAIL: "dreamforks@localhost",
};

export class VideoProjects extends Context.Service<
  VideoProjects,
  {
    readonly list: (input: VideoListInput) => Effect.Effect<VideoListResult, VideoError>;
    readonly versions: (
      input: VideoVersionsInput,
    ) => Effect.Effect<VideoVersionsResult, VideoError>;
    readonly restore: (input: VideoRestoreInput) => Effect.Effect<VideoRestoreResult, VideoError>;
    /** Writes one version of a video's folder into the cache and returns where. */
    readonly versionFolder: (
      workspaceRoot: string,
      tree: string,
    ) => Effect.Effect<string, VideoError>;
  }
>()("t3/video/VideoProjects") {}

const gitError = (message: string, cause?: unknown) =>
  new VideoError({ reason: "git", message, ...(cause === undefined ? {} : { cause }) });

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const vcs = yield* VcsProcess.VcsProcess;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const entries = yield* WorkspaceEntries.WorkspaceEntries;
  const workspacePaths = yield* WorkspacePaths.WorkspacePaths;
  const cacheDir = path.join(config.providerStatusCacheDir, "video");
  // The private indexes and the version folders are shared files; one Git job at a time uses them.
  const lock = yield* Semaphore.make(1);

  const shortHash = (value: string) =>
    digest.digestHex(Digest.sha256, new TextEncoder().encode(value)).pipe(
      Effect.map((hex) => hex.slice(0, 24)),
      Effect.mapError((cause) => gitError("Could not name the video's version folder.", cause)),
    );

  const run = (
    cwd: string,
    args: ReadonlyArray<string>,
    options: { readonly stdin?: string; readonly env?: Record<string, string> } = {},
  ) =>
    vcs
      .run({
        operation: "VideoProjects.git",
        command: "git",
        args: [...VcsProcess.WORKSPACE_GIT_HARDENED_CONFIG_ARGS, ...args],
        cwd,
        allowNonZeroExit: true,
        timeoutMs: GIT_TIMEOUT_MS,
        maxOutputBytes: 4_000_000,
        ...options,
      })
      .pipe(Effect.mapError((cause) => gitError("Git could not read this video.", cause)));

  const git = (...input: Parameters<typeof run>) =>
    run(...input).pipe(
      Effect.flatMap((output) =>
        output.exitCode === 0
          ? Effect.succeed(output.stdout.trim())
          : Effect.fail(gitError(`Git failed: ${output.stderr.trim().slice(0, 400) || "unknown"}`)),
      ),
    );

  const workspaceRootOf = Effect.fn("VideoProjects.workspaceRootOf")(function* (
    threadId: ThreadId,
  ) {
    const notFound = (cause?: unknown) =>
      new VideoError({
        reason: "thread-not-found",
        message: "This thread's folder was not found.",
        ...(cause === undefined ? {} : { cause }),
      });
    const { thread } = yield* threads
      .getThreadRecords(threadId, [])
      .pipe(Effect.mapError(notFound));
    if (thread.worktreePath) return thread.worktreePath;
    const project = yield* projects.getById(thread.projectId).pipe(Effect.mapError(notFound));
    if (Option.isNone(project)) return yield* notFound();
    return project.value.workspaceRoot;
  });

  const list = Effect.fn("VideoProjects.list")(function* (input: VideoListInput) {
    const cwd = yield* workspaceRootOf(input.threadId);
    const listed = yield* entries.list({ cwd }).pipe(
      Effect.mapError(
        (cause) =>
          new VideoError({
            reason: "thread-not-found",
            message: "This thread's files could not be listed.",
            cause,
          }),
      ),
    );
    const candidates = listed.entries
      .filter(
        (entry) =>
          entry.kind === "file" &&
          /\.html?$/i.test(entry.path) &&
          !entry.path.split("/").some((part) => part === "node_modules" || part.startsWith(".")),
      )
      .slice(0, MAX_HTML_FILES);
    const found = yield* Effect.forEach(
      candidates,
      (entry) =>
        fileSystem.stream(path.join(cwd, entry.path), { bytesToRead: HEAD_BYTES }).pipe(
          Stream.decodeText(),
          Stream.mkString,
          Effect.map((html) => {
            const compositionId = standaloneCompositionId(html);
            return compositionId === null ? [] : [{ path: entry.path, compositionId }];
          }),
          // Listed a moment ago and gone now, or unreadable.
          Effect.orElseSucceed(() => []),
        ),
      { concurrency: 8 },
    );
    return {
      videos: found
        .flat()
        .toSorted(
          (left, right) =>
            left.path.split("/").length - right.path.split("/").length ||
            left.path.localeCompare(right.path),
        ),
    };
  });

  /** Where the video lives: its folder below the workspace and below the repository. */
  const locate = Effect.fn("VideoProjects.locate")(function* (input: VideoVersionsInput) {
    const workspaceRoot = yield* workspaceRootOf(input.threadId);
    const resolved = yield* workspacePaths
      .resolveRelativePathWithinRoot({ workspaceRoot, relativePath: input.path })
      .pipe(
        Effect.mapError(
          (cause) =>
            new VideoError({
              reason: "video-not-found",
              message: "This video is outside the thread's folder.",
              cause,
            }),
        ),
      );
    const cwd = path.dirname(resolved.absolutePath);
    const exists = yield* fileSystem
      .exists(resolved.absolutePath)
      .pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      return yield* new VideoError({
        reason: "video-not-found",
        message: "This video no longer exists.",
      });
    }
    const prefix = yield* run(cwd, ["rev-parse", "--show-prefix"]);
    if (prefix.exitCode !== 0) return null;
    // Empty at the repository's root; otherwise it ends with "/".
    const folder = prefix.stdout.replace(/\r?\n$/, "");
    const key = yield* shortHash(
      `${yield* git(cwd, ["rev-parse", "--absolute-git-dir"])}\0${folder}`,
    );
    return { cwd, folder, key, indexFile: path.join(cacheDir, "index", key) };
  });
  type Location = NonNullable<Effect.Success<ReturnType<typeof locate>>>;

  const makeDirectory = (directory: string) =>
    fileSystem
      .makeDirectory(directory, { recursive: true })
      .pipe(Effect.mapError((cause) => gitError("The video cache is not writable.", cause)));

  /** Records the folder in an index of its own, so the user's staged files stay as they are. */
  const currentTree = Effect.fn("VideoProjects.currentTree")(function* (at: Location) {
    yield* makeDirectory(path.dirname(at.indexFile));
    const env = { GIT_INDEX_FILE: at.indexFile };
    yield* git(at.cwd, ["add", "--all", "--", "."], { env });
    return yield* git(
      at.cwd,
      ["write-tree", ...(at.folder === "" ? [] : [`--prefix=${at.folder}`])],
      { env },
    );
  });

  const recordedVersions = Effect.fn("VideoProjects.recordedVersions")(function* (
    threadId: ThreadId,
    at: Location,
  ) {
    const context = yield* threads
      .getCheckpointContext(threadId)
      .pipe(Effect.mapError((cause) => gitError("This thread's turns could not be read.", cause)));
    const threadScopes = new Set(
      context.checkpointScopes
        .filter((scope) => typeof scope.repositoryPath !== "string")
        .map((scope) => scope.id),
    );
    const turns = new Map<string, VideoVersionSource>();
    for (const checkpoint of context.checkpoints) {
      if (checkpoint.status !== "ready" || !threadScopes.has(checkpoint.scopeId)) continue;
      turns.set(
        checkpoint.ref,
        checkpoint.appRunOrdinal !== null
          ? { _tag: "turn", turn: checkpoint.appRunOrdinal }
          : { _tag: checkpoint.ordinalWithinScope === 0 ? "start" : "edit" },
      );
    }
    // Refs a cleanup already deleted are left out of the answer.
    const dated = yield* git(at.cwd, [
      "for-each-ref",
      "--format=%(refname) %(creatordate:unix)",
      `${SAVED_REFS}/${at.key}/`,
      ...turns.keys(),
    ]);
    const candidates = dated
      .split("\n")
      .filter(Boolean)
      .map((line): Omit<RecordedVersion, "tree"> => {
        const [ref = "", seconds = "0"] = line.split(" ");
        const source = turns.get(ref) ?? { _tag: "saved" as const };
        return { ref, source, createdAtMs: Number(seconds) * 1000 };
      });
    const head = yield* run(at.cwd, ["log", "-1", "--format=%H %ct", "HEAD"]);
    if (head.exitCode === 0) {
      const [ref = "", seconds = "0"] = head.stdout.trim().split(" ");
      // Git counts whole seconds. In a tie the turn is the later one: it recorded this commit.
      candidates.unshift({ ref, source: { _tag: "commit" }, createdAtMs: Number(seconds) * 1000 });
    }
    // One process answers for every version. A ref without this folder answers "missing".
    const answers = yield* git(at.cwd, ["cat-file", "--batch-check=%(objectname) %(objecttype)"], {
      stdin: candidates
        .map(({ ref }) => `${ref}${at.folder === "" ? "^{tree}" : `:${at.folder.slice(0, -1)}`}\n`)
        .join(""),
    });
    return answers.split("\n").flatMap((line, index): ReadonlyArray<RecordedVersion> => {
      const candidate = candidates[index];
      const match = /^([0-9a-f]+) tree$/.exec(line);
      return candidate && match?.[1] ? [{ ...candidate, tree: match[1] }] : [];
    });
  });

  const versions = Effect.fn("VideoProjects.versions")(function* (input: VideoVersionsInput) {
    const at = yield* locate(input);
    if (at === null) return { _tag: "no-git" as const };
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const recorded = yield* recordedVersions(input.threadId, at);
        const tree = yield* currentTree(at);
        const nowMs = yield* Clock.currentTimeMillis;
        return { _tag: "versions" as const, versions: videoVersions(recorded, { tree, nowMs }) };
      }),
    );
  });

  const restore = Effect.fn("VideoProjects.restore")(function* (input: VideoRestoreInput) {
    const at = yield* locate(input);
    if (at === null) return yield* gitError("This folder is not a Git repository.");
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const recorded = yield* recordedVersions(input.threadId, at);
        const target = recorded.find((version) => version.tree === input.tree);
        if (target === undefined) {
          return yield* new VideoError({
            reason: "version-not-found",
            message: "This version is no longer recorded.",
          });
        }
        const tree = yield* currentTree(at);
        if (tree === input.tree) return {};
        const env = { GIT_INDEX_FILE: at.indexFile };
        if (!recorded.some((version) => version.tree === tree)) {
          // Nothing else holds what is on disk now, so keep it before writing over it.
          const root = yield* git(at.cwd, ["write-tree"], { env });
          const commit = yield* git(at.cwd, ["commit-tree", root, "-m", "Saved video version"], {
            env: IDENTITY,
          });
          const nowMs = yield* Clock.currentTimeMillis;
          yield* git(at.cwd, ["update-ref", `${SAVED_REFS}/${at.key}/${nowMs}`, commit]);
        }
        // The private index knows every file in the folder, so files the version lacks are removed.
        yield* git(
          at.cwd,
          ["restore", `--source=${target.ref}`, "--staged", "--worktree", "--", "."],
          { env },
        );
        yield* entries.refresh(at.cwd);
        return {};
      }),
    );
  });

  const dropOldFolders = Effect.fn("VideoProjects.dropOldFolders")(function* (folders: string) {
    const names = yield* fileSystem.readDirectory(folders);
    const dated = yield* Effect.forEach(names, (name) =>
      fileSystem.stat(path.join(folders, name)).pipe(
        Effect.map((info) => ({
          name,
          at: Option.match(info.mtime, { onNone: () => 0, onSome: (date) => date.getTime() }),
        })),
      ),
    );
    yield* Effect.forEach(
      dated.toSorted((left, right) => right.at - left.at).slice(MAX_VERSION_FOLDERS),
      ({ name }) => fileSystem.remove(path.join(folders, name), { recursive: true }),
      { discard: true },
    );
  });

  const versionFolder = Effect.fn("VideoProjects.versionFolder")(function* (
    workspaceRoot: string,
    tree: string,
  ) {
    const folders = path.join(cacheDir, "versions");
    const folder = path.join(folders, tree);
    const exists = fileSystem.exists(folder).pipe(Effect.orElseSucceed(() => false));
    if (yield* exists) return folder;
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        if (yield* exists) return folder;
        yield* makeDirectory(folders);
        const staging = path.join(folders, `.${yield* random.uuidV4()}`);
        const indexFile = `${staging}.index`;
        const env = { GIT_INDEX_FILE: indexFile };
        // From the top: in a subfolder, checkout-index writes only what lies below it.
        const top = yield* git(workspaceRoot, ["rev-parse", "--show-toplevel"]);
        yield* Effect.gen(function* () {
          yield* git(top, ["read-tree", tree], { env });
          yield* git(top, ["checkout-index", "--all", `--prefix=${staging}/`], { env });
          yield* makeDirectory(staging);
          yield* fileSystem
            .rename(staging, folder)
            .pipe(Effect.mapError((cause) => gitError("The video cache is not writable.", cause)));
        }).pipe(
          Effect.ensuring(
            Effect.all(
              [
                fileSystem.remove(indexFile, { force: true }),
                fileSystem.remove(staging, { force: true, recursive: true }),
              ],
              { discard: true },
            ).pipe(Effect.ignore),
          ),
        );
        yield* dropOldFolders(folders).pipe(Effect.ignore);
        return folder;
      }),
    );
  });

  return VideoProjects.of({ list, versions, restore, versionFolder });
});

export const layer = Layer.effect(VideoProjects, make);
