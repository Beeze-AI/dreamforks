import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import type { VideoVersion } from "@t3tools/contracts/video";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { useComposerDraftStore } from "~/composerDraftStore";
import type { MessageResolver } from "~/i18n/messages";
import { cn, randomUUID } from "~/lib/utils";
import { observeResize } from "~/lib/observeResize";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { videoEnvironment } from "~/state/video";

import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { postToFrame, VideoFrame, type VideoFrameRef } from "./VideoFrame";
import type {
  FrameClip,
  FrameHit,
  FrameMessage,
  FrameReady,
  FrameRect,
  SurveyedElement,
} from "./videoFrameMessages";
import {
  changesOutside,
  compareVersions,
  elementLabel,
  formatSeconds,
  frameAt,
  sampleTimes,
  stepFrame,
  videoAnnotation,
} from "./videoPanel.logic";
import { VideoPromptBox } from "./VideoPromptBox";
import { VideoTimeline } from "./VideoTimeline";

type View = "after" | "before" | "split";

/** A page as loaded: another `src` is another page, so nothing learned here applies to it. */
interface LoadedPage {
  readonly src: string;
  readonly ready: FrameReady | null;
  readonly failed: boolean;
  readonly trouble: string | null;
}

interface Survey {
  readonly requestId: string;
  readonly after: ReadonlyArray<SurveyedElement> | null;
  readonly before: ReadonlyArray<SurveyedElement> | null;
}

interface Follower {
  time: number;
  playing: boolean;
  correctedAt: number;
}

/** Keeps the earlier version at the current one's time, holding its last frame if it is shorter. */
function follow(
  frame: VideoFrameRef,
  follower: Follower,
  duration: number,
  leader: { readonly time: number; readonly playing: boolean },
) {
  const target = Math.min(leader.time, duration);
  const shouldPlay = leader.playing && leader.time < duration;
  if (follower.playing !== shouldPlay) {
    postToFrame(frame, { type: shouldPlay ? "play" : "pause" });
  }
  const drift = Math.abs(follower.time - target);
  const now = performance.now();
  // A seek while playing takes a moment to land; correcting every frame would never let it.
  if (shouldPlay ? drift > 0.1 && now - follower.correctedAt > 400 : drift > 0.001) {
    follower.correctedAt = now;
    postToFrame(frame, { type: "seek", time: target });
  }
}

const NO_VERSIONS: ReadonlyArray<VideoVersion> = [];

function versionLabel(version: VideoVersion, resolve: MessageResolver): string {
  const at = new Date(version.createdAtMs).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  switch (version.source._tag) {
    case "turn":
      return resolve(msg`Turn ${{ turn: version.source.turn }} · ${{ at }}`);
    case "start":
      return resolve(msg`Start of thread · ${{ at }}`);
    case "edit":
      return resolve(msg`Edited outside a turn · ${{ at }}`);
    case "saved":
      return resolve(msg`Saved before a restore · ${{ at }}`);
    case "commit":
      return resolve(msg("Last commit"));
    case "unsaved":
      return resolve(msg("On disk now"));
  }
}

