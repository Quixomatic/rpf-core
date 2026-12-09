import type { DevPage } from './agent.ts';
import { resolveTarget, TargetError, type ResolvedTarget } from './snapshot.ts';

export type { ResolvedTarget };

/**
 * Actionability for the agent browser's actions (click, hover, type, fill, check, select): before any input is
 * dispatched, the target must be attached, visible, enabled (when it matters), inside the viewport after scrolling,
 * and the topmost element at its click point (hit-tested through open shadow roots and frames). A target that fails
 * gets a coded error naming the reason and the element responsible (`covered by <div#consent-banner> at its click
 * point`), at once: one check, no retry loop. Form actions refuse targets that can't take the input and read the
 * value back afterwards, warning when the page changed it (a mask, maxlength, a formatter).
 *
 * The checks run in the target's own frame (Runtime.callFunctionOn on its object), so elements inside open shadow
 * roots and same-origin iframes are measured where they live; out-of-process frames climb to their owner element in
 * the parent page through DOM.getFrameOwner.
 */

/** Why an action was refused (stable codes agents and tools can branch on). */
export type ActionCode =
    | 'not_found'
    | 'ref_unknown'
    | 'ref_stale'
    | 'detached'
    | 'not_visible'
    | 'disabled'
    | 'off_screen'
    | 'covered'
    | 'not_editable'
    | 'read_only'
    | 'not_selectable'
    | 'option_not_found'
    | 'ambiguous'
    | 'not_checkable';

/** A refused action: the code says why, the message names the element and what is in the way. */
export class ActionError extends Error {
    /**
     * @param code the stable reason code
     * @param message what happened, naming the element (and the cover, the option list...)
     * @param details structured extras (the cover, the click point, the available options)
     */
    constructor(
        readonly code: ActionCode,
        message: string,
        readonly details?: Record<string, unknown>
    ) {
        super(message);
        this.name = 'ActionError';
    }
}

/** What an action did, beyond "it was dispatched". Empty fields are left out. */
export interface ActionResult {
    /** The element acted on, e.g. `<button#save>`. */
    element?: string;
    /** A checkbox, radio or switch after the action (`mixed` = indeterminate). */
    checked?: boolean | 'mixed';
    /** A toggle button (aria-pressed) after the action. */
    pressed?: boolean | 'mixed';
    /** The field's value after type / fill (left out for password fields). */
    value?: string;
    /** The option a select / combobox shows after select. */
    selected?: string;
    /** It worked, but not quite as asked: `value_changed: ...`, `layout_unsettled: ...`. */
    warnings?: string[];
}

/** The object group our own remote objects go into (released after each action). */
const GROUP = 'rpf-act';

/** How long the target may keep moving after it was scrolled into view before we act anyway (ms). */
const SETTLE_MS = 300;

/** How long select waits for an opened combobox's popup or a filtered option to appear (ms). */
const POPUP_MS = 1000;

/** Protocol errors that mean the element or its document went away under us. */
const GONE =
    /Could not find object|Cannot find context|No node with given id|Execution context was destroyed|Node is detached|Inspected target navigated/i;

/**
 * Shared in-page helpers, inlined at the top of every function below (they run in the target's frame, where nothing
 * of ours exists): `describe` names an element `<tag#id>` or `<tag.class1.class2>`; `up` is the parent across shadow
 * roots and slots; `within(a, b)` is a inside b (or b itself); `deepHit` is the innermost element at a point through
 * open shadow roots; `frame` waits for the next frame (with a timer fallback for throttled pages); `norm` normalizes
 * text for matching.
 */
const HELPERS = `
    const describe = (n) => {
        if (!n || n.nodeType !== 1) return '<' + (n && n.nodeName ? String(n.nodeName).toLowerCase() : 'nothing') + '>';
        let s = n.tagName.toLowerCase();
        if (n.id && n.id.length < 60) s += '#' + n.id;
        else {
            // Plain class names only: Tailwind variants (peer/x, hover:bg-…, w-[3px]) say nothing about the element.
            const c = Array.from(n.classList).filter((x) => x.length < 40 && /^-?[a-zA-Z_][\\w-]*$/.test(x)).slice(0, 2);
            if (c.length) s += '.' + c.join('.');
        }
        return '<' + s + '>';
    };
    const up = (n) => n.assignedSlot || n.parentElement || (n.parentNode && n.parentNode.host) || null;
    const within = (a, b) => { for (let n = a; n; n = up(n)) if (n === b) return true; return false; };
    const deepHit = (doc, x, y) => {
        let h = doc.elementFromPoint(x, y);
        for (let i = 0; h && h.shadowRoot && i < 30; i++) {
            const inner = h.shadowRoot.elementFromPoint(x, y);
            if (!inner || inner === h) break;
            h = inner;
        }
        return h;
    };
    const frame = () => new Promise((r) => { const t = setTimeout(r, 34); requestAnimationFrame(() => { clearTimeout(t); r(); }); });
    const norm = (s) => String(s == null ? '' : s).replace(/\\s+/g, ' ').trim().toLowerCase();
`;

/**
 * The checks and the click point, run on the target (`this`). Options: enabled (refuse disabled targets), editable
 * ('type' or 'fill': refuse targets that can't take text), hit (hit-test the point). With `childPoint`, `this` is
 * instead the owner <iframe> of an out-of-process frame and the point (in that frame's viewport) is carried up into
 * this page. Returns `{ code, message, details }` on a refusal, else `{ element, x, y, top, warnings }` where top
 * says the point reached the main frame (false: a cross-origin parent stopped the climb).
 */
