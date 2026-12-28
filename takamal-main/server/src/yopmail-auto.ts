// Yopmail-only Auto connect inbox reader.
//
// Yopmail has no official inbox-read API. This follows the same
// public webmail session the browser uses (cookies + yp/yj webmail
// parameters), server-side only. It never solves or bypasses a
// captcha: a captcha/blocked/changed page is an honest failure and
// the caller falls back to the manual OTP box. OTP codes are never
// logged or returned to the browser by this module's caller.

export type YopmailMessage = {
  id: string;
  sender: string;
  subject: string;
  text: string;
};

export type YopmailAutoErrorCode =
  | "not_yopmail"
  | "captcha"
  | "blocked"
  | "parse"
  | "network"
  | "timeout";

export class YopmailAutoError extends Error {
  readonly code: YopmailAutoErrorCode;

  constructor(code: YopmailAutoErrorCode, message: string) {
    super(message);
    this.name = "YopmailAutoError";
    this.code = code;
  }
}

type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

const YOPMAIL_BASE = "https://yopmail.com";
const YOPMAIL_TIMEOUT_MS = 10_000;
const YOPMAIL_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/126.0 Safari/537.36";

export function isYopmailEmail(email: string): boolean {
  return yopmailUsername(email) !== null;
}

export function yopmailUsername(email: string): string | null {
  const match = email.trim().toLowerCase().match(
    /^([a-z0-9][a-z0-9._-]{0,63})@yopmail\.com$/,
  );
  return match?.[1] ?? null;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

export function yopmailHtmlToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|tr|li|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s+/g, "\n")
    .trim();
}

function attrValue(tag: string, name: string): string {
  const match = tag.match(
    new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"),
  );
  return decodeHtmlEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? "");
}

function spanText(html: string, className: string): string {
  const spans = html.matchAll(/<span\b[^>]*>[\s\S]*?<\/span>/gi);
  for (const span of spans) {
    const openTag = span[0].match(/^<span\b[^>]*>/i)?.[0] ?? "";
    const classes = attrValue(openTag, "class").split(/\s+/);
    if (classes.includes(className)) return yopmailHtmlToText(span[0]);
  }
  return "";
}

export function parseYopmailInbox(html: string): YopmailMessage[] {
  const starts: Array<{ index: number; id: string }> = [];
  for (const match of html.matchAll(/<div\b[^>]*>/gi)) {
    const tag = match[0];
    const classes = attrValue(tag, "class").split(/\s+/).filter(Boolean);
    const id = attrValue(tag, "id").trim();
    if (id && classes.includes("m")) {
      starts.push({ index: match.index ?? 0, id });
    }
  }
  return starts.map((start, i) => {
    const end = starts[i + 1]?.index ?? Math.min(html.length, start.index + 6000);
    const chunk = html.slice(start.index, end);
    return {
      id: start.id,
      sender: spanText(chunk, "lmf"),
      subject: spanText(chunk, "lms"),
      text: yopmailHtmlToText(chunk),
    };
  });
}

export function extractYopmailOtp(text: string): string | null {
  const plain = yopmailHtmlToText(text);
  const contextual = [
    /(?:verification\s+code|one[- ]time\s+(?:password|code)|otp|code)\D{0,48}?(\d{6})(?!\d)/i,
    /(?<!\d)(\d{6})(?!\d)\D{0,48}?(?:verification\s+code|one[- ]time\s+(?:password|code)|otp|code)\b/i,
  ];
  for (const pattern of contextual) {
    const code = plain.match(pattern)?.[1];
    if (code) return code;
  }
  const standalone = [
    ...new Set(
      [...plain.matchAll(/(?<!\d)(\d{6})(?!\d)/g)].map((m) => m[1] as string),
    ),
  ];
  // A lone 6-digit number is usable; several different numbers are
  // ambiguous (dates, ids, passport fragments) and must not be
  // guessed into a login attempt.
  return standalone.length === 1 ? standalone[0] ?? null : null;
}

