import test from "node:test";
import assert from "node:assert/strict";
import { CAMPUS_SOURCE } from "../../app/indoor-project/campus-link";
import { campusHostPath } from "../../app/indoor-project/campus-host-link";

const original = {
  source: CAMPUS_SOURCE,
  start: "rm-311-df4c89e6b168",
  end: "rm-694-075d955d76e4",
  mode: "accessible" as const,
  central: "nosteps" as const,
};

test("internal campus links preserve endpoints and profiles under root, subfolder and portable Pages hosting", () => {
  for (const base of ["/", "/openindoormaps/", "./"]) {
    const page = new URL(
      "https://maps.test/portable/index.html#/projects/visitor",
    );
    for (const target of ["visitor", "indoor"] as const) {
      const path = campusHostPath(target, base, original);
      const { pathname, searchParams: q } = new URL(path, page);
      assert.equal(pathname, "/projects/" + target);
      assert.equal(q.get("from"), original.start);
      assert.equal(q.get("to"), original.end);
      assert.equal(q.get("central"), "nosteps");
      assert.equal(q.get("accessible"), "1");
      assert.equal(q.has("package"), target === "indoor");
      assert.equal(q.has("paths"), target === "indoor");
      assert.equal(
        new URL(q.get("manifest")!, page).pathname,
        (base === "./" ? "/portable/" : base) + "data/unbc/manifest.json",
      );
      if (target === "indoor")
        assert.equal(
          new URL(q.get("package")!, page).pathname,
          (base === "./" ? "/portable/" : base) + "data/unbc-full/project.json",
        );
    }
  }
});

test("host transitions carry no consent and never select keys from another map", () => {
  const extra = {
    ...original,
    trial: true,
    permission: true,
    staff: true,
    allowOtherRoomTransit: true,
  };
  const get = (path: string) =>
    new URL(path, "https://maps.test/").searchParams;
  const q = get(campusHostPath("indoor", "/", extra, false));
  for (const field of [
    "trial",
    "permission",
    "staff",
    "roomTransit",
    "manifest",
  ])
    assert.ok(!q.has(field));
  const fromOnly = get(
    campusHostPath("visitor", "/", { ...original, end: "", central: null }),
  );
  assert.ok(!fromOnly.has("to") && !fromOnly.has("central"));
  assert.equal(fromOnly.get("from"), original.start);
  assert.equal(fromOnly.get("accessible"), "1");
  for (const unsafe of [
    { ...original, source: {} },
    { ...original, start: "04-126" },
    { ...original, start: original.start + "&roomTransit=1" },
  ])
    assert.deepEqual(
      [...get(campusHostPath("visitor", "/", unsafe)).keys()],
      ["manifest"],
    );
});
