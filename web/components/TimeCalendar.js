import { formatHours } from '../lib/api.js';
import { formatLongDay } from '../lib/time-chart-data.js';

const weekdayLabels = ['', 'Mon', '', 'Wed', '', 'Fri', ''];

function cellTitle(cell) {
  return `${formatLongDay(cell.date)}: ${cell.minutes ? `${formatHours(cell.minutes)} h` : 'no time'}`;
}

// A GitHub-style calendar: a block per year, weeks as columns (Sunday first), days as rows.
export default function TimeCalendar({ years }) {
  return (
    <div className="grid gap-8">
      {years.map((block) => (
        <section key={block.year} aria-label={`${block.year} calendar`} className="grid gap-2">
          {years.length > 1 && <h3 className="text-sm font-medium">{block.year}</h3>}
          <div className="overflow-x-auto pb-1">
            <div className="grid min-w-max gap-1" style={{ gridTemplateColumns: 'auto 1fr' }}>
              <span aria-hidden="true" />
              <div className="grid gap-[3px] text-xs text-muted-foreground" style={{ gridTemplateColumns: `repeat(${block.weeks.length}, 2rem)` }}>
                {block.monthLabels.map((label, index) => <span key={index} className="overflow-visible whitespace-nowrap">{label}</span>)}
              </div>
              <div aria-hidden="true" className="grid gap-[3px] pr-1 text-xs text-muted-foreground" style={{ gridTemplateRows: 'repeat(7, 2rem)' }}>
                {weekdayLabels.map((label, index) => <span key={index} className="flex items-center leading-none">{label}</span>)}
              </div>
              <div className="grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${block.weeks.length}, 2rem)` }}>
                {block.weeks.map((week, index) => (
                  <div key={index} className="grid gap-[3px]" style={{ gridTemplateRows: 'repeat(7, 2rem)' }}>
                    {week.map((cell, row) => cell
                      ? <div key={cell.date} className={`heat-cell heat-${cell.level}`} title={cellTitle(cell)} role="img" aria-label={cellTitle(cell)} />
                      : <span key={row} aria-hidden="true" />)}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      ))}
      <div className="flex items-center justify-end gap-1.5 text-xs text-muted-foreground" aria-hidden="true">
        Less
        {[0, 1, 2, 3, 4].map((level) => <span key={level} className={`heat-cell heat-${level} !w-3.5`} />)}
        More
      </div>
    </div>
  );
}
