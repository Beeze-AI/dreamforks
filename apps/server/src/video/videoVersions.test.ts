import { describe, expect, it } from "vite-plus/test";

import { type RecordedVersion, standaloneCompositionId, videoVersions } from "./videoVersions.ts";

const recorded = (
  tree: string,
  createdAtMs: number,
  source: RecordedVersion["source"],
): RecordedVersion => ({ ref: `refs/${createdAtMs}`, tree, createdAtMs, source });

describe("videoVersions", () => {
  it("lists what is on disk first and folds neighbours with the same content", () => {
    const versions = videoVersions(
      [
        recorded("b", 30, { _tag: "turn", turn: 2 }),
        recorded("a", 10, { _tag: "start" }),
        recorded("a", 20, { _tag: "turn", turn: 1 }),
        recorded("a", 40, { _tag: "saved" }),
      ],
      { tree: "c", nowMs: 50 },
    );
    expect(versions.map(({ tree, source }) => [tree, source._tag])).toEqual([
      ["c", "unsaved"],
      ["a", "saved"],
      ["b", "turn"],
      ["a", "start"],
    ]);
  });

  it("names what is on disk after the turn that made it", () => {
    const versions = videoVersions([recorded("b", 30, { _tag: "turn", turn: 2 })], {
      tree: "b",
      nowMs: 50,
    });
    expect(versions).toEqual([{ tree: "b", source: { _tag: "turn", turn: 2 }, createdAtMs: 30 }]);
  });
});

describe("standaloneCompositionId", () => {
  it.each([
    ['<body><div id="root" data-composition-id="moonrise"></div></body>', "moonrise"],
    ["<div class='a' data-composition-id='single'></div>", "single"],
    ['<template><div data-composition-id="part"></div></template>', null],
    ["<p>No video here</p>", null],
  ])("%s", (html, id) => {
    expect(standaloneCompositionId(html)).toBe(id);
  });
});
