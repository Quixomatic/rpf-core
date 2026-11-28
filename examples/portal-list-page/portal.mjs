export default {
    pages: [
        {
            route: 'incidents',
            name: 'My incidents',
            title: 'My incidents',
            order: 200,
            layoutOptions: { subheader: 'bar' },
            widgets: [
                {
                    key: 'list',
                    c: 'list-view',
                    order: 100,
                    options: {
                        table: 'incident',
                        title: 'My incidents',
                        fixedQuery: 'caller_id=javascript:gs.getUserID()',
                        query: 'active=true',
                        columns: 'number,short_description,state,priority,sys_updated_on',
                        pageSize: 20,
                        pagination: 'pages',
                        density: 'normal',
                        searchMode: 'keywords',
                        toolbarPlacement: 'header',
                        recordPage: 'record',
                        showSavedFilters: true,
                        liveUpdates: true,
                    },
                },
            ],
        },
    ],
    menus: [
        {
            key: 'primary',
            name: 'Primary',
            items: [{ page: 'incidents', label: 'My incidents', icon: 'list-checks', order: 200 }],
        },
    ],
};