export function VideoWorkbench({
  threadRef,
  path,
  revision,
  visible,
  picker,
  onSendAnnotation,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly path: string;
  readonly revision: string | null;
  readonly visible: boolean;
  readonly picker: ReactNode;
  readonly onSendAnnotation: (annotation: PreviewAnnotationPayload, image: null) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId, threadId } = threadRef;
  const canSend = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const addPreviewAnnotation = useComposerDraftStore((store) => store.addPreviewAnnotation);
  const restoreVersion = useAtomCommand(videoEnvironment.restore, { reportFailure: false });

  const [epoch, setEpoch] = useState(0);
  const [pinnedTree, setPinnedTree] = useState<string | null>(null);
  const [view, setView] = useState<View>("after");
  const [split, setSplit] = useState(0.5);
  const [selection, setSelection] = useState<FrameHit | null>(null);
  const [hover, setHover] = useState<FrameRect | null>(null);
  const [playback, setPlayback] = useState<{
    readonly time: number;
    readonly playing: boolean;
    readonly trackedRect: FrameRect | null;
  }>({ time: 0, playing: false, trackedRect: null });
  const [asked, setAsked] = useState<{
    readonly tree: string;
    readonly key: string;
    readonly label: string;
  } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [fit, setFit] = useState({ width: 0, height: 0 });

  const stage = useRef<HTMLDivElement>(null);
  const afterFrame = useRef<HTMLIFrameElement>(null);
  const beforeFrame = useRef<HTMLIFrameElement>(null);
  const beforePlayback = useRef<Follower>({ time: 0, playing: false, correctedAt: 0 });

  const versionsQuery = useEnvironmentQuery(
    videoEnvironment.versions({ environmentId, input: { threadId, path } }),
  );
  const refreshVersions = useEffectEvent(() => versionsQuery.refresh());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the versions again when the workspace changes while the tab is shown
  useEffect(() => {
    if (visible && (revision !== null || epoch > 0)) refreshVersions();
  }, [revision, epoch, visible]);
  const versions =
    versionsQuery.data?._tag === "versions" ? versionsQuery.data.versions : NO_VERSIONS;
  const currentTree = versions[0]?.tree ?? null;
  const earlier = versions.filter(
    ({ tree }, index) =>
      tree !== currentTree && versions.findIndex((version) => version.tree === tree) === index,
  );
  const beforeVersion =
    earlier.find(({ tree }) => tree === (pinnedTree ?? asked?.tree)) ?? earlier[0] ?? null;
  const beforeTree = beforeVersion?.tree ?? null;

  const afterAsset = useAssetUrlState(
    environmentId,
    { _tag: "video-file", threadId, path },
    `${revision ?? ""}:${epoch}`,
  );
  const beforeAsset = useAssetUrlState(
    environmentId,
    beforeTree === null ? null : { _tag: "video-file", threadId, path, tree: beforeTree },
  );
  const [shown, setShown] = useState<{ readonly revision: string; readonly url: string } | null>(
    null,
  );
  if (afterAsset._tag === "Success") {
    // A fresh signature for unchanged files must not reload the page.
    const fileRevision = afterAsset.fileRevision ?? afterAsset.url;
    if (shown?.revision !== fileRevision) {
      setShown({ revision: fileRevision, url: afterAsset.url });
    }
  }
  const [shownBefore, setShownBefore] = useState<{
    readonly tree: string;
    readonly url: string;
  } | null>(null);
  if (beforeAsset._tag === "Success" && beforeTree !== null && shownBefore?.tree !== beforeTree) {
    setShownBefore({ tree: beforeTree, url: beforeAsset.url });
  }
  const afterSrc = shown?.url ?? null;
  const beforeSrc =
    shownBefore !== null && shownBefore.tree === beforeTree ? shownBefore.url : null;
  const [afterPage, setAfterPage] = useState<LoadedPage | null>(null);
  const [beforePage, setBeforePage] = useState<LoadedPage | null>(null);
  const after = afterPage?.src === afterSrc ? afterPage : null;
  const before = beforePage?.src === beforeSrc ? beforePage : null;
  const ready = after?.ready ?? null;
  const beforeReady = before?.ready ?? null;
  // The last known shape, so the picture keeps its place while an edited page loads.
  const [shape, setShape] = useState<FrameReady | null>(null);
  if (ready !== null && shape !== ready) setShape(ready);

  const surveyId =
    ready !== null && beforeReady !== null && afterSrc !== null && beforeSrc !== null
      ? `${afterSrc} ${beforeSrc}`
      : null;
  const width = shape?.width ?? 1920;
  const height = shape?.height ?? 1080;
  const fps = shape?.fps ?? 30;
  const duration = shape?.duration ?? 1;
  const scale = Math.min(fit.width / width, fit.height / height);
  const canCompare = beforeSrc !== null;
  const activeView = canCompare ? view : "after";
  const selected = selection?.chain[selection.selected] ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the stage, which the panel's width and the prompt box both resize
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    return observeResize(element, () =>
      setFit({ width: element.clientWidth, height: element.clientHeight }),
    );
  }, []);

  const seek = (time: number) => {
    setPlayback((current) => ({ ...current, time }));
    postToFrame(afterFrame, { type: "seek", time });
  };
  const pause = () => postToFrame(afterFrame, { type: "pause" });
  const togglePlay = () => {
    if (playback.playing) return pause();
    if (playback.time >= duration - 1.5 / fps) seek(0);
    postToFrame(afterFrame, { type: "play" });
  };
  const step = (by: number) => {
    pause();
    seek(stepFrame(playback.time, by, fps, duration));
  };
  const showView = (next: View) => {
    setView(next);
    setHover(null);
    postToFrame(afterFrame, { type: "mute", muted: next === "before" });
    postToFrame(beforeFrame, { type: "mute", muted: next !== "before" });
  };

  const learn = (
    page: LoadedPage | null,
    src: string,
    message: FrameMessage,
  ): LoadedPage | null => {
    const known = page?.src === src ? page : { src, ready: null, failed: false, trouble: null };
    if (message.type === "ready") return { ...known, ready: message };
    if (message.type === "failed") return { ...known, failed: true };
    if (message.type === "trouble") return { ...known, trouble: message.message };
    return page;
  };
  const collect = (side: "after" | "before", message: FrameMessage) => {
    // An answer about a pair of versions no longer shown says nothing about this one.
    if (message.type !== "sampled" || message.requestId !== surveyId) return;
    const { requestId, elements } = message;
    setSurvey((current) => ({
      after: null,
      before: null,
      ...(current?.requestId === requestId ? current : {}),
      requestId,
      [side]: elements,
    }));
  };
  const onAfterMessage = (message: FrameMessage) => {
    if (afterSrc === null) return;
    setAfterPage((page) => learn(page, afterSrc, message));
    collect("after", message);
    if (message.type === "ready") {
      postToFrame(afterFrame, { type: "mute", muted: activeView === "before" });
      postToFrame(afterFrame, { type: "track", key: selected?.key ?? null });
      postToFrame(afterFrame, {
        type: "seek",
        time: stepFrame(playback.time, 0, message.fps, message.duration),
      });
    } else if (message.type === "state") {
      setPlayback({
        time: message.time,
        playing: message.playing,
        trackedRect: message.trackedRect,
      });
      const lastFrame = stepFrame(duration, 0, fps, duration);
      if (!message.playing && message.time > lastFrame + 0.001) {
        // Clips end with the video, so its very end is an empty picture.
        postToFrame(afterFrame, { type: "seek", time: lastFrame });
      }
      if (beforeReady !== null) {
        follow(beforeFrame, beforePlayback.current, beforeReady.duration, message);
      }
    } else if (message.type === "picked") {
      if (message.requestId === "hover") {
        setHover(message.hit?.chain[message.hit.selected]?.rect ?? null);
      } else {
        select(message.hit);
      }
    }
  };
  const onBeforeMessage = (message: FrameMessage) => {
    if (beforeSrc === null) return;
    setBeforePage((page) => learn(page, beforeSrc, message));
    collect("before", message);
    if (message.type === "ready") {
      beforePlayback.current = { time: 0, playing: false, correctedAt: 0 };
      postToFrame(beforeFrame, { type: "mute", muted: activeView !== "before" });
      postToFrame(beforeFrame, {
        type: "seek",
        time: Math.min(playback.time, message.duration),
      });
    } else if (message.type === "state") {
      beforePlayback.current.time = message.time;
      beforePlayback.current.playing = message.playing;
    }
  };

  const times = sampleTimes(Math.max(ready?.duration ?? 0, beforeReady?.duration ?? 0, 0.1));
  const startSurvey = useEffectEvent((requestId: string) => {
    postToFrame(afterFrame, { type: "sample", requestId, times });
    postToFrame(beforeFrame, { type: "sample", requestId, times });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks both frames to read their elements once a pair of versions has loaded
  useEffect(() => {
    if (surveyId !== null) startSurvey(surveyId);
  }, [surveyId]);
  const changes =
    survey !== null &&
    survey.requestId === surveyId &&
    survey.after !== null &&
    survey.before !== null &&
    ready !== null &&
    beforeReady !== null
      ? compareVersions(
          { elements: survey.before, duration: beforeReady.duration },
          { elements: survey.after, duration: ready.duration },
          times,
        )
      : null;
  const answersAsk = asked !== null && beforeTree === asked.tree && changes !== null;
  const outside =
    answersAsk && survey?.after && survey.before
      ? changesOutside(changes, asked.key, [...survey.before, ...survey.after])
      : null;

  function select(hit: FrameHit | null) {
    setSelection(hit);
    setHover(null);
    postToFrame(afterFrame, { type: "track", key: hit?.chain[hit.selected]?.key ?? null });
  }
  const pointIn = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - box.left) / scale, y: (event.clientY - box.top) / scale };
  };
  const selectClip = (clip: FrameClip) => {
    pause();
    if (playback.time < clip.start || playback.time >= clip.start + clip.duration) {
      seek(stepFrame(clip.start + Math.min(clip.duration / 2, 1), 0, fps, duration));
    }
    postToFrame(afterFrame, { type: "pick-key", requestId: "select", key: clip.key });
  };
  const submit = (prompt: string, submission: "attach" | "send") => {
    if (selected === null) return;
    const annotation = videoAnnotation({
      id: randomUUID(),
      path,
      element: { ...selected, rect: playback.trackedRect ?? selected.rect },
      prompt,
      time: playback.time,
      fps,
      createdAt: new Date().toISOString(),
    });
    if (currentTree !== null) {
      setAsked({ tree: currentTree, key: selected.key, label: elementLabel(selected) });
      setPinnedTree(null);
    }
    addPreviewAnnotation(threadRef, annotation);
    if (submission === "send") onSendAnnotation(annotation, null);
  };
  const restore = async () => {
    if (beforeTree === null) return;
    setRestoring(true);
    const result = await restoreVersion({
      environmentId,
      input: { threadId, path, tree: beforeTree },
    });
    setRestoring(false);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Could not restore this version`,
        ...(failure instanceof Error ? { description: failure.message } : {}),
      });
      return;
    }
    setAsked(null);
    setPinnedTree(null);
    showView("after");
    setEpoch((current) => current + 1);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement;
    if (target.closest("textarea, input, [role=radiogroup], [role=listbox]")) return;
    if (event.key === " " && !target.closest("button")) togglePlay();
    else if (event.key === "ArrowLeft") step(event.shiftKey ? -10 : -1);
    else if (event.key === "ArrowRight") step(event.shiftKey ? 10 : 1);
    else if (event.key.toLowerCase() === "b" && canCompare) {
      showView(activeView === "before" ? "after" : "before");
    } else if (event.key === "Escape" && selection !== null) select(null);
    else return;
    event.preventDefault();
  };

  const outline = (rect: FrameRect) => ({
    left: rect.x * scale,
    top: rect.y * scale,
    width: rect.width * scale,
    height: rect.height * scale,
  });
  const page = { width, height, transform: `scale(${scale})` };
  const problem =
    afterAsset._tag === "Failure"
      ? gt`This video could not be opened.`
      : after?.failed
        ? (after.trouble ?? gt`This video never became ready to play.`)
        : null;

  return (
    <div
      role="group"
      aria-label={gt`Video`}
      className="flex min-h-0 flex-1 flex-col gap-2 p-2 outline-none"
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center">{picker}</div>
        <ToggleGroup
          aria-label={gt`Version shown`}
          value={[activeView]}
          onValueChange={([next]) => {
            if (next === "after" || next === "before" || next === "split") showView(next);
          }}
        >
          <ToggleGroupItem value="before" disabled={!canCompare}>
            <T>Before</T>
          </ToggleGroupItem>
          <ToggleGroupItem value="split" disabled={!canCompare}>
            <T context="verb or noun, two versions side by side in one picture">Split</T>
          </ToggleGroupItem>
          <ToggleGroupItem value="after">
            <T>After</T>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      <div ref={stage} className="relative min-h-40 flex-1 overflow-hidden">
        <div
          data-video-stage
          className="absolute top-1/2 left-1/2 -translate-1/2 overflow-hidden rounded-md bg-black"
          style={{ width: width * scale, height: height * scale }}
        >
          {afterSrc === null ? null : (
            <div className="absolute top-0 left-0 origin-top-left" style={page}>
              <VideoFrame
                frame={afterFrame}
                src={afterSrc}
                title={gt`Current version`}
                onMessage={onAfterMessage}
              />
            </div>
          )}
          {beforeSrc === null ? null : (
            <div
              className={cn(
                "absolute top-0 left-0 origin-top-left bg-black",
                activeView === "after" && "invisible",
              )}
              style={{
                ...page,
                clipPath: activeView === "split" ? `inset(0 ${(1 - split) * 100}% 0 0)` : undefined,
              }}
            >
              <VideoFrame
                frame={beforeFrame}
                src={beforeSrc}
                title={gt`Earlier version`}
                onMessage={onBeforeMessage}
              />
            </div>
          )}
          <div
            data-video-picker
            className={cn("absolute inset-0", activeView !== "before" && "cursor-crosshair")}
            onPointerMove={(event) => {
              if (event.pointerType !== "mouse" || playback.playing || activeView === "before") {
                return;
              }
              postToFrame(afterFrame, { type: "pick", requestId: "hover", ...pointIn(event) });
            }}
            onPointerLeave={() => setHover(null)}
            onPointerUp={(event) => {
              if (activeView === "before") return showView("after");
              pause();
              postToFrame(afterFrame, { type: "pick", requestId: "select", ...pointIn(event) });
            }}
          />
          {hover !== null && activeView !== "before" ? (
            <span
              className="pointer-events-none absolute rounded-xs border border-white border-dashed drop-shadow-sm"
              style={outline(hover)}
            />
          ) : null}
          {selected !== null && playback.trackedRect !== null && activeView !== "before" ? (
            <span
              data-video-selection
              className="pointer-events-none absolute rounded-xs outline-1 outline-white ring-3 ring-primary"
              style={outline(playback.trackedRect)}
            />
          ) : null}
          {activeView === "split" ? (
            <SplitHandle
              value={split}
              label={gt`Position of the split`}
              onChange={setSplit}
              stage={stage}
              width={width * scale}
            />
          ) : null}
          {activeView === "after" ? null : (
            <span className="pointer-events-none absolute top-2 left-2 rounded-sm bg-black/70 px-1.5 py-0.5 text-white text-xs">
              <T>Before</T>
            </span>
          )}
          {activeView === "split" ? (
            <span className="pointer-events-none absolute top-2 right-2 rounded-sm bg-black/70 px-1.5 py-0.5 text-white text-xs">
              <T>After</T>
            </span>
          ) : null}
          {problem === null && ready === null ? (
            <span className="pointer-events-none absolute right-2 bottom-2 text-white">
              <Spinner size="sm" />
            </span>
          ) : null}
          {problem === null ? null : (
            <p role="alert" className="absolute inset-x-4 bottom-4 text-center text-sm text-white">
              {problem}
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Previous frame`}
          onClick={() => step(-1)}
        >
          <ChevronLeftIcon />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={ready === null}
          aria-label={playback.playing ? gt`Pause` : gt`Play`}
          onClick={togglePlay}
        >
          {playback.playing ? <PauseIcon /> : <PlayIcon />}
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label={gt`Next frame`} onClick={() => step(1)}>
          <ChevronRightIcon />
        </Button>
        <span className="px-1 font-mono text-muted-foreground text-xs tabular-nums">
          {formatSeconds(playback.time)} / {formatSeconds(duration)}
        </span>
        <span className="font-mono text-muted-foreground text-xs tabular-nums">
          <T>
            frame <Var>{frameAt(playback.time, fps)}</Var>
          </T>
        </span>
      </div>

      <VideoTimeline
        time={playback.time}
        duration={duration}
        fps={fps}
        clips={shape?.clips ?? []}
        changes={changes?.ranges ?? []}
        selectedKey={selected?.key ?? null}
        onSeek={(time) => {
          pause();
          seek(time);
        }}
        onSelectClip={selectClip}
      />

      {selection === null ? (
        beforeVersion === null ? (
          <p className="px-1 text-muted-foreground text-xs">
            {versionsQuery.data?._tag === "no-git" ? (
              <T>
                Click an element to change it. Versions need this project to be a Git repository.
              </T>
            ) : (
              <T>Click an element to change it.</T>
            )}
          </p>
        ) : null
      ) : (
        <VideoPromptBox
          hit={selection}
          visible={playback.trackedRect !== null}
          canSend={canSend}
          onSelect={(index) => select({ ...selection, selected: index })}
          onClear={() => select(null)}
          onSubmit={submit}
        />
      )}

      {beforeVersion === null ? null : (
        <div className="flex flex-col gap-1.5 border-t pt-2 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 text-muted-foreground">
              <T>Compare with</T>
            </span>
            <Select
              modal={false}
              value={beforeTree}
              onValueChange={(tree) => setPinnedTree(tree)}
              items={earlier.map((version) => ({
                value: version.tree,
                label: versionLabel(version, messages),
              }))}
            >
              <SelectTrigger size="xs" className="min-w-0" aria-label={gt`Earlier version`}>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {earlier.map((version) => (
                  <SelectItem key={version.tree} value={version.tree}>
                    {versionLabel(version, messages)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <Button size="xs" variant="outline" disabled={restoring} onClick={() => void restore()}>
              <RotateCcwIcon />
              <T>Restore</T>
            </Button>
          </div>
          {changes === null ? (
            <p className="text-muted-foreground">
              {before?.failed ? (
                <T>The earlier version does not play, so it cannot be compared.</T>
              ) : (
                <T>Comparing…</T>
              )}
            </p>
          ) : (
            <>
              {outside === null || changes.elements.length === 0 ? null : outside.length === 0 ? (
                <p data-video-verdict="only" className="flex items-center gap-1.5 text-foreground">
                  <CheckIcon className="size-3.5 shrink-0 text-success" />
                  <T>
                    Only <Var>{asked?.label}</Var> changed
                  </T>
                </p>
              ) : (
                <p data-video-verdict="more" className="flex items-center gap-1.5 text-foreground">
                  <TriangleAlertIcon className="size-3.5 shrink-0 text-warning" />
                  <T>
                    More than <Var>{asked?.label}</Var> changed
                  </T>
                </p>
              )}
              {changes.elements.length === 0 ? (
                <p className="text-muted-foreground">
                  {changes.ranges.length === 0 ? (
                    <T>No visible difference</T>
                  ) : (
                    <T>Only the length changed</T>
                  )}
                </p>
              ) : (
                <ul className="flex max-h-28 flex-col overflow-y-auto">
                  {changes.elements.map((element) => (
                    <li key={element.key} className="flex min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          "min-w-0 truncate font-mono",
                          outside?.some(({ key }) => key === element.key) &&
                            "text-warning-foreground",
                        )}
                      >
                        {element.label}
                      </span>
                      <span className="flex min-w-0 flex-wrap gap-1">
                        {element.ranges.slice(0, 4).map((range) => (
                          <Button
                            key={range.start}
                            size="micro"
                            variant="ghost-muted"
                            aria-label={gt`Go to ${{ time: formatSeconds(range.start) }}`}
                            onClick={() => {
                              pause();
                              seek(stepFrame(range.start, 0, fps, duration));
                            }}
                          >
                            {formatSeconds(range.start)}–{formatSeconds(range.end)}
                          </Button>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function SplitHandle({
  value,
  label,
  onChange,
  stage,
  width,
}: {
  readonly value: number;
  readonly label: string;
  readonly onChange: (value: number) => void;
  readonly stage: React.RefObject<HTMLDivElement | null>;
  readonly width: number;
}) {
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const box = stage.current?.getBoundingClientRect();
    if (!box || width === 0) return;
    const left = box.left + (box.width - width) / 2;
    onChange(Math.min(1, Math.max(0, (event.clientX - left) / width)));
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      data-video-split
      className="absolute inset-y-0 flex w-8 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center outline-none focus-visible:[&>i]:ring-2 focus-visible:[&>i]:ring-ring focus-visible:[&>i]:ring-inset"
      style={{ left: `${value * 100}%` }}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event);
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        onChange(Math.min(1, Math.max(0, value + (event.key === "ArrowLeft" ? -0.02 : 0.02))));
      }}
    >
      <span className="absolute inset-y-0 w-0.5 bg-white shadow-sm" />
      <i className="relative size-6 rounded-full border-2 border-white bg-black/60" />
    </div>
  );
}
