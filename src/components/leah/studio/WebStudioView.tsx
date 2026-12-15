import { useEffect, useState } from "react";
import type { WebSpec } from "./webStudioSpec";

export function WebStudioView({ spec, interactive = false, storageKey }: { spec: WebSpec; interactive?: boolean; storageKey?: string }) {
  const [checked, setChecked] = useState<number[]>([]);
  useEffect(() => {
    if (!storageKey) { setChecked([]); return; }
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      setChecked(Array.isArray(saved) ? saved.filter(value => Number.isInteger(value) && value >= 0 && value < 12) : []);
    } catch { setChecked([]); }
  }, [storageKey]);
  function toggle(index: number) {
    const next = checked.includes(index) ? checked.filter(i => i !== index) : [...checked, index];
    setChecked(next);
    if (storageKey) try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* browser storage is optional */ }
  }
  return <article className="mx-auto max-w-3xl space-y-7 break-words p-5">
    <header className="space-y-2 border-l-4 pl-4" style={{ borderColor: spec.accent }}>
      <h1 className="text-3xl font-bold">{spec.title || "Pa titull"}</h1>
      <p className="whitespace-pre-wrap text-muted-foreground">{spec.summary}</p>
    </header>
    {spec.sections.map((section, index) => <section key={index} className="space-y-2">
      <h2 className="text-xl font-semibold">{section.heading}</h2>
      <p className="whitespace-pre-wrap">{section.body}</p>
    </section>)}
    {interactive && spec.items.length > 0 && <fieldset className="space-y-1">
      <legend className="mb-2 font-semibold">Lista e detyrave</legend>
      {spec.items.map((item, index) => <label key={index} className="flex items-start gap-3 rounded-md border p-3">
        <input type="checkbox" checked={checked.includes(index)} onChange={() => toggle(index)} className="mt-1" style={{ accentColor: spec.accent }} />
        <span>{item}</span>
      </label>)}
    </fieldset>}
  </article>;
}
