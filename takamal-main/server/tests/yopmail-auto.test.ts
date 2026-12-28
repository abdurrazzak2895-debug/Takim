import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..");
const actions = readFileSync(join(root, "server/src/actions.ts"), "utf8");
const app = readFileSync(join(root, "client/src/App.tsx"), "utf8");
const panel = app.slice(
  app.indexOf("function QiwaLoginPanel"),
  app.indexOf("// ---------- candidate list"),
);

describe("manual OTP only (auto connect removed)", () => {
  test("no inbox reader, checkbox, payload, or auto-submit path", () => {
    // Inbox-reader module deleted in staging; no code path may
    // import or call it again (asserted via actions/panel below).
    for (const text of [actions, panel]) {
      expect(text).not.toContain("Auto connect");
      expect(text).not.toContain("autoConnect");
      expect(text).not.toContain("yopmail-auto");
      expect(text).not.toContain("prepareYopmailAuto");
      expect(text).not.toContain("finishYopmailAuto");
      expect(text).not.toContain("waitForNewOtp");
      expect(text).not.toContain("snapshotMessageIds");
    }
    expect(panel).toContain("Send OTP via Qiwa");
    expect(panel).toContain("I already have the code");
    expect(panel).toContain("Sending code…");
    expect(actions).toContain("OTP is manual only");
  });

  test("OTP send starts without inbox snapshot or duplicate config load", () => {
    // Login: config + known candidate local reads in parallel.
    expect(actions).toContain(
      "const [upstreamState, known] = await Promise.all([",
    );
    // Reboot: credential + config in parallel, config passed through
    // instead of being re-read/decrypted inside startT2hubLogin.
    expect(actions).toContain(
      "const [cred, upstreamState] = await Promise.all([",
    );
    expect(actions).toContain("forceConnect: true, configState: upstreamState");
    // Pending-save encryption runs while upstream connect runs.
    expect(actions).toContain("const passwordEncPromise = (async () =>");
    expect(actions).toContain("const passwordEnc = await passwordEncPromise;");
  });

  test("passenger poll is fast early, then backs off", () => {
    expect(actions).toContain("const attempts = opts.attempts ?? 16;");
    expect(actions).toContain(
      "i <= 2 ? 500 : i <= 4 ? 750 : i <= 6 ? 1000 : i <= 8 ? 1500 : 2000",
    );
    expect(actions).toContain(
      "await new Promise((r) => setTimeout(r, pollDelayMs(i)))",
    );
    expect(actions).not.toContain(
      "if (i > 0) await new Promise((r) => setTimeout(r, 2000));\n    const got = await t2hubCallApi",
    );
    // Verify/token connected proof keeps a similar total window at
    // the faster cadence; proof is still login.status connected.
    expect(actions).toContain(
      "t2hubPollPassenger(config, passenger, { attempts: 16, waitConnected: true })",
    );
    expect(actions).toContain("if (!passenger.connected) {");
    // Reboot disconnect-confirm checks every 500ms.
    expect(actions).toContain("for (let i = 0; i < 10 && passenger.loginStatus");
    expect(actions).toContain(
      "if (i > 0) await new Promise((r) => setTimeout(r, 500));",
    );
  });
});
