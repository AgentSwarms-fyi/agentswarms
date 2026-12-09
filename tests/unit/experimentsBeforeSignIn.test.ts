// The Experiments page does not ask the server for anything before it has a
// token, and a load that fails stops its spinner and says so.
//
// FOUND: every visit to /ml/experiments showed a red "That did not finish"
// over a raw validation error ("too_small" ... "accessToken"). The page reads
// the session itself, so its first render has no token yet; the panel asked
// for the list straight away with an empty one, which the server refuses,
// then asked again once the token came. A browser sweep of all 53 signed-in
// pages found no other page that sends an empty token on opening.
//
// The same sweep showed that a load which throws left "Loading experiments…"
// on screen for good: nothing caught it, so the spinner was never turned off.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The file with its comments taken out, so a sentence about the code is not the code. */
function code(file: string): string {
  return readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

const panel = code("src/components/ml/ExperimentsPanel.tsx");

/** From `start` to the first `end` after it. */
function between(src: string, start: string, end: string): string {
  const at = src.indexOf(start);
  expect(at, `not found: ${start}`).toBeGreaterThan(-1);
  const stop = src.indexOf(end, at);
  expect(stop, `not found after ${start}: ${end}`).toBeGreaterThan(at);
  return src.slice(at, stop + end.length);
}

const load = between(panel, "const load = useCallback(", "}, [listFn, signedIn]);");
const runs = between(panel, "if (!selected || !signedIn)", "}, [selected, runsFn, signedIn]);");

describe("the experiments list", () => {
  it("is not asked for until there is a token", () => {
    const guard = load.indexOf("if (!signedIn) return;");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(load.indexOf("listFn("));
  });

  it("keeps 'Loading experiments…' up while the session is read, not an empty page", () => {
    // The guard returns before `finally`, so `loading` stays true until then.
    expect(load.indexOf("if (!signedIn) return;")).toBeLessThan(load.indexOf("try {"));
    expect(panel).toMatch(/const \[loading, setLoading\] = useState\(true\);/);
  });

  it("says so when the call throws, and stops the spinner either way", () => {
    expect(load).toMatch(
      /\} catch \(e\) \{\s*reportFailure\("load the experiments", e\);\s*\} finally \{\s*setLoading\(false\);\s*\}/,
    );
  });
});

describe("the runs of the experiment picked", () => {
  it("are not asked for without a token either (signed out in another tab)", () => {
    expect(runs).toMatch(/^if \(!selected \|\| !signedIn\) return setRuns\(\[\]\);/);
    expect(runs.indexOf("return setRuns([]);")).toBeLessThan(runs.indexOf("runsFn("));
  });

  it("say so when the call throws, and stop their spinner, unless another pick replaced them", () => {
    expect(runs).toMatch(
      /\} catch \(e\) \{\s*if \(live\) reportFailure\("load the runs", e\);\s*\} finally \{\s*if \(live\) setLoadingRuns\(false\);\s*\}/,
    );
  });
});
