import type { ComponentPropsWithoutRef, CSSProperties } from "react";

// A native range keeps keyboard, screen reader and touch behavior. Use a
// shared fill and accessible counter for both zero- and one-based timelines.
export function Timeline({
  min = 0,
  max,
  value,
  offset = 0,
  ...props
}: Omit<ComponentPropsWithoutRef<"input">, "min" | "max" | "value" | "type"> & {
  min?: number | string;
  max: number;
  value: number;
  offset?: 0 | 1;
}) {
  const end = Math.max(+min, max),
    at = Math.max(+min, Math.min(value, end));
  const pct = end > +min ? ((at - +min) * 100) / (end - +min) : 0;
  return (
    <input
      className="playProgress"
      type="range"
      min={min}
      max={end}
      value={at}
      aria-valuetext={at + offset + " / " + (end + offset)}
      style={{ "--progress": pct + "%" } as CSSProperties}
      {...props}
    />
  );
}