export function yopmailCaptchaDetected(html: string): boolean {
  const plain = yopmailHtmlToText(html).toLowerCase();
  // The normal webmail shell mentions captcha scripts/keys even when
  // no challenge is shown, so only an actual challenge counts.
  return (
    /verify (?:that )?you are (?:a )?human/.test(plain) ||
    /are you (?:a )?human/.test(plain) ||
    /complete the captcha/.test(plain) ||
    /enter the captcha/.test(plain) ||
    /captcha (?:required|challenge|verification)/.test(plain) ||
    /class=["'][^"']*(?:g-recaptcha|h-captcha|cf-turnstile)/i.test(html)
  );
}

function extractYp(html: string): string {
  for (const match of html.matchAll(/<input\b[^>]*>/gi)) {
    if (attrValue(match[0], "name") === "yp") {
      return attrValue(match[0], "value");
    }
  }
  return "";
}

function extractVersion(html: string): string {
  return html.match(/\/ver\/([0-9.]+)\/webmail\.js/i)?.[1] ?? "";
}

function extractYj(script: string): string {
  return script.match(/value\+'&yj=([0-9a-zA-Z]*)&v='/)?.[1] ?? "";
}

function dhakaTimeCookie(): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const hour = parts.find((p) => p.type === "hour")?.value ?? "00";
  const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${hour}:${minute}`;
}

export class YopmailInboxSession {
  readonly username: string;
  private readonly fetchImpl: FetchLike;
  private readonly cookies = new Map<string, string>();
  private yp = "";
  private yj = "";
  private version = "";
  private initialized = false;

  constructor(email: string, fetchImpl: FetchLike = fetch) {
    const username = yopmailUsername(email);
    if (!username) {
      throw new YopmailAutoError(
        "not_yopmail",
        "Auto connect sudhu Yopmail email-e hobe.",
      );
    }
    this.username = username;
    this.fetchImpl = fetchImpl;
  }

  private storeCookies(headers: Headers): void {
    const withGetSetCookie = headers as Headers & {
      getSetCookie?: () => string[];
    };
    const raw =
      typeof withGetSetCookie.getSetCookie === "function"
        ? withGetSetCookie.getSetCookie()
        : headers.get("set-cookie")
          ? [headers.get("set-cookie") as string]
          : [];
    for (const line of raw) {
      const pair = line.split(";", 1)[0] ?? "";
      const eq = pair.indexOf("=");
      if (eq > 0) {
        this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
    }
  }

  private async request(
    path: string,
    init: RequestInit = {},
  ): Promise<{ status: number; text: string }> {
    const headers = new Headers(init.headers);
    headers.set("accept", "text/html,application/xhtml+xml,*/*;q=0.8");
    headers.set("accept-language", "en-US,en;q=0.9");
    headers.set("user-agent", YOPMAIL_USER_AGENT);
    headers.set("referer", `${YOPMAIL_BASE}/en/`);
    if (this.cookies.size) {
      headers.set(
        "cookie",
        [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
      );
    }
    let response: Response;
    try {
      response = await this.fetchImpl(`${YOPMAIL_BASE}${path}`, {
        ...init,
        headers,
        redirect: "follow",
        signal: AbortSignal.timeout(YOPMAIL_TIMEOUT_MS),
      });
    } catch (err) {
      const timedOut = err instanceof Error && err.name === "TimeoutError";
      throw new YopmailAutoError(
        timedOut ? "timeout" : "network",
        timedOut
          ? "Yopmail inbox answer dite deri korche."
          : "Yopmail inbox-e connect hoi nai.",
      );
    }
    this.storeCookies(response.headers);
    const text = await response.text();
    if (yopmailCaptchaDetected(text)) {
      throw new YopmailAutoError(
        "captcha",
        "Yopmail captcha chaiche — auto connect bondho, code manual enter koro.",
      );
    }
    if (response.status === 403 || response.status === 429) {
      throw new YopmailAutoError(
        "blocked",
        "Yopmail ekhon inbox read block koreche — code manual enter koro.",
      );
    }
    return { status: response.status, text };
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    const home = await this.request("/en/");
    if (home.status !== 200) {
      throw new YopmailAutoError("blocked", "Yopmail inbox open hoi nai.");
    }
    this.yp = extractYp(home.text) || this.yp;
    this.version = extractVersion(home.text) || this.version;

    const loginPage = await this.request(
      `/en/?login=${encodeURIComponent(this.username)}`,
    );
    if (loginPage.status === 200) {
      this.yp = extractYp(loginPage.text) || this.yp;
      this.version = extractVersion(loginPage.text) || this.version;
    }

    const form = new URLSearchParams({
      login: this.username,
      id: "",
      yp: this.yp,
    });
    const [opened, script] = await Promise.all([
      this.request("/en/", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      }),
      this.version
        ? this.request(`/ver/${encodeURIComponent(this.version)}/webmail.js`)
        : Promise.resolve(null),
    ]);
    if (opened.status !== 200) {
      throw new YopmailAutoError("blocked", "Yopmail inbox open hoi nai.");
    }
    this.yp = extractYp(opened.text) || this.yp;
    this.version = extractVersion(opened.text) || this.version;
    if (script?.status === 200) this.yj = extractYj(script.text) || this.yj;
    this.cookies.set("ytime", dhakaTimeCookie());
    if (!this.yp || !this.version) {
      throw new YopmailAutoError(
        "parse",
        "Yopmail inbox session bujha jay nai — code manual enter koro.",
      );
    }
    this.initialized = true;
  }

  async listMessages(): Promise<YopmailMessage[]> {
    await this.initialize();
    const params = new URLSearchParams({
      login: this.username,
      p: "1",
      d: "",
      ctrl: "",
      yp: this.yp,
      yj: this.yj,
      v: this.version,
      r_c: "",
      id: "",
      ad: "0",
    });
    const inbox = await this.request(`/en/inbox?${params.toString()}`);
    if (inbox.status !== 200) {
      throw new YopmailAutoError(
        "blocked",
        "Yopmail inbox read hoi nai — code manual enter koro.",
      );
    }
    const messages = parseYopmailInbox(inbox.text);
    if (!messages.length) {
      const plain = yopmailHtmlToText(inbox.text).toLowerCase();
      const empty =
        plain.includes("empty inbox") ||
        plain.includes("inbox is empty") ||
        plain.includes("0 mail") ||
        plain.includes("no mail");
      if (!empty) {
        throw new YopmailAutoError(
          "parse",
          "Yopmail inbox bujha jay nai — code manual enter koro.",
        );
      }
    }
    return messages;
  }

  async readMessage(id: string): Promise<string> {
    await this.initialize();
    const params = new URLSearchParams({
      b: this.username,
      id,
      yp: this.yp,
      yj: this.yj,
      v: this.version,
    });
    const mail = await this.request(`/en/mail?${params.toString()}`);
    if (mail.status !== 200) {
      throw new YopmailAutoError(
        "blocked",
        "Yopmail mail read hoi nai — code manual enter koro.",
      );
    }
    const mailDiv = mail.text.match(
      /<div\b[^>]*\bid=["']mail["'][^>]*>[\s\S]*$/i,
    )?.[0];
    return yopmailHtmlToText(mailDiv ?? mail.text);
  }

  async snapshotMessageIds(): Promise<Set<string>> {
    return new Set((await this.listMessages()).map((m) => m.id));
  }

  async waitForNewOtp(
    baselineIds: ReadonlySet<string>,
    opts: { attempts?: number; delayMs?: number; initialDelayMs?: number } = {},
  ): Promise<string | null> {
    const attempts = opts.attempts ?? 18;
    const delayMs = opts.delayMs ?? 2_500;
    const seenWithoutCode = new Set<string>();
    if ((opts.initialDelayMs ?? 1_500) > 0) {
      await new Promise((r) => setTimeout(r, opts.initialDelayMs ?? 1_500));
    }
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0 && delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      const messages = await this.listMessages();
      // Only mail that arrived after the baseline snapshot can be
      // this login's code. An old inbox code is never submitted.
      const fresh = messages
        .filter((m) => !baselineIds.has(m.id) && !seenWithoutCode.has(m.id))
        .slice(0, 5);
      for (const message of fresh) {
        const fromSubject = extractYopmailOtp(
          `${message.subject}\n${message.text}`,
        );
        if (fromSubject) return fromSubject;
        const body = await this.readMessage(message.id);
        const fromBody = extractYopmailOtp(body);
        if (fromBody) return fromBody;
        seenWithoutCode.add(message.id);
      }
    }
    return null;
  }
}
