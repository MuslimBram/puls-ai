import { useEffect, useState } from "react";
import type { WebSpec } from "./webStudioSpec";
import { useTr } from "@/lib/uiSq";

export function WebStudioView({ spec, interactive = false, storageKey }: { spec: WebSpec; interactive?: boolean; storageKey?: string }) {
  const tr = useTr();
  const [checked, setChecked] = useState<number[]>([]);
  useEffect(() => {
    if (!storageKey) { setChecked([]); return; }
    try {
      const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]");
      setChecked(Array.isArray(saved) ? saved.filter(value => Number.isInteger(value) && value >= 0 && value < 12) : []);
    } catch { setChecked([]); }
  }, [storageKey]);
  function toggle(index: number) {
    const next = checked.includes(index) ? checked.filter(i => i !== index) : [...checked, index];
    setChecked(next);
    if (storageKey) try { window.localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* browser storage is optional */ }
  }
  const primaryCta = spec.primaryCta || tr("Start now");
  const secondaryCta = spec.secondaryCta || (spec.sections[0]?.heading ? `${tr("View")} ${spec.sections[0].heading.toLowerCase()}` : tr("Learn more"));
  return <article className="overflow-hidden rounded-[1.75rem] bg-white text-slate-950 shadow-sm ring-1 ring-slate-200" style={{ "--studio-accent": spec.accent } as React.CSSProperties}>
    <nav className="flex items-center justify-between gap-4 border-b border-slate-200/80 px-5 py-4 sm:px-8">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-sm font-black text-white shadow-lg" style={{ backgroundColor: spec.accent }}>{(spec.title || "L").trim().charAt(0).toUpperCase()}</span>
        <span className="truncate text-sm font-extrabold tracking-tight">{spec.title || tr("Untitled")}</span>
      </div>
      <div className="hidden items-center gap-5 text-xs font-medium text-slate-600 md:flex">
        {spec.sections.slice(0, 4).map((section, index) => <a key={index} href={`#studio-section-${index}`} className="transition hover:text-slate-950">{section.heading}</a>)}
      </div>
      <a href="#studio-content" className="shrink-0 rounded-full px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:-translate-y-0.5" style={{ backgroundColor: spec.accent }}>{primaryCta}</a>
    </nav>

    <header className="relative isolate overflow-hidden px-5 py-14 sm:px-10 sm:py-20 lg:px-16">
      <div className="absolute inset-0 -z-20 bg-slate-950" />
      <div className="absolute -right-24 -top-40 -z-10 h-96 w-96 rounded-full opacity-35 blur-3xl" style={{ backgroundColor: spec.accent }} />
      <div className="absolute -bottom-40 -left-24 -z-10 h-80 w-80 rounded-full bg-white/10 blur-3xl" />
      <div className="mx-auto max-w-4xl text-center text-white">
        {spec.badge && <p className="mx-auto mb-5 w-fit rounded-full border border-white/20 bg-white/10 px-4 py-2 text-[11px] font-bold uppercase tracking-[0.18em] text-white/90 backdrop-blur">{spec.badge}</p>}
        <h1 className="text-balance text-4xl font-black tracking-[-0.04em] sm:text-5xl lg:text-6xl">{spec.title || tr("Untitled")}</h1>
        <p className="mx-auto mt-6 max-w-2xl whitespace-pre-wrap text-base leading-7 text-slate-300 sm:text-lg">{spec.summary}</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <a href="#studio-content" className="rounded-full px-6 py-3 text-sm font-extrabold text-white shadow-xl transition hover:-translate-y-0.5" style={{ backgroundColor: spec.accent }}>{primaryCta}</a>
          <a href="#studio-section-0" className="rounded-full border border-white/25 bg-white/10 px-6 py-3 text-sm font-bold text-white backdrop-blur transition hover:bg-white/15">{secondaryCta}</a>
        </div>
      </div>
    </header>

    <div id="studio-content" className="bg-slate-50 px-5 py-12 sm:px-8 sm:py-16 lg:px-12">
      <div className="mx-auto grid max-w-6xl gap-5 md:grid-cols-2 lg:grid-cols-3">
        {spec.sections.map((section, index) => <section id={`studio-section-${index}`} key={index} className={`group rounded-3xl border border-slate-200 bg-white p-6 shadow-sm transition hover:-translate-y-1 hover:shadow-xl ${index === spec.sections.length - 1 && spec.sections.length % 3 === 1 ? "lg:col-span-3" : ""}`}>
          <div className="mb-5 flex items-center justify-between gap-4">
            <span className="text-xs font-black uppercase tracking-[0.18em]" style={{ color: spec.accent }}>{section.eyebrow || `0${index + 1}`}</span>
            <span className="grid h-9 w-9 place-items-center rounded-full bg-slate-100 text-xs font-black text-slate-500 transition group-hover:text-white" style={{ "--tw-bg-opacity": 1 } as React.CSSProperties}>{String(index + 1).padStart(2, "0")}</span>
          </div>
          <h2 className="text-xl font-extrabold tracking-tight text-slate-950">{section.heading}</h2>
          <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-600">{section.body}</p>
          {section.bullets.length > 0 && <ul className="mt-5 space-y-3">
            {section.bullets.map((bullet, bulletIndex) => <li key={bulletIndex} className="flex items-start gap-3 text-sm font-medium text-slate-700"><span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-black text-white" style={{ backgroundColor: spec.accent }}>✓</span><span>{bullet}</span></li>)}
          </ul>}
        </section>)}
      </div>

      {interactive && spec.items.length > 0 && <fieldset className="mx-auto mt-8 max-w-6xl rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <legend className="px-2 text-lg font-extrabold">{tr("Task list")}</legend>
        <div className="mt-2 grid gap-3 md:grid-cols-2">
          {spec.items.map((item, index) => <label key={index} className="flex cursor-pointer items-start gap-3 rounded-2xl border border-slate-200 p-4 transition hover:bg-slate-50">
            <input type="checkbox" checked={checked.includes(index)} onChange={() => toggle(index)} className="mt-1" style={{ accentColor: spec.accent }} />
            <span className="text-sm font-medium text-slate-700">{item}</span>
          </label>)}
        </div>
      </fieldset>}
    </div>

    <section className="px-5 py-12 sm:px-8">
      <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 rounded-3xl p-7 text-white shadow-xl sm:flex-row sm:items-center sm:p-9" style={{ backgroundColor: spec.accent }}>
        <div><h2 className="text-2xl font-black tracking-tight">{primaryCta}</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-white/80">{spec.footer || spec.summary}</p></div>
        <span className="shrink-0 rounded-full bg-white px-6 py-3 text-sm font-extrabold shadow-sm" style={{ color: spec.accent }}>{primaryCta}</span>
      </div>
    </section>
    <footer className="flex flex-col gap-2 border-t border-slate-200 px-5 py-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-8"><strong className="text-slate-800">{spec.title || tr("LEAH Studio")}</strong><span>{spec.footer || tr("Made with care for a clear, professional experience.")}</span></footer>
  </article>;
}
