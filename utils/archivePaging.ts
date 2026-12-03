// utils/archivePaging.ts
// =================================================================
// LECTURE PAGINÉE DES ARCHIVES ET DU JOURNAL (Cockpit → Historique)
// -----------------------------------------------------------------
// Lecture par curseur IndexedDB (index `date`, du plus récent au plus
// ancien — même ordre qu'avant, égalités départagées par l'identifiant) :
// seule la page demandée est lue et gardée en mémoire. Aucune donnée n'est
// supprimée ni filtrée définitivement : les pages suivantes restent
// accessibles jusqu'à la plus ancienne entrée.
// =================================================================

import { db } from '../db';
import type { AppEvent, AppEventType, HistoryEntry } from '../types';

export const ARCHIVE_PAGE_SIZE = 20;

export interface ArchivePage<T> {
    items: T[];
    /** Au moins une entrée plus ancienne reste à charger. */
    hasMore: boolean;
}

const toPage = <T>(rows: T[], limit: number): ArchivePage<T> =>
    ({ items: rows.slice(0, limit), hasMore: rows.length > limit });

/** Archives (instantanés de réinitialisation), du plus récent au plus ancien. */
export const readHistoryPage = async (offset: number, limit = ARCHIVE_PAGE_SIZE): Promise<ArchivePage<HistoryEntry>> =>
    toPage(await db.history.orderBy('date').reverse().offset(offset).limit(limit + 1).toArray(), limit);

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
    offset: number,
    limit = ARCHIVE_PAGE_SIZE,
): Promise<ArchivePage<AppEvent>> => {
    let collection = db.events.orderBy('date').reverse();
    if (types && types.length > 0) {
        const wanted = new Set<AppEventType>(types);
        collection = collection.filter(e => wanted.has(e.type));
    }
    return toPage(await collection.offset(offset).limit(limit + 1).toArray(), limit);
};
