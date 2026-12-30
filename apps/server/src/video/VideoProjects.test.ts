import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { VcsError } from "@t3tools/contracts/vcs";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";

import * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as WorkspaceEntries from "../workspace/WorkspaceEntries.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as VideoProjects from "./VideoProjects.ts";

const threadId = ThreadId.make("thread-1");
const VIDEO = "films/moon/index.html";
const page = (title: string) => `<div data-composition-id="moon"><h1>${title}</h1></div>`;

const git = (cwd: string, args: ReadonlyArray<string>) =>
  VcsProcess.VcsProcess.pipe(
    Effect.flatMap((vcs) =>
      vcs.run({ operation: "VideoProjects.test.git", command: "git", cwd, args }),
    ),
    Effect.map(({ stdout }) => stdout.trim()),
  );

const layerPlatform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

/** A repository with one committed video, and the checkpoints its thread is said to have. */
const withRepository = <A, E, R>(
  use: (input: {
    readonly root: string;
    readonly write: (
      path: string,
      text: string,
    ) => Effect.Effect<void, PlatformError.PlatformError>;
    readonly read: (path: string) => Effect.Effect<string, PlatformError.PlatformError>;
    /** Records the workspace as the end of a turn, as the app's checkpoints do. */
    readonly endTurn: (turn: number) => Effect.Effect<void, VcsError, VcsProcess.VcsProcess>;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "video-projects-test-" }),
    );
    const checkpoints: Array<object> = [];
    const write = (file: string, text: string) =>
      Effect.gen(function* () {
        const target = path.join(root, file);
        yield* fileSystem.makeDirectory(path.dirname(target), { recursive: true });
        yield* fileSystem.writeFileString(target, text);
      });
    const layerThreads = Layer.succeed(ThreadManagementService.ThreadManagementService, {
      getThreadRecords: () =>
        Effect.succeed({ thread: { worktreePath: root, projectId: "project-1" } } as never),
      getCheckpointContext: () =>
        Effect.succeed({
          checkpointScopes: [{ id: "scope-1", repositoryPath: null }],
          checkpoints,
        } as never),
    } as never);
    const layerEntries = Layer.succeed(WorkspaceEntries.WorkspaceEntries, {
      list: () =>
        Effect.succeed({
          entries: [VIDEO, "films/moon/part.html", "notes.html", "README.md"].map((file) => ({
            kind: "file" as const,
            path: file,
          })),
          truncated: false,
        } as never),
      refresh: () => Effect.void,
    } as never);
    const layerProjects = Layer.succeed(ProjectService.ProjectService, {
      getById: () => Effect.succeedNone,
    } as never);
    const layerTest = VideoProjects.layer.pipe(
      Layer.provide(Layer.mergeAll(layerThreads, layerEntries, layerProjects)),
      Layer.provide(WorkspacePaths.layer),
      Layer.provideMerge(VcsProcess.layer),
      Layer.provideMerge(ServerConfig.ServerConfig.layerTest(root, { prefix: "video-cache-" })),
      Layer.provideMerge(layerPlatform),
    );
    return yield* Effect.gen(function* () {
      yield* git(root, ["init"]);
      yield* git(root, ["config", "user.email", "test@test.com"]);
      yield* git(root, ["config", "user.name", "Test"]);
      yield* write(VIDEO, page("First"));
      yield* write("README.md", "outside the video");
      yield* git(root, ["add", "."]);
      yield* git(root, ["commit", "-m", "first"]);
      return yield* use({
        root,
        write,
        read: (file) => fileSystem.readFileString(path.join(root, file)),
        endTurn: (turn) =>
          Effect.gen(function* () {
            yield* git(root, ["add", "."]);
            const tree = yield* git(root, ["write-tree"]);
            const commit = yield* git(root, ["commit-tree", tree, "-m", `turn ${turn}`]);
            const ref = `refs/t3/checkpoints/test/turn/${turn}`;
            yield* git(root, ["update-ref", ref, commit]);
            yield* git(root, ["reset"]);
            checkpoints.push({
              ref,
              scopeId: "scope-1",
              status: "ready",
              appRunOrdinal: turn,
              ordinalWithinScope: turn,
            });
          }),
      });
    }).pipe(Effect.provide(layerTest));
  }).pipe(Effect.scoped, Effect.provide(layerPlatform));