const PREPARE = `async function (o) {
    ${HELPERS}
    const el = this;
    const fail = (code, message, details) => ({ code, message, details });
    const warnings = [];
    // Carries a point of this window's viewport up through same-origin parents, hit-testing each frame owner.
    const climb = (win, x, y) => {
        for (let i = 0; i < 10; i++) {
            if (win === win.top) return { x, y, top: true };
            let fe = null;
            try { fe = win.frameElement; } catch (e) { fe = null; }
            if (!fe) return { x, y, top: false };
            const pw = fe.ownerDocument.defaultView;
            const fr = fe.getBoundingClientRect();
            const cs = pw.getComputedStyle(fe);
            x += fr.left + fe.clientLeft + (parseFloat(cs.paddingLeft) || 0);
            y += fr.top + fe.clientTop + (parseFloat(cs.paddingTop) || 0);
            if (x < 0 || y < 0 || x >= pw.innerWidth || y >= pw.innerHeight)
                return fail('off_screen', describe(el) + ' is inside ' + describe(fe) + ', whose part with it is outside the viewport', { frame: describe(fe) });
            if (o.hit) {
                const h = deepHit(fe.ownerDocument, x, y);
                if (h !== fe)
                    return fail('covered', describe(el) + ' (inside ' + describe(fe) + ') is covered by ' + describe(h) + ' at its click point (' + Math.round(x) + ', ' + Math.round(y) + '), so the input would land on that element instead', { cover: describe(h), point: { x: Math.round(x), y: Math.round(y) } });
            }
            win = pw;
        }
        return { x, y, top: win === win.top };
    };
    if (o.childPoint) {
        const win = el.ownerDocument.defaultView;
        const fr = el.getBoundingClientRect();
        const cs = win.getComputedStyle(el);
        const x = o.childPoint.x + fr.left + el.clientLeft + (parseFloat(cs.paddingLeft) || 0);
        const y = o.childPoint.y + fr.top + el.clientTop + (parseFloat(cs.paddingTop) || 0);
        if (x < 0 || y < 0 || x >= win.innerWidth || y >= win.innerHeight)
            return fail('off_screen', 'the target is inside ' + describe(el) + ', whose part with it is outside the viewport', { frame: describe(el) });
        if (o.hit) {
            const h = deepHit(el.ownerDocument, x, y);
            if (h !== el)
                return fail('covered', 'the target (inside ' + describe(el) + ') is covered by ' + describe(h) + ' at its click point (' + Math.round(x) + ', ' + Math.round(y) + '), so the input would land on that element instead', { cover: describe(h), point: { x: Math.round(x), y: Math.round(y) } });
        }
        return climb(win, x, y);
    }
    if (!el.isConnected) return fail('detached', describe(el) + ' is no longer in the document (the page re-rendered it): find it again');
    const name = describe(el);
    // Hidden: display / opacity on it or an ancestor (across shadow roots), visibility, zero size.
    for (let n = el; n && n.nodeType === 1; n = up(n)) {
        const s = getComputedStyle(n);
        if (s.display === 'none') return fail('not_visible', name + ' is not visible: display: none' + (n === el ? '' : ' on ' + describe(n)), { hiddenBy: describe(n), reason: 'display: none' });
        if (n !== el && s.contentVisibility === 'hidden') return fail('not_visible', name + ' is not visible: content-visibility: hidden on ' + describe(n), { hiddenBy: describe(n), reason: 'content-visibility: hidden' });
        if (Number(s.opacity) === 0) return fail('not_visible', name + ' is not visible: opacity: 0' + (n === el ? '' : ' on ' + describe(n)) + (el.labels && el.labels.length ? ' (a styled control: act on its label ' + describe(el.labels[0]) + ')' : ''), { hiddenBy: describe(n), reason: 'opacity: 0' });
    }
    const vis = getComputedStyle(el).visibility;
    if (vis !== 'visible') {
        let src = el;
        for (let n = up(el); n && n.nodeType === 1 && getComputedStyle(n).visibility === vis; n = up(n)) src = n;
        return fail('not_visible', name + ' is not visible: visibility: ' + vis + (src === el ? '' : ' from ' + describe(src)), { hiddenBy: describe(src), reason: 'visibility: ' + vis });
    }
    let rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0)
        return fail('not_visible', name + ' is not visible: zero size (' + Math.round(rect.width) + 'x' + Math.round(rect.height) + ')' + (el.labels && el.labels.length ? ' (act on its label ' + describe(el.labels[0]) + ')' : ''), { hiddenBy: name, reason: 'zero size' });
    // Disabled: the disabled property (a disabled fieldset included), aria-disabled or inert on it or an ancestor,
    // or outside an open modal dialog.
    if (o.enabled || o.editable) {
        if (el.matches(':disabled')) {
            const fs = el.disabled ? null : el.closest('fieldset[disabled]');
            return fail('disabled', name + ' is disabled' + (fs ? ' (inside the disabled ' + describe(fs) + ')' : ''), { disabledBy: describe(fs || el) });
        }
        for (let n = el; n; n = up(n)) {
            if (n.nodeType !== 1) continue;
            if (n.getAttribute('aria-disabled') === 'true') return fail('disabled', name + ' is disabled: aria-disabled="true"' + (n === el ? '' : ' on ' + describe(n)), { disabledBy: describe(n) });
            if (n.hasAttribute('inert')) return fail('disabled', name + ' is inert' + (n === el ? '' : ' (inside the inert ' + describe(n) + ')'), { disabledBy: describe(n) });
        }
        let modal = null;
        try { modal = el.ownerDocument.querySelector('dialog:modal'); } catch (e) { modal = null; }
        if (modal && !within(el, modal)) return fail('disabled', name + ' is outside the open modal dialog ' + describe(modal) + ', so it takes no input until the dialog closes', { disabledBy: describe(modal) });
    }
    if (o.editable) {
        const t = el.tagName;
        const typ = t === 'INPUT' ? (el.getAttribute('type') || 'text').toLowerCase() : '';
        const textTypes = ['text', 'search', 'email', 'url', 'tel', 'password', 'number'];
        const valueTypes = ['date', 'datetime-local', 'month', 'week', 'time', 'color', 'range'];
        const ok = t === 'TEXTAREA' || el.isContentEditable || (t === 'INPUT' && (textTypes.includes(typ) || (o.editable === 'fill' && valueTypes.includes(typ))));
        if (!ok) {
            const what = t === 'INPUT' ? '<input type=' + typ + '>' : name;
            const hint = t === 'INPUT' && valueTypes.includes(typ) ? ' (use fill to set it)' : typ === 'checkbox' || typ === 'radio' ? ' (use check)' : t === 'SELECT' ? ' (use select)' : '';
            return fail('not_editable', what + ' cannot be typed into' + hint, { element: name });
        }
        let ro = el.readOnly ? el : null;
        for (let n = el; n && !ro; n = up(n)) if (n.nodeType === 1 && n.getAttribute('aria-readonly') === 'true') ro = n;
        if (ro) return fail('read_only', name + ' is read-only' + (ro === el ? '' : ' (aria-readonly on ' + describe(ro) + ')'), { readOnlyBy: describe(ro) });
    }
    // The focused element of a type without a target: no scrolling or hit test, the input goes to the focus.
    if (o.checkOnly) return { element: name, x: 0, y: 0, top: true, warnings };
    // Into view (instant, whatever the page's scroll-behavior), then wait until it stops moving.
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const end = Date.now() + o.settleMs;
    let settled = false;
    while (Date.now() < end) {
        await frame();
        const r = el.getBoundingClientRect();
        if (r.left === rect.left && r.top === rect.top && r.width === rect.width && r.height === rect.height) { settled = true; break; }
        rect = r;
    }
    if (!settled) warnings.push('layout_unsettled: ' + name + ' was still moving ' + o.settleMs + ' ms after it was scrolled into view; acted at its latest position');
    if (!el.isConnected) return fail('detached', name + ' left the document while it was scrolled into view (the page re-rendered it): find it again');
    // The visible part: clipped by overflow ancestors (when that leaves anything), then by the viewport.
    let L = rect.left, T = rect.top, R = rect.right, B = rect.bottom, clippedBy = null;
    for (let n = up(el); n && n.nodeType === 1; n = up(n)) {
        const s = getComputedStyle(n);
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
        const p = n.getBoundingClientRect();
        const l2 = s.overflowX === 'visible' ? L : Math.max(L, p.left), r2 = s.overflowX === 'visible' ? R : Math.min(R, p.right);
        const t2 = s.overflowY === 'visible' ? T : Math.max(T, p.top), b2 = s.overflowY === 'visible' ? B : Math.min(B, p.bottom);
        // Positioned descendants can escape an ancestor's clip: an empty intersection is only a hint here, the hit test decides.
        if (r2 <= l2 || b2 <= t2) { clippedBy = describe(n); break; }
        L = l2; T = t2; R = r2; B = b2;
    }
    L = Math.max(L, 0); T = Math.max(T, 0); R = Math.min(R, innerWidth); B = Math.min(B, innerHeight);
    if (R <= L || B <= T)
        return fail('off_screen', name + ' is outside the viewport even after scrolling (its box: ' + Math.round(rect.left) + ', ' + Math.round(rect.top) + ', ' + Math.round(rect.width) + 'x' + Math.round(rect.height) + ' in a ' + innerWidth + 'x' + innerHeight + ' viewport)', { rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) } });
    const x = (L + R) / 2, y = (T + B) / 2;
    if (o.hit) {
        const h = deepHit(el.ownerDocument, x, y);
        let lands = !!h && within(h, el);
        // A label that forwards to it, or (pointer-events: none on the target) an ancestor that takes the click.
        if (!lands && h) for (let n = h; n && !lands; n = up(n)) if (n.tagName === 'LABEL' && n.control === el) lands = true;
        if (!lands && h && getComputedStyle(el).pointerEvents === 'none' && within(el, h)) lands = true;
        if (!lands) {
            const at = ' at its click point (' + Math.round(x) + ', ' + Math.round(y) + ')';
            return fail('covered', name + (clippedBy ? ' is clipped by the overflow of ' + clippedBy + '; ' + describe(h) + ' is' : ' is covered by ' + describe(h)) + at + ', so the input would land on that element instead', { cover: describe(h), point: { x: Math.round(x), y: Math.round(y) }, ...(clippedBy ? { clippedBy } : {}) });
        }
    }
    const c = climb(el.ownerDocument.defaultView, x, y);
    if (c.code) return c;
    return { element: name, x: c.x, y: c.y, top: c.top, warnings };
}`;

