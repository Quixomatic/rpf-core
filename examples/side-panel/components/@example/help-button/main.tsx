import { useSidePanel } from '@portal/runtime';
import { Button } from 'components:button';
import { Icon } from 'components:icon';

type Options = { panel?: string; label?: string };

/**
 * components:example/help-button: opens (or closes) a side panel from a page.
 *
 * useSidePanel() exposes the open panel and openPanel / close / toggle. A panel opens only where it is offered (its
 * `pages` in portal.mjs, or every page when it lists none) and only in a layout that renders <SidePanelRegion>;
 * `available` is false otherwise, and the button hides. A menu item `{ panel: '<key>' }` or
 * `<Link panel="<key>">` opens one without code.
 */
export default function HelpButton({ options = {} }: { options?: Options }) {
    const panels = useSidePanel();
    const key = options.panel || 'get-help';
    if (!panels.available || !panels.panels.some((p) => p.key === key)) return null;
    const open = panels.open && panels.key === key;
    return (
        <Button variant={open ? 'secondary' : 'outline'} onClick={() => panels.toggle(key)} aria-pressed={open}>
            <Icon name="life-buoy" />
            {options.label || 'Get help'}
        </Button>
    );
}
