// tests/archivePaging.test.ts
// Pagination des archives et du journal : pages successives = lecture
// complète d'avant (même ordre, mêmes entrées, rien de perdu), filtre par
// groupe identique au filtrage en mémoire d'avant. Curseur (date + id) :
// stable face aux ajouts entre deux pages et aux dates identiques.
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../db';
import { readEventsPage, readHistoryChartPoints, readHistoryPage, ArchiveCursor, ArchivePage } from '../utils/archivePaging';
import type { AppEvent, AppEventType, HistoryEntry } from '../types';

const readAll = async <T>(read: (after: ArchiveCursor | null) => Promise<ArchivePage<T>>): Promise<{ items: T[]; pages: number }> => {
    const items: T[] = [];
    let pages = 0;
    let after: ArchiveCursor | null = null;
    for (;;) {
        const page = await read(after);
        items.push(...page.items);
        pages++;
        expect(page.next === null).toBe(!page.hasMore);
        if (!page.hasMore) return { items, pages };
        after = page.next;
    }
};

const ids = (rows: { id?: number }[]) => rows.map(e => e.id);
const hasNoDuplicate = (rows: { id?: number }[]) => new Set(ids(rows)).size === rows.length;

const TYPES: AppEventType[] = ['IMPORT', 'EXPORT', 'RESET_GLOBAL', 'AUDIT_ITEM_ADDED', 'PERSISTENCE_ERROR'];

beforeEach(async () => {
    await db.history.clear();
    await db.events.clear();
    // Dates volontairement en désordre et avec égalités (même milliseconde).
    const history: HistoryEntry[] = Array.from({ length: 47 }, (_, i) => ({
        date: new Date(Date.UTC(2026, 0, 1 + (i * 7) % 30, i % 3)).toISOString(),
        title: `Archive ${i}`, type: 'GLOBAL', score: i % 101, details: JSON.stringify({ big: 'x'.repeat(1000), i }),
    }));
    await db.history.bulkAdd(history);
    const events: AppEvent[] = Array.from({ length: 73 }, (_, i) => ({
        date: new Date(Date.UTC(2026, 1, 1 + (i * 11) % 20)).toISOString(),
        type: TYPES[i % TYPES.length]!, summary: `Événement ${i}`,
    }));
    await db.events.bulkAdd(events);
});

describe('archives', () => {
    it('pages successives = lecture complète, même ordre (récent → ancien)', async () => {
        const before = await db.history.orderBy('date').reverse().toArray();
        const { items, pages } = await readAll(after => readHistoryPage(after));
        expect(pages).toBe(3);
        expect(items.map(e => e.id)).toEqual(before.map(e => e.id));
        expect(items).toEqual(before);
    });

    it('courbe : toutes les archives, sans instantané', async () => {
        const before = await db.history.orderBy('date').reverse().toArray();
        const points = await readHistoryChartPoints();
        expect(points).toEqual(before.map(({ id, date, score, title }) => ({ id, date, score, title })));
        expect(points.some(p => 'details' in p)).toBe(false);
    });

    it('page vide quand il n\'y a aucune archive', async () => {
        await db.history.clear();
        expect(await readHistoryPage(null)).toEqual({ items: [], hasMore: false, next: null });
        expect(await readHistoryChartPoints()).toEqual([]);
    });
});

describe('journal d\'événements', () => {
    it('sans filtre : pages = lecture complète d\'avant', async () => {
        const before = await db.events.orderBy('date').reverse().toArray();
        const { items } = await readAll(after => readEventsPage(null, after));
        expect(items).toEqual(before);
    });

    it('par groupe : identique au filtrage en mémoire d\'avant, paginé', async () => {
        const group: AppEventType[] = ['IMPORT', 'EXPORT'];
        const before = (await db.events.orderBy('date').reverse().toArray()).filter(e => group.includes(e.type));
        const { items, pages } = await readAll(after => readEventsPage(group, after, 10));
        expect(pages).toBeGreaterThan(1);
        expect(items).toEqual(before);
    });
});