/** Label → its control (form actions on `text=Email` that found the label). Other elements are returned as they are. */
const RETARGET = `function () {
    return this.tagName === 'LABEL' && this.control ? this.control : this;
}`;

/**
 * The state of a checkable control at or around the target (a checkbox / radio / switch, a label for one, or an
 * element inside one), or null: `{ checked, pressed, element }`.
 */
const CHECK_STATE = `function () {
    ${HELPERS}
    let n = this;
    if (n.tagName === 'LABEL' && n.control) n = n.control;
    const isBox = (x) => x && x.nodeType === 1 && ((x.tagName === 'INPUT' && (x.type === 'checkbox' || x.type === 'radio')) || ['checkbox', 'radio', 'switch', 'menuitemcheckbox', 'menuitemradio'].includes(x.getAttribute('role')) || x.hasAttribute('aria-pressed'));
    for (let i = 0; i < 4 && n && !isBox(n); i++) n = up(n);
    if (!isBox(n)) return null;
    const aria = (v) => (v === 'mixed' ? 'mixed' : v === 'true');
    if (n.tagName === 'INPUT') return { element: describe(n), checked: n.indeterminate ? 'mixed' : n.checked };
    if (n.hasAttribute('aria-checked')) return { element: describe(n), checked: aria(n.getAttribute('aria-checked')) };
    if (n.hasAttribute('aria-pressed')) return { element: describe(n), pressed: aria(n.getAttribute('aria-pressed')) };
    return { element: describe(n), checked: n.getAttribute('data-state') === 'checked' };
}`;

/** The field's text state (`this` an input, textarea or contenteditable): value, selection, maxlength, password. */
const FIELD_STATE = `function () {
    const el = this;
    const text = 'value' in el && el.tagName !== 'BUTTON' ? String(el.value) : String(el.innerText || '').replace(/\\n$/, '');
    let start = null, end = null;
    try { start = el.selectionStart; end = el.selectionEnd; } catch (e) { start = null; }
    return { value: text, start, end, maxLength: el.maxLength > 0 ? el.maxLength : 0, password: el.type === 'password' };
}`;

