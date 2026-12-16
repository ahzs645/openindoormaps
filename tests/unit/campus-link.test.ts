import assert from "node:assert/strict";
import test from "node:test";
import {
  CAMPUS_SOURCE,
  campusFloorForLevels,
  campusFloorChoices,
  campusLevelName,
  campusScopeDetail,
  campusProjectLink,
  campusViewerHash,
  matchesCampusSource,
  type CampusSelection,
} from "../../app/indoor-project/campus-link";

const from = "rm-311-df4c89e6b168"; // 04-126
const to = "rm-694-075d955d76e4"; // 04-258
const source = {
  modelSha256:
    "8c294549ee667ed7aba38f1f4f3a53514dae7544af97f0157ee8187dd8702178",
  roomsSha256:
    "fa8412e7c44aa16c083cb4dd5238a533c4dfeff62f818ae855bb0968c600a5a9",
};

function handoff(selection: CampusSelection) {
  const path = campusProjectLink(source, selection);
  assert.ok(path);
  const link = new URL(path, "https://example.test/");
  assert.equal(link.pathname, "/projects/campus");
  return campusViewerHash(link.search);
}

test("both UNBC source digests must match", () => {
  assert.deepEqual(CAMPUS_SOURCE, source);
  assert.ok(matchesCampusSource({ ...source, modelFileName: "renamed.rvt" }));
  for (const mismatch of [
    null,
    {},
    undefined,
    { ...source, modelSha256: "0".repeat(64) },
    { ...source, roomsSha256: "0".repeat(64) },
    { modelSha256: source.modelSha256 },
    { roomsSha256: source.roomsSha256 },
  ]) {
    assert.equal(matchesCampusSource(mismatch), false);
    assert.equal(campusProjectLink(mismatch, { from, to }), null);
  }
});

test("native floor clusters preserve the basement and separate reference surfaces", () => {
  for (const [floor, levelIds] of [
    ["1", [1_450_417, 311, 1_487_816, 1_425_915]],
    ["2", [694]],
    ["3", [400_176, 1_487_353]],
    ["4", [402_367]],
    ["B", [2_295_121]],
  ] as const) {
    assert.equal(campusFloorForLevels(levelIds), floor);
    for (const id of levelIds) assert.equal(campusFloorForLevels([id]), floor);
    assert.equal(
      handoff({ levelIds }),
      "#handoff?floor=" + floor + "&profile=walk",
    );
  }
  for (const ids of [
    [],
    [311, 694],
    [311, 9999],
    [1_466_293],
    [1_399_969],
    [407_620],
  ]) {
    assert.equal(campusFloorForLevels(ids), null);
    assert.equal(campusProjectLink(source, { levelIds: ids }), null);
  }
});

test("walking, avoid stairs and strict profile stay distinct", () => {
  for (const [mode, profile] of [
    ["public", "walk"],
    ["walk", "walk"],
    ["nosteps", "nosteps"],
    ["strict", "strict"],
    ["accessible", "strict"],
  ] as const) {
    assert.equal(
      handoff({ from, to, mode, levelIds: [694] }),
      "#handoff?from=" + from + "&to=" + to + "&profile=" + profile,
    );
  }
});

test("stable keys disambiguate duplicate labels, ramp landings and partial journeys", () => {
  const left = "rm-311-0850e3c8e4ce";
  const right = "rm-311-935a520f9690";
  assert.notEqual(handoff({ place: left }), handoff({ place: right }));
  assert.equal(
    handoff({ from, to: "" }),
    "#handoff?from=" + from + "&profile=walk",
  );
  assert.equal(
    handoff({ from: "", to }),
    "#handoff?to=" + to + "&profile=walk",
  );
  for (const place of [
    left,
    right,
    "landing:ramp:1587605:lower",
    "landing:07-239:2375155:upper",
    "landing:07-239:2374473:upper",
    "landing:local:07:311:08:1487816:1620957:1",
  ])
    assert.equal(
      handoff({ place, mode: "accessible" }),
      "#handoff?place=" + encodeURIComponent(place) + "&profile=strict",
    );
});

test("invalid links cannot request trial, permission, staff or arbitrary state", () => {
  assert.equal(campusViewerHash(""), "");
  for (const search of [
    "?from=04-126&profile=walk",
    "?place=landing:07-239:2375155:lower&profile=walk",
    "?place=landing:07-239:2374474:upper&profile=walk",
    "?to=" + to,
    "?from=" + from + "&to=" + to + "&profile=accessible",
    "?profile=walk&profile=strict",
    "?profile=strict&%70rofile=walk",
    "?profile=walk&from=" + from + "&from=" + to,
    "?profile=walk&place=" + from + "&to=" + to,
    "?profile=walk&floor=1&from=" + from,
    "?profile=walk&place=" + from + "&floor=1",
    "?profile=walk&place=" + from + "%26staff%3Dtrue",
    "?floor=0",
    "?floor=1.25",
    "?floor=5",
    "?floor=4#rotunda/up",
    "?from=" + "a".repeat(513),
  ])
    assert.equal(campusViewerHash(search), null, search);
  for (const field of [
    "trial",
    "oneTrial",
    "permission",
    "staff",
    "entry",
    "office",
    "closed",
    "avoidSills",
    "close1500",
    "close1600",
    "roomTransit",
    "unknown",
    "constructor",
    "__proto__",
  ]) {
    assert.equal(campusViewerHash("?profile=walk&" + field + "=1"), null);
    assert.equal(campusProjectLink(source, { from, to, [field]: true }), null);
  }
  assert.equal(campusProjectLink(source, { from, to, place: from }), null);
  for (const mode of ["debug", "accessible&permission=1", "", null, true]) {
    assert.equal(campusProjectLink(source, { mode } as CampusSelection), null);
  }
});

