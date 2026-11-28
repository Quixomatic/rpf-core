import type { ReactNode } from 'react';
import { Card, CardContent } from 'components:card';
import { Skeleton } from 'components:skeleton';

/**
 * components:example/stat-tile: a labeled number with an optional hint, for KPI rows and dashboards.
 *
 * A primitive: never placed on a page, imported by widgets (`import { StatTile } from 'components:example/stat-tile'`).
 * Named exports are what importers get; the default export is only Studio's preview.
 */

export interface StatTileProps {
    label: string;
    /** The formatted value; undefined renders a skeleton (data still loading). */
    value?: ReactNode;
    hint?: ReactNode;
    className?: string;
}

/** One KPI tile. */
export function StatTile({ label, value, hint, className = '' }: StatTileProps) {
    return (
        <Card className={className}>
            <CardContent className="flex flex-col gap-1">
                <span className="text-sm text-muted-foreground">{label}</span>
                {value === undefined ? (
                    <Skeleton className="h-8 w-16" />
                ) : (
                    <span className="text-3xl font-semibold tabular-nums">{value}</span>
                )}
                {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
            </CardContent>
        </Card>
    );
}

/** Shown in Studio's preview of the primitive. */
export default function StatTilePreview() {
    return (
        <div className="grid max-w-md grid-cols-2 gap-3">
            <StatTile label="Open" value="12" hint="assigned to you" />
            <StatTile label="Loading" />
        </div>
    );
}