/** Caret to the end (type appends) or everything selected (fill replaces), in an input, textarea or contenteditable. */
const PLACE_CARET = `function (all) {
    const el = this;
    if ('value' in el && el.tagName !== 'BUTTON') {
        try { if (all) el.select(); else el.setSelectionRange(el.value.length, el.value.length); } catch (e) { if (all) el.select(); }
        return true;
    }
    const sel = el.ownerDocument.defaultView.getSelection();
    const r = el.ownerDocument.createRange();
    r.selectNodeContents(el);
    if (!all) r.collapse(false);
    sel.removeAllRanges();
    sel.addRange(r);
    return true;
}`;

/** Sets an input's value through the native setter (date, time, color, range) and fires input and change. */
const SET_VALUE = `function (v) {
    const el = this;
    const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    d.set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
}`;

/** The element with focus, through open shadow roots and same-origin iframes (null: nothing but the body). */
const ACTIVE = `(() => {
    let a = document.activeElement;
    for (let i = 0; a && i < 30; i++) {
        if (a.shadowRoot && a.shadowRoot.activeElement) { a = a.shadowRoot.activeElement; continue; }
        let d = null;
        if (a.tagName === 'IFRAME' || a.tagName === 'FRAME') { try { d = a.contentDocument; } catch (e) { d = null; } }
        if (d && d.activeElement && d.activeElement !== d.body) { a = d.activeElement; continue; }
        break;
    }
    return a && a !== document.body && a !== document.documentElement ? a : null;
})()`;

/** What kind of select target `this` is: a native <select>, an ARIA listbox, a combobox, or something else. */
const SELECT_KIND = `function () {
    ${HELPERS}
    const el = this;
    if (el.tagName === 'SELECT') return { kind: 'native', element: describe(el) };
    const role = el.getAttribute('role');
    if (role === 'listbox') return { kind: 'listbox', element: describe(el) };
    if (role === 'combobox' || el.getAttribute('aria-haspopup') === 'listbox')
        return { kind: 'combobox', element: describe(el), expanded: el.getAttribute('aria-expanded') === 'true', editable: el.tagName === 'INPUT' || el.isContentEditable };
    return { kind: 'other', element: describe(el), role: role || '' };
}`;

/** Picks an option of a native <select> by value, label or text; reads the selection back after the page reacts. */
const NATIVE_SELECT = `async function (v) {
    ${HELPERS}
    const el = this;
    if (el.matches(':disabled')) return { code: 'disabled', message: describe(el) + ' is disabled' };
    const opts = Array.from(el.options);
    const o = opts.find((x) => x.value === v) || opts.find((x) => norm(x.label) === norm(v)) || opts.find((x) => norm(x.textContent) === norm(v));
    if (!o) return { code: 'option_not_found', message: describe(el) + ' has no option "' + v + '"', options: opts.slice(0, 40).map((x) => x.label || x.value) };
    if (o.disabled) return { code: 'disabled', message: 'option "' + (o.label || o.value) + '" of ' + describe(el) + ' is disabled' };
    if (el.multiple) for (const x of opts) x.selected = x === o;
    else el.value = o.value;
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    await frame();
    await frame();
    const now = el.selectedOptions[0];
    return { element: describe(el), asked: o.label || o.value, selected: now ? now.label || now.value : '' };
}`;

/**
 * The popup of a combobox (`this`): the element its aria-controls / aria-owns names, else the last visible
 * listbox anywhere on the page (portaled popups sit at the end of the body). A listbox target is its own popup.
 */
const POPUP = `function () {
    const el = this;
    if (el.getAttribute('role') === 'listbox') return el;
    const roots = [];
    const walk = (r) => { roots.push(r); for (const e of r.querySelectorAll('*')) if (e.shadowRoot) walk(e.shadowRoot); };
    walk(el.ownerDocument);
    const shown = (n) => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(n).visibility === 'visible'; };
    for (const attr of ['aria-controls', 'aria-owns'])
        for (const id of (el.getAttribute(attr) || '').split(' ').filter(Boolean))
            for (const r of roots) {
                const c = r.getElementById ? r.getElementById(id) : r.querySelector('#' + CSS.escape(id));
                if (c && shown(c)) return c;
            }
    let last = null;
    for (const r of roots) for (const b of r.querySelectorAll('[role=listbox]')) if (b !== el && shown(b)) last = b;
    return last;
}`;

/** The options under a popup (`this`), across shadow roots, as a list the next two functions share. */
const OPTIONS_OF = `
    const opts = [];
    const walk = (r) => { for (const e of r.querySelectorAll('*')) { if (e.getAttribute('role') === 'option') opts.push(e); if (e.shadowRoot) walk(e.shadowRoot); } };
    walk(this);
    if (this.shadowRoot) walk(this.shadowRoot);
    const label = (o) => norm(o.getAttribute('aria-label') || o.textContent);
    const shown = (o) => String(o.getAttribute('aria-label') || o.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
`;

/** Which option of a popup (`this`) matches: exact label or value first, else one that contains the text. */
const MATCH_OPTION = `function (v) {
    ${HELPERS}
    ${OPTIONS_OF}
    const want = norm(v);
    let i = opts.findIndex((o) => label(o) === want || o.getAttribute('data-value') === v || o.getAttribute('value') === v);
    if (i < 0) {
        const part = opts.map((o, k) => (label(o).includes(want) ? k : -1)).filter((k) => k >= 0);
        if (part.length > 1) return { index: -1, ambiguous: part.slice(0, 20).map((k) => shown(opts[k])), options: [] };
        if (part.length === 1) i = part[0];
    }
    return { index: i, options: opts.slice(0, 40).map(shown) };
}`;

/** The option at an index of MATCH_OPTION's list (as an object). */
const OPTION_AT = `function (i) {
    ${HELPERS}
    ${OPTIONS_OF}
    return opts[i] || null;
}`;

/** An option's label as shown (aria-label, else its text). */
const OPTION_LABEL = `function () {
    return String(this.getAttribute('aria-label') || this.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 200);
}`;

/** The text filter of a combobox's popup: the combobox itself when it takes text, else the popup's own input. */
const FILTER_INPUT = `function (popup) {
    const el = this;
    if (el.tagName === 'INPUT' || el.isContentEditable) return el;
    // Only inside the popup or the popover around it (cmdk / Radix): never some other field of the page.
    const scope = popup && popup.closest ? popup.closest('[role=dialog],[data-radix-popper-content-wrapper]') || popup : null;
    return (scope && scope.querySelector('input[role=combobox], input:not([type=hidden])')) || null;
}`;