test("campus journeys open the origin floor, keeping short rises under their existing floor and the basement reachable", () => {
  const scopes = [
    { id: "basement", levelIds: [2_295_121] },
    { id: "split", levelIds: [1_487_816] },
    { id: "F3", levelIds: [400_176, 1_487_353] },
    { id: "F2", levelIds: [694] },
    { id: "F1", levelIds: [1_450_417, 311, 1_487_816, 1_425_915] },
    { id: "F4", levelIds: [402_367] },
    { id: "other", levelIds: [9000] },
  ];
  const original = JSON.stringify(scopes);
  assert.deepEqual(
    campusFloorChoices(scopes).main.map((s) => s.id),
    ["F1", "F2", "F3", "F4"],
  );
  assert.deepEqual(
    campusFloorChoices(scopes).other.map((s) => s.id),
    ["basement", "split", "other"],
  );
  assert.equal(campusFloorChoices(scopes).preferred?.id, "F1");
  assert.equal(campusFloorChoices(scopes, 1_487_816).preferred?.id, "F1");
  assert.equal(campusFloorChoices(scopes, 1_487_353).preferred?.id, "F3");
  assert.equal(campusFloorChoices(scopes, 2_295_121).preferred?.id, "basement");
  assert.equal(campusFloorChoices([]).preferred, undefined);
  assert.equal(JSON.stringify(scopes), original);
});

test("adjusted landings keep their campus-floor number and show the short rise", () => {
  assert.equal(campusLevelName(311), "Floor 1");
  assert.equal(
    campusLevelName(311, "rm-311-2054e6ddb852"),
    "Floor 1 · raised level (+1 m)",
  );
  assert.equal(campusLevelName(1_450_417), "Floor 1 · lower level (−1 m)");
  assert.equal(campusLevelName(1_487_353), "Floor 3 · upper level (+1.7 m)");
  assert.equal(campusLevelName(694), "Floor 2");
  assert.equal(campusLevelName(999), undefined);
  assert.equal(
    campusScopeDetail([1_425_915], "Floor 1.5"),
    "Floor 1 · reference level",
  );
  assert.equal(
    campusScopeDetail([311, 1_487_816, 1_450_417], "Floor 1"),
    "Floor 1 · occupied levels",
  );
});

test("the published four-floor menu opens occupied levels and preserves reference views", () => {
  const basement = { id: "B", levelIds: [2_295_121] };
  const main = { id: "F1", levelIds: [1_450_417, 311, 1_487_816] };
  const withReference = {
    id: "F1-all",
    levelIds: [...main.levelIds, 1_425_915],
  };
  const reference = { id: "ref", levelIds: [1_425_915] };
  const scopes = [
    basement,
    withReference,
    main,
    reference,
    { id: "F2", levelIds: [694] },
    { id: "F3", levelIds: [400_176, 1_487_353] },
    { id: "F4", levelIds: [402_367] },
  ];
  for (const list of [scopes, scopes.slice().reverse()]) {
    const choice = campusFloorChoices(list);
    assert.deepEqual(
      choice.main.map((s) => s.id),
      ["F1", "F2", "F3", "F4"],
    );
    assert.deepEqual(
      choice.other,
      list.filter((s) => [basement, withReference, reference].includes(s)),
    );
    assert.equal(choice.preferred, main);
    for (const level of main.levelIds)
      assert.equal(campusFloorChoices(list, level).preferred, main);
    assert.equal(campusFloorChoices(list, 1_425_915).preferred, reference);
    assert.equal(campusFloorChoices(list, 2_295_121).preferred, basement);
  }
  assert.equal(
    campusScopeDetail(withReference.levelIds, "Floor 1"),
    "Floor 1 · occupied levels and reference",
  );
  assert.deepEqual(campusFloorChoices([reference]).main, []);
  assert.equal(campusFloorChoices([reference]).preferred, reference);
});

test("only the two public approach keys can be visitor endpoints", () => {
  for (const place of ["approach:04-127:hall", "approach:04-420:hall"]) {
    assert.equal(
      handoff({ place }),
      "#handoff?place=" + encodeURIComponent(place) + "&profile=walk",
    );
    assert.equal(
      handoff({ from: place, to }),
      "#handoff?from=" +
        encodeURIComponent(place) +
        "&to=" +
        to +
        "&profile=walk",
    );
  }
  for (const place of [
    "approach:04-109:hall",
    "approach:04-118:hall",
    "approach:04-121:hall",
  ]) {
    assert.equal(
      handoff({ place }),
      "#handoff?place=" + encodeURIComponent(place) + "&profile=walk",
    );
    assert.equal(campusProjectLink(source, { from: place, to }), null);
    assert.equal(
      campusViewerHash("?to=" + encodeURIComponent(place) + "&profile=walk"),
      null,
    );
  }
  for (const key of [
    "approach:04-443:inside",
    "approach:04-127:room",
    "approach:04-128:hall",
    "approach:04-420:hall:staff",
    "approach:04-121:hall?permission=1",
  ])
    assert.equal(campusProjectLink(source, { place: key }), null);
});
