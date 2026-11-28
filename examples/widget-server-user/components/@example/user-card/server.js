/**
 * Server script of components:example/user-card: reads the signed-in user's own sys_user record.
 *
 * serverMode is "on-load" (component.json), so this runs in the page's initialize batch and the first render already
 * has the data; it runs again on every server.refresh() / update() from the client.
 *
 * - gs.getUserID() is the visitor (the impersonated user while impersonating).
 * - GlideRecordSecure applies the visitor's ACLs: a field they can't read comes back empty instead of leaking.
 * - data starts empty on every call; store plain values (getValue / getDisplayValue), never GlideElements.
 * - ES5 on purpose (var, function): it parses in every application's JavaScript mode.
 */
(function () {
    var user = new GlideRecordSecure('sys_user');
    if (!user.get(gs.getUserID())) {
        // No readable record (a guest, or ACLs hide it): the client shows its empty state.
        data.user = null;
        return;
    }
    data.user = {
        sysId: user.getUniqueValue(),
        name: user.getDisplayValue('name') || user.getValue('user_name'),
        title: user.getValue('title') || '',
        department: user.getDisplayValue('department') || '',
        // The placement decides whether the email is shown; the server leaves it out entirely when not.
        email: options.showEmail === false ? '' : user.getValue('email') || '',
    };
})();
