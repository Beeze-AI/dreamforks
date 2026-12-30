import * as Schema from "effect/Schema";

/**
 * What apps/server/src/video/videoBridge.raw.js sends from inside a video's frame. A video's own
 * scripts run in that frame too, so every message is checked.
 */
const Rect = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
export type FrameRect = typeof Rect.Type;

const PickedElement = Schema.Struct({
  key: Schema.String,
  id: Schema.NullOr(Schema.String),
  tag: Schema.String,
  text: Schema.String,
  html: Schema.String,
  rect: Rect,
});
export type PickedElement = typeof PickedElement.Type;

/** The element under a point and what it sits in, innermost first. */
const Hit = Schema.Struct({
  chain: Schema.NonEmptyArray(PickedElement),
  selected: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type FrameHit = typeof Hit.Type;

const Clip = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  kind: Schema.String,
  start: Schema.Finite,
  duration: Schema.Finite,
  track: Schema.Finite,
});
export type FrameClip = typeof Clip.Type;

/** An element's look at each sampled time: a hash of its paint and one of its box, or hidden. */
const Look = Schema.NullOr(Schema.Tuple([Schema.Finite, Schema.Finite]));
const SurveyedElement = Schema.Struct({
  key: Schema.String,
  parent: Schema.NullOr(Schema.String),
  label: Schema.String,
  looks: Schema.Array(Look),
});
export type SurveyedElement = typeof SurveyedElement.Type;

const source = Schema.Literal("dreamforks-frame");
const FrameMessage = Schema.Union([
  Schema.Struct({
    source,
    type: Schema.Literal("ready"),
    width: Schema.Finite.check(Schema.isGreaterThan(0)),
    height: Schema.Finite.check(Schema.isGreaterThan(0)),
    fps: Schema.Finite.check(Schema.isGreaterThan(0)),
    duration: Schema.Finite.check(Schema.isGreaterThan(0)),
    clips: Schema.Array(Clip),
  }),
  Schema.Struct({ source, type: Schema.Literal("failed") }),
  Schema.Struct({ source, type: Schema.Literal("trouble"), message: Schema.String }),
  Schema.Struct({
    source,
    type: Schema.Literal("state"),
    time: Schema.Finite,
    playing: Schema.Boolean,
    trackedRect: Schema.NullOr(Rect),
  }),
  Schema.Struct({
    source,
    type: Schema.Literal("picked"),
    requestId: Schema.String,
    hit: Schema.NullOr(Hit),
  }),
  Schema.Struct({
    source,
    type: Schema.Literal("sampled"),
    requestId: Schema.String,
    elements: Schema.Array(SurveyedElement),
  }),
]);
export type FrameMessage = typeof FrameMessage.Type;
export type FrameReady = Extract<FrameMessage, { type: "ready" }>;
export const decodeFrameMessage = Schema.decodeUnknownOption(FrameMessage);

export type FrameCommand =
  | { readonly type: "play" | "pause" }
  | { readonly type: "seek"; readonly time: number }
  | { readonly type: "mute"; readonly muted: boolean }
  | {
      readonly type: "pick";
      readonly requestId: string;
      readonly x: number;
      readonly y: number;
    }
  | { readonly type: "pick-key"; readonly requestId: string; readonly key: string }
  | { readonly type: "track"; readonly key: string | null }
  | {
      readonly type: "sample";
      readonly requestId: string;
      readonly times: ReadonlyArray<number>;
    };
