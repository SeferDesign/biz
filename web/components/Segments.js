import Link from 'next/link';

const segment = 'rounded-sm px-3 py-1 text-[13px] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-[current=page]:bg-background aria-pressed:bg-background pointer-coarse:py-2';

// Views of one page as a quiet switch: a tinted track with the chosen one on the page's color (SeferUI's `CalmSegments`). An option is a
// link (`href`, `current`) or a button (`onSelect`, `current`).
export default function Segments({ label, options, scroll }) {
  return (
    <div role="group" aria-label={label} className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-md bg-selected p-0.5">
      {options.map((option) => option.onSelect
        ? <button key={option.label} type="button" className={segment} aria-pressed={option.current} onClick={option.onSelect}>{option.label}</button>
        : <Link key={option.label} href={option.href} scroll={scroll} className={segment} aria-current={option.current ? 'page' : undefined}>{option.label}</Link>)}
    </div>
  );
}
