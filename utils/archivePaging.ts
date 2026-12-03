// utils/archivePaging.ts
// =================================================================
// LECTURE PAGINÉE DES ARCHIVES ET DU JOURNAL (Cockpit → Historique)
// -----------------------------------------------------------------
// Pagination par clé (keyset) sur l'index `date`, du plus récent au plus
// ancien — même ordre qu'avant : date décroissante, égalités départagées
// par l'identifiant décroissant (ordre de l'index IndexedDB en 'prev').
// Chaque page reprend STRICTEMENT après la dernière entrée affichée
// (curseur date + id), jamais par décalage : une entrée ajoutée pendant la
// consultation (plus récente, ou même date avec un id supérieur) se range
// avant le curseur — ni doublon ni omission dans les pages suivantes.
// Seule la page demandée est lue et gardée en mémoire. Aucune donnée n'est
// supprimée ni filtrée définitivement : les pages suivantes restent
// accessibles jusqu'à la plus ancienne entrée.
// =================================================================

import { db } from '../db';
import type { Collection, Table } from 'dexie';
import type { AppEvent, AppEventType, HistoryEntry } from '../types';

export const ARCHIVE_PAGE_SIZE = 20;

/** Position de la dernière entrée affichée : la page suivante commence juste après. */
export interface ArchiveCursor {
    date: string;
    id: number;
}

export interface ArchivePage<T> {
    items: T[];
    /** Au moins une entrée plus ancienne reste à charger. */
    hasMore: boolean;
    /** Curseur de la page suivante (null quand `hasMore` est faux). */
    next: ArchiveCursor | null;
}

type Keyed = { id?: number; date: string };

/** Entrées strictement après `after` dans l'ordre (date ↓, id ↓) ; tout depuis le début sinon. */
const fromCursor = <T extends Keyed>(table: Table<T, number>, after: ArchiveCursor | null): Collection<T, number> =>
    after === null
        ? table.orderBy('date').reverse()
        : table.where('date').belowOrEqual(after.date).reverse()
            .filter(e => e.date < after.date || (e.id !== undefined && e.id < after.id));

const readPage = async <T extends Keyed>(collection: Collection<T, number>, limit: number): Promise<ArchivePage<T>> => {
    const rows = await collection.limit(limit + 1).toArray();
    const items = rows.slice(0, limit);
    const hasMore = rows.length > limit;
    const last = items[items.length - 1];
    return { items, hasMore, next: hasMore && last?.id !== undefined ? { date: last.date, id: last.id } : null };
};

/** Archives (instantanés de réinitialisation), du plus récent au plus ancien. */
export const readHistoryPage = (after: ArchiveCursor | null, limit = ARCHIVE_PAGE_SIZE): Promise<ArchivePage<HistoryEntry>> =>
    readPage(fromCursor(db.history, after), limit);

/** Point de la courbe d'évolution : sans l'instantané (`details`). */
export type HistoryChartPoint = Pick<HistoryEntry, 'id' | 'date' | 'score' | 'title'>;

/**
 * Courbe de conformité sur TOUTES les archives (comme avant), lue entrée
 * par entrée : seuls date, score et titre sont conservés, l'instantané de
 * chaque archive est relâché aussitôt — jamais l'ensemble en mémoire.
 */
export const readHistoryChartPoints = async (): Promise<HistoryChartPoint[]> => {
    const points: HistoryChartPoint[] = [];
    await db.history.orderBy('date').reverse().each(({ id, date, score, title }) => {
        points.push({ id, date, score, title });
    });
    return points;
};

/** Journal d'événements, éventuellement restreint à un groupe de types. */
export const readEventsPage = async (
    types: readonly AppEventType[] | null,
    after: ArchiveCursor | null,
    limit = ARCHIVE_PAGE_SIZE,
): Promise<ArchivePage<AppEvent>> => {
    let collection = fromCursor(db.events, after);
    if (types && types.length > 0) {
        const wanted = new Set<AppEventType>(types);
        collection = collection.filter(e => wanted.has(e.type));
    }
    return readPage(collection, limit);
};
