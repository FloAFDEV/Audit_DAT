// components/cockpit/ImplantationsTree.tsx
// =================================================================
// Affichage canonique des implantations (Ligne → Station → Accès/liaison
// → Équipement → Référence, zone, statut) et leur export .xlsx — partagés
// par la fiche de référence, « Implantations sélectionnées » et l'onglet
// Implantations. Ne fait que présenter des ImplantationRef déjà calculées
// par le moteur d'index (aucun second calcul).
// =================================================================
import React, { useMemo, useState } from 'react';
import { Building2, ChevronDown, Download, FileText } from 'lucide-react';
import toast from 'react-hot-toast';
import { AdhesiveStatus, SignageReference } from '../../types';
import { AUDIT_CATEGORIES } from '../../data/config';
import { getPrZoneAddressByName } from '../../data/pr_structures';
import { CategoryIcon } from '../CategoryIcon';
import { ImplantationRef, PatrimoineIndex } from '../../utils/cockpit/patrimoineIndex';
import { GroupedContext, groupImplantationsByLocation, isDetailCountRedundant } from '../../utils/cockpit/implantationsGrouping';
import { sortByPhysicalStationOrder } from '../../utils/cockpit/exportStationOrder';
import { downloadImplantationsWorkbook } from '../../utils/cockpit/implantationsExporter';
import { buildImplantationLineSheets, buildImplantationSyntheseRows, buildPoseRows, withT1PlansQuartier } from './implantationsExportRows';
import { StationEquipmentItem } from '../../utils/cockpit/stationEquipment';
import { buildPoseCsv } from '../../utils/cockpit/poseExport';
import { CognitivePictogramPoseItem } from '../../utils/cockpit/cognitivePictogramSummary';
import { PmrFloorPoseItem } from '../../utils/cockpit/pmrFloorPose';
import { downloadFile } from '../../utils/csvExporter';
import { isLineBExtension, LINE_B_EXTENSION } from '../../data/lineBExtension';
import {
    STATUS_LABELS, compareLines, displayReferenceName, implantationEquipmentLabel, implantationZoneLabel,
} from './labels';

/** Ligne de transport → config visuelle (mêmes couleurs que partout
 *  ailleurs dans l'app, cf. AUDIT_CATEGORIES), P+R compris (badge PR). */
const LINE_CATEGORY_KEY: Record<string, string> = {
    A: 'METRO_A', B: 'METRO_B', C: 'METRO_C', TRAM: 'TRAM', TELEO: 'TELEO', AEROPORT: 'LAE', 'P+R': 'PR',
};
/** « Tout déplier / Tout replier » d'un arbre ligne → station : grandes
 *  sélections repliées par défaut, dépliage complet à la demande. */
