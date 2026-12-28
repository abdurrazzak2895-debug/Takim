import { describe, expect, test } from "bun:test";
import {
  browserUseCaptchaToken,
  solveBrowserUseQiwaCaptcha,
} from "../src/browser-use";

describe("Browser Use Qiwa CAPTCHA handling", () => {
  test("accepts only a bounded CAPTCHA response token", () => {
    expect(browserUseCaptchaToken({ captchaToken: "valid-captcha-response" }))
      .toBe("valid-captcha-response");
    expect(browserUseCaptchaToken({ captchaToken: "" })).toBeNull();
    expect(browserUseCaptchaToken({ captchaToken: "short" })).toBeNull();
    expect(browserUseCaptchaToken({ accessToken: "must-not-be-used" })).toBeNull();
  });

  test("requests a CAPTCHA-only run without sending Qiwa credentials", async () => {
    const originalKey = process.env.BROWSER_USE_API_KEY;
    process.env.BROWSER_USE_API_KEY = "test-key";
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const fetcher = async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const body = typeof init?.body === "string"
        ? JSON.parse(init.body) as Record<string, unknown>
        : undefined;
      calls.push({ url, body });
      if (url.endsWith("/runs")) {
        return Response.json({ id: "run-1", sessionId: "session-1" });
      }
      if (url.endsWith("/runs/run-1/status")) {
        return Response.json({ status: "completed" });
      }
      if (url.endsWith("/runs/run-1")) {
        return Response.json({
          id: "run-1", sessionId: "session-1", status: "completed",
          output: { captchaToken: "valid-captcha-response" },
        });
      }
      return new Response(null, { status: 204 });
    };
    try {
      await expect(solveBrowserUseQiwaCaptcha(fetcher, async () => {}))
        .resolves.toBe("valid-captcha-response");
      const runBody = calls[0]?.body;
      expect(runBody).toBeDefined();
      expect(runBody?.secretBindings).toBeUndefined();
      expect(runBody?.email).toBeUndefined();
      expect(runBody?.password).toBeUndefined();
      expect(runBody?.otp).toBeUndefined();
      expect(runBody?.task).toContain("Do not enter credentials");
      expect(runBody?.task).toContain("enter an OTP");
      expect(runBody?.task).toContain("6Ld_AwktAAAAAKAPK-1BGolix7oeSFA7ibXEhYQy");
      expect(runBody?.task).toContain("grecaptcha.execute");
      expect(calls.at(-1)?.url).toEndWith("/browsers/session-1");
    } finally {
      if (originalKey === undefined) delete process.env.BROWSER_USE_API_KEY;
      else process.env.BROWSER_USE_API_KEY = originalKey;
    }
  });
});
