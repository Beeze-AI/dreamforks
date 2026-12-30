import { describe, expect, it } from "vite-plus/test";

import type { SurveyedElement } from "./videoFrameMessages";
import { changesOutside, compareVersions, sampleTimes, stepFrame } from "./videoPanel.logic";

type Look = readonly [string, string] | null;

const element = (key: string, parent: string | null, looks: ReadonlyArray<Look>) =>
  ({ key, parent, label: key, looks }) as unknown as SurveyedElement;
const same: ReadonlyArray<Look> = [
  ["p", "b"],
  ["p", "b"],
  ["p", "b"],
];
const times = [0, 1, 2];
const version = (elements: ReadonlyArray<SurveyedElement>, duration = 3) => ({
  elements,
  duration,
});

describe("compareVersions", () => {
  it("names the element whose paint changed and the seconds it did", () => {
    const changes = compareVersions(
      version([element("#root", null, same), element("#moon", "#root", same)]),
      version([
        element("#root", null, same),
        element("#moon", "#root", [
          ["p", "b"],
          ["other", "b"],
          ["p", "b"],
        ]),
      ]),
      times,
    );
    expect(changes).toEqual({
      ranges: [{ start: 1, end: 2 }],
      elements: [{ key: "#moon", label: "#moon", ranges: [{ start: 1, end: 2 }] }],
    });
  });

  it("counts the seconds an element was resized as well as repainted", () => {
    const changes = compareVersions(
      version([element("#moon", null, same)]),
      version([
        element("#moon", null, [
          ["p", "b"],
          ["other", "b"],
          ["p", "bigger"],
        ]),
      ]),
      times,
    );
    expect(changes.elements[0]?.ranges).toEqual([{ start: 1, end: 3 }]);
  });

  it("does not blame a parent that only grew with the changed child", () => {
    const grown: ReadonlyArray<Look> = same.map(() => ["p", "wider"]);
    const changes = compareVersions(
      version([element("#card", null, same), element("#title", "#card", same)]),
      version([
        element("#card", null, grown),
        element(
          "#title",
          "#card",
          same.map(() => ["new text", "wider"]),
        ),
      ]),
      times,
    );
    expect(changes.elements.map(({ key }) => key)).toEqual(["#title"]);
  });

  it("lists added and removed elements, and marks a longer ending", () => {
    const changes = compareVersions(
      version([element("#old", null, [["p", "b"], null, null])], 2),
      version([element("#new", null, [null, ["p", "b"], null])], 3),
      times,
    );
    expect(changes.elements.map(({ key }) => key)).toEqual(["#old", "#new"]);
    expect(changes.ranges).toEqual([{ start: 0, end: 3 }]);
  });
});

describe("changesOutside", () => {
  it("accepts changes inside the asked-for element and reports the rest", () => {
    const elements = [
      element("#card", null, same),
      element("#title", "#card", same),
      element("#sky", null, same),
    ];
    const ranges = [{ start: 0, end: 1 }];
    const changes = {
      ranges,
      elements: [
        { key: "#title", label: "#title", ranges },
        { key: "#sky", label: "#sky", ranges },
      ],
    };
    expect(changesOutside(changes, "#card", elements).map(({ key }) => key)).toEqual(["#sky"]);
  });
});

describe("time", () => {
  it("samples inside the video and caps long ones", () => {
    expect(sampleTimes(0.3)).toEqual([0, 0.1, 0.2]);
    expect(sampleTimes(600)).toHaveLength(150);
  });

  it("steps on the frame grid and stops at both ends", () => {
    expect(stepFrame(1.01, 1, 30, 5)).toBeCloseTo(31 / 30);
    expect(stepFrame(0, -1, 30, 5)).toBe(0);
    expect(stepFrame(4.99, 1, 30, 5)).toBeCloseTo(149 / 30);
  });
});
