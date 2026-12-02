// components/cockpit/ReferentielView.tsx
// =================================================================
// Section « Référentiel » du cockpit (ex-Existant — renommage pur).
// -----------------------------------------------------------------
// Répond à « qu'avons-nous aujourd'hui sur le réseau ? » — la source de
// vérité du patrimoine actuel, indépendante de tout audit ou anomalie.
// C'est ce qui permet de répondre à « le design remplace cet item
// partout, combien faut-il prévoir ? » sans refaire un audit.
// Sous-navigation pilotée par les données : Références (catalogue +
// quantités déjà visibles par référence) et Implantations (parc terrain,
// répartitions déjà visibles par support/ligne). Pas d'onglet
// « Qualification du référentiel » séparé : les décisions de qualité du
// catalogue (arbitrage) se lisent directement sur la fiche de chaque
// référence concernée — le mécanisme (useArbitrage) reste disponible,
// mais n'a plus d'écran dédié dans la navigation.
// Pas d'onglet « Inventaire réseau » séparé : le besoin (quantité
// installée, stations, lignes) est déjà couvert par ces deux vues et par
// la fiche de vie — un onglet de plus aurait été un doublon, jamais une
// nouvelle capacité.
// Contrat de plateforme : toutes les données agrégées viennent du
// moteur d'index du patrimoine ; la fiche ouverte ici est LA fiche
// unique (ReferenceSheet).
// =================================================================
import React, { useEffect, useMemo, useState } from 'react';
import { BookOpenCheck, MapPinned, Search, LucideIcon, ArrowLeft, CheckCircle2, X, Flag } from 'lucide-react';
import { Lieu, SignageReference, SignageSupport, AdhesiveStatus } from '../../types';
import { useSignageReferences } from '../../hooks/useSignageReferences';
import { usePatrimoineIndex } from '../../hooks/usePatrimoineIndex';
import ReferenceSheet from './ReferenceSheet';
import { ImplantationsTree, ImplantationsExportButton, LineBadge, PoseCsvExportButton } from './ImplantationsTree';
import BachesView from './BachesView';
import { useCockpitNav } from './cockpitNav';
import { SUPPORT_LABELS, AUDIT_TYPE_LABELS, formatDimensions, formatDimensionText, compareLines, displayReferenceName } from './labels';
import { Selection, selectionFromReferences, filterImplantationsBySupports } from '../../utils/cockpit/selection';
import { PatrimoineIndex } from '../../utils/cockpit/patrimoineIndex';
import { CognitivePictogramPoseItem, cognitivePictogramPoseItems } from '../../utils/cockpit/cognitivePictogramSummary';
import { PmrFloorPoseItem, pmrFloorPoseItems } from '../../utils/cockpit/pmrFloorPose';
import { buildPoseRows } from './implantationsExportRows';
import { CognitivePictogramVisual } from '../CognitivePictogramVisual';
import { ReferenceNamePreview } from '../ReferenceVisual';
import { getInventoryVisualReferenceId } from '../../data/referenceVisuals';
import { computeAdhesiveInventory } from '../../hooks/useStats';
import {
    ElementFamily, ELEMENT_FAMILY_LABELS, FamilyElement, buildFamilyElements, splitSelection, selectFamilyPose,
    selectionLabel, pmrElementIdOf, cognitiveElementIdOf, isSelectableElement, elementMatchesFamily, T1_PLAN_QUARTIER_ELEMENT_ID, buildStationEquipmentElements,
} from '../../utils/cockpit/familyElements';
import { stationEquipmentItems, futureStationEquipmentItems, STATION_EQUIPMENT_ROW_IDS, StationEquipmentKind, StationEquipmentItem } from '../../utils/cockpit/stationEquipment';
import { buildStationPatrimoine, StationKey } from '../../utils/cockpit/stationPatrimoine';
import StationPatrimoineView from './StationPatrimoineView';
import FamilyElementSheet from './FamilyElementSheet';
import { ViewScope, resolveViewScope, viewScopeButtonLabel } from '../../utils/cockpit/viewScope';
import StationEquipmentSheet, { preparationParts } from './StationEquipmentSheet';
import { countLineBExtension, isLineBExtension } from '../../data/lineBExtension';
import { PoseRowsTree } from './PoseRowsTree';

/* ================= Références : liste filtrable ================= */
// Familles du catalogue (DAT, P+R, ECA, Plans de quartier) et familles hors
// catalogue (PMR au sol par matière, Pictogrammes cognitifs par dimension)
// dans une même liste : même lecture famille → élément → quantités →
// implantations. Le filtre de famille ne sert qu'à la CONSULTATION ; la
// sélection (export, implantations) est indépendante et survit aux
// changements de filtre — elle peut mêler plusieurs familles.

type FamilyFilter = 'ALL' | 'DAT' | 'PR' | 'ECA' | 'PDQ' | ElementFamily;

const FAMILY_FILTERS: { key: FamilyFilter; label: string }[] = [
    { key: 'ALL', label: 'Toutes familles' },
    ...(['DAT', 'PR', 'ECA', 'PDQ'] as const).map(f => ({ key: f, label: AUDIT_TYPE_LABELS[f] })),
    ...(['PMR', 'COG', 'SIG'] as const).map(f => ({ key: f, label: ELEMENT_FAMILY_LABELS[f] })),
];

/** Filtre de consultation — conservé par le conteneur : revenir d'une fiche
 *  retrouve la liste telle qu'on l'a quittée. */
export interface ReferencesFilter { family: FamilyFilter; support: 'ALL' | SignageSupport; query: string }

/** Sous-libellé d'une quantité : composante non confirmée comme posée.
 *  Retour à la ligne autorisé sous sm (petits écrans), insécable au-delà. */
const QtyNote: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <span className="block text-[11px] leading-tight font-normal text-slate-500 dark:text-slate-400 sm:whitespace-nowrap">{children}</span>
);

