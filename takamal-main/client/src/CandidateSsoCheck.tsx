import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

// Share the limit across all mounted candidate lists in this tab.
let running = 0;
const waiting: Array<() => void> = [];
async function readStatus(token: string, credentialId: number, signal: AbortSignal) {
  if (running < 3) running++;
  else await new Promise<void>(resolve => waiting.push(resolve));
  try {
    signal.throwIfAborted();
    return await api.candidateLaborSso({ token, credentialId });
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

const labels = {
  enabled: "SSO চালু",
  disabled: "SSO বন্ধ",
  unknown: "SSO যাচাই হয়নি",
  no_session: "Qiwa লগইন প্রয়োজন",
};

export function CandidateSsoCheck({token, candidate}: {
  token: string;
  candidate: {id: number; lastLoginAt: string | null; status: string; provider: string};
}) {
  const {id, lastLoginAt, status, provider} = candidate;
  const active = status === "Active" && provider === "qiwa";
  const check = useQuery({
    queryKey: ["candidateLaborSso", token, id, lastLoginAt],
    queryFn: ({signal}) => readStatus(token, id, signal),
    enabled: active,
    retry: false,
    staleTime: 300_000,
    refetchInterval: 300_000,
    refetchIntervalInBackground: false,
  });
  if (!active) return null;
  const result = check.isError ? "unknown" : check.data?.status;
  const color = result === "enabled" ? "text-emerald-700"
    : result === "disabled" ? "text-slate-700" : "text-amber-800";
  return (
    <div className="mt-2 flex flex-col items-start gap-1 whitespace-nowrap text-xs">
      <span role="status" className={`font-bold ${color}`}>
        {check.isPaused ? "SSO যাচাই স্থগিত" : check.isFetching ? "SSO যাচাই চলছে…" : labels[result ?? "unknown"]}
      </span>
      <button type="button" disabled={check.isFetching || check.isPaused}
        onClick={() => void check.refetch({cancelRefetch: false})}
        className="font-semibold text-sky-800 underline underline-offset-2 disabled:opacity-50">
        Check SSO
      </button>
    </div>
  );
}