/** What a combobox (`this`) shows after a pick: its value or text, and whether it is still open. */
const COMBO_SHOWS = `function () {
    const el = this;
    const text = 'value' in el && el.tagName === 'INPUT' ? el.value : el.textContent;
    return { shows: String(text || '').replace(/\\s+/g, ' ').trim().slice(0, 200), expanded: el.getAttribute('aria-expanded') === 'true' };
}`;

/** The center of `this` after scrolling it into view (dev_act scroll's wheel point). */
const CENTER = `function () {
    this.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const r = this.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}`;

/** An element handle: our own objects (an option, a label's control) or a resolved target. */
interface Handle {
    objectId: string;
    sessionId?: string;
    frameId?: string;
}

/**
 * Turns a protocol failure into an ActionError when it means the element went away.
 * @param e the error
 * @param what the element or target, for the message
 * @returns the error to throw
 */
function gone(e: any, what: string): Error {
    if (e instanceof ActionError) return e;
    if (GONE.test(String(e?.message)))
        return new ActionError(
            'detached',
            `${what} is no longer in the page (it re-rendered or navigated): find it again`
        );
    return e;
}

/**
 * Calls a function on a remote object in its own frame.
 * @param page the page
 * @param h the object (and the session of its frame)
 * @param fn the function source (`this` is the object)
 * @param args plain JSON arguments, or `{ objectId }` for remote objects
 * @param byValue return the JSON value (true) or a remote object (false)
 * @returns the value, or the remote object
 */
async function callOn(page: DevPage, h: Handle, fn: string, args: unknown[] = [], byValue = true): Promise<any> {
    const r = await page.send(
        'Runtime.callFunctionOn',
        {
            objectId: h.objectId,
            functionDeclaration: fn,
            arguments: args.map((a) =>
                a && typeof a === 'object' && 'objectId' in (a as any)
                    ? { objectId: (a as any).objectId }
                    : { value: a }
            ),
            returnByValue: byValue,
            awaitPromise: true,
            objectGroup: GROUP,
        },
        h.sessionId,
        10_000
    );
    if (r.exceptionDetails)
        throw new Error(
            (r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text
        );
    return byValue ? r.result.value : r.result;
}

/**
 * Like callOn with a remote-object result: a handle in the same frame, or null for null / undefined.
 * @param page the page
 * @param h the object the function runs on
 * @param fn the function source
 * @param args its arguments
 * @returns the handle, or null
 */
async function handleOn(page: DevPage, h: Handle, fn: string, args: unknown[] = []): Promise<Handle | null> {
    const r = await callOn(page, h, fn, args, false);
    if (!r || !r.objectId || r.subtype === 'null') return null;
    return { objectId: r.objectId, sessionId: h.sessionId, frameId: h.frameId };
}

/**
 * The target as an element handle: a selector or ref string goes through the ref snapshot's resolver (snapshot.ts
 * resolveTarget), whose coded failures (`not_found`, `ref_unknown`, `ref_stale`) come back as ActionErrors with the
 * same code, so dev_act reports every refusal one way. A ResolvedTarget passes through.
 * @param page the page
 * @param target a selector, a ref, or an already resolved target
 * @returns the element
 */
async function resolve(page: DevPage, target: string | ResolvedTarget): Promise<ResolvedTarget> {
    if (typeof target !== 'string') return target;
    try {
        return await resolveTarget(page, target);
    } catch (e) {
        if (e instanceof TargetError) throw new ActionError(e.code, e.message);
        throw e;
    }
}

/** Where to click, once the checks passed. */
interface ClickPoint {
    x: number;
    y: number;
    element: string;
    warnings: string[];
}

/**
 * Runs the checks on a target and finds its click point in main-frame viewport coordinates: attached, visible,
 * enabled (opts.enabled), editable (opts.editable), scrolled into view and settled, inside the viewport, and the
 * topmost element at the point (opts.hit) through shadow roots, same-origin frames and one out-of-process frame hop.
 * @param page the page
 * @param h the target
 * @param what the target as the caller named it (messages)
 * @param opts which checks
 * @returns the point
 */
async function prepare(
    page: DevPage,
    h: Handle,
    what: string,
    opts: { enabled?: boolean; editable?: 'type' | 'fill'; hit?: boolean }
): Promise<ClickPoint> {
    let r: any;
    try {
        r = await callOn(page, h, PREPARE, [{ ...opts, settleMs: SETTLE_MS }]);
    } catch (e) {
        throw gone(e, what);
    }
    if (r && r.code) throw new ActionError(r.code, r.message, r.details);
    const warnings: string[] = r.warnings || [];
    let { x, y } = r;
    if (!r.top && h.sessionId) {
        // An out-of-process frame: carry the point into the page through the owner <iframe> of the session's root
        // frame (the climb inside the frame already went up through its same-origin frames).
        try {
            const tree = await page.send('Page.getFrameTree', {}, h.sessionId);
            const owner = await page.send('DOM.getFrameOwner', { frameId: tree.frameTree.frame.id });
            const obj = await page.send('DOM.resolveNode', { backendNodeId: owner.backendNodeId, objectGroup: GROUP });
            const up = await callOn(page, { objectId: obj.object.objectId }, PREPARE, [
                { hit: opts.hit, childPoint: { x, y } },
            ]);
            if (up && up.code)
                throw new ActionError(up.code, `${r.element} ${up.message.replace(/^the target /, '')}`, up.details);
            x = up.x;
            y = up.y;
            if (!up.top)
                warnings.push(
                    'cover_check_partial: the target sits in nested cross-origin frames; only the inner frames were hit-tested'
                );
        } catch (e) {
            if (e instanceof ActionError) throw e;
            warnings.push(
                `cover_check_partial: the frame owner of ${r.element} could not be measured (${String((e as Error).message).split('\n')[0]})`
            );
        }
    } else if (!r.top)
        warnings.push('cover_check_partial: the target sits in a cross-origin frame; only that frame was hit-tested');
    return { x, y, element: r.element, warnings };
}

/**
 * Releases the remote objects our checks created (the resolved target's own objects belong to its resolver).
 * @param page the page
 * @param sessionIds the sessions used (the page's own is always released)
 */
async function release(page: DevPage, sessionIds: (string | undefined)[] = []): Promise<void> {
    for (const sessionId of new Set([undefined, ...sessionIds]))
        await page.send('Runtime.releaseObjectGroup', { objectGroup: GROUP }, sessionId).catch(() => {});
}

/**
 * Real mouse events at a point (move, press, release).
 * @param page the page
 * @param p the point (main-frame viewport)
 * @param button which button
 * @param clickCount 1 or 2
 */
async function mouseClick(
    page: DevPage,
    p: { x: number; y: number },
    button: 'left' | 'right',
    clickCount: number
): Promise<void> {
    const { x, y } = p;
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount });
}

