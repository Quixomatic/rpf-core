import { Region, SidePanelRegion } from '@portal/runtime';

type Options = {
    rail?: 'shown' | 'hidden';
    subsubheader?: 'shown' | 'hidden';
    contentPadding?: 'none' | 'sm' | 'md' | 'lg';
    sidePanel?: 'push' | 'overlay';
};

/**
 * Picks an allowed value or the default (options come from portal.mjs and the designer: never trust their shape).
 * @param value the option value
 * @param allowed the allowed values
 * @param fallback the default
 * @returns the value when allowed, else the default
 */
function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
    return allowed.indexOf(value as T) >= 0 ? (value as T) : fallback;
}

/**
 * components:example/workspace-shell: a bespoke layout with a sidebar, a narrow rail beside it, a header, a
 * sub-header, a sub-sub-header (page tabs), main, a footer and the side panel region.
 *
 * - Regions are declared in component.json (`regions`, with `acceptsContributions`) and rendered with <Region>.
 *   `main` hosts the matched page; the others show portal-level placements, then the page's, then RegionPortal
 *   contributions where allowed.
 * - Side panels open in <SidePanelRegion>, which is not a region (never declare it in component.json).
 * - Options switch CSS through data attributes and never change the element tree, so changing one never remounts
 *   a widget. Every option is CSS in styles.css.
 * - The sidebar region has no width of its own: app/app-sidebar sets it (expanded, icon rail on Ctrl/Cmd+B), as in
 *   app/app-shell, so the shell's sidebar widget carries over unchanged.
 * - Phones (below 768px): the rail and the sidebar column collapse (app-sidebar opens as a sheet from the header);
 *   the side panel becomes a sheet on its own.
 */
export default function WorkspaceShell({ options = {} }: { options?: Options }) {
    const sidePanel = pick(options.sidePanel, ['push', 'overlay'] as const, 'push');
    return (
        <div
            className="ws-shell"
            data-rail={pick(options.rail, ['shown', 'hidden'] as const, 'shown')}
            data-subsubheader={pick(options.subsubheader, ['shown', 'hidden'] as const, 'shown')}
            data-pad={pick(options.contentPadding, ['none', 'sm', 'md', 'lg'] as const, 'md')}
        >
            <Region name="sidebar" as="aside" className="ws-shell__sidebar" />
            <Region name="rail" as="nav" className="ws-shell__rail" />
            <div className="ws-shell__column">
                <Region name="header" as="header" className="ws-shell__header" />
                <Region name="subheader" className="ws-shell__subheader" />
                <Region name="subsubheader" className="ws-shell__subsubheader" />
                <div className="ws-shell__stage">
                    <main className="ws-shell__main">
                        <Region name="main" className="ws-shell__content" />
                    </main>
                    <SidePanelRegion variant={sidePanel} />
                </div>
                <Region name="footer" as="footer" className="ws-shell__footer" />
            </div>
        </div>
    );
}
