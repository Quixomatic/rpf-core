export default {
    pages: [
        {
            route: 'record',
            name: 'Record',
            order: 300,
            contentWidth: 'full',
            layoutOptions: { subheader: 'banner' },
            widgets: [
                { key: 'header', c: 'record-header', order: 100 },
                { key: 'tabs', c: 'record-tabs', order: 150, options: { slot: 'tabs', counts: true } },
                { key: 'form', c: 'record-form', order: 200 },
            ],
            variants: [
                {
                    key: 'incident',
                    name: 'Incident',
                    order: 100,
                    condition: 'table=incident',
                    widgets: [
                        { key: 'header', c: 'record-header', order: 100 },
                        { key: 'tabs', c: 'record-tabs', order: 150, options: { slot: 'tabs', counts: true } },
                        {
                            key: 'layout',
                            c: 'split',
                            order: 200,
                            options: { template: 'minmax(0, 2fr) minmax(0, 1fr)', gap: '1.5rem' },
                            children: {
                                start: [{ key: 'form', c: 'record-form', order: 100 }],
                                end: [
                                    {
                                        key: 'activity',
                                        c: 'activity-card',
                                        order: 100,
                                        options: { variant: 'compact', composer: true },
                                    },
                                ],
                            },
                        },
                    ],
                },
            ],
        },
    ],
    panels: [
        {
            key: 'attachments',
            title: 'Attachments',
            icon: 'paperclip',
            pages: ['record'],
            order: 100,
            widgets: [{ key: 'files', c: 'attachments-card', order: 100, options: { layout: 'list' } }],
        },
        {
            key: 'related',
            title: 'Related',
            icon: 'list-tree',
            pages: ['record'],
            body: 'full',
            order: 200,
            widgets: [{ key: 'lists', c: 'related-lists-card', order: 100, options: { layout: 'stacked' } }],
        },
    ],
};
