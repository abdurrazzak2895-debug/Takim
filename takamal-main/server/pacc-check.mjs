// Run with Bun in the dashboard environment. Never log the raw response.
import { dashboardCallback, inspectPaccInit, validatePaccInit } from "./src/pacc-init";
const base = process.env.QIWA_API_BASE ?? "https://svp-international-api.pacc.sa/api/v1";
console.log("Dashboard callback", dashboardCallback() ?? "unconfigured");
try {
  const response = await fetch(base + "/auth/pacc_sso/init?locale=en", {
    headers: { Accept: "application/json", "x-tenant-name": "svp-international", "Cache-Control": "no-cache" },
    redirect: "manual", signal: AbortSignal.timeout(20000),
  });
  console.log("Initialization HTTP status", response.status);
  if (!response.ok) throw new Error();
  const url = inspectPaccInit(await response.json());
  console.log("Authorization origin", url.origin);
  console.log("Authorization path", url.pathname);
  const redirect = url.searchParams.get("redirect_uri");
  if (redirect) {
    const callback = new URL(redirect);
    console.log("Callback", callback.origin + callback.pathname);
  } else console.log("No redirect_uri provided. Confirm the registered callback with PACC.");
  console.log("State present", Boolean(url.searchParams.get("state")));
  console.log("PKCE challenge present", url.searchParams.has("code_challenge"));
  try {
    validatePaccInit(url);
    console.log("Authorization origin and callback match configuration.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} catch {
  console.error("Unable to verify the PACC authorization URL. Check network access and the provider response format.");
  process.exitCode = 1;
}
