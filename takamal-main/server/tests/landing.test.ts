import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../../client/src/App.tsx", import.meta.url), "utf8");
const landing = readFileSync(new URL("../../client/src/landing.tsx", import.meta.url), "utf8");
const html = readFileSync(new URL("../../client/index.html", import.meta.url), "utf8");
const build = readFileSync(new URL("../../client/build.mjs", import.meta.url), "utf8");
const theme = readFileSync(new URL("../../client/src/theme.css", import.meta.url), "utf8");
const server = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

describe("public agency landing at root, dashboard preserved", () => {
  test("root renders landing, /dashboard and /login render the dashboard flow", () => {
    expect(app).toContain('import { LandingPage } from "./landing";');
    expect(app).toContain('path === "/dashboard" || path === "/login" ? "dashboard" : "home"');
    expect(app).toContain('if (route === "home")');
    expect(app).toContain("<LandingPage />");
    expect(app).not.toContain("onOpenDashboard");
    expect(app).toContain("window.history.pushState");
    expect(app).toContain('window.addEventListener("popstate"');
    // Landing never calls the dashboard bootstrap; only /dashboard does.
    expect(app).toContain('enabled: !!token && route === "dashboard"');
  });

  test("dashboard login is preserved exactly, with a way back to the website", () => {
    expect(app).toContain("function AuthScreen({");
    expect(app).toContain("Agent dashboard — sign in to continue");
    expect(app).toContain('"Log In & Open Dashboard"');
    expect(app).toContain('"Create Account & Open Dashboard"');
    expect(app).toContain("Mobile number");
    expect(app).toContain("← Back to website");
    expect(app).toContain('onBackHome={() => navigate("/")}');
    // Panels still decide by role; logout returns to the website.
    expect(app).toContain('boot.data.user.role === "admin"');
    expect(app).toContain('navigate("/");');
  });

  test("landing is agency-first with the five named services", () => {
    expect(landing).toContain("Saudi, Kuwait o Serbia visa, GAMCA medical ar Takamol");
    expect(landing).toContain("Saudi Arabia Visa Process");
    expect(landing).toContain("Kuwait Visa Process");
    expect(landing).toContain('title: "Takamol"');
    expect(landing).toContain("GAMCA Medical Services");
    expect(landing).toContain("Serbia Visa");
    expect(landing).toContain("Amel Adi, Amel Manzil ar Family Visit");
    expect(landing).not.toContain("Umrah & Hajj");
    expect(landing).not.toContain("SVP Registration");
    expect(landing).toContain("+880 1616-303097");
    expect(landing).not.toContain("48 Shaha Tower");
    // No prices or invented proof.
    expect(landing).not.toContain("৳");
    expect(landing.toLowerCase()).not.toContain("guarantee");
    expect(landing.toLowerCase()).not.toContain("testimonial");
  });

  test("landing and login share the Takamul brand and Facebook page", () => {
    const brand = readFileSync(new URL("../../client/src/BrandLogo.tsx", import.meta.url), "utf8");
    expect(brand).toContain("Takamul SVP Booking & Support BD");
    expect(brand).toContain("https://www.facebook.com/share/1JWsm8rVU9/");
    for (const page of [landing, app]) {
      expect(page).toContain("<BrandLogo");
      expect(page).toContain("href={facebookUrl}");
      expect(page).toContain("Facebook: Takamul SVP Booking & Support BD");
    }
  });

  test("website has no snow decoration; dashboard winter stays separate", () => {
    expect(landing).toContain('className="veo-landing ');
    expect(landing).not.toContain("Snowflake");
    expect(landing.toLowerCase()).not.toContain("winter");
    expect(landing).not.toContain("veo-winter-tree");
    expect(landing).not.toContain("LandingTree");
    expect(theme).toContain("html:has(.veo-landing)::before");
    expect(theme).toContain("body:has(.veo-landing)::before");
    expect(theme).toContain("body:has(.veo-landing)::after");
    // Global dashboard/login snow definitions themselves remain.
    expect(theme).toContain("@keyframes veo-snow-fall");
    expect(theme).toContain(".veo-landing-section");
    expect(theme).toContain("scroll-margin-top: 4.5rem");
  });

  test("Takamol Dashboard is highlighted and always opens a new tab", () => {
    expect(landing).toContain('const DASHBOARD_HREF = "/dashboard";');
    expect(landing).toContain("function TakamolDashboardLink");
    expect(landing).toContain("href={DASHBOARD_HREF}");
    expect(landing).toContain('target="_blank"');
    expect(landing).toContain('rel="noopener noreferrer"');
    expect(landing).toContain("Takamol Dashboard — new tab-e khulbe");
    expect(landing).toContain("ExternalLink");
    expect(landing).toContain("highlighted: true");
    expect(landing).toContain("border-2 border-[#0ea5e9]");
    expect(landing).toContain("shadow-[0_14px_36px_rgba(14,165,233,0.45)]");
    // Header, hero, agency card, Takamol card, dashboard card,
    // how-it-works and footer all use the same new-tab link.
    expect(landing.split("<TakamolDashboardLink").length - 1).toBeGreaterThanOrEqual(7);
    expect(landing).not.toContain("onClick={onOpenDashboard}");
  });

  test("deep links keep working: absolute assets, agency title/meta", () => {
    expect(build).toContain('href="/assets/theme.css"');
    expect(build).toContain('src="/assets/${jsName}"');
    expect(build).not.toContain('href="./assets/theme.css"');
    expect(html).toContain("Takamul SVP Booking &amp; Support BD");
    expect(html).toContain("Saudi Arabia visa process, Kuwait visa process, Takamol, GAMCA medical services and Serbia visa");
    expect(app).toContain("Takamul SVP Booking & Support BD");
    expect(html).toContain('name="description"');
    // SPA fallback serves index.html as HTML on /dashboard deep links.
    expect(server).toContain("servedPath = join(DIST, \"index.html\")");
    expect(server).toContain("const ext = servedPath.slice");
    // HyperPay warm-up for the dashboard payment page stays.
    expect(html).toContain('rel="preconnect" href="https://eu-prod.oppwa.com"');
  });
});