/**
 * A short pause for the page to react to an action (two frames' worth) before reading state back.
 * @param ms how long
 */
const pause = (ms = 60) => new Promise((r) => setTimeout(r, ms));

/**
 * Reads a checkable state around a handle (checkbox, radio, switch, toggle button), if any.
 * @param page the page
 * @param h the element
 * @returns the state fields for ActionResult, or {}
 */
async function checkState(page: DevPage, h: Handle): Promise<Pick<ActionResult, 'checked' | 'pressed'>> {
    const s = await callOn(page, h, CHECK_STATE).catch(() => null);
    if (!s) return {};
    return s.pressed !== undefined ? { pressed: s.pressed } : { checked: s.checked };
}

/**
 * Builds an ActionResult, leaving out empty fields.
 * @param r the fields
 */
function result(r: ActionResult): ActionResult {
    const out: ActionResult = {};
    for (const [k, v] of Object.entries(r))
        if (v !== undefined && !(Array.isArray(v) && !v.length)) (out as any)[k] = v;
    return out;
}

/**
 * Clicks a target with real mouse events at its click point, after the checks (visible, enabled, in view, not
 * covered). A checkbox, radio, switch or toggle button reports its state afterwards.
 * @param page the page
 * @param target a selector, a ref, or a resolved target
 * @param o mouse button and click count
 * @returns the element and, for toggles, the resulting state
 */
export async function clickTarget(
    page: DevPage,
    target: string | ResolvedTarget,
    o: { button?: 'left' | 'right'; clickCount?: number } = {}
): Promise<ActionResult> {
    const t = await resolve(page, target);
    const what = typeof target === 'string' ? target : t.ref || 'the target';
    try {
        const p = await prepare(page, t, what, { enabled: true, hit: true });
        await mouseClick(page, p, o.button || 'left', o.clickCount || 1);
        await pause();
        const state = await checkState(page, t);
        return result({ element: p.element, ...state, warnings: p.warnings });
    } finally {
        await release(page, [t.sessionId]);
    }
}

/**
 * Moves the mouse onto a target after the checks (visible, in view, not covered; disabled targets can be hovered).
 * @param page the page
 * @param target a selector, a ref, or a resolved target
 * @returns the element
 */
export async function hoverTarget(page: DevPage, target: string | ResolvedTarget): Promise<ActionResult> {
    const t = await resolve(page, target);
    const what = typeof target === 'string' ? target : t.ref || 'the target';
    try {
        const p = await prepare(page, t, what, { hit: true });
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
        return result({ element: p.element, warnings: p.warnings });
    } finally {
        await release(page, [t.sessionId]);
    }
}

/**
 * The wheel point for scrolling inside an element: its center after scrolling it into view (no checks: scrolling
 * a list under an overlay is fine).
 * @param page the page
 * @param target a selector, a ref, or a resolved target
 * @returns the point
 */
export async function scrollPoint(page: DevPage, target: string | ResolvedTarget): Promise<{ x: number; y: number }> {
    const t = await resolve(page, target);
    try {
        return await callOn(page, t, CENTER);
    } catch (e) {
        throw gone(e, typeof target === 'string' ? target : 'the target');
    } finally {
        await release(page, [t.sessionId]);
    }
}

/**
 * The warning for a field whose value isn't what the input should have produced (a mask, maxlength, a formatter,
 * a controlled input that rejected it). Password values are never echoed.
 * @param verb 'typed' or 'filled'
 * @param text what was entered
 * @param expected what the field should show
 * @param after the field's state afterwards
 * @returns the warning, or null when the value is as expected
 */
function valueWarning(
    verb: string,
    text: string,
    expected: string,
    after: { value: string; maxLength: number; password: boolean }
): string | null {
    if (after.value === expected) return null;
    const why = after.maxLength && expected.length > after.maxLength ? ` (maxlength ${after.maxLength})` : '';
    if (after.password)
        return `value_changed: ${verb} ${text.length} characters into a password field; it holds ${after.value.length}, expected ${expected.length}${why}`;
    const q = (s: string) => JSON.stringify(s.length > 200 ? s.slice(0, 200) + '…' : s);
    return `value_changed: ${verb} ${q(text)} → ${q(after.value)}${expected !== text ? ` (expected ${q(expected)})` : ''}${why}`;
}

/**
 * Types text like a user (Input.insertText) into a field: the target after clicking it (the caret goes to the end,
 * so the text is appended), or the focused element. Refuses targets that can't take text (`not_editable`,
 * `read_only`, `disabled`) and warns when the field ends up holding something else (`value_changed`).
 * @param page the page
 * @param text the text
 * @param target the field (a selector, a ref, a resolved target), or none for the focused element
 * @returns the field and its value afterwards
 */
export async function typeInto(page: DevPage, text: string, target?: string | ResolvedTarget): Promise<ActionResult> {
    return enterText(page, text, target, 'type');
}

/**
 * Replaces a field's value like a user (select all, then insert; an empty text clears it). Date, time, color and
 * range inputs are set through their value. Same refusals and read-back as typeInto.
 * @param page the page
 * @param target the field
 * @param text the new value
 * @returns the field and its value afterwards
 */
export async function fillTarget(page: DevPage, target: string | ResolvedTarget, text: string): Promise<ActionResult> {
    return enterText(page, text, target, 'fill');
}

