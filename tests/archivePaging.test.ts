// tests/archivePaging.test.ts
// Pagination des archives et du journal : pages successives = lecture
// complète d'avant (même ordre, mêmes entrées, rien de perdu), filtre par
// groupe identique au filtrage en mémoire d'avant.
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '../db';
import { readEventsPage, readHistoryChartPoints, readHistoryPage, ArchivePage } from '../utils/archivePaging';
import type { AppEvent, AppEventType, HistoryEntry } from '../types';

const readAll = async <T>(read: (offset: number) => Promise<ArchivePage<T>>): Promise<{ items: T[]; pages: number }> => {
    const items: T[] = [];
    let pages = 0;
    for (;;) {
        const page = await read(items.length);
        items.push(...page.items);
        pages++;
        if (!page.hasMore) return { items, pages };
    }
};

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
        const { items, pages } = await readAll(offset => readHistoryPage(offset));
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
        expect(await readHistoryPage(0)).toEqual({ items: [], hasMore: false });
        expect(await readHistoryChartPoints()).toEqual([]);
    });
});

describe('journal d\'événements', () => {
    it('sans filtre : pages = lecture complète d\'avant', async () => {
        const before = await db.events.orderBy('date').reverse().toArray();
        const { items } = await readAll(offset => readEventsPage(null, offset));
        expect(items).toEqual(before);
    });

    it('par groupe : identique au filtrage en mémoire d\'avant, paginé', async () => {
        const group: AppEventType[] = ['IMPORT', 'EXPORT'];
        const before = (await db.events.orderBy('date').reverse().toArray()).filter(e => group.includes(e.type));
        const { items, pages } = await readAll(offset => readEventsPage(group, offset, 10));
        expect(pages).toBeGreaterThan(1);
        expect(items).toEqual(before);
    });
});
