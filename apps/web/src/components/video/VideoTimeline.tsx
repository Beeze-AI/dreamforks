import { useGT } from "gt-react";
import { type KeyboardEvent, type PointerEvent, useRef } from "react";

import { cn } from "~/lib/utils";

import type { FrameClip } from "./videoFrameMessages";
import { formatSeconds, stepFrame, type TimeRange } from "./videoPanel.logic";

/** Clips on the same track share a row, as they do in the video's own markup. */
function toRows(clips: ReadonlyArray<FrameClip>): ReadonlyArray<ReadonlyArray<FrameClip>> {
  const rows = new Map<number, Array<FrameClip>>();
  for (const clip of clips) rows.set(clip.track, [...(rows.get(clip.track) ?? []), clip]);
  return [...rows].toSorted(([left], [right]) => right - left).map(([, row]) => row);
}

export function VideoTimeline({
  time,
  duration,
  fps,
  clips,
  changes,
  selectedKey,
  onSeek,
  onSelectClip,
}: {
  readonly time: number;
  readonly duration: number;
  readonly fps: number;
  readonly clips: ReadonlyArray<FrameClip>;
  readonly changes: ReadonlyArray<TimeRange>;
  readonly selectedKey: string | null;
  readonly onSeek: (time: number) => void;
  readonly onSelectClip: (clip: FrameClip) => void;
}) {
  const gt = useGT();
  const ruler = useRef<HTMLDivElement>(null);
  const percent = (seconds: number) => `${Math.min(100, Math.max(0, (seconds / duration) * 100))}%`;
  const seekTo = (event: PointerEvent<HTMLDivElement>) => {
    const box = ruler.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const at = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * duration;
    onSeek(stepFrame(at, 0, fps, duration));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    onSeek(event.key === "Home" ? 0 : stepFrame(duration, 0, fps, duration));
  };
  return (
    <div className="relative select-none">
      <div
        ref={ruler}
        role="slider"
        tabIndex={0}
        aria-label={gt`Time in the video`}
        aria-valuemin={0}
        aria-valuemax={duration}
        aria-valuenow={time}
        aria-valuetext={formatSeconds(time)}
        className="relative h-8 cursor-ew-resize touch-none rounded-md bg-input/40 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:h-6"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          seekTo(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) seekTo(event);
        }}
        onKeyDown={onKeyDown}
      >
        {changes.map((range) => (
          <span
            key={range.start}
            data-video-change
            className="absolute inset-y-1 min-w-1 rounded-sm bg-warning/70"
            style={{ left: percent(range.start), width: percent(range.end - range.start) }}
          />
        ))}
      </div>
      <div className="mt-1 flex max-h-36 flex-col gap-0.5 overflow-y-auto">
        {toRows(clips).map((row) => (
          <div key={row[0]?.key} className="relative h-7 shrink-0 sm:h-5">
            {row.map((clip) => (
              <button
                key={clip.key}
                type="button"
                aria-pressed={clip.key === selectedKey}
                onClick={() => onSelectClip(clip)}
                className={cn(
                  "absolute inset-y-0 cursor-pointer truncate rounded-sm px-1.5 text-left font-mono text-2xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  clip.key === selectedKey
                    ? "bg-primary text-primary-foreground"
                    : "bg-accent text-muted-foreground hover:text-foreground",
                )}
                style={{ left: percent(clip.start), width: percent(clip.duration) }}
              >
                {clip.label}
              </button>
            ))}
          </div>
        ))}
      </div>
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
        style={{ left: percent(time) }}
      />
    </div>
  );
}