/**
 * typeInto and fillTarget.
 * @param page the page
 * @param text the text
 * @param target the field, or none (type only: the focused element)
 * @param mode type (append) or fill (replace)
 */
async function enterText(
    page: DevPage,
    text: string,
    target: string | ResolvedTarget | undefined,
    mode: 'type' | 'fill'
): Promise<ActionResult> {
    const sessions: (string | undefined)[] = [];
    try {
        let field: Handle | null;
        let what: string;
        let warnings: string[] = [];
        let element = '';
        if (target === undefined || target === '') {
            what = 'the focused element';
            const r = await page.send('Runtime.evaluate', {
                expression: ACTIVE,
                returnByValue: false,
                objectGroup: GROUP,
            });
            field =
                r.result && r.result.objectId && r.result.subtype !== 'null' ? { objectId: r.result.objectId } : null;
            if (!field)
                throw new ActionError(
                    'not_editable',
                    'Nothing editable has focus: pass the field as the target (or click it first)'
                );
            const tag = await callOn(page, field, 'function () { return this.tagName; }');
            if (tag === 'IFRAME' || tag === 'FRAME') {
                // Focus inside a cross-origin frame: nothing to check or read back from here.
                await page.send('Input.insertText', { text });
                return result({ warnings: ['unchecked: the focused element is inside a cross-origin frame'] });
            }
            const chk = await callOn(page, field, PREPARE, [{ editable: mode, enabled: true, checkOnly: true }]);
            if (chk && chk.code) throw new ActionError(chk.code, chk.message, chk.details);
            element = chk.element;
            await callOn(page, field, PLACE_CARET, [mode === 'fill']);
        } else {
            const t = await resolve(page, target);
            sessions.push(t.sessionId);
            what = typeof target === 'string' ? target : t.ref || 'the target';
            field = (await handleOn(page, t, RETARGET).catch((e) => Promise.reject(gone(e, what)))) || t;
            const p = await prepare(page, field, what, { editable: mode, hit: true });
            element = p.element;
            warnings = p.warnings;
            await mouseClick(page, p, 'left', 1);
            await callOn(page, field, PLACE_CARET, [mode === 'fill']);
        }
        const before = await callOn(page, field, FIELD_STATE);
        const tag = await callOn(
            page,
            field,
            'function () { return this.tagName === "INPUT" ? (this.type || "text") : ""; }'
        );
        let expected: string;
        if (mode === 'fill' && ['date', 'datetime-local', 'month', 'week', 'time', 'color', 'range'].includes(tag)) {
            await callOn(page, field, SET_VALUE, [text]);
            expected = text;
        } else {
            // A contenteditable has no selectionStart: its caret was put at the end (type) or around everything (fill).
            const e = typeof before.end === 'number' ? before.end : before.value.length;
            const s = typeof before.start === 'number' ? before.start : mode === 'fill' ? 0 : e;
            expected = before.value.slice(0, s) + text + before.value.slice(e);
            if (text) await page.send('Input.insertText', { text });
            else if (mode === 'fill' && before.value) {
                await page.send('Input.dispatchKeyEvent', {
                    type: 'rawKeyDown',
                    key: 'Delete',
                    code: 'Delete',
                    windowsVirtualKeyCode: 46,
                });
                await page.send('Input.dispatchKeyEvent', {
                    type: 'keyUp',
                    key: 'Delete',
                    code: 'Delete',
                    windowsVirtualKeyCode: 46,
                });
            }
        }
        await pause();
        const after = await callOn(page, field, FIELD_STATE).catch((e) => Promise.reject(gone(e, what)));
        const warn = valueWarning(mode === 'fill' ? 'filled' : 'typed', text, expected, after);
        if (warn) warnings.push(warn);
        return result({ element, value: after.password ? undefined : after.value, warnings });
    } finally {
        await release(page, sessions);
    }
}

/**
 * Sets a checkbox, radio or switch to checked (or unchecked) by clicking it, or its label when the control itself is
 * a hidden styled input; a control already in that state is left alone. Refuses targets that aren't checkable
 * (`not_checkable`) and warns when the click didn't change the state.
 * @param page the page
 * @param target the control, or its label
 * @param checked the wanted state (default true)
 * @returns the control and its state afterwards
 */
export async function checkTarget(
    page: DevPage,
    target: string | ResolvedTarget,
    checked = true
): Promise<ActionResult> {
    const t = await resolve(page, target);
    const what = typeof target === 'string' ? target : t.ref || 'the target';
    try {
        const s = await callOn(page, t, CHECK_STATE).catch((e) => Promise.reject(gone(e, what)));
        if (!s || (s.checked === undefined && s.pressed === undefined))
            throw new ActionError(
                'not_checkable',
                `${what} is not a checkbox, radio or switch (nor a label of one): use click`
            );
        const now = s.pressed !== undefined ? s.pressed : s.checked;
        if (now === checked)
            return result({ element: s.element, ...(s.pressed !== undefined ? { pressed: now } : { checked: now }) });
        // A styled control often hides the real input: click its label instead when the input itself can't be.
        let p: ClickPoint;
        try {
            p = await prepare(page, t, what, { enabled: true, hit: true });
        } catch (e) {
            const label = await handleOn(
                page,
                t,
                'function () { const c = this.tagName === "LABEL" ? null : this; return c && c.labels && c.labels.length ? c.labels[0] : null; }'
            ).catch(() => null);
            if (!(e instanceof ActionError) || e.code !== 'not_visible' || !label) throw e;
            if (await callOn(page, t, 'function () { return this.matches(":disabled"); }'))
                throw new ActionError('disabled', `${s.element} is disabled`);
            p = await prepare(page, label, what, { enabled: true, hit: true });
        }
        await mouseClick(page, p, 'left', 1);
        await pause();
        const after = await checkState(page, t);
        const got = after.pressed !== undefined ? after.pressed : after.checked;
        const warnings = [...p.warnings];
        if (got !== checked)
            warnings.push(
                `state_unchanged: clicked ${s.element} but it is ${got === 'mixed' ? 'mixed' : got ? 'checked' : 'unchecked'}` +
                    (checked === false && s.element.startsWith('<input')
                        ? ' (a radio is unchecked by picking another one)'
                        : '')
            );
        return result({ element: s.element, ...after, warnings });
    } finally {
        await release(page, [t.sessionId]);
    }
}

