import { useState } from 'react';
import { Link } from '@portal/runtime';
import { Button } from 'components:button';
import { Icon } from 'components:icon';

type Tone = 'info' | 'success' | 'warning';
type Options = {
    title?: string;
    message?: string;
    tone?: Tone;
    icon?: string;
    linkLabel?: string;
    linkPage?: string;
    dismissible?: boolean;
};

/** Tailwind classes per tone: full class names, since classes built at runtime are invisible to the compiler. */
const TONES: Record<Tone, string> = {
    info: 'border-info/40 bg-info/5',
    success: 'border-success/40 bg-success/5',
    warning: 'border-warning/40 bg-warning/5',
};

/**
 * components:example/notice-banner: a notice whose text, tone, icon, link and dismiss button all come from options.
 *
 * Effective options = component.json `defaults` overlaid by the placement's `options` (shallow), so every field has
 * a value even on a fresh placement. The accent color is a CSS variable the placement sets (`x-css-var` in
 * options.schema.json), read here with a fallback to the theme's primary.
 */
export default function NoticeBanner({ options = {} }: { options?: Options }) {
    const [hidden, setHidden] = useState(false);
    if (hidden) return null;
    const tone: Tone = options.tone && TONES[options.tone] ? options.tone : 'info';
    return (
        <div
            className={'flex items-start gap-3 rounded-lg border p-4 ' + TONES[tone]}
            style={{ borderLeft: '4px solid var(--example-notice-accent, var(--primary))' }}
            role="status"
        >
            {options.icon ? <Icon name={options.icon} className="mt-0.5 size-5 shrink-0" /> : null}
            <div className="min-w-0 flex-1">
                {options.title ? <p className="font-medium">{options.title}</p> : null}
                {options.message ? (
                    <p className="whitespace-pre-line text-sm text-muted-foreground">{options.message}</p>
                ) : null}
                {options.linkPage ? (
                    <Link page={options.linkPage} className="mt-2 inline-block text-sm font-medium underline">
                        {options.linkLabel || 'Learn more'}
                    </Link>
                ) : null}
            </div>
            {options.dismissible ? (
                <Button size="icon-sm" variant="ghost" aria-label="Dismiss" onClick={() => setHidden(true)}>
                    <Icon name="x" />
                </Button>
            ) : null}
        </div>
    );
}