const versionsOf = Effect.fn("versionsOf")(function* () {
  const videos = yield* VideoProjects.VideoProjects;
  const result = yield* videos.versions({ threadId, path: VIDEO });
  if (result._tag !== "versions") throw new Error("Expected a Git repository");
  return result.versions;
});

describe("VideoProjects", () => {
  it.effect("lists pages that hold a composition of their own", () =>
    withRepository(({ write }) =>
      Effect.gen(function* () {
        yield* write("films/moon/part.html", `<template>${page("Part")}</template>`);
        yield* write("notes.html", "<p>Notes</p>");
        const videos = yield* VideoProjects.VideoProjects;
        expect(yield* videos.list({ threadId })).toEqual({
          videos: [{ path: VIDEO, compositionId: "moon" }],
        });
      }),
    ),
  );

  it.effect("records versions without touching what the user staged", () =>
    withRepository(({ root, write, endTurn }) =>
      Effect.gen(function* () {
        yield* write(VIDEO, page("Second"));
        yield* endTurn(1);
        yield* write(VIDEO, page("Third"));
        yield* write("README.md", "staged by the user");
        yield* git(root, ["add", "README.md"]);

        const versions = yield* versionsOf();
        expect(versions.map(({ source }) => source._tag)).toEqual(["unsaved", "turn", "commit"]);
        expect(yield* git(root, ["diff", "--cached", "--name-only"])).toBe("README.md");
      }),
    ),
  );

  it.effect("writes an earlier version to a folder of its own", () =>
    withRepository(({ root, write, read }) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const videos = yield* VideoProjects.VideoProjects;
        yield* write(VIDEO, page("Second"));
        const earlier = (yield* versionsOf())[1];
        const folder = yield* videos.versionFolder(root, earlier!.tree);
        expect(yield* fileSystem.readDirectory(folder)).toEqual(["index.html"]);
        expect(yield* fileSystem.readFileString(`${folder}/index.html`)).toBe(page("First"));
        expect(yield* read(VIDEO)).toBe(page("Second"));
      }),
    ),
  );

  it.effect("restores only the video's folder and keeps what it replaces", () =>
    withRepository(({ write, read }) =>
      Effect.gen(function* () {
        const videos = yield* VideoProjects.VideoProjects;
        yield* write(VIDEO, page("Never recorded"));
        yield* write("films/moon/extra.css", "h1 {}");
        yield* write("README.md", "edited outside the video");
        const [current, first] = yield* versionsOf();

        yield* videos.restore({ threadId, path: VIDEO, tree: first!.tree });
        expect(yield* read(VIDEO)).toBe(page("First"));
        expect((yield* Effect.exit(read("films/moon/extra.css")))._tag).toBe("Failure");
        expect(yield* read("README.md")).toBe("edited outside the video");

        expect((yield* versionsOf()).find(({ source }) => source._tag === "saved")?.tree).toBe(
          current!.tree,
        );
        yield* videos.restore({ threadId, path: VIDEO, tree: current!.tree });
        expect(yield* read(VIDEO)).toBe(page("Never recorded"));
        expect(yield* read("films/moon/extra.css")).toBe("h1 {}");
      }),
    ),
  );

  it.effect("refuses a path outside the thread's folder and an unknown version", () =>
    withRepository(() =>
      Effect.gen(function* () {
        const videos = yield* VideoProjects.VideoProjects;
        const outside = yield* videos
          .versions({ threadId, path: "../index.html" })
          .pipe(Effect.flip);
        expect(outside.reason).toBe("video-not-found");
        const unknown = yield* videos
          .restore({ threadId, path: VIDEO, tree: "0".repeat(40) })
          .pipe(Effect.flip);
        expect(unknown.reason).toBe("version-not-found");
      }),
    ),
  );
});
