/**
 * Update-set capture names (workspace/capture.ts captureTable): criteria records travel with their legacy m2m table
 * names, but since React Portal 1.80.0 their sys_update_xml entries are named after x_312987_portal_criteria_link.
 *
 *   bun run test/capture.ts
 */
import { captureTable } from '#src/workspace/capture.ts';

let failures = 0;

/**
 * Records one check.
 * @param label what is checked
 * @param cond the result
 * @param detail printed on failure
 */
function ok(label: string, cond: unknown, detail?: unknown): void {
    if (!cond) failures++;
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : '  ' + JSON.stringify(detail)}`);
}

const P = 'x_312987_portal_';
const LINK = P + 'criteria_link';

for (const owner of ['portal', 'page', 'item', 'panel', 'variant', 'placement', 'vrule'])
    for (const side of ['_uc', '_uc_no']) {
        const t = P + owner + side;
        ok(`${t} → criteria_link`, captureTable(t) === LINK, captureTable(t));
    }

for (const kind of ['view_rule', 'record_field', 'formatter', 'cell_renderer'])
    ok(`${P + kind} → view_config`, captureTable(P + kind) === P + 'view_config', captureTable(P + kind));

for (const t of [P + 'page', P + 'placement', P + 'menu_item', P + 'criteria_link', P + 'view_config', 'db_image'])
    ok(`${t} keeps its name`, captureTable(t) === t, captureTable(t));

ok('a lookalike outside React Portal keeps its name', captureTable('x_other_page_uc') === 'x_other_page_uc');
ok('an unknown owner keeps its name', captureTable(P + 'menu_uc') === P + 'menu_uc');

console.log(failures ? `\n${failures} failure(s)` : '\nall passed');
process.exit(failures ? 1 : 0);
