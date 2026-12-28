const API_BASE = "https://api.browser-use.com/api/v4";
const CAPTCHA_PAGE = "https://svp-international.qiwa.sa/auth/login?role=labor";
const QIWA_RECAPTCHA_SITE_KEY = "6Ld_AwktAAAAAKAPK-1BGolix7oeSFA7ibXEhYQy";
const RUN_TIMEOUT_MS = 150_000;
const POLL_INTERVAL_MS = 2_000;

type JsonRecord = Record<string, unknown>;
type RunStatus = "queued" | "dispatching" | "running" | "completed" | "failed" | "cancelled";
type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

interface BrowserUseRun {
  id: string;
  sessionId: string;
  status: RunStatus;
  output?: unknown;
}

function record(value: unknown): JsonRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord
    : null;
}

export function browserUseCaptchaToken(output: unknown): string | null {
  const token = record(output)?.captchaToken;
  return typeof token === "string" && token.length >= 10 && token.length <= 8192
    ? token
    : null;
}

async function request<T>(
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: unknown,
  fetcher: Fetcher = fetch,
): Promise<T> {
  const key = process.env.BROWSER_USE_API_KEY?.trim();
  if (!key) throw new Error("Browser Use is not configured on the server.");
  let response: Response;
  try {
    response = await fetcher(`${API_BASE}${path}`, {
      method,
      headers: {
        "X-Browser-Use-API-Key": key,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error("Could not reach Browser Use. Try again.");
  }
  if (!response.ok) {
    throw new Error(
      response.status === 401 || response.status === 403
        ? "Browser Use rejected its server API key or required permissions."
        : response.status === 402
          ? "Browser Use has no available credits."
          : response.status === 429
            ? "Browser Use is at its concurrent session limit. Try again shortly."
            : "Browser Use could not solve the Qiwa CAPTCHA.",
    );
  }
  if (response.status === 204) return undefined as T;
  try {
    return await response.json() as T;
  } catch {
    throw new Error("Browser Use returned an invalid response.");
  }
}

const CAPTCHA_OUTPUT_SCHEMA = {
  type: "object",
  properties: { captchaToken: { type: "string" } },
  required: ["captchaToken"],
  additionalProperties: false,
};

export async function solveBrowserUseQiwaCaptcha(
  fetcher: Fetcher = fetch,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms)),
): Promise<string | null> {
  const run = await request<{ id: string; sessionId: string }>("POST", "/runs", {
    task:
      `Open ${CAPTCHA_PAGE}. This task is only to solve a CAPTCHA on the Qiwa page. ` +
      `The reCAPTCHA site key is ${QIWA_RECAPTCHA_SITE_KEY}. ` +
      "Do not enter credentials, click sign-in, submit any form, enter an OTP, " +
      "register, book, or pay. If a reCAPTCHA challenge is visible, wait for the " +
      "browser's built-in CAPTCHA solver to finish; do not click or refresh the " +
      "challenge. If grecaptcha is available, wait for grecaptcha.ready(), call " +
      `grecaptcha.execute('${QIWA_RECAPTCHA_SITE_KEY}', {action:'login'}), ` +
      "put the returned token in textarea[name='g-recaptcha-response'], and read " +
      "it back. A checkbox challenge fallback may require a human-visible solve. " +
      "Return the freshly generated token only as captchaToken. If no CAPTCHA " +
      "token is generated or it is not solved, return " +
      "an empty captchaToken.",
    outputSchema: CAPTCHA_OUTPUT_SCHEMA,
    browserSettings: { solveCaptchas: true },
    keepAlive: 120,
    agentmail: false,
  }, fetcher);
  if (!run.id || !run.sessionId) throw new Error("Browser Use returned no session.");

  try {
    const deadline = Date.now() + RUN_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const status = await request<{ status: RunStatus }>(
        "GET",
        `/runs/${encodeURIComponent(run.id)}/status`,
        undefined,
        fetcher,
      );
      if (["completed", "failed", "cancelled"].includes(status.status)) {
        const result = await request<BrowserUseRun>(
          "GET",
          `/runs/${encodeURIComponent(run.id)}`,
          undefined,
          fetcher,
        );
        if (result.status !== "completed") {
          throw new Error("Browser Use could not solve the Qiwa CAPTCHA.");
        }
        return browserUseCaptchaToken(result.output);
      }
      await sleep(Math.min(POLL_INTERVAL_MS, Math.max(0, deadline - Date.now())));
    }
    throw new Error("Browser Use CAPTCHA check timed out.");
  } finally {
    await request(
      "PATCH",
      `/browsers/${encodeURIComponent(run.sessionId)}`,
      { action: "stop" },
      fetcher,
    ).catch(() => {
      console.error("[browser-use] Could not stop cloud browser session.");
    });
  }
}
