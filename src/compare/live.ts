import { LANDMARKS, STYLE_PROPS, STYLES_SCRIPT } from '#src/refs/capture.ts';
import type { DevPage } from '#src/dev/agent.ts';
import type { StylesSnapshot } from './styles.ts';
import type { LiveStructure } from './source-diff.ts';

/**
 * What ref_compare reads from our dev page besides the screenshot: the landmark styles (the very script the capture
 * browser used for the reference's styles.json, so both sides are measured the same way) and the structure the source
 * layer compares (landmarks, headings, nav items, button copy, colors in use, custom properties).
 */

/** Collects the page's structure across open shadow roots (portals render inside them). */
const STRUCTURE_SCRIPT = `(() => {
  const all = [];
  const hosts = [];
  const walk = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) { hosts.push(el); walk(el.shadowRoot); } } };
  walk(document);
  const visible = (el) => { const r = el.getBoundingClientRect(); if (!r.width || !r.height) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) !== 0; };
  const up = (el) => el.assignedSlot || el.parentElement || (el.parentNode && el.parentNode.host) || null;
  const inNav = (el) => { for (let n = el, i = 0; n && i < 40; n = up(n), i++) { if (n.nodeType !== 1) continue; const t = n.tagName; const role = n.getAttribute('role'); if (t === 'NAV' || t === 'HEADER' || t === 'ASIDE' || role === 'navigation' || role === 'banner' || role === 'menubar' || role === 'tablist') return true; } return false; };
  const text = (el) => (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
  const landmarks = new Set();
  const roles = { banner: 'header', navigation: 'nav', main: 'main', complementary: 'aside', contentinfo: 'footer' };
  const headings = [];
  const nav = new Set();
  const buttons = new Set();
  const colors = new Set();
  let sampled = 0;
  for (const el of all) {
    const t = el.tagName;
    if (['HEADER', 'NAV', 'MAIN', 'ASIDE', 'FOOTER'].includes(t) && visible(el)) landmarks.add(t.toLowerCase());
    const role = el.getAttribute && el.getAttribute('role');
    if (role && roles[role] && visible(el)) landmarks.add(roles[role]);
    if (/^H[1-3]$/.test(t) && visible(el)) { const x = text(el); if (x) headings.push({ level: Number(t[1]), text: x.slice(0, 120) }); }
    if ((t === 'A' || t === 'BUTTON' || role === 'link' || role === 'button' || role === 'menuitem' || role === 'tab') && visible(el)) {
      const x = text(el) || el.getAttribute('aria-label') || '';
      if (x && x.length <= 80) { buttons.add(x); if (inNav(el)) nav.add(x); }
    }
    if (sampled < 3000 && visible(el)) {
      sampled++;
      const s = getComputedStyle(el);
      for (const v of [s.color, s.backgroundColor, s.borderTopColor]) if (v && v !== 'rgba(0, 0, 0, 0)') colors.add(v);
    }
  }
  const vars = {};
  for (const el of [document.documentElement, ...hosts]) {
    const s = getComputedStyle(el);
    for (let i = 0; i < s.length && Object.keys(vars).length < 400; i++) { const n = s[i]; if (n.startsWith('--') && !(n in vars)) vars[n] = s.getPropertyValue(n).trim(); }
  }
  return { landmarks: [...landmarks], headings: headings.slice(0, 60), nav: [...nav].slice(0, 200), buttons: [...buttons].slice(0, 400), colors: [...colors].slice(0, 400), vars };
})()`;

/**
 * The landmark styles of the open page, read with the capture browser's script.
 * @param page the dev page
 */
export async function liveStyles(page: DevPage): Promise<StylesSnapshot> {
    return (
        (await page.evaluate(`${STYLES_SCRIPT}(${JSON.stringify(LANDMARKS)}, ${JSON.stringify(STYLE_PROPS)})`)) || {
            landmarks: {},
        }
    );
}

/**
 * The structure of the open page for the source layer.
 * @param page the dev page
 */
export async function liveStructure(page: DevPage): Promise<LiveStructure> {
    return (
        (await page.evaluate(STRUCTURE_SCRIPT)) || {
            landmarks: [],
            headings: [],
            nav: [],
            buttons: [],
            colors: [],
            vars: {},
        }
    );
}

/**
 * The whole page as one PNG: the viewport grown to the page's height (up to `maxHeight`) so everything is inside it
 * and element lookups by point work in page coordinates, then restored. Scrolls to the top first.
 * @param page the dev page
 * @param width the width
 * @param maxHeight the tallest shot (the capture browser cuts references at the same height)
 * @returns base64 PNG and the height used
 */
export async function fullShot(
    page: DevPage,
    width: number,
    maxHeight: number
): Promise<{ png: string; height: number }> {
    await page.evaluate('window.scrollTo(0, 0)');
    const h = Number(
        await page.evaluate(
            'Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0, innerHeight)'
        )
    );
    const height = Math.max(200, Math.min(Math.ceil(h) || 900, maxHeight));
    await page.resize(width, height);
    // Layout settles after the resize (sticky headers, virtualized lists).
    await page.waitIdle(5000, 300);
    const png = await page.screenshot();
    return { png, height };
}