interface ReferencesListProps {
    filter: ReferencesFilter;
    /** Emplacements situés sur l'extension B (comptés, pose non confirmée). */
    lineBExtensionCountOf: (id: string) => number;
    onFilterChange: (filter: ReferencesFilter) => void;
    references: SignageReference[];
    elements: FamilyElement[];
    usageOf: (id: string) => { installedCount: number; lieuCount: number; lines: string[] } | undefined;
    onOpen: (id: string) => void;
    onOpenElement: (id: string) => void;
    selectedIds: Set<string>;
    onToggleSelect: (id: string) => void;
    onSetSelection: (ids: string[]) => void;
    /** Ouvre « Implantations sélectionnées » sur un périmètre explicite
     *  (sélection, sinon lignes affichées) et sa description lisible. */
    onViewImplantations: (scope: ViewScope, perimeter: string) => void;
}

const ReferencesList: React.FC<ReferencesListProps> = ({
    filter, onFilterChange, lineBExtensionCountOf, references, elements, usageOf, onOpen, onOpenElement, selectedIds, onToggleSelect, onSetSelection, onViewImplantations,
}) => {
    const { family, support, query } = filter;
    const setFamily = (value: FamilyFilter) => onFilterChange({ ...filter, family: value });
    const setSupport = (value: 'ALL' | SignageSupport) => onFilterChange({ ...filter, support: value });
    const setQuery = (value: string) => onFilterChange({ ...filter, query: value });

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        return references.filter(r => {
            if (family !== 'ALL' && r.auditType !== family) return false;
            if (support !== 'ALL' && r.support !== support) return false;
            if (q && !(
                r.name.toLowerCase().includes(q) ||
                displayReferenceName(r).toLowerCase().includes(q) ||
                r.id.toLowerCase().includes(q) ||
                (r.code ?? '').toLowerCase().includes(q) ||
                (r.material ?? '').toLowerCase().includes(q)
            )) return false;
            return true;
        });
    }, [references, family, support, query]);

    // Éléments hors catalogue : pas de support catalogué — un filtre de
    // support les écarte (jamais un support supposé).
    const filteredElements = useMemo(() => {
        const q = query.trim().toLowerCase();
        return elements.filter(e => {
            if (family !== 'ALL' && !elementMatchesFamily(e, family)) return false;
            if (support !== 'ALL') return false;
            if (q && !`${e.name} ${e.material ?? ''} ${e.dimensions} ${ELEMENT_FAMILY_LABELS[e.family]}`.toLowerCase().includes(q)) return false;
            return true;
        });
    }, [elements, family, support, query]);

    // Sélection portée par l'id réel (référence.id, ligne d'inventaire de
    // l'élément), jamais par le libellé affiché — cf. utils/cockpit/selection.ts.
    // Équipements station : consultation seule, jamais dans une sélection d'export.
    const visibleIds = useMemo(
        () => [...filtered.map(r => r.id), ...filteredElements.filter(isSelectableElement).map(e => e.id)],
        [filtered, filteredElements],
    );
    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every(id => selectedIds.has(id));
    const someVisibleSelected = visibleIds.some(id => selectedIds.has(id));
    const toggleSelectAllVisible = () => {
        if (allVisibleSelected) {
            // Ne retire que les lignes actuellement visibles — une sélection
            // faite avant un changement de filtre reste intacte pour le reste.
            const remaining = [...selectedIds].filter(id => !visibleIds.includes(id));
            onSetSelection(remaining);
        } else {
            onSetSelection([...new Set([...selectedIds, ...visibleIds])]);
        }
    };
    const familyLabel = FAMILY_FILTERS.find(f => f.key === family)?.label ?? '';
    // Bouton : toujours la même vue ; sélection si elle existe, sinon lignes
    // affichées. La sélection explicite n'est jamais modifiée ici.
    const viewScope = resolveViewScope(selectedIds, visibleIds);
    const filterDescription = [
        `filtre « ${familyLabel} »`,
        support !== 'ALL' && `support « ${SUPPORT_LABELS[support]} »`,
        query.trim() && `recherche « ${query.trim()} »`,
    ].filter(Boolean).join(', ');
    const perimeterOf = (scope: ViewScope) => scope.source === 'selection'
        ? `Sélection explicite (${scope.ids.length} ligne${scope.ids.length > 1 ? 's' : ''})`
        : `Liste affichée (${scope.ids.length} ligne${scope.ids.length > 1 ? 's' : ''}) — ${filterDescription}`;
    const selectAllLabel = family === 'ALL' ? 'Sélectionner toutes les lignes visibles' : `Sélectionner toute la famille ${familyLabel} (lignes visibles)`;

    const { referenceIds: selectedReferenceIds, elementIds: selectedElementIds } = splitSelection(selectedIds);
    const selectionSummary = [
        selectedReferenceIds.length > 0 && `${selectedReferenceIds.length} référence${selectedReferenceIds.length > 1 ? 's' : ''}`,
        selectedElementIds.length > 0 && `${selectedElementIds.length} élément${selectedElementIds.length > 1 ? 's' : ''} hors catalogue`,
    ].filter(Boolean).join(' + ');

    const rowClass = (isSelected: boolean, idx: number) =>
        `cursor-pointer hover:bg-teal-50/50 dark:hover:bg-slate-700/50 transition-colors ${isSelected ? 'bg-teal-50/70 dark:bg-teal-900/20' : idx % 2 === 0 ? 'bg-white dark:bg-slate-900' : 'bg-slate-50 dark:bg-slate-800'}`;
    const checkbox = (id: string, label: string) => (
        <td className="p-3" onClick={e => e.stopPropagation()}>
            <input
                type="checkbox"
                checked={selectedIds.has(id)}
                onChange={() => onToggleSelect(id)}
                aria-label={`Sélectionner ${label}`}
                className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-500 dark:text-teal-600"
            />
        </td>
    );

    return (
        <div className="space-y-4">
            {/* Filtres de consultation */}
            <div className="flex flex-col sm:flex-row gap-3 sm:items-center flex-wrap">
                <div className="relative flex-1 min-w-[220px]">
                    <div className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none">
                        <Search className="h-4 w-4 text-slate-400" aria-hidden="true" />
                    </div>
                    <input
                        type="text"
                        placeholder="Rechercher (nom, id, code, matière)…"
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        className="block w-full rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-700 py-2 pl-10 pr-3 text-slate-900 dark:text-slate-50 placeholder:text-slate-500 focus:ring-2 focus:ring-inset focus:ring-teal-600 sm:text-sm dark:placeholder:text-slate-400"
                    />
                </div>
                <div className="flex gap-1.5 flex-wrap" role="group" aria-label="Famille consultée">
                    {FAMILY_FILTERS.map(({ key, label }) => (
                        <button
                            key={key}
                            type="button"
                            onClick={() => setFamily(key)}
                            aria-pressed={family === key}
                            className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                                family === key
                                    ? 'bg-teal-700 text-white'
                                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300 dark:hover:bg-slate-600'
                            }`}
                        >
                            {label}
                        </button>
                    ))}
                </div>
                <select
                    value={support}
                    onChange={e => setSupport(e.target.value as 'ALL' | SignageSupport)}
                    className="rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-700 py-1.5 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:ring-2 focus:ring-teal-600"
                >
                    <option value="ALL">Tous supports</option>
                    {(Object.keys(SUPPORT_LABELS) as SignageSupport[]).map(s => (
                        <option key={s} value={s}>{SUPPORT_LABELS[s]}</option>
                    ))}
                </select>
            </div>

            {/* Barre de sélection (indépendante du filtre) */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between min-h-[2.25rem]">
                <span className="text-sm font-medium text-slate-600 dark:text-slate-300">
                    {selectedIds.size > 0 && (
                        <>
                            {selectionSummary} sélectionné{selectedIds.size > 1 ? 's' : ''}
                            <button
                                type="button"
                                onClick={() => onSetSelection([])}
                                className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300 dark:hover:bg-slate-600 text-xs font-semibold"
                            >
                                <X className="w-3 h-3" aria-hidden="true" /> Vider
                            </button>
                        </>
                    )}
                </span>
                <button
                    type="button"
                    onClick={() => viewScope && onViewImplantations(viewScope, perimeterOf(viewScope))}
                    disabled={!viewScope}
                    title={viewScope
                        ? `${perimeterOf(viewScope)} — nombre de références ou d'éléments, pas d'implantations`
                        : 'Aucune ligne affichée'}
                    className="inline-flex items-center justify-center gap-2 rounded-full px-4 py-1.5 text-sm font-semibold transition-colors bg-teal-700 text-white hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed dark:disabled:bg-slate-700 dark:disabled:text-slate-500"
                >
                    <MapPinned className="w-4 h-4" />
                    {viewScopeButtonLabel(viewScope)}
                </button>
            </div>

            {/* Liste */}
            <div className="overflow-auto border border-slate-200 dark:border-slate-700 rounded-lg shadow-inner">
                <table className="min-w-full text-sm">
                    <thead className="sticky top-0 bg-slate-100 dark:bg-slate-700 text-left text-slate-700 dark:text-slate-200 shadow-sm">
                        <tr>
                            <th className="p-2 sm:p-3 w-8">
                                <input
                                    type="checkbox"
                                    checked={allVisibleSelected}
                                    ref={el => { if (el) el.indeterminate = !allVisibleSelected && someVisibleSelected; }}
                                    onChange={toggleSelectAllVisible}
                                    aria-label={selectAllLabel}
                                    title={selectAllLabel}
                                    className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-500 dark:text-teal-600"
                                />
                            </th>
                            <th className="p-2 sm:p-3 font-bold text-xs uppercase tracking-wider">Référence / élément</th>
                            <th className="p-2 sm:p-3 font-bold text-xs uppercase tracking-wider">Famille</th>
                            <th className="p-2 sm:p-3 font-bold text-xs uppercase tracking-wider hidden sm:table-cell">Support</th>
                            <th className="p-2 sm:p-3 font-bold text-xs uppercase tracking-wider hidden md:table-cell">Dimensions</th>
                            {/* Emplacements référencés (tous statuts d'audit confondus),
                                jamais un nombre d'objets constatés posés. */}
                            <th className="p-2 sm:p-3 font-bold text-xs uppercase tracking-wider text-center" title="Emplacements référencés, contrôlés ou non — pas un nombre d'équipements constatés sur place"><span className="sm:hidden">Qté réf.</span><span className="hidden sm:inline">Qté référencée</span></th>
                            <th className="p-2 sm:p-3 font-bold text-xs uppercase tracking-wider text-center hidden lg:table-cell">Stations</th>
                            <th className="p-2 sm:p-3 font-bold text-xs uppercase tracking-wider text-center hidden lg:table-cell">Lignes</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filtered.map((ref, idx) => {
                            const usage = usageOf(ref.id);
                            return (
                                <tr key={ref.id} onClick={() => onOpen(ref.id)} className={rowClass(selectedIds.has(ref.id), idx)}>
                                    {checkbox(ref.id, ref.name)}
                                    <td className="p-2 sm:p-3">
                                        <div className="flex items-center gap-2 flex-wrap">
                                            {/* Aperçu du visuel au survol : même composant et même
                                                identifiant que l'Inventaire détaillé (Synthèse). */}
                                            <ReferenceNamePreview referenceId={ref.id} label={displayReferenceName(ref)}>
                                                <span className="font-medium text-slate-800 dark:text-slate-100">{displayReferenceName(ref)}</span>
                                            </ReferenceNamePreview>
                                            {ref.isDisabled && <span className="inline-flex px-1.5 py-0.5 rounded text-[10px] font-bold uppercase bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300">Désactivée</span>}
                                        </div>
                                        <span className="block font-mono text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                            {ref.code ? `${ref.code} · ` : ''}{ref.id}
                                        </span>
                                    </td>
                                    <td className="p-2 sm:p-3 sm:whitespace-nowrap text-slate-600 dark:text-slate-300">{AUDIT_TYPE_LABELS[ref.auditType]}</td>
                                    <td className="p-2 sm:p-3 whitespace-nowrap text-slate-600 dark:text-slate-300 hidden sm:table-cell">{SUPPORT_LABELS[ref.support]}</td>
                                    <td className="p-2 sm:p-3 whitespace-nowrap text-slate-600 dark:text-slate-300 hidden md:table-cell">{formatDimensions(ref.dimensions)}</td>
                                    <td className="p-2 sm:p-3 text-center font-bold text-teal-700 dark:text-teal-400">
                                        {usage?.installedCount ?? <span className="text-slate-500 font-normal dark:text-slate-400">—</span>}
                                        {lineBExtensionCountOf(ref.id) > 0 && <QtyNote>dont {lineBExtensionCountOf(ref.id)} ext. B 2027</QtyNote>}
                                    </td>
                                    <td className="p-2 sm:p-3 text-center text-slate-600 dark:text-slate-300 hidden lg:table-cell">{usage?.lieuCount ?? '—'}</td>
                                    <td className="p-2 sm:p-3 text-center text-slate-600 dark:text-slate-300 hidden lg:table-cell">{usage?.lines.length ?? '—'}</td>
                                </tr>
                            );
                        })}
                        {filteredElements.map((element, i) => (
                            <tr key={element.id} onClick={() => onOpenElement(element.id)} className={rowClass(selectedIds.has(element.id), filtered.length + i)}>
                                {isSelectableElement(element)
                                    ? checkbox(element.id, `${element.name} ${element.material ?? element.dimensions}`)
                                    : <td className="p-2 sm:p-3" title="Consultation seule — hors exports" />}
                                <td className="p-2 sm:p-3">
                                    <ReferenceNamePreview referenceId={getInventoryVisualReferenceId(element.id)} label={element.name}>
                                        <span className="font-medium text-slate-800 dark:text-slate-100">{element.name}</span>
                                    </ReferenceNamePreview>
                                    <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                        {element.id === T1_PLAN_QUARTIER_ELEMENT_ID
                                            ? 'audit Équipements station · exporté avec les Plans de quartier'
                                            : element.family === 'SIG'
                                            ? 'consultation seule · hors exports'
                                            : `${element.material ?? formatDimensionText(element.dimensions)} · hors catalogue`}
                                    </span>
                                </td>
                                <td className="p-2 sm:p-3 sm:whitespace-nowrap text-slate-600 dark:text-slate-300">{ELEMENT_FAMILY_LABELS[element.family]}</td>
                                <td className="p-2 sm:p-3 whitespace-nowrap text-slate-500 dark:text-slate-400 hidden sm:table-cell">—</td>
                                <td className="p-2 sm:p-3 whitespace-nowrap text-slate-600 dark:text-slate-300 hidden md:table-cell">{formatDimensionText(element.dimensions)}</td>
                                <td className="p-2 sm:p-3 text-center font-bold text-teal-700 dark:text-teal-400">
                                    {element.quantity > 0 ? element.quantity : <span className="text-slate-500 font-normal dark:text-slate-400">—</span>}
                                    {/* Équipements station : exploitation + préparation (comptées),
                                        stations futures à part (hors quantité) — jamais confondues. */}
                                    {preparationParts(element).length > 0 && (
                                        <>
                                            <QtyNote>{element.inService} en exploitation</QtyNote>
                                            {preparationParts(element).map(p => <QtyNote key={p.line}>+ {p.count} {p.label} en prép.</QtyNote>)}
                                        </>
                                    )}
                                    {!!element.futureCount && <QtyNote>(+ {element.futureCount} futur{element.futureCount > 1 ? 's' : ''}, hors qté)</QtyNote>}
                                    {lineBExtensionCountOf(element.id) > 0 && <QtyNote>dont {lineBExtensionCountOf(element.id)} ext. B 2027</QtyNote>}
                                </td>
                                <td className="p-2 sm:p-3 text-center text-slate-600 dark:text-slate-300 hidden lg:table-cell">{element.lieuCount || '—'}</td>
                                <td className="p-2 sm:p-3 text-center text-slate-600 dark:text-slate-300 hidden lg:table-cell">{element.lines.length || '—'}</td>
                            </tr>
                        ))}
                        {filtered.length === 0 && filteredElements.length === 0 && (
                            <tr>
                                <td colSpan={8} className="p-6 text-center text-base text-slate-500 dark:text-slate-400">
                                    Aucune référence ne correspond aux filtres.
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
                {filtered.length} référence{filtered.length > 1 ? 's' : ''}
                {filteredElements.length > 0 && ` + ${filteredElements.length} élément${filteredElements.length > 1 ? 's' : ''} hors catalogue`} affiché{filtered.length + filteredElements.length > 1 ? 's' : ''} · quantités des références : moteur d'index du patrimoine ; éléments hors catalogue : Inventaire détaillé.
            </p>
        </div>
    );
};

/* ================= Implantations : le parc sur le terrain ================= */

/** Filtres de l'explorateur, conservés par le conteneur : on les retrouve
 *  au retour d'une fiche ou du patrimoine complet d'une station. */
export interface ImplantationsFilter {
    line: string;
    status: string;
    query: string;
    /** Matières sélectionnées (cards) — vide = toutes les matières. */
    supports: ReadonlySet<SignageSupport>;
}
export const DEFAULT_IMPLANTATIONS_FILTER: ImplantationsFilter = { line: 'ALL', status: 'ALL', query: '', supports: new Set() };

interface ImplantationsExplorerProps {
    references: SignageReference[];
    index: ReturnType<typeof usePatrimoineIndex>;
    onOpenReference: (id: string) => void;
    filter: ImplantationsFilter;
    onFilterChange: (filter: ImplantationsFilter) => void;
    onOpenStation: (station: StationKey) => void;
}

const ImplantationsExplorer: React.FC<ImplantationsExplorerProps> = ({ references, index, onOpenReference, filter, onFilterChange, onOpenStation }) => {
    const { line, status, query, supports } = filter;
    const setLine = (value: string) => onFilterChange({ ...filter, line: value });
    const setStatus = (value: string) => onFilterChange({ ...filter, status: value });
    const setQuery = (value: string) => onFilterChange({ ...filter, query: value });
    const setSupports = (value: ReadonlySet<SignageSupport>) => onFilterChange({ ...filter, supports: value });
    const toggleSupport = (support: SignageSupport) => {
        const next = new Set(supports);
        if (next.has(support)) next.delete(support); else next.add(support);
        setSupports(next);
    };

    const refById = useMemo(() => new Map(references.map(r => [r.id, r])), [references]);
    const lines = useMemo(() => Array.from(index.byLine.keys()).sort(compareLines), [index]);

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        return filterImplantationsBySupports(index.implantations, refById, supports).filter(imp => {
            if (line !== 'ALL' && imp.line !== line) return false;
            if (status === 'DEFECT') {
                if (imp.status !== AdhesiveStatus.Absent && imp.status !== AdhesiveStatus.ToBeReplaced) return false;
            } else if (status !== 'ALL' && imp.status !== status) return false;
            if (q) {
                const ref = refById.get(imp.referenceId);
                const haystack = `${imp.lieuName} ${imp.equipmentLabel} ${imp.context} ${ref?.name ?? ''} ${imp.referenceId}`.toLowerCase();
                if (!haystack.includes(q)) return false;
            }
            return true;
        });
    }, [index, line, status, query, refById, supports]);

    // Regroupements par support et par ligne — directement depuis l'index.
    const supportEntries = useMemo(() => Array.from(index.bySupport.entries()), [index]);

    return (
        <div className="space-y-4">
            {/* « Combien de Dibond ? de PVC ?... » — servi par l'index ; un
                clic filtre les implantations (sélection multiple). */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {supportEntries.map(([support, counts]) => {
                    const selected = supports.has(support);
                    return (
                        <button
                            key={support}
                            type="button"
                            onClick={() => toggleSupport(support)}
                            aria-pressed={selected}
                            className={`relative p-3 rounded-lg border text-center transition-colors ${
                                selected
                                    ? 'border-teal-600 ring-2 ring-teal-600 bg-teal-50 dark:bg-teal-900/30 dark:border-teal-400 dark:ring-teal-400'
                                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:border-teal-400 dark:hover:border-teal-500'
                            }`}
                        >
                            {selected && <CheckCircle2 className="absolute top-1.5 right-1.5 w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />}
                            <div className="text-xl font-bold text-slate-800 dark:text-slate-100">{counts.installed}</div>
                            <div className="text-xs font-semibold uppercase text-slate-500 dark:text-slate-400 mt-0.5">{SUPPORT_LABELS[support]}</div>
                            {counts.defects > 0 && <div className="text-[11px] font-semibold text-red-600 dark:text-red-400 mt-0.5">{counts.defects} défaut{counts.defects > 1 ? 's' : ''}</div>}
                        </button>
                    );
                })}
            </div>
            {supports.size > 0 && (
                <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500 dark:text-slate-400">
                    <span>Matière{supports.size > 1 ? 's' : ''} : {Array.from(supports).map(s => SUPPORT_LABELS[s]).join(' + ')}</span>
                    <button
                        type="button"
                        onClick={() => setSupports(new Set())}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300 dark:hover:bg-slate-600 font-semibold"
                    >
                        <X className="w-3 h-3" aria-hidden="true" /> Toutes matières
                    </button>
                </div>
            )}

            {/* Filtres */}
            <div className="flex flex-col sm:flex-row gap-3 sm:items-center flex-wrap">
                <div className="relative flex-1 min-w-[220px]">
                    <div className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none">
                        <Search className="h-4 w-4 text-slate-400" aria-hidden="true" />
                    </div>
                    <input
                        type="text"
                        placeholder="Rechercher (lieu, équipement, référence)…"
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        className="block w-full rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-700 py-2 pl-10 pr-3 text-slate-900 dark:text-slate-50 placeholder:text-slate-500 focus:ring-2 focus:ring-inset focus:ring-teal-600 sm:text-sm dark:placeholder:text-slate-400"
                    />
                </div>
                <select
                    value={line}
                    onChange={e => setLine(e.target.value)}
                    className="rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-700 py-1.5 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:ring-2 focus:ring-teal-600"
                >
                    <option value="ALL">Toutes lignes</option>
                    {lines.map(l => <option key={l} value={l}>{l === 'P+R' ? 'P+R' : `Ligne ${l}`}</option>)}
                </select>
                <select
                    value={status}
                    onChange={e => setStatus(e.target.value)}
                    className="rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-700 py-1.5 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:ring-2 focus:ring-teal-600"
                >
                    <option value="ALL">Tous statuts</option>
                    <option value="DEFECT">Non conformes (absents + à remplacer)</option>
                    <option value={AdhesiveStatus.OK}>OK</option>
                    <option value={AdhesiveStatus.NotChecked}>Non contrôlés</option>
                </select>
            </div>

            {/* Arbre des implantations — même rendu que « Implantations
                sélectionnées », aucune implantation tronquée. */}
            <ImplantationsTree items={filtered} refById={refById} onOpenReference={onOpenReference} onOpenStation={onOpenStation} />
            {filtered.length === 0 && (
                <p className="p-6 text-center text-base text-slate-500 dark:text-slate-400">
                    Aucune implantation ne correspond aux filtres.
                </p>
            )}
            <p className="text-xs text-slate-500 dark:text-slate-400">
                {filtered.length} implantation{filtered.length > 1 ? 's' : ''} · source : moteur d'index du patrimoine.
            </p>
        </div>
    );
};

/* ================= Implantations d'une sélection de références ================= */

/** Indicateur de quantité de la sélection : nombre + libellé sur une ligne,
 *  jamais coupé au milieu (mobile). */
const SelectionCount: React.FC<{ value: number; label: string }> = ({ value, label }) => (
    <li className="inline-flex items-baseline gap-1.5 rounded-full bg-teal-50 dark:bg-teal-900/30 px-3 py-1 whitespace-nowrap">
        <span className="text-base font-bold text-teal-700 dark:text-teal-300 tabular-nums">{value}</span>
        <span className="text-sm text-slate-700 dark:text-slate-200">{label}</span>
    </li>
);
// Vue de CONSULTATION/EXTRACTION : ne fait que regrouper pour l'affichage
// (utils/cockpit/implantationsGrouping.ts) des implantations déjà calculées
// par le moteur d'index — aucun second calcul, aucune notion de campagne/
// commande/intervention créée ou persistée ici.

interface SelectedImplantationsViewProps {
    selection: Selection;
    /** Origine du périmètre et sa description — les exports portent
     *  exactement sur ce qui est affiché. */
    source: ViewScope['source'];
    perimeter: string;
    /** Pictogrammes cognitifs inclus dans la sélection (vide sinon). */
    cognitive: CognitivePictogramPoseItem[];
    /** Adhésifs PMR au sol inclus dans la sélection (vide sinon). */
    pmrFloor: PmrFloorPoseItem[];
    /** Plans de quartier T1 (Équipements station) inclus dans la sélection. */
    t1Plans: StationEquipmentItem[];
    index: PatrimoineIndex;
    references: SignageReference[];
    onBack: () => void;
    onOpenReference: (id: string) => void;
}

const SelectedImplantationsView: React.FC<SelectedImplantationsViewProps> = ({
    selection, source, perimeter, cognitive, pmrFloor, t1Plans, index, references, onBack, onOpenReference,
}) => {
    const refById = useMemo(() => new Map(references.map(r => [r.id, r])), [references]);

    // Lignes de la sélection : toutes cochées par défaut ; décocher une
    // ligne la retire de l'affichage ET des exports (même périmètre).
    const lines = useMemo(
        () => [...new Set([...selection.items.map(i => i.line), ...cognitive.map(c => c.line), ...pmrFloor.map(p => p.line), ...t1Plans.map(p => p.line)])].sort(compareLines),
        [selection, cognitive, pmrFloor, t1Plans],
    );
    const [excludedLines, setExcludedLines] = useState<Set<string>>(new Set());
    const toggleLine = (line: string) => setExcludedLines(prev => {
        const next = new Set(prev);
        if (next.has(line)) next.delete(line); else next.add(line);
        return next;
    });
    const items = useMemo(() => selection.items.filter(i => !excludedLines.has(i.line)), [selection, excludedLines]);
    const cognitiveItems = useMemo(() => cognitive.filter(c => !excludedLines.has(c.line)), [cognitive, excludedLines]);
    // Familles hors catalogue affichées exactement comme exportées (même
    // construction, même ordre que le CSV de pose), regroupées ligne →
    // station → accès.
    const cognitiveRows = useMemo(() => buildPoseRows([], refById, cognitiveItems), [refById, cognitiveItems]);
    const pmrFloorItems = useMemo(() => pmrFloor.filter(p => !excludedLines.has(p.line)), [pmrFloor, excludedLines]);
    const pmrFloorRows = useMemo(() => buildPoseRows([], refById, [], pmrFloorItems), [refById, pmrFloorItems]);
    const t1PlanItems = useMemo(() => t1Plans.filter(p => !excludedLines.has(p.line)), [t1Plans, excludedLines]);
    const t1PlanRows = useMemo(() => buildPoseRows([], refById, [], [], t1PlanItems), [refById, t1PlanItems]);
    const stationCodeByName = useMemo(() => new Map(cognitive.map(c => [`${c.line}|${c.lieuName}`, c.stationCode])), [cognitive]);

    const total = items.length;
    const lineBExtensionCount = countLineBExtension([...items, ...cognitiveItems, ...pmrFloorItems]);

    return (
        <div className="space-y-5">
            {/* Mobile : titre → indicateurs → actions (empilés) ; à partir de
                sm, indicateurs et actions partagent une ligne. */}
            <div className="space-y-3">
                <div className="flex items-start gap-3">
                    <button
                        onClick={onBack}
                        className="p-2 rounded-full text-gray-500 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-slate-700 transition-colors flex-shrink-0"
                        aria-label="Retour aux références"
                    >
                        <ArrowLeft className="w-5 h-5" />
                    </button>
                    <div className="min-w-0 flex-1">
                        <h2 className="text-xl md:text-2xl font-bold text-gray-900 dark:text-slate-100">
                            {source === 'selection' ? 'Implantations sélectionnées' : 'Implantations de la liste affichée'}
                        </h2>
                        <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300 break-words">{selection.label}</p>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 break-words">
                            Périmètre : {perimeter}. Les exports portent exactement sur ce périmètre, lignes de transport décochées exclues.
                        </p>
                    </div>
                </div>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <ul className="flex flex-wrap gap-2" aria-label="Quantités de la sélection">
                        {(selection.items.length > 0 || (cognitive.length === 0 && pmrFloor.length === 0 && t1Plans.length === 0)) && (
                            <SelectionCount value={total} label={`implantation${total > 1 ? 's' : ''}`} />
                        )}
                        {cognitive.length > 0 && (
                            <SelectionCount value={cognitiveItems.length} label={`pictogramme${cognitiveItems.length > 1 ? 's' : ''} cognitif${cognitiveItems.length > 1 ? 's' : ''}`} />
                        )}
                        {t1Plans.length > 0 && (
                            <SelectionCount value={t1PlanItems.length} label={`plan${t1PlanItems.length > 1 ? 's' : ''} de quartier T1`} />
                        )}
                        {pmrFloor.length > 0 && (
                            <SelectionCount value={pmrFloorItems.length} label={`adhésif${pmrFloorItems.length > 1 ? 's' : ''} PMR au sol`} />
                        )}
                        {lineBExtensionCount > 0 && (
                            <li className="inline-flex items-baseline gap-1.5 rounded-full bg-sky-50 dark:bg-sky-900/30 px-3 py-1 whitespace-nowrap" title="Extension B — mise en service prévue début 2027 : emplacements référencés, pose non confirmée">
                                <span className="text-sm text-sky-800 dark:text-sky-300">dont <span className="font-bold tabular-nums">{lineBExtensionCount}</span> ext. B 2027</span>
                            </li>
                        )}
                    </ul>
                    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end *:w-full *:justify-center sm:*:w-auto">
                        <ImplantationsExportButton items={items} index={index} refById={refById} t1Plans={t1PlanItems} />
                        <PoseCsvExportButton items={items} refById={refById} cognitive={cognitiveItems} pmrFloor={pmrFloorItems} t1Plans={t1PlanItems} />
                    </div>
                </div>
            </div>

            {/* Lignes de la sélection : périmètre commun à l'affichage et aux
                deux exports (.xlsx, CSV de pose). */}
            {lines.length > 0 && (
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Lignes exportées">
                    <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Lignes</span>
                    {lines.map(line => {
                        const active = !excludedLines.has(line);
                        return (
                            <button
                                key={line}
                                type="button"
                                onClick={() => toggleLine(line)}
                                aria-pressed={active}
                                className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                                    active
                                        ? 'bg-teal-700 text-white'
                                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300 dark:hover:bg-slate-600'
                                }`}
                            >
                                {line === 'P+R' ? 'P+R' : `Ligne ${line}`}
                            </button>
                        );
                    })}
                </div>
            )}

            {selection.items.length === 0 && cognitive.length === 0 && pmrFloor.length === 0 && t1Plans.length === 0 && (
                <p className="text-sm text-slate-500 dark:text-slate-400 italic">
                    Aucune implantation connue pour cette sélection (références désactivées, hors scope, ou partout non applicable).
                </p>
            )}

            <ImplantationsTree items={items} refById={refById} onOpenReference={onOpenReference} />

            {t1PlanRows.length > 0 && (
                <section className="space-y-2">
                    <h3 className="flex items-center justify-between gap-3 text-sm font-bold text-slate-800 dark:text-slate-100">
                        Plans de quartier T1 — Équipements station
                        <span className="text-lg text-teal-700 dark:text-teal-300 tabular-nums">{t1PlanRows.length}</span>
                    </h3>
                    <PoseRowsTree rows={t1PlanRows} />
                </section>
            )}

            {cognitiveRows.length > 0 && (
                <section className="space-y-2">
                    <h3 className="flex items-center justify-between gap-3 text-sm font-bold text-slate-800 dark:text-slate-100">
                        Pictogrammes cognitifs
                        <span className="text-lg text-teal-700 dark:text-teal-300 tabular-nums">{cognitiveRows.length}</span>
                    </h3>
                    <PoseRowsTree
                        rows={cognitiveRows}
                        renderVisual={row => <CognitivePictogramVisual stationCode={stationCodeByName.get(`${row.line}|${row.station}`)} stationName={row.station} size="sm" field zoomable />}
                        visualKey={row => stationCodeByName.get(`${row.line}|${row.station}`)}
                    />
                </section>
            )}

            {pmrFloorRows.length > 0 && (
                <section className="space-y-2">
                    <h3 className="flex items-center justify-between gap-3 text-sm font-bold text-slate-800 dark:text-slate-100">
                        Adhésifs PMR au sol
                        <span className="text-lg text-teal-700 dark:text-teal-300 tabular-nums">{pmrFloorRows.length}</span>
                    </h3>
                    <PoseRowsTree rows={pmrFloorRows} />
                </section>
            )}
        </div>
    );
};

