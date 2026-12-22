"use client";

import type { PageSize } from "@/lib/canvas/schema";
import { cn } from "@/lib/utils";
import { useActions } from "./actions";
import { useStudio } from "./studio-context";

const SIZES: { key: PageSize; name: string; ratio: string; note: string; box: string }[] = [
  { key: "card", name: "Card", ratio: "4:5", note: "Like a printed invitation", box: "h-10 w-8" },
  { key: "tall", name: "Tall", ratio: "9:16", note: "Fills a phone’s screen, a Status or a Story", box: "h-[52px] w-[29px]" },
];

/** The card's shape. Switching moves every piece to suit the new height. */
export function SizePicker({ onPicked }: { onPicked?: () => void }) {
  const { doc } = useStudio();
  const { setSize } = useActions();
  return (
    <div role="radiogroup" aria-label="Card size" className="grid grid-cols-2 gap-2">
      {SIZES.map((o) => (
        <button
          key={o.key}
          type="button"
          role="radio"
          aria-checked={doc.size === o.key}
          onClick={() => {
            setSize(o.key);
            onPicked?.();
          }}
          className={cn(
            "flex flex-col items-center gap-1.5 rounded-lg border px-2 pb-2.5 pt-3 text-center transition",
            doc.size === o.key ? "border-violet-400 bg-violet-50" : "border-line bg-white hover:border-violet-300",
          )}
        >
          <span className="grid h-14 place-items-center">
            <span className={cn("block rounded-[3px] border-[1.5px] bg-white", o.box, doc.size === o.key ? "border-violet-600" : "border-line-strong")} />
          </span>
          <span className="text-[12.5px] font-medium text-ink">
            {o.name} <span className="font-normal text-ink-faint">{o.ratio}</span>
          </span>
          <span className="text-[11px] leading-snug text-ink-faint">{o.note}</span>
        </button>
      ))}
    </div>
  );
}
