/**
 * Instance parity of the pull and rpf dev, without an instance: equal-order siblings follow creation time
 * (serialize.ts instanceOrder) and menu items with conditions / criteria follow the instance's own menus
 * (dev/structure.ts applyInstanceAudience).
 *
 *   bun run test/order.ts
 */
import { instanceOrder } from '../src/workspace/serialize.ts';
import { applyInstanceAudience, instanceMenuIds } from '../src/dev/structure.ts';
import type { SnapRecord } from '../src/workspace/snapshot.ts';
import type { DevMenuItem } from '../../dev-host/src/protocol.ts';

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

/**
 * A placement-like snapshot record.
 * @param id sys_id stand-in (sorts like one)
 * @param order the order field
 * @param region the region field
 * @param createdOn sys_created_on, or undefined for an older server
 */
function rec(id: string, order: number, region: string, createdOn?: string): SnapRecord {
    return {
        table: 'x',
        id,
        scope: 's',
        modCount: 0,
        updatedOn: '',
        updatedBy: '',
        hash: '',
        createdOn,
        fields: { order: String(order), region },
    };
}
const ids = (l: SnapRecord[]) => l.map((r) => r.id).join(',');
const byRegion = (r: SnapRecord) => r.fields.region;

// Plain sort (order, then sys_id) as serialize.ts produces it.
const plain = [
    rec('a', 100, 'header', '2026-01-03 00:00:00'),
    rec('b', 100, 'footer', '2026-01-01 00:00:00'),
    rec('c', 100, 'header', '2026-01-02 00:00:00'),
    rec('d', 200, 'header', '2026-01-01 00:00:00'),
];
ok(
    'a tie in one region moves into creation order, in its own slots',
    ids(instanceOrder(plain, byRegion)) === 'c,b,a,d'
);
ok('the input array is not changed', ids(plain) === 'a,b,c,d');
ok(
    'same order in different regions never swaps',
    ids(instanceOrder([rec('a', 1, 'x', '2'), rec('b', 1, 'y', '1')], byRegion)) === 'a,b'
);
ok(
    'without createdOn (older server) the plain order stays',
    ids(instanceOrder([rec('a', 1, 'x'), rec('b', 1, 'x', '1')], byRegion)) === 'a,b'
);
ok(
    'equal creation times fall back to sys_id order',
    ids(instanceOrder([rec('a', 1, 'x', '1'), rec('b', 1, 'x', '1')], byRegion)) === 'a,b'
);

/**
 * A menu item.
 * @param id instance sys_id (32 hex) or a local unit key
 * @param flagged instanceAudience
 * @param children nested items
 */
function item(id: string, flagged: boolean, children: DevMenuItem[] = []): DevMenuItem {
    return { id, type: 'page', label: id, roles: [], instanceAudience: flagged || undefined, children };
}
const sid = (n: number) => String(n).padStart(32, '0');
const menus = {
    primary: {
        key: 'primary',
        name: 'Primary',
        items: [
            item(sid(1), false),
            item(sid(2), true),
            item(sid(3), true),
            item('item:primary/New', true),
            item(sid(9), false, [item(sid(4), true), item(sid(5), true)]),
        ],
    },
};
const visible = instanceMenuIds({
    primary: [{ id: sid(1) }, { id: sid(3) }, { id: sid(9), children: [{ id: sid(5) }] }],
});
const r = applyInstanceAudience(menus, visible);
const flat = (l: DevMenuItem[]): string[] => l.flatMap((i) => [i.id, ...flat(i.children)]);
ok(
    'flagged instance items follow the instance; local and unflagged items stay',
    flat(r.menus.primary.items).join(',') === [sid(1), sid(3), 'item:primary/New', sid(9), sid(5)].join(','),
    flat(r.menus.primary.items)
);
ok('hidden count', r.hidden === 2, r.hidden);
ok('no bootstrap: nothing changes', applyInstanceAudience(menus, null).menus === menus);

console.log(failures ? `\n${failures} failure(s)` : '\nall passed');
process.exit(failures ? 1 : 0);