/* ================= Conteneur de section ================= */

type ReferentielSubKey = 'references' | 'implantations' | 'baches';

const SUB_SECTIONS: { key: ReferentielSubKey; label: string; Icon: LucideIcon }[] = [
    { key: 'references',    label: 'Références',     Icon: BookOpenCheck },
    { key: 'implantations', label: 'Implantations',   Icon: MapPinned },
    { key: 'baches',        label: 'Bâches de stations', Icon: Flag },
];

const isReferentielSubKey = (v: string): v is ReferentielSubKey =>
    v === 'references' || v === 'implantations' || v === 'baches';

interface ReferentielViewProps {
    lieux: Lieu[];
}

const ReferentielView: React.FC<ReferentielViewProps> = ({ lieux }) => {
    const { references, isLoading } = useSignageReferences();
    const index = usePatrimoineIndex(lieux, references);
    const nav = useCockpitNav();
    const [subSection, setSubSection] = useState<ReferentielSubKey>('references');
    const [openReferenceId, setOpenReferenceId] = useState<string | null>(null);
    const [openElementId, setOpenElementId] = useState<string | null>(null);
    const [referencesFilter, setReferencesFilter] = useState<ReferencesFilter>({ family: 'ALL', support: 'ALL', query: '' });
    const [implantationsFilter, setImplantationsFilter] = useState<ImplantationsFilter>(DEFAULT_IMPLANTATIONS_FILTER);
    // Patrimoine complet d'une station (lieu + ligne) ouvert depuis
    // l'explorateur — au-dessus de lui, sous la fiche de vie.
    const [openStation, setOpenStation] = useState<StationKey | null>(null);
    // Sélection multiple (Référentiel → Implantations) : ids réels, jamais
    // les libellés affichés — cf. utils/cockpit/selection.ts. Mêle références
    // catalogue et éléments hors catalogue (ids de lignes d'inventaire).
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    // Vue ouverte : son propre périmètre (ids figés à l'ouverture), distinct
    // de la sélection explicite qui reste intacte.
    const [activeView, setActiveView] = useState<{ selection: Selection; ids: ReadonlySet<string>; source: ViewScope['source']; perimeter: string } | null>(null);

    // Familles hors catalogue : exemplaires lus par chaque référentiel
    // autonome, quantités de l'Inventaire détaillé (aucun calcul nouveau).
    const pmrFloorAll = useMemo(() => pmrFloorPoseItems(lieux), [lieux]);
    const cognitiveAll = useMemo(() => cognitivePictogramPoseItems(lieux), [lieux]);
    const stationEquipmentAll = useMemo(() => stationEquipmentItems(lieux), [lieux]);
    const stationEquipmentFuture = useMemo(() => futureStationEquipmentItems(lieux), [lieux]);
    const familyElements = useMemo(() => {
        if (isLoading) return [];
        const inventory = computeAdhesiveInventory(lieux, references);
        return [...buildFamilyElements(inventory, pmrFloorAll, cognitiveAll), ...buildStationEquipmentElements(inventory, stationEquipmentAll, stationEquipmentFuture)];
    }, [isLoading, lieux, references, pmrFloorAll, cognitiveAll, stationEquipmentAll, stationEquipmentFuture]);
    // Extension B : emplacements comptés (règles actuelles), signalés pour ne
    // jamais être lus comme des poses confirmées.
    const lineBExtensionCounts = useMemo(() => {
        const counts = new Map<string, number>();
        const add = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
        for (const imp of index.implantations) if (isLineBExtension(imp.line, imp.lieuName)) add(imp.referenceId);
        for (const i of pmrFloorAll) if (isLineBExtension(i.line, i.lieuName)) add(pmrElementIdOf(i));
        for (const i of cognitiveAll) if (isLineBExtension(i.line, i.lieuName)) add(cognitiveElementIdOf(i));
        return counts;
    }, [index, pmrFloorAll, cognitiveAll]);

    const stationPatrimoine = useMemo(() => openStation && buildStationPatrimoine({
        lieux, implantations: index.implantations, pmrFloor: pmrFloorAll, cognitive: cognitiveAll,
        stationEquipment: stationEquipmentAll, futureStationEquipment: stationEquipmentFuture,
    }, openStation), [openStation, lieux, index, pmrFloorAll, cognitiveAll, stationEquipmentAll, stationEquipmentFuture]);
    const equipmentLabel = (kind: StationEquipmentKind) =>
        familyElements.find(e => e.id === STATION_EQUIPMENT_ROW_IDS[kind])?.name ?? kind;

    const { pmrFloor: pmrFloorPose, cognitive: cognitivePose, t1PlansQuartier: t1PlansPose } = useMemo(
        () => selectFamilyPose(activeView?.ids ?? new Set(), pmrFloorAll, cognitiveAll, stationEquipmentAll),
        [activeView, pmrFloorAll, cognitiveAll, stationEquipmentAll],
    );

    const toggleSelectReference = (id: string) => {
        setSelectedIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    // Toujours la même vue (jamais une fiche, même pour une seule ligne) :
    // la fiche s'ouvre par un clic sur la ligne du tableau.
    const handleViewImplantations = (scope: ViewScope, perimeter: string) => {
        const ids = new Set(scope.ids);
        const { referenceIds } = splitSelection(ids);
        setActiveView({
            selection: selectionFromReferences(index, referenceIds, selectionLabel(ids, familyElements)),
            ids, source: scope.source, perimeter,
        });
    };

    // Navigation transverse : une autre section peut demander l'ouverture
    // d'un sous-onglet précis (ex. « Implantations → ») ou d'une fiche
    // précise — consommé une fois pris en compte.
    useEffect(() => {
        if (nav.pendingSubSection && isReferentielSubKey(nav.pendingSubSection)) {
            setSubSection(nav.pendingSubSection);
            nav.consumePendingSubSection();
        }
    }, [nav.pendingSubSection]);

    useEffect(() => {
        if (nav.pendingReferenceId) {
            setOpenReferenceId(nav.pendingReferenceId);
            nav.consumePendingReference();
        }
    }, [nav.pendingReferenceId]);

    if (isLoading) {
        return <div className="py-16 text-center text-slate-500 dark:text-slate-400">Chargement du référentiel…</div>;
    }

    // Fiche d'un élément hors catalogue — même niveau que la fiche de vie.
    const openElement = openElementId ? familyElements.find(e => e.id === openElementId) : undefined;
    if (openElement?.family === 'SIG') {
        const kind = Object.entries(STATION_EQUIPMENT_ROW_IDS).find(([, rowId]) => rowId === openElement.id)?.[0];
        return (
            <StationEquipmentSheet
                element={openElement}
                items={stationEquipmentAll.filter(i => i.kind === kind)}
                futureItems={stationEquipmentFuture.filter(i => i.kind === kind)}
                onBack={() => setOpenElementId(null)}
            />
        );
    }
    if (openElement) {
        return (
            <FamilyElementSheet
                element={openElement}
                pmrFloor={pmrFloorAll.filter(i => pmrElementIdOf(i) === openElement.id)}
                cognitive={cognitiveAll.filter(i => cognitiveElementIdOf(i) === openElement.id)}
                refById={new Map(references.map(r => [r.id, r]))}
                onBack={() => setOpenElementId(null)}
            />
        );
    }

    // Fiche de vie (règle 2 : LA fiche unique) — prioritaire sur les sous-vues.
    if (openReferenceId) {
        const reference = references.find(r => r.id === openReferenceId);
        if (reference) {
            return (
                <ReferenceSheet
                    reference={reference}
                    references={references}
                    index={index}
                    onBack={() => {
                        setOpenReferenceId(null);
                        // Si la fiche a été ouverte depuis une autre section
                        // (ex. une tuile de Synthèse), y revenir plutôt que
                        // de rester sur la première page de Référentiel.
                        nav.closeReference();
                    }}
                    onOpenReference={setOpenReferenceId}
                />
            );
        }
    }

    // Patrimoine complet d'une station — sous la fiche de vie (qui s'ouvre
    // depuis lui et y revient), au-dessus de l'explorateur.
    if (subSection === 'implantations' && stationPatrimoine) {
        return (
            <StationPatrimoineView
                patrimoine={stationPatrimoine}
                refById={new Map(references.map(r => [r.id, r]))}
                equipmentLabel={equipmentLabel}
                onBack={() => setOpenStation(null)}
                onOpenReference={setOpenReferenceId}
            />
        );
    }

    // Vue Implantations sélectionnées — même priorité que la fiche de vie
    // (au-dessus des sous-sections), tant qu'une sélection est active.
    if (activeView) {
        return (
            <SelectedImplantationsView
                selection={activeView.selection}
                source={activeView.source}
                perimeter={activeView.perimeter}
                cognitive={cognitivePose}
                pmrFloor={pmrFloorPose}
                t1Plans={t1PlansPose}
                index={index}
                references={references}
                onBack={() => setActiveView(null)}
                onOpenReference={setOpenReferenceId}
            />
        );
    }

    return (
        <div className="space-y-5">
            {/* Sous-navigation (registre) */}
            <div className="flex gap-2 flex-wrap">
                {SUB_SECTIONS.map(({ key, label, Icon }) => (
                    <button
                        key={key}
                        onClick={() => setSubSection(key)}
                        className={`flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold transition-colors ${
                            subSection === key
                                ? 'bg-teal-700 text-white shadow-sm'
                                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 dark:hover:bg-slate-700'
                        }`}
                    >
                        <Icon className="w-4 h-4" />
                        {label}
                    </button>
                ))}
            </div>

            {subSection === 'references' && (
                <ReferencesList
                    lineBExtensionCountOf={(id) => lineBExtensionCounts.get(id) ?? 0}
                    filter={referencesFilter}
                    onFilterChange={setReferencesFilter}
                    references={references}
                    elements={familyElements}
                    usageOf={(id) => index.byReference.get(id)}
                    onOpen={setOpenReferenceId}
                    onOpenElement={setOpenElementId}
                    selectedIds={selectedIds}
                    onToggleSelect={toggleSelectReference}
                    onSetSelection={(ids) => setSelectedIds(new Set(ids))}
                    onViewImplantations={handleViewImplantations}
                />
            )}
            {subSection === 'implantations' && (
                <ImplantationsExplorer
                    references={references}
                    index={index}
                    onOpenReference={setOpenReferenceId}
                    filter={implantationsFilter}
                    onFilterChange={setImplantationsFilter}
                    onOpenStation={setOpenStation}
                />
            )}
            {subSection === 'baches' && <BachesView />}
        </div>
    );
};

export default ReferentielView;
