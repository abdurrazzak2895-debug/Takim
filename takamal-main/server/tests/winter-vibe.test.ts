import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const theme = readFileSync(new URL("../../client/src/theme.css", import.meta.url), "utf8");
const winter = theme.slice(theme.indexOf("/* Winter vibe"));
const app = readFileSync(new URL("../../client/src/App.tsx", import.meta.url), "utf8");

describe("winter vibe (premium snow/frost/tree, navy/blue)", () => {
  test("icy surface tints keep navy text and accent", () => {
    expect(theme).toContain("--bg: #e9f1f9");
    expect(theme).toContain("--border: #cbdcee");
    expect(theme).toContain("--text: #0a1f45");
    expect(theme).toContain("--accent: #0b2a5b");
    expect(theme).toContain("--nav-bg: #0a1f45");
  });

  test("snow is decorative only and sits below interactive chrome", () => {
    expect(winter).toContain("body::before");
    expect(winter).toContain("body::after");
    expect(winter).toContain("position: fixed");
    expect(winter).toContain("pointer-events: none");
    // Below header (20), sidebar/notice (30), drawer/price bar (40), modals (50).
    expect(winter).toContain("z-index: 15");
    expect(winter).not.toContain("z-index: 5");
  });

  test("snow uses transform-only tiled dots, no JS/images/blur cost", () => {
    expect(winter).toContain("radial-gradient(circle");
    expect(winter).toContain("background-size: 240px 240px");
    expect(winter).toContain("background-size: 360px 360px");
    expect(winter).toContain("@keyframes veo-snow-fall");
    expect(winter).toContain("translate3d(18px, 240px, 0)");
    expect(winter).toContain("translate3d(-24px, 360px, 0)");
    expect(winter).not.toContain("url(");
    expect(winter).not.toContain("blur(");
    expect(winter).not.toContain("will-change");
    // background-position appears only as static tile offsets, never animated.
    expect(winter).not.toMatch(/@keyframes[^}]*background/);
  });

  test("palette stays navy/sky, no holiday red/green", () => {
    expect(winter).toContain("rgba(14, 165, 233");
    expect(winter).toContain("#0a1f45");
    expect(winter).toContain("#bae6fd");
    expect(winter.toLowerCase()).not.toMatch(/#(dc2626|e5484d|16a34a|12a150)/);
  });

  test("accessibility: reduced motion, forced colours, print, mobile", () => {
    expect(winter).toContain("@media (prefers-reduced-motion: reduce)");
    expect(winter).toContain("animation: none");
    expect(winter).toContain("@media (forced-colors: active)");
    expect(winter).toContain("@media print");
    expect(winter).toContain("@media (max-width: 640px)");
  });
});

describe("premium snow visibility + winter tree", () => {
  test("flakes visible on light and navy: deep-sky + white, big soft near layer", () => {
    expect(winter).toContain("rgba(2, 132, 199");
    expect(winter).toContain("opacity: 0.85");
    expect(winter).toContain("opacity: 0.95");
    expect(winter).toContain("html::before");
    expect(winter).toContain("@keyframes veo-snow-sparkle");
    expect(winter).toContain("animation: veo-snow-fall 16s");
    expect(winter).toContain("animation: veo-snow-drift 20s");
  });

  test("winter tree only in empty spaces, decorative, lights twinkle safely", () => {
    expect(app).toContain("function WinterTree");
    expect(app).toContain('aria-hidden="true" focusable="false"');
    // Login empty navy sides + sidebar bottom, desktop only.
    expect(app).toContain("left-[3%] hidden h-64");
    expect(app).toContain("right-[4%] hidden h-44");
    expect(app).toContain("hidden justify-center pb-1 lg:flex");
    expect(winter).toContain(".veo-tree-light");
    expect(winter).toContain("@keyframes veo-tree-twinkle");
    expect(winter).toContain(".veo-winter-tree");
  });

  test("winter greeting is visible on login and dashboard shell", () => {
    expect(app).toContain("function WinterMessage");
    expect(app).toContain("Enjoy winter season with Takamul SVP Booking & Support BD");
    expect(app).toContain('<WinterMessage variant="login" />');
    expect(app).toContain('<WinterMessage variant="dashboard" />');
    expect(app).toContain("Snowflake");
    // Seasonal strip is decorative in print, like the snow/tree.
    expect(winter).toContain(".veo-winter-message");
  });
});
