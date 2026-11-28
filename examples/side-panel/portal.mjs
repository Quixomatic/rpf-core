export default {
    pages: [
        {
            route: 'home',
            name: 'Home',
            order: 100,
            widgets: [{ key: 'help', c: 'example/help-button', order: 900, options: { panel: 'get-help' } }],
        },
    ],
    panels: [
        {
            key: 'get-help',
            title: 'Get help',
            icon: 'life-buoy',
            order: 100,
            widgets: [
                {
                    key: 'articles',
                    c: 'kb-articles',
                    order: 100,
                    options: { title: 'Popular answers', modes: ['popular'], limit: 5, compact: true },
                },
                {
                    key: 'links',
                    c: 'quick-links',
                    order: 200,
                    options: {
                        title: 'Still stuck?',
                        columns: 2,
                        items: [
                            { label: 'Report an issue', icon: 'bug', to: 'catalog' },
                            { label: 'My requests', icon: 'inbox', to: 'requests' },
                        ],
                    },
                },
            ],
        },
    ],
    menus: [
        {
            key: 'primary',
            name: 'Primary',
            items: [{ panel: 'get-help', label: 'Get help', icon: 'life-buoy', order: 900 }],
        },
    ],
};