export const ExpandAllButton: React.FC<{ allOpen: boolean; onToggle: () => void }> = ({ allOpen, onToggle }) => (
    <div className="flex justify-end">
        <button
            type="button"
            onClick={onToggle}
            aria-expanded={allOpen}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-teal-700 hover:bg-teal-50 dark:text-teal-300 dark:hover:bg-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
        >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${allOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            {allOpen ? 'Tout replier' : 'Tout déplier'}
        </button>
    </div>
);

/** Libellé court d'une ligne (AEROPORT → « LAE »), même source que le badge. */
export const lineShortLabel = (line: string): string =>
    AUDIT_CATEGORIES.find(c => c.key === LINE_CATEGORY_KEY[line])?.shortLabel ?? line;

export const LineBadge: React.FC<{ line: string; size?: 'xs' | 'sm' }> = ({ line, size = 'sm' }) => {
    const config = AUDIT_CATEGORIES.find(c => c.key === LINE_CATEGORY_KEY[line]);
    return config ? <CategoryIcon categoryConfig={config} size={size} /> : <span className="text-xs font-bold text-slate-600 dark:text-slate-300">{line}</span>;
};

const STATUS_BADGE: Record<string, string> = {
    [AdhesiveStatus.OK]: 'bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-300',
    [AdhesiveStatus.Absent]: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
    [AdhesiveStatus.ToBeReplaced]: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
    [AdhesiveStatus.NotChecked]: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300',
};

/** Contenu d'une station : accès / liaison → équipement → repères (statut,
 *  ouverture de la fiche). Partagé par l'arbre et le patrimoine d'une station. */
export const ImplantationContexts: React.FC<{
    contexts: GroupedContext[];
    line: string;
    stationName: string;
    refById: Map<string, SignageReference>;
    onOpenReference: (id: string) => void;
}> = ({ contexts, line, stationName, refById, onOpenReference }) => (
    <>
        {contexts.map(ctx => {
            const prAddress = line === 'P+R' ? getPrZoneAddressByName(stationName, ctx.context) : undefined;
            return (
            <div key={ctx.context} className="rounded-lg border border-slate-200 dark:border-slate-700 p-2.5 ml-3">
                <div className="flex items-baseline justify-between gap-3 pb-1.5 mb-1.5 border-b border-dashed border-slate-200 dark:border-slate-700">
                    <span className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        {ctx.context}
                        {prAddress && <span className="block font-normal normal-case tracking-normal">{prAddress}</span>}
                    </span>
                    {/* Accès unique : son total est celui de la station, déjà affiché. */}
                    {!isDetailCountRedundant(contexts.length) && (
                        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{ctx.total} implantation{ctx.total > 1 ? 's' : ''}</span>
                    )}
                </div>
                <div className="space-y-2">
                    {ctx.equipments.map(equip => (
                        <div key={equip.equipmentLabel}>
                            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">{implantationEquipmentLabel(equip.items[0])}</p>
                            <ul className="space-y-1 pl-2 border-l border-slate-200 dark:border-slate-700">
                                {equip.items.map((imp, i) => {
                                    const ref = refById.get(imp.referenceId);
                                    return (
                                        <li key={`${imp.referenceId}-${imp.zone ?? ''}-${i}`} className="flex items-baseline justify-between gap-3">
                                            <span className="min-w-0 overflow-hidden">
                                                <button
                                                    onClick={() => onOpenReference(imp.referenceId)}
                                                    className="block text-sm font-medium text-teal-700 dark:text-teal-300 hover:underline text-left truncate max-w-full"
                                                >
                                                    {ref ? displayReferenceName(ref) : imp.referenceId}
                                                </button>
                                                {imp.zone && (
                                                    <span className="block text-xs text-slate-500 dark:text-slate-400" title={imp.zoneLabel}>{implantationZoneLabel(imp.zone)}</span>
                                                )}
                                            </span>
                                            <span className={`flex-shrink-0 inline-flex px-2 py-0.5 rounded-full text-xs font-semibold ${STATUS_BADGE[imp.status] ?? STATUS_BADGE[AdhesiveStatus.NotChecked]}`}>
                                                {STATUS_LABELS[imp.status] ?? imp.status}
                                            </span>
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    ))}
                </div>
            </div>
            );
        })}
    </>
);

/* ================= Arbre des implantations (rendu partagé) ================= */
// Ligne → Station → Accès/liaison → Équipement → Référence → Zone.
// LE rendu unique des implantations : fiche de référence, « Implantations
// sélectionnées » et onglet Implantations — lignes et stations repliables,
// aucune implantation tronquée.

interface ImplantationsTreeProps {
    items: ImplantationRef[];
    refById: Map<string, SignageReference>;
    onOpenReference: (id: string) => void;
    /** Onglet Implantations seulement : accès au patrimoine complet de la
     *  station (lieu + ligne) depuis son nœud. */
    onOpenStation?: (station: { lieuId: string; line: string }) => void;
}

export const ImplantationsTree: React.FC<ImplantationsTreeProps> = ({ items, refById, onOpenReference, onOpenStation }) => {
    // Lignes dans l'ordre métier, stations dans l'ordre réseau (registre).
    const groupedLines = useMemo(
        () => groupImplantationsByLocation(items)
            .sort((a, b) => compareLines(a.line, b.line))
            .map(l => ({ ...l, stations: sortByPhysicalStationOrder(l.line, l.stations, s => s.stationName) })),
        [items]
    );

    // Repliées par défaut, même principe que PlanQuartierOverview /
    // ReferenceSheet : une sélection large peut couvrir des dizaines de
    // stations, illisible empilé sur mobile. Ouverture indépendante par
    // ligne et par station (comparer deux lignes/stations reste possible).
    const [openLines, setOpenLines] = useState<Set<string>>(new Set());
    const [openStations, setOpenStations] = useState<Set<string>>(new Set());
    const toggleSet = (set: Set<string>, setSet: (s: Set<string>) => void, key: string) => {
        const next = new Set(set);
        if (next.has(key)) next.delete(key); else next.add(key);
        setSet(next);
    };

    const allLineKeys = groupedLines.map(l => l.line);
    const allStationKeys = groupedLines.flatMap(l => l.stations.map(st => `${l.line}__${st.stationName}`));
    const allOpen = allLineKeys.length > 0 && allLineKeys.every(k => openLines.has(k)) && allStationKeys.every(k => openStations.has(k));
    const toggleAll = () => {
        setOpenLines(allOpen ? new Set() : new Set(allLineKeys));
        setOpenStations(allOpen ? new Set() : new Set(allStationKeys));
    };

    return (
        <div className="space-y-3">
            {groupedLines.length > 0 && <ExpandAllButton allOpen={allOpen} onToggle={toggleAll} />}
            {groupedLines.map(({ line, stations, total: lineTotal }) => {
                const isLineOpen = openLines.has(line);
                return (
                    <div key={line} className="rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
                        <button
                            type="button"
                            onClick={() => toggleSet(openLines, setOpenLines, line)}
                            aria-expanded={isLineOpen}
                            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-700/60 transition-colors"
                        >
                            <span className="flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
                                <ChevronDown className={`w-4 h-4 flex-shrink-0 text-slate-400 dark:text-slate-500 transition-transform ${isLineOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                                <LineBadge line={line} />
                                {line !== 'P+R' && `Ligne ${line}`}
                            </span>
                            <span className="text-lg font-bold text-teal-700 dark:text-teal-300 tabular-nums">{lineTotal}</span>
                        </button>
                        {isLineOpen && (
                            <div className="divide-y divide-slate-100 dark:divide-slate-800">
                                {stations.map(station => {
                                    const stationKey = `${line}__${station.stationName}`;
                                    const isStationOpen = openStations.has(stationKey);
                                    return (
                                        <div key={stationKey}>
                                            <button
                                                type="button"
                                                onClick={() => toggleSet(openStations, setOpenStations, stationKey)}
                                                aria-expanded={isStationOpen}
                                                className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                                            >
                                                <span className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200 truncate">
                                                    <ChevronDown className={`w-3.5 h-3.5 flex-shrink-0 text-slate-400 dark:text-slate-500 transition-transform ${isStationOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                                                    <LineBadge line={line} size="xs" />
                                                    <span className="truncate">{station.stationName}</span>
                                                    {isLineBExtension(line, station.stationName) && <ExtensionBTag />}
                                                </span>
                                                <span className="text-sm font-bold text-teal-700 dark:text-teal-300 tabular-nums flex-shrink-0">{station.total}</span>
                                            </button>
                                            {isStationOpen && (
                                                <div className="px-4 pb-3 space-y-2.5">
                                                    {onOpenStation && line !== 'P+R' && (
                                                        <button
                                                            type="button"
                                                            onClick={() => onOpenStation({ lieuId: station.contexts[0].equipments[0].items[0].lieuId, line })}
                                                            className="ml-3 inline-flex min-h-11 items-center gap-2 rounded-full border border-teal-600 px-4 text-sm font-semibold text-teal-700 hover:bg-teal-50 dark:border-teal-400 dark:text-teal-300 dark:hover:bg-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
                                                        >
                                                            <Building2 className="w-4 h-4" aria-hidden="true" />
                                                            Patrimoine complet
                                                        </button>
                                                    )}
                                                    <ImplantationContexts contexts={station.contexts} line={line} stationName={station.stationName} refById={refById} onOpenReference={onOpenReference} />
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
};

/* ================= Export .xlsx d'un ensemble d'implantations ================= */

interface ImplantationsExportButtonProps {
    items: ImplantationRef[];
    index: PatrimoineIndex;
    refById: Map<string, SignageReference>;
    /** Plans de quartier T1 (Équipements station) inclus dans la sélection. */
    t1Plans?: StationEquipmentItem[];
}

export const ImplantationsExportButton: React.FC<ImplantationsExportButtonProps> = ({ items, index, refById, t1Plans = [] }) => {
    const [isExporting, setIsExporting] = useState(false);
    const handleExport = async () => {
        setIsExporting(true);
        try {
            const { synthese: syntheseRows, sheets: ligneSheets } = withT1PlansQuartier(
                buildImplantationLineSheets(items, refById), buildImplantationSyntheseRows(items, index, refById), t1Plans,
            );

            const fileName = `implantations-${new Date().toISOString().slice(0, 10)}.xlsx`;
            const result = await downloadImplantationsWorkbook(syntheseRows, ligneSheets, fileName);
            if (result.success) toast.success('Export Excel téléchargé !');
            else toast.error(result.error ?? "Erreur lors de l'export.");
        } finally {
            setIsExporting(false);
        }
    };

    const total = items.length + t1Plans.length;
    return (
        <button
            type="button"
            onClick={handleExport}
            disabled={isExporting || total === 0}
            className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-colors bg-teal-700 text-white hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed dark:disabled:bg-slate-700 dark:disabled:text-slate-500 flex-shrink-0"
        >
            <Download className="w-4 h-4" />
            {isExporting ? 'Export…' : 'Exporter .xlsx'}
        </button>
    );
};

/* ================= CSV de pose (référentiel transmis au SAE) ================= */
// Mêmes implantations, même ordre et mêmes quantités que l'export .xlsx
// (source commune : ./implantationsExportRows), plus les pictogrammes
// cognitifs et adhésifs PMR au sol éventuellement inclus dans la
// sélection. Sans statut d'audit.

interface PoseCsvExportButtonProps {
    items: ImplantationRef[];
    refById: Map<string, SignageReference>;
    cognitive?: CognitivePictogramPoseItem[];
    pmrFloor?: PmrFloorPoseItem[];
    t1Plans?: StationEquipmentItem[];
}

export const PoseCsvExportButton: React.FC<PoseCsvExportButtonProps> = ({ items, refById, cognitive = [], pmrFloor = [], t1Plans = [] }) => {
    const total = items.length + cognitive.length + pmrFloor.length + t1Plans.length;
    const handleExport = () => {
        const rows = buildPoseRows(buildImplantationLineSheets(items, refById), refById, cognitive, pmrFloor, t1Plans);
        downloadFile(buildPoseCsv(rows), `pose-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv;charset=utf-8;');
        toast.success(`CSV de pose téléchargé (${rows.length} élément${rows.length > 1 ? 's' : ''}).`);
    };
    return (
        <button
            type="button"
            onClick={handleExport}
            disabled={total === 0}
            title="Éléments à poser de la sélection courante (une ligne par exemplaire)"
            className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-colors bg-white text-teal-700 ring-1 ring-inset ring-teal-600 hover:bg-teal-50 disabled:bg-slate-200 disabled:text-slate-400 disabled:ring-0 disabled:cursor-not-allowed dark:bg-slate-800 dark:text-teal-300 dark:ring-teal-400 dark:hover:bg-slate-700 dark:disabled:bg-slate-700 dark:disabled:text-slate-500 flex-shrink-0"
        >
            <FileText className="w-4 h-4" />
            Exporter CSV de pose ({total})
        </button>
    );
};

/** Station de l'extension B : rattachée à la ligne B, emplacements comptés
 *  mais pose non confirmée avant la mise en service. */
export const ExtensionBTag: React.FC = () => (
    <span
        className="inline-flex flex-shrink-0 px-1.5 py-0.5 rounded text-[11px] font-semibold bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300"
        title={`${LINE_B_EXTENSION.label} — ${LINE_B_EXTENSION.commissioning} : emplacements référencés, pose non confirmée`}
    >
        {LINE_B_EXTENSION.label} · 2027
    </span>
);