describe('curseur stable (date + identifiant)', () => {
    it('archives : ajouts entre deux pages → ni doublon ni omission', async () => {
        const before = await db.history.orderBy('date').reverse().toArray();
        const first = await readHistoryPage(null);
        // Pendant la consultation : une archive plus récente, une à la même
        // date que la dernière affichée (id supérieur → avant le curseur).
        const last = first.items[first.items.length - 1]!;
        await db.history.add({ date: '2027-01-01T00:00:00.000Z', title: 'Nouvelle', type: 'GLOBAL', score: 50, details: '{}' });
        await db.history.add({ date: last.date, title: 'Même date', type: 'GLOBAL', score: 50, details: '{}' });
        const rest = await readAll(after => readHistoryPage(after ?? first.next));
        const shown = [...first.items, ...rest.items];
        expect(hasNoDuplicate(shown)).toBe(true);
        expect(ids(shown)).toEqual(ids(before));
    });

    it('archives : ajout plus ancien que le curseur → affiché à sa place', async () => {
        const first = await readHistoryPage(null);
        const id = await db.history.add({ date: '2000-01-01T00:00:00.000Z', title: 'Ancienne', type: 'GLOBAL', score: 1, details: '{}' });
        const rest = await readAll(after => readHistoryPage(after ?? first.next));
        const shown = [...first.items, ...rest.items];
        expect(hasNoDuplicate(shown)).toBe(true);
        expect(ids(shown)).toEqual(ids(await db.history.orderBy('date').reverse().toArray()));
        expect(shown[shown.length - 1]!.id).toBe(id);
    });

    it('archives : dates identiques à cheval sur deux pages', async () => {
        await db.history.clear();
        const date = '2026-05-05T10:00:00.000Z';
        const keys = await db.history.bulkAdd(Array.from({ length: 7 }, (_, i) => ({
            date: i < 5 ? date : `2026-05-0${i - 4}T00:00:00.000Z`, title: `A${i}`, type: 'GLOBAL', score: i, details: '{}',
        })), { allKeys: true });
        const before = await db.history.orderBy('date').reverse().toArray();
        const { items, pages } = await readAll(after => readHistoryPage(after, 2));
        expect(pages).toBe(4);
        expect(items).toEqual(before);
        // Égalités : identifiant décroissant, comme l'index.
        expect(ids(items.filter(e => e.date === date))).toEqual(keys.slice(0, 5).reverse());
    });

    it('journal : ajouts entre deux pages (sans filtre) → ni doublon ni omission', async () => {
        const before = await db.events.orderBy('date').reverse().toArray();
        const first = await readEventsPage(null, null);
        const last = first.items[first.items.length - 1]!;
        await db.events.add({ date: new Date().toISOString(), type: 'EXPORT', summary: 'Nouveau' });
        await db.events.add({ date: last.date, type: 'IMPORT', summary: 'Même date' });
        const rest = await readAll(after => readEventsPage(null, after ?? first.next));
        const shown = [...first.items, ...rest.items];
        expect(hasNoDuplicate(shown)).toBe(true);
        expect(ids(shown)).toEqual(ids(before));
    });

    it('journal filtré : ajouts entre deux pages → ni doublon ni omission', async () => {
        const group: AppEventType[] = ['IMPORT', 'EXPORT'];
        const before = (await db.events.orderBy('date').reverse().toArray()).filter(e => group.includes(e.type));
        const first = await readEventsPage(group, null, 10);
        const last = first.items[first.items.length - 1]!;
        await db.events.bulkAdd([
            { date: new Date().toISOString(), type: 'IMPORT', summary: 'Nouveau' },
            { date: last.date, type: 'EXPORT', summary: 'Même date' },
            { date: last.date, type: 'RESET_GLOBAL', summary: 'Hors groupe' },
        ]);
        const rest = await readAll(after => readEventsPage(group, after ?? first.next, 10));
        const shown = [...first.items, ...rest.items];
        expect(hasNoDuplicate(shown)).toBe(true);
        expect(ids(shown)).toEqual(ids(before));
    });

    it('journal : dates identiques à cheval sur deux pages, avec filtre', async () => {
        await db.events.clear();
        const date = '2026-03-03T08:00:00.000Z';
        const keys = await db.events.bulkAdd(Array.from({ length: 9 }, (_, i) => ({
            date, type: TYPES[i % 2]!, summary: `E${i}`,
        })), { allKeys: true });
        const all = await readAll(after => readEventsPage(null, after, 4));
        expect(all.pages).toBe(3);
        expect(ids(all.items)).toEqual([...keys].reverse());
        const imports = await readAll(after => readEventsPage(['IMPORT'], after, 2));
        expect(ids(imports.items)).toEqual(keys.filter((_, i) => i % 2 === 0).reverse());
    });
});
