// The theme is in reach on every page: beside the notifications in the app's
// top bar (user, 2026-12-18), not only in Settings → Appearance.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("the app's top bar", () => {
  it("has the theme picker beside the notifications", () => {
    const layout = readFileSync("src/components/AppLayout.tsx", "utf8");
    expect(layout).toMatch(/<NotificationBell \/>\s*\{\/\*[\s\S]*?\*\/\}\s*<ThemeToggle /);
  });
});
