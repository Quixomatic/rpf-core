/**
 * Server script of components:example/work-summary: counts the visitor's open tasks.
 *
 * GlideRecordSecure applies the visitor's ACLs, so the counts only include tasks they may read. getRowCount() reads
 * the whole result set: fine for one person's work; for big tables, aggregate after checking access yourself.
 */
(function () {
    /**
     * Counts active tasks assigned to the visitor that match an extra encoded query.
     * @param {string} extra an encoded query ('' for none)
     * @returns {number} the row count
     */
    function count(extra) {
        var gr = new GlideRecordSecure('task');
        gr.addActiveQuery();
        gr.addQuery('assigned_to', gs.getUserID());
        if (extra) gr.addEncodedQuery(extra);
        gr.query();
        return gr.getRowCount();
    }

    data.open = count('');
    data.dueToday = count('due_dateONToday@javascript:gs.beginningOfToday()@javascript:gs.endOfToday()');
    data.updatedThisWeek = count(
        'sys_updated_onONThis week@javascript:gs.beginningOfThisWeek()@javascript:gs.endOfThisWeek()'
    );
})();
