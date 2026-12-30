import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";

import type { PickedElement, SurveyedElement } from "./videoFrameMessages";

const MAX_SAMPLES = 150;
const MIN_SAMPLE_STEP = 0.1;

export interface TimeRange {
  readonly start: number;
  readonly end: number;
}

export interface ChangedElement {
  readonly key: string;
  readonly label: string;
  readonly ranges: ReadonlyArray<TimeRange>;
}

export interface VideoChanges {
  readonly ranges: ReadonlyArray<TimeRange>;
  readonly elements: ReadonlyArray<ChangedElement>;
}

/** The times at which two versions are compared: ten a second, fewer in a long video. */
export function sampleTimes(duration: number): ReadonlyArray<number> {
  const step = Math.max(MIN_SAMPLE_STEP, duration / MAX_SAMPLES);
  const count = Math.max(1, Math.ceil(duration / step - 1e-6));
  return Array.from({ length: count }, (_, index) => Number((index * step).toFixed(4)));
}

function toRanges(
  changed: ReadonlyArray<boolean>,
  times: ReadonlyArray<number>,
  duration: number,
): ReadonlyArray<TimeRange> {
  const ranges: Array<TimeRange> = [];
  let start: number | null = null;
  for (let index = 0; index <= times.length; index += 1) {
    if (changed[index]) {
      start ??= times[index] ?? 0;
    } else if (start !== null) {
      ranges.push({ start, end: times[index] ?? duration });
      start = null;
    }
  }
  return ranges;
}

/**
 * Which seconds and which elements differ between two versions sampled at the same times.
 *
 * An element that only changed place or size often did so because something else did: a parent
 * moved, or a child's text grew. Those are left out when that other element is listed.
 */
export function compareVersions(
  before: { readonly elements: ReadonlyArray<SurveyedElement>; readonly duration: number },
  after: { readonly elements: ReadonlyArray<SurveyedElement>; readonly duration: number },
  times: ReadonlyArray<number>,
): VideoChanges {
  const duration = Math.max(before.duration, after.duration);
  const beforeByKey = new Map(before.elements.map((element) => [element.key, element]));
  const afterByKey = new Map(after.elements.map((element) => [element.key, element]));
  const parentOf = (key: string) => (afterByKey.get(key) ?? beforeByKey.get(key))?.parent ?? null;

  const painted = new Map<string, ReadonlyArray<boolean>>();
  const moved = new Map<string, ReadonlyArray<boolean>>();
  const boxes = new Map<string, ReadonlyArray<boolean>>();
  for (const key of new Set([...afterByKey.keys(), ...beforeByKey.keys()])) {
    const was = beforeByKey.get(key)?.looks;
    const is = afterByKey.get(key)?.looks;
    const paint = times.map((_, index) => {
      const [left, right] = [was?.[index] ?? null, is?.[index] ?? null];
      return left?.[0] !== right?.[0];
    });
    const box = times.map((_, index) => {
      const [left, right] = [was?.[index] ?? null, is?.[index] ?? null];
      return left?.[1] !== right?.[1];
    });
    boxes.set(key, box);
    if (paint.includes(true)) painted.set(key, paint);
    else if (box.includes(true)) moved.set(key, box);
  }

  const explained = new Set<string>();
  for (const key of painted.keys()) {
    for (let at = parentOf(key); at !== null && !explained.has(at); at = parentOf(at)) {
      explained.add(at);
    }
  }
  const insideChanged = (key: string) => {
    for (let at = parentOf(key); at !== null; at = parentOf(at)) {
      if (painted.has(at) || moved.has(at)) return true;
    }
    return false;
  };
  const listed = [
    ...[...painted].map(([key, paint]) => {
      const box = insideChanged(key) ? undefined : boxes.get(key);
      return [key, paint.map((changed, index) => changed || box?.[index] === true)] as const;
    }),
    ...[...moved].filter(([key]) => !explained.has(key) && !insideChanged(key)),
  ];

  // A tail that only one version has is a change even where nothing is drawn.
  const shorter = Math.min(before.duration, after.duration);
  const anywhere = times.map(
    (time, index) =>
      (duration - shorter > 0.05 && time >= shorter) ||
      [...painted.values(), ...boxes.values()].some((changed) => changed[index]),
  );
  return {
    ranges: toRanges(anywhere, times, duration),
    elements: listed
      .map(([key, changed]) => ({
        key,
        label: (afterByKey.get(key) ?? beforeByKey.get(key))?.label ?? key,
        ranges: toRanges(changed, times, duration),
      }))
      .toSorted((left, right) => (left.ranges[0]?.start ?? 0) - (right.ranges[0]?.start ?? 0)),
  };
}

/** The changed elements that are neither the asked-for element nor inside it. */
export function changesOutside(
  changes: VideoChanges,
  target: string,
  elements: ReadonlyArray<SurveyedElement>,
): ReadonlyArray<ChangedElement> {
  const parents = new Map(elements.map((element) => [element.key, element.parent]));
  return changes.elements.filter(({ key }) => {
    for (let at: string | null = key; at !== null; at = parents.get(at) ?? null) {
      if (at === target) return false;
    }
    return true;
  });
}

export const formatSeconds = (seconds: number) => {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${(seconds - minutes * 60).toFixed(2).padStart(5, "0")}`;
};

export const frameAt = (time: number, fps: number) => Math.round(time * fps);

/** One frame on from `time`, on the frame grid and inside the video. */
export function stepFrame(time: number, by: number, fps: number, duration: number): number {
  const last = Math.max(0, Math.ceil(duration * fps - 1e-6) - 1);
  return Math.min(last, Math.max(0, frameAt(time, fps) + by)) / fps;
}

export const elementLabel = (element: Pick<PickedElement, "id" | "tag">) =>
  element.id ? `#${element.id}` : element.tag;

/** The agent's instructions: read by a model, so they stay in English. */
export function videoAnnotation(input: {
  readonly id: string;
  readonly path: string;
  readonly element: PickedElement;
  readonly prompt: string;
  readonly time: number;
  readonly fps: number;
  readonly createdAt: string;
}): PreviewAnnotationPayload {
  const { element, path, time, fps } = input;
  const at = `${time.toFixed(2)}s (frame ${frameAt(time, fps)} at ${fps} fps)`;
  const pageTitle = `${path} at ${at}`;
  return {
    id: input.id,
    pageUrl: path,
    pageTitle,
    comment: [
      input.prompt.trim(),
      "",
      `This is about ${elementLabel(element)} in the HyperFrames video ${path}, seen at ${at}.`,
      "Change only that element, its styles and its animation. Keep every other element and its timing as they are.",
    ].join("\n"),
    elements: [
      {
        id: `${input.id}:element`,
        element: {
          pageUrl: path,
          pageTitle,
          tagName: element.tag,
          selector: element.key,
          htmlPreview: element.html,
          componentName: null,
          source: null,
          stack: [],
          styles: "",
          pickedAt: input.createdAt,
        },
        rect: element.rect,
      },
    ],
    regions: [],
    strokes: [],
    styleChanges: [],
    screenshot: null,
    createdAt: input.createdAt,
  };
}
