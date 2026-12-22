// tests/laeStationOrder.test.ts — ordre géographique LAE (vers l'aéroport), source unique.
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import React from 'react';
import { useLieuList } from '../hooks/useLieuList';
import { STATIONS_BY_CATEGORY, AEROPORT_EXPRESS_STATIONS, TRAM_STATIONS } from '../data/stations';
import { generateInitialLieuxDataAsync } from '../data/builder';
import { reconcilePlanQuartier, migrateDuplicateModuleIds } from '../utils/lieuxMigrations';
import { physicalStationIndex } from '../utils/cockpit/exportStationOrder';
import { AuditModuleType, Lieu, PlanQuartierData } from '../types';

const LAE_ORDER = ['Blagnac', 'Nadot', 'Daurat', 'Aéroport Toulouse Blagnac'];
const listOf = (lieux: Lieu[], reversed = false): string[] => {
    let out: string[] = [];
    const Probe = () => { out = useLieuList({ lieux, searchQuery: '', activeFilter: 'LAE', isOrderReversed: reversed, activeAuditFilters: [] }).orderedLieuxForDisplay.map(l => l.name); return null; };
    renderToString(React.createElement(Probe));
    return out;
};

describe('LAE — ordre de présentation', () => {
    it('source commune : Blagnac → Nadot → Daurat → Aéroport (orthographe « Daurat »)', () => {
        expect(STATIONS_BY_CATEGORY.LAE).toBe(AEROPORT_EXPRESS_STATIONS);
        expect(AEROPORT_EXPRESS_STATIONS.map(s => s.lieuName || s.name)).toEqual(LAE_ORDER);
        expect(AEROPORT_EXPRESS_STATIONS.map(s => s.id)).toEqual(['sta-hub-bla', 'sta-aero-nad', 'sta-aero-dau', 'sta-aero-atb']); // identifiants inchangés
    });

    it('liste des lieux (audit) : ordre exact, inversé exactement à l\'envers, aucun doublon Blagnac', async () => {
        const lieux = (await reconcilePlanQuartier(await generateInitialLieuxDataAsync())).lieux;
        const names = listOf(lieux);
        expect(names).toEqual(LAE_ORDER);
        expect(listOf(lieux, true)).toEqual([...LAE_ORDER].reverse());
        expect(names.filter(n => n === 'Blagnac')).toHaveLength(1);
    });

    it('vues patrimoniales / exports : même ordre physique pour la ligne AEROPORT', () => {
        const ranks = LAE_ORDER.map(n => physicalStationIndex('AEROPORT', n));
        expect(ranks).toEqual([0, 1, 2, 3]);
    });

    it('T1 et identifiants de Blagnac : inchangés', async () => {
        expect(STATIONS_BY_CATEGORY.TRAM).toBe(TRAM_STATIONS);
        const raw = await generateInitialLieuxDataAsync();
        const lieux = (await reconcilePlanQuartier(raw)).lieux;
        const bla = lieux.find(l => l.name === 'Blagnac')!;
        const ids = bla.modules.map(m => m.id);
        expect(new Set(ids).size).toBe(ids.length); // séparation T1 / LAE conservée
        for (const line of ['TRAM', 'AEROPORT', 'C']) {
            expect(bla.modules.some(m => m.type === AuditModuleType.PLAN_QUARTIER && m.line === line)).toBe(true);
        }
        expect(migrateDuplicateModuleIds(lieux)).toEqual([]); // rien à renommer de plus
        expect(lieux.filter(l => l.name === 'Blagnac')).toHaveLength(1);
        expect(bla.modules.filter(m => m.type === AuditModuleType.PLAN_QUARTIER).every(m => (m.data as PlanQuartierData).stationName === 'Blagnac')).toBe(true);
    });
});
