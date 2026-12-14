import { MessageCircle } from "lucide-react";
import { OrbitSelector, type OrbitSelectorItem } from "@/components/OrbitSelector";

export const BUSINESS_AI_TONE_OPTIONS = [
  { value: "professional", label: "Professional" },
  { value: "friendly", label: "Friendly" },
  { value: "casual", label: "Casual" },
  { value: "formal", label: "Formal" },
  { value: "persuasive", label: "Persuasive" },
] as const;

const toneItems: OrbitSelectorItem[] = BUSINESS_AI_TONE_OPTIONS.map((option) => ({
  ...option,
  icon: <MessageCircle className="h-5 w-5" />,
}));

type Props = {
  tone: string;
  onToneChange: (value: string) => void;
};

export function BusinessProfileAiOrbitSelectors({
  tone,
  onToneChange,
}: Props) {
  return (
    <div className="mx-auto grid max-w-md gap-8">
      <section className="space-y-3" aria-labelledby="business-ai-tone-heading">
        <div className="text-center">
          <h3 id="business-ai-tone-heading" className="text-sm font-semibold">AI Tone</h3>
          <p className="text-xs text-muted-foreground">Choose how Pulse AI should sound on your behalf.</p>
        </div>
        <OrbitSelector
          ariaLabel="AI tone"
          items={toneItems}
          selectedValue={tone}
          onSelect={onToneChange}
          rotationInterval={2500}
          centralContent={(item) => (
            <div className="flex flex-col items-center gap-2 px-3 text-center">
              <MessageCircle className="h-6 w-6 text-primary" />
              <span className="text-xs font-semibold sm:text-sm">{item?.label}</span>
            </div>
          )}
        />
      </section>
    </div>
  );
}
