import { useServer } from '@portal/runtime';
import { StatTile } from 'components:example/stat-tile';
import { useCompactFormat } from 'utilities:example/number-format';

type Options = { title?: string };
type Counts = { open?: number; dueToday?: number; updatedThisWeek?: number };

/**
 * components:example/work-summary: three KPI tiles for the signed-in user's open work.
 *
 * It composes the stat-tile primitive and the number-format utility (record imports of other components) instead of
 * re-implementing either, and gets its numbers from server.js (serverMode "on-load").
 */
export default function WorkSummary({ options = {} }: { options?: Options }) {
    const { data, error } = useServer();
    const fmt = useCompactFormat();
    const counts = (data || {}) as Counts;
    // undefined until the result arrives: StatTile shows a skeleton for an undefined value.
    const value = (n: number | undefined) => (data === undefined ? undefined : fmt(n || 0));
    if (error) return <p className="text-sm text-destructive">{error.message}</p>;
    return (
        <section className="flex flex-col gap-3">
            {options.title ? <h2 className="text-lg font-semibold">{options.title}</h2> : null}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <StatTile label="Open" value={value(counts.open)} hint="assigned to you" />
                <StatTile label="Due today" value={value(counts.dueToday)} />
                <StatTile label="Updated this week" value={value(counts.updatedThisWeek)} />
            </div>
        </section>
    );
}
