import { useNavigate } from '@portal/runtime';
import { Button } from 'components:button';
import { Icon } from 'components:icon';
import { HeaderSlot } from 'utilities:app/header-slots';

type Options = { label?: string; icon?: string; page?: string; note?: string };

/**
 * components:example/page-actions: puts a page's primary action into the shell's header instead of the page body.
 *
 * HeaderSlot portals its children into a named slot inside a header widget's own markup (app/app-subheader's bar
 * has left / center / right; the banner adds below; tabs sits under the title). The widget itself renders nothing
 * where it is placed. `fallback="inline"` renders the content in place when the current layout has no such slot,
 * so the action never disappears.
 */
export default function PageActions({ options = {} }: { options?: Options }) {
    const navigate = useNavigate();
    return (
        <>
            {options.note ? (
                <HeaderSlot name="center" fallback="none">
                    <span className="text-sm text-muted-foreground">{options.note}</span>
                </HeaderSlot>
            ) : null}
            <HeaderSlot name="right" fallback="inline">
                <Button
                    size="sm"
                    onClick={() => options.page && navigate({ page: options.page })}
                    disabled={!options.page}
                >
                    {options.icon ? <Icon name={options.icon} /> : null}
                    {options.label || 'New'}
                </Button>
            </HeaderSlot>
        </>
    );
}