/**
 * Picks an option: of a native <select> (by value, label or text), or of an ARIA combobox or listbox (Radix,
 * Headless UI, cmdk and the like): the combobox is opened with a real click, its popup found (aria-controls, else the
 * newest visible listbox), the option matched by label or value (typing into the filter input when it isn't
 * rendered yet) and clicked with the usual checks. Refuses with `option_not_found` (listing the options),
 * `ambiguous`, `disabled` or `not_selectable`; reads the selection back.
 * @param page the page
 * @param target the select, combobox or listbox (or a label of one)
 * @param value the option's value or label
 * @returns what the control shows afterwards
 */
export async function selectOption(
    page: DevPage,
    target: string | ResolvedTarget,
    value: string
): Promise<ActionResult> {
    const t = await resolve(page, target);
    const what = typeof target === 'string' ? target : t.ref || 'the target';
    try {
        const el = (await handleOn(page, t, RETARGET).catch((e) => Promise.reject(gone(e, what)))) || t;
        const kind = await callOn(page, el, SELECT_KIND);
        if (kind.kind === 'native') {
            const r = await callOn(page, el, NATIVE_SELECT, [value]);
            if (r.code) throw new ActionError(r.code, r.message, r.options ? { options: r.options } : undefined);
            const warnings =
                r.selected !== r.asked
                    ? [`value_changed: selected ${JSON.stringify(r.asked)} → ${JSON.stringify(r.selected)}`]
                    : [];
            return result({ element: r.element, selected: r.selected, warnings });
        }
        if (kind.kind === 'other')
            throw new ActionError(
                'not_selectable',
                `${kind.element}${kind.role ? ` (role ${kind.role})` : ''} is not a <select>, combobox or listbox: click the option instead`
            );
        const warnings: string[] = [];
        let opened = false;
        if (kind.kind === 'combobox' && !kind.expanded) {
            const p = await prepare(page, el, what, { enabled: true, hit: true });
            warnings.push(...p.warnings);
            await mouseClick(page, p, 'left', 1);
            opened = true;
        }
        /**
         * Polls for the combobox's popup.
         * @param ms the longest wait
         * @returns the popup, or null
         */
        const findPopup = async (ms: number): Promise<Handle | null> => {
            const end = Date.now() + ms;
            let found: Handle | null = null;
            while (!found && Date.now() < end) {
                found = await handleOn(page, el, POPUP);
                if (!found) await pause(50);
            }
            return found;
        };
        const close = async () => {
            if (!opened) return;
            for (const type of ['rawKeyDown', 'keyUp'])
                await page
                    .send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
                    .catch(() => {});
        };
        // An editable combobox (an autocomplete) may show no list until something is typed: wait less for it.
        let popup = await findPopup(kind.editable ? 300 : POPUP_MS);
        let m: any = popup ? await callOn(page, popup, MATCH_OPTION, [value]) : { index: -1, options: [] };
        if (m.index < 0 && !m.ambiguous) {
            // Not rendered yet (a filtered or virtualized list): type into its filter, then look again.
            const filter = await handleOn(page, el, FILTER_INPUT, [popup ? { objectId: popup.objectId } : null]);
            if (filter) {
                await callOn(page, filter, 'function () { this.focus(); return true; }');
                await callOn(page, filter, PLACE_CARET, [true]);
                await page.send('Input.insertText', { text: value });
                opened = true;
                const until = Date.now() + POPUP_MS;
                while (m.index < 0 && !m.ambiguous && Date.now() < until) {
                    await pause(50);
                    popup = (await handleOn(page, el, POPUP)) || popup;
                    if (popup) m = await callOn(page, popup, MATCH_OPTION, [value]).catch(() => m);
                }
            }
        }
        if (!popup) {
            await close();
            throw new ActionError(
                'option_not_found',
                `${kind.element} showed no listbox within ${POPUP_MS} ms, so there is no option "${value}" to pick`
            );
        }
        if (m.ambiguous) {
            await close();
            throw new ActionError(
                'ambiguous',
                `"${value}" matches ${m.ambiguous.length} options of ${kind.element}: ${m.ambiguous.map((x: string) => JSON.stringify(x)).join(', ')}; give the whole label`,
                { matches: m.ambiguous }
            );
        }
        if (m.index < 0) {
            await close();
            throw new ActionError(
                'option_not_found',
                `${kind.element} has no option "${value}"${m.options.length ? `; options: ${m.options.map((x: string) => JSON.stringify(x)).join(', ')}` : ' (its list is empty)'}`,
                { options: m.options }
            );
        }
        const option = await handleOn(page, popup, OPTION_AT, [m.index]);
        if (!option)
            throw new ActionError('detached', `the option "${value}" left the page before it could be clicked`);
        const picked: string = await callOn(page, option, OPTION_LABEL);
        const p = await prepare(page, option, `option "${picked}"`, { enabled: true, hit: true });
        warnings.push(...p.warnings);
        await mouseClick(page, p, 'left', 1);
        await pause();
        if (kind.kind === 'listbox') {
            const sel = await callOn(
                page,
                option,
                'function () { return this.isConnected ? this.getAttribute("aria-selected") : null; }'
            ).catch(() => null);
            if (sel === 'false') warnings.push(`state_unchanged: clicked option "${picked}" but it is not selected`);
            return result({ element: kind.element, selected: picked, warnings });
        }
        // What the combobox shows now (a trigger's text, an input's value); a combobox that shows nothing (an empty
        // chips input, an icon trigger) can't be checked this way.
        const shows = await callOn(page, el, COMBO_SHOWS).catch(() => null);
        if (shows && shows.shows && !shows.shows.toLowerCase().includes(picked.toLowerCase()))
            warnings.push(`value_changed: picked "${picked}" but ${kind.element} shows ${JSON.stringify(shows.shows)}`);
        return result({ element: kind.element, selected: picked, warnings });
    } finally {
        await release(page, [t.sessionId]);
    }
}
