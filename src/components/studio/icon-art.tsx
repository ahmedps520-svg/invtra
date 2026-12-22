import { ICONS, type IconKey } from "@/lib/canvas/icons";

/** One of the card's icons in the editor's own panels (in the text colour). */
export function IconArt({ icon, className }: { icon: IconKey; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      dangerouslySetInnerHTML={{ __html: ICONS.get(icon)!.markup }}
    />
  );
}
