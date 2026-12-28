import { BrandLogo, facebookUrl } from "./BrandLogo";
import { type ReactNode } from "react";
import {
  ArrowRight,
  Briefcase,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  FileText,
  Globe,
  MapPin,
  Phone,
  ShieldCheck,
  Ticket,
} from "lucide-react";

/* Public agency website for choice-pc-sv.xyz (root "/").
   Agency services come first; Takamol Dashboard is an extra,
   highlighted entry point and always opens /dashboard in a new
   browser tab. The dashboard/login and booking code are untouched.
   No seasonal decoration on the website, no prices, and no
   invented stats or proof. */

const PHONE_DISPLAY = "+880 1616-303097";
const PHONE_HREF = "tel:+8801616303097";
const DASHBOARD_HREF = "/dashboard";

function TakamolDashboardLink({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  return (
    <a
      href={DASHBOARD_HREF}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Takamol Dashboard — new tab-e khulbe"
      className={className}
    >
      {children}
    </a>
  );
}

const SERVICES = [
  {
    icon: Briefcase,
    title: "Saudi Arabia Visa Process",
    text: "Amel Adi, Amel Manzil ar Family Visit shoho Saudi Arabia visa process-e sohayota.",
  },
  {
    icon: Globe,
    title: "Kuwait Visa Process",
    text: "Kuwait visa process er dhap, documents ar application niye agency support.",
  },
  {
    icon: Ticket,
    title: "Takamol",
    text: "SVP exam booking, centre/session check, reschedule ar confirm hole slip download.",
    highlighted: true,
  },
  {
    icon: ClipboardList,
    title: "GAMCA Medical Services",
    text: "GAMCA medical process ar appointment-related kaj-e poramorsho o sohayota.",
  },
  {
    icon: MapPin,
    title: "Serbia Visa",
    text: "Serbia visa process er documents, application ar poroborti dhap niye support.",
  },
] as const;

const STEPS = [
  {
    icon: ShieldCheck,
    title: "1. New tab-e dashboard login",
    text: "Takamol Dashboard click korlei alada tab-e login page khulbe — website page-ta khola thakbe.",
  },
  {
    icon: CalendarCheck,
    title: "2. Centre & date choose",
    text: "Candidate select kore occupation, city, date ar session dekhe booking confirm korun.",
  },
  {
    icon: FileText,
    title: "3. Slip download",
    text: "Booking confirm hole Booking Info theke Takamol slip/ticket download kore nin.",
  },
] as const;

const WHY = [
  "Saudi Arabia, Kuwait ar Serbia visa process ek agency theke",
  "GAMCA medical services-e porishkar guidance",
  "Takamol-e centre dekhei booking ar slip",
  "Agent der jonno alada Takamol Dashboard, nijer data nijer control-e",
] as const;

export function LandingPage() {
  return (
    <div className="veo-landing min-h-screen bg-[#f6faff] text-[var(--text)]">
      {/* ---------- header ---------- */}
      <header className="sticky top-0 z-30 border-b border-sky-100 bg-white/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-4 py-2.5 sm:px-6">
          <a href="/" className="shrink-0" aria-label="Takamul SVP Booking & Support BD home">
            <BrandLogo layout="compact" className="h-auto w-28 min-[380px]:w-36 sm:w-44" />
          </a>
          <nav
            className="ml-auto hidden items-center gap-6 text-sm font-extrabold text-[#0b2a5b] lg:flex"
            aria-label="Website"
          >
            <a className="hover:text-[#0ea5e9]" href="#services">Services</a>
            <a className="hover:text-[#0ea5e9]" href="#takamol-dashboard">Takamol Dashboard</a>
            <a className="hover:text-[#0ea5e9]" href="#contact">Contact</a>
          </nav>
          <a
            href={PHONE_HREF}
            className="ml-auto hidden items-center gap-1.5 text-sm font-extrabold text-[#0b2a5b] hover:text-[#0ea5e9] lg:ml-0 xl:flex"
          >
            <Phone size={16} aria-hidden="true" /> {PHONE_DISPLAY}
          </a>
          <TakamolDashboardLink className="ml-auto inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#0ea5e9] px-3 py-2.5 text-[13px] font-black text-white shadow-lg shadow-sky-500/35 ring-2 ring-sky-200 transition hover:bg-sky-400 sm:px-4 sm:text-sm lg:ml-0">
            <Ticket size={16} aria-hidden="true" />
            Takamol Dashboard
            <ExternalLink size={14} aria-hidden="true" />
          </TakamolDashboardLink>
        </div>
      </header>

      <main>
        {/* ---------- agency hero ---------- */}
        <section className="relative overflow-hidden [background:linear-gradient(135deg,#0a1f45_0%,#0b2a5b_55%,#123a75_100%)]">
          <div aria-hidden="true" className="pointer-events-none absolute -left-24 -top-24 hidden h-80 w-80 rounded-full bg-[#0ea5e9]/25 blur-3xl sm:block" />
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 -right-20 hidden h-96 w-96 rounded-full bg-[#0ea5e9]/20 blur-3xl sm:block" />

          <div className="relative z-10 mx-auto grid w-full max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 lg:grid-cols-[1.12fr_0.88fr] lg:py-20">
            <div className="text-center lg:text-left">
              <a href={facebookUrl} target="_blank" rel="noreferrer" className="block hover:underline mx-auto w-fit max-w-full rounded-full bg-white/10 px-4 py-2 text-center text-sm font-black text-sky-100 ring-1 ring-sky-300/40 lg:mx-0">
                Facebook: Takamul SVP Booking & Support BD
              </a>
              <h1 className="mt-6 text-4xl font-black leading-[1.08] text-white sm:text-5xl">
                Saudi, Kuwait o Serbia visa, GAMCA medical ar Takamol —{" "}
                <span className="text-sky-300">ek agency theke.</span>
              </h1>
              <p className="mx-auto mt-5 max-w-xl text-base font-semibold leading-relaxed text-white/80 sm:text-lg lg:mx-0">
                Takamul SVP Booking & Support BD theke visa process, GAMCA medical services ar
                Takamol SVP booking/slip er kaj korun. Agent der Takamol
                Dashboard alada tab-e khulbe, jate website page-tao khola thake.
              </p>
              <div className="mt-8 flex flex-wrap items-center justify-center gap-3 lg:justify-start">
                <TakamolDashboardLink className="inline-flex items-center gap-2 rounded-full bg-[#0ea5e9] px-6 py-3.5 text-base font-black text-white shadow-[0_14px_36px_rgba(14,165,233,0.45)] ring-2 ring-sky-200/80 transition hover:bg-sky-400">
                  <Ticket size={19} aria-hidden="true" />
                  Takamol Dashboard
                  <ExternalLink size={17} aria-hidden="true" />
                </TakamolDashboardLink>
                <a
                  href="#services"
                  className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3.5 text-base font-black text-[#0b2a5b] shadow-lg transition hover:bg-sky-50"
                >
                  Services dekhun <ArrowRight size={18} aria-hidden="true" />
                </a>
              </div>
              <ul className="mt-8 flex flex-wrap justify-center gap-2 text-[13px] font-extrabold text-sky-100 lg:justify-start">
                {[
                  "Saudi Arabia Visa",
                  "Kuwait Visa",
                  "Takamol",
                  "GAMCA Medical",
                  "Serbia Visa",
                ].map((chip) => (
                  <li
                    key={chip}
                    className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 ring-1 ring-white/20"
                  >
                    <CheckCircle2 size={14} className="text-sky-300" aria-hidden="true" /> {chip}
                  </li>
                ))}
              </ul>
            </div>

            {/* Agency card with the actual logo and the highlighted
                Takamol Dashboard entry point. */}
            <div className="relative mx-auto w-full max-w-md lg:max-w-none">
              <div className="rounded-[28px] bg-white p-6 shadow-[0_24px_60px_rgba(4,12,32,0.45)] ring-1 ring-white/50 sm:p-7">
                <BrandLogo variant="light" className="mx-auto h-auto w-64 max-w-full" />
                <ul className="mt-6 space-y-2.5">
                  {SERVICES.map(({ title }) => (
                    <li
                      key={title}
                      className="flex items-center gap-2.5 rounded-2xl bg-sky-50 px-4 py-2.5 font-extrabold text-[#0a1f45]"
                    >
                      <CheckCircle2 size={18} className="shrink-0 text-[#0ea5e9]" aria-hidden="true" />
                      {title}
                    </li>
                  ))}
                </ul>
                <TakamolDashboardLink className="mt-6 flex items-center justify-center gap-2 rounded-full bg-[#0b2a5b] px-5 py-3.5 text-center font-black text-white shadow-lg shadow-[#0b2a5b]/30 ring-2 ring-sky-300 transition hover:bg-[#0a1f45]">
                  <Ticket size={18} className="text-sky-300" aria-hidden="true" />
                  Takamol Dashboard
                  <ExternalLink size={16} aria-hidden="true" />
                </TakamolDashboardLink>
                <p className="mt-2.5 text-center text-xs font-bold text-[var(--dim)]">
                  Click korle alada tab-e dashboard login khulbe
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- agency services ---------- */}
        <section id="services" className="veo-landing-section mx-auto w-full max-w-6xl px-4 py-14 sm:px-6">
          <div className="text-center">
            <h2 className="text-3xl font-black text-[#0a1f45]">
              Amader <span className="underline decoration-[#0ea5e9] decoration-4 underline-offset-4">Services</span>
            </h2>
            <p className="mx-auto mt-3 max-w-2xl font-semibold text-[var(--dim)]">
              Visa process, GAMCA medical ar Takamol — candidate ar agent
              der jonno sohoj, porishkar agency service.
            </p>
          </div>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {SERVICES.map(({ icon: Icon, title, text, ...service }) => {
              const highlighted = "highlighted" in service && service.highlighted;
              return (
                <article
                  key={title}
                  className={
                    highlighted
                      ? "relative rounded-3xl border-2 border-[#0ea5e9] bg-sky-50 p-6 shadow-[0_16px_40px_rgba(14,165,233,0.22)]"
                      : "rounded-3xl border border-[var(--border)] bg-white p-6 shadow-[0_1px_3px_rgba(11,42,91,0.08),0_8px_24px_rgba(11,42,91,0.05)]"
                  }
                >
                  {highlighted ? (
                    <span className="absolute right-5 top-5 rounded-full bg-[#0ea5e9] px-2.5 py-1 text-[11px] font-black uppercase tracking-wide text-white">
                      Dashboard
                    </span>
                  ) : null}
                  <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-100 text-[#0b2a5b]">
                    <Icon size={24} aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 pr-20 text-lg font-black leading-snug text-[#0a1f45]">{title}</h3>
                  <p className="mt-2 text-sm font-semibold leading-relaxed text-[var(--dim)]">{text}</p>
                  {highlighted ? (
                    <TakamolDashboardLink className="mt-5 inline-flex items-center gap-2 rounded-full bg-[#0ea5e9] px-5 py-3 font-black text-white shadow-lg shadow-sky-500/35 ring-2 ring-sky-200 transition hover:bg-sky-400">
                      Takamol Dashboard
                      <ExternalLink size={16} aria-hidden="true" />
                    </TakamolDashboardLink>
                  ) : null}
                </article>
              );
            })}

            {/* Extra highlighted dashboard card fills the services grid
                and keeps the agent entry point impossible to miss. */}
            <article className="rounded-3xl p-6 text-white shadow-[0_18px_44px_rgba(10,31,69,0.35)] [background:linear-gradient(135deg,#0a1f45_0%,#0b2a5b_55%,#0ea5e9_135%)]">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15 text-sky-200 ring-1 ring-white/25">
                <Ticket size={24} aria-hidden="true" />
              </span>
              <h3 className="mt-4 text-lg font-black leading-snug">Takamol Dashboard</h3>
              <p className="mt-2 text-sm font-semibold leading-relaxed text-white/80">
                Agent login, exam booking, reschedule ar slip download —
                click korlei alada tab-e khulbe.
              </p>
              <TakamolDashboardLink className="mt-5 inline-flex items-center gap-2 rounded-full bg-white px-5 py-3 font-black text-[#0b2a5b] shadow-lg transition hover:bg-sky-50">
                Dashboard khulun
                <ExternalLink size={16} aria-hidden="true" />
              </TakamolDashboardLink>
            </article>
          </div>
        </section>

        {/* ---------- Takamol Dashboard how it works ---------- */}
        <section id="takamol-dashboard" className="veo-landing-section border-y border-sky-100 bg-white/80">
          <div className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6">
            <div className="text-center">
              <h2 className="text-3xl font-black text-[#0a1f45]">
                Takamol Dashboard{" "}
                <span className="underline decoration-[#0ea5e9] decoration-4 underline-offset-4">kivabe kaj kore?</span>
              </h2>
              <p className="mx-auto mt-3 max-w-2xl font-semibold text-[var(--dim)]">
                Dashboard alada tab-e khulbe — website page bondho hobe na.
                Tarpor matro tin dhap-e slip er kaj.
              </p>
            </div>
            <div className="mt-10 grid gap-4 md:grid-cols-3">
              {STEPS.map(({ icon: Icon, title, text }) => (
                <article
                  key={title}
                  className="rounded-3xl border border-[var(--border)] bg-white p-6 text-center shadow-[0_1px_3px_rgba(11,42,91,0.08)]"
                >
                  <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#0b2a5b] text-sky-300">
                    <Icon size={24} aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 text-lg font-black text-[#0a1f45]">{title}</h3>
                  <p className="mt-2 text-sm font-semibold leading-relaxed text-[var(--dim)]">{text}</p>
                </article>
              ))}
            </div>
            <div className="mt-10 text-center">
              <TakamolDashboardLink className="inline-flex items-center gap-2 rounded-full bg-[#0ea5e9] px-7 py-3.5 text-base font-black text-white shadow-[0_14px_36px_rgba(14,165,233,0.4)] ring-2 ring-sky-200 transition hover:bg-sky-400">
                <Ticket size={18} aria-hidden="true" />
                Takamol Dashboard
                <ExternalLink size={17} aria-hidden="true" />
              </TakamolDashboardLink>
            </div>
          </div>
        </section>

        {/* ---------- why / contact card ---------- */}
        <section className="mx-auto grid w-full max-w-6xl items-center gap-8 px-4 py-14 sm:px-6 lg:grid-cols-2">
          <div>
            <h2 className="text-3xl font-black leading-tight text-[#0a1f45]">
              Keno <span className="text-[#0ea5e9]">Takamul SVP Booking & Support BD?</span>
            </h2>
            <p className="mt-3 font-semibold leading-relaxed text-[var(--dim)]">
              Amra sob somoy customer der best service deyar chesta kori —
              porishkar process, sothik guidance, ar Takamol er jonno
              alada dashboard.
            </p>
            <ul className="mt-6 space-y-3">
              {WHY.map((item) => (
                <li key={item} className="flex items-start gap-2.5 font-bold text-[#0a1f45]">
                  <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-[#0ea5e9]" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-[28px] p-8 [background:linear-gradient(135deg,#0a1f45_0%,#0b2a5b_55%,#123a75_100%)]">
            <BrandLogo variant="dark" className="h-auto w-64 max-w-full" />
            <p className="mt-5 max-w-sm text-2xl font-black leading-snug text-white">
              Visa, GAMCA medical ba Takamol niye proshno ache?
            </p>
            <p className="mt-3 max-w-sm font-semibold leading-relaxed text-white/80">
              Call korun — service onujayi process ar ki ki lagbe,
              amra bujhiye dibo.
            </p>
            <a
              href={PHONE_HREF}
              className="mt-6 inline-flex items-center gap-2 rounded-full bg-white px-5 py-3 font-black text-[#0b2a5b] shadow-lg transition hover:bg-sky-50"
            >
              <Phone size={17} aria-hidden="true" /> {PHONE_DISPLAY}
            </a>
          </div>
        </section>
      </main>

      {/* ---------- footer / contact ---------- */}
      <footer id="contact" className="veo-landing-section bg-[#0a1f45] text-white">
        <div className="mx-auto grid w-full max-w-6xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-3">
          <div>
            <BrandLogo variant="dark" className="h-auto w-56 max-w-full" />
            <p className="mt-3 text-sm font-semibold leading-relaxed text-white/70">
              Saudi Arabia, Kuwait o Serbia visa, GAMCA medical services
              ar Takamol — ek agency theke.
            </p>
          </div>
          <address className="space-y-2.5 text-sm font-semibold not-italic text-white/85">
            <p>
              <a href={PHONE_HREF} className="flex items-center gap-2 hover:text-sky-300">
                <Phone size={17} className="shrink-0 text-sky-300" aria-hidden="true" />
                {PHONE_DISPLAY}
              </a>
            </p>
            <p>
              <a href={facebookUrl} target="_blank" rel="noreferrer" className="hover:text-sky-300">
                Facebook: Takamul SVP Booking & Support BD
              </a>
            </p>
          </address>
          <div>
            <p className="text-sm font-black uppercase tracking-wider text-sky-300">
              Agent der jonno
            </p>
            <p className="mt-2 text-sm font-semibold leading-relaxed text-white/75">
              Takamol booking, reschedule ar slip download dashboard
              thekei hobe — alada tab-e khulbe.
            </p>
            <TakamolDashboardLink className="mt-4 inline-flex items-center gap-2 rounded-full bg-[#0ea5e9] px-5 py-3 font-black text-white shadow-lg shadow-sky-500/35 ring-2 ring-sky-300/70 transition hover:bg-sky-400">
              <Ticket size={17} aria-hidden="true" />
              Takamol Dashboard
              <ExternalLink size={15} aria-hidden="true" />
            </TakamolDashboardLink>
          </div>
        </div>
        <div className="border-t border-white/10">
          <p className="mx-auto w-full max-w-6xl px-4 py-4 text-center text-xs font-bold text-white/55 sm:px-6">
            © Takamul SVP Booking & Support BD ·{" "}
            <a href="https://choice-pc-sv.xyz/" className="whitespace-nowrap text-sky-200 hover:underline">
              choice-pc-sv.xyz
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
}
