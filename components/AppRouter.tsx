import React, { lazy } from 'react';
import { Lieu, AuditModule, Station, Direction, DAT, Equipment, ECA, AuditModuleType, ModeData, Pr, EcaData, PMRFloorAdhesiveData, CognitivePictogramData, PrZone, SignageReference } from '../types';
import LieuSelector from './LieuSelector';
import { isPmrEcaType, canEcaBeNotApplicable } from '../data/eca_data';
import { getPrCaisseRemovalBlocker, AppState } from '../store';
import type { useAppHandlers } from '../hooks/useAppHandlers';

// Dynamically import components for code splitting
const ModuleSelector = lazy(() => import('./ModuleSelector'));
const DatGroupSelector = lazy(() => import('./DatGroupSelector'));
const SignaletiqueAuditForm = lazy(() => import('./SignaletiqueAuditForm'));
const DATList = lazy(() => import('./DATList'));
const AdhesiveAuditForm = lazy(() => import('./AdhesiveAuditForm'));
const PrZoneSelector = lazy(() => import('./PrZoneSelector'));
const EquipmentSelector = lazy(() => import('./EquipmentSelector'));
const PnrAdhesiveAuditForm = lazy(() => import('./PnrAdhesiveAuditForm'));
const EcaSelector = lazy(() => import('./EcaSelector'));
const EcaAdhesiveAuditForm = lazy(() => import('./EcaAdhesiveAuditForm'));
const EcaTripodeSortieDecision = lazy(() => import('./EcaTripodeSortieDecision'));
const PMRFloorAdhesiveAuditForm = lazy(() => import('./PMRFloorAdhesiveAuditForm'));
const CognitivePictogramAuditForm = lazy(() => import('./CognitivePictogramAuditForm'));
const PlanQuartierAuditForm = lazy(() => import('./PlanQuartierAuditForm'));
const T1PlanQuartierAudit = lazy(() => import('./T1PlanQuartierAudit'));
const StatsPage = lazy(() => import('./StatsPage'));


/** Actions du store transmises telles quelles aux écrans (références
 *  stables : les sélectionner ne provoque aucun rendu supplémentaire). */
export const ROUTER_STORE_ACTIONS = [
    'setActiveFilter', 'setIsStatsViewActive',
    'selectLieu', 'selectModule', 'selectStation', 'selectDirection', 'selectDat', 'selectPrZone', 'selectEquipment', 'selectEca',
    'handleDatStatusChange', 'handleDatCommentChange', 'handleAddDat', 'handleRemoveDat', 'handleUpdateDatName',
    'handlePrAdhesiveStatusChange', 'handlePrAdhesiveCommentChange', 'handleAddPrCaisseAuto', 'handleRemovePrCaisseAuto',
    'handleEcaAdhesiveStatusChange', 'handleEcaAdhesiveCommentChange', 'handleSetEcaNotApplicable', 'handleAddEca', 'handleUpdateEca', 'handleRemoveEca',
    'handlePmrFloorAdhesiveStatusChange', 'handlePmrFloorAdhesiveCommentChange', 'handlePmrFloorAdhesivePhotoChange',
    'handlePmrFloorAdhesivePhotoCapture', 'handlePmrFloorAdhesivePhotoNoteChange', 'handlePmrFloorAdhesivePhotoRotationChange',
    'handleAddPlanQuartierOccurrence', 'handleRemovePlanQuartierOccurrence', 'handlePlanQuartierOccurrenceStatusChange',
    'handlePlanQuartierOccurrenceCommentChange', 'handlePlanQuartierOccurrenceLocationChange', 'handlePlanQuartierMeasuredDimensionsChange',
    'handlePlanQuartierNewConstat', 'handlePlanQuartierConfirmInventory', 'handlePlanQuartierReopenInventory', 'handlePlanQuartierCommentChange',
    'handleCognitivePictogramStatusChange', 'handleCognitivePictogramCommentChange', 'handleAddCognitivePictogramAccessPoint',
    'handleRemoveCognitivePictogramAccessPoint', 'handleUpdateCognitivePictogramAccessPointName',
    'handleSignaletiqueStatusChange', 'handleSignaletiqueCommentChange', 'handleSignaletiquePhotoChange',
    'handleSignaletiquePhotoCapture', 'handleSignaletiqueStationCommentChange',
] as const satisfies ReadonlyArray<keyof AppState>;

export type RouterStoreActions = Pick<AppState, typeof ROUTER_STORE_ACTIONS[number]>;

/** Sélecteur des actions du routeur (à combiner avec useShallow). */
export const selectRouterStoreActions = (state: AppState): RouterStoreActions => {
    const actions = {} as RouterStoreActions;
    for (const key of ROUTER_STORE_ACTIONS) (actions as Record<string, unknown>)[key] = state[key];
    return actions;
};

type AppHandlers = ReturnType<typeof useAppHandlers>['handlers'];

interface AppRouterProps extends RouterStoreActions {
    isStatsViewActive: boolean;
    isSignaletiqueActive: boolean;
    lieux: Lieu[];
    signageReferences: SignageReference[];
    activeFilter: AppState['activeFilter'];
    selectedLieu: Lieu | null | undefined;
    selectedModule: AuditModule | null | undefined;
    selectedStation: Station | null | undefined;
    selectedDirection: Direction | null | undefined;
    selectedDat: DAT | null | undefined;
    selectedPrZone: PrZone | null | undefined;
    selectedEquipment: Equipment | null | undefined;
    selectedEca: ECA | null | undefined;

    // Demandes de réinitialisation (confirmation + toast) liées à la sélection courante.
    handleResetDatRequest: () => void;
    handleResetPrAdhesiveRequest: () => void;
    handleResetEcaAdhesiveRequest: () => void;
    handleResetPmrFloorAdhesiveRequest: () => void;
    handleResetCognitivePictogramRequest: () => void;
    handleResetSignaletiqueRequest: () => void;
    handleResetPlanQuartierRequest: () => void;

    // Équipements Station : noms des props des formulaires.
    onPhotoNoteChange: AppState['handleSignaletiquePhotoNoteChange'];
    onPhotoRotationChange: AppState['handleSignaletiquePhotoRotationChange'];
    onFieldChange: AppState['handleSignaletiqueFieldChange'];

    // Tableau de bord.
    onExportByCategory: AppHandlers['handleExportByCategory'];
    onExportByModuleType: AppHandlers['handleExportByModuleType'];
    onExportAll: AppHandlers['handleExportAll'];
    onExportCurrentView: AppHandlers['handleExportCurrentView'];
    onExportJson: AppHandlers['handleExportJson'];
    onImportJson: AppHandlers['handleImportJson'];
    onResetCategory: AppHandlers['handleResetCategoryRequest'];
    onResetByModuleType: AppHandlers['handleResetByModuleTypeRequest'];
    onResetAll: AppHandlers['handleResetAllRequest'];
    onRequestLogout: () => void;
}

const AppRouter: React.FC<AppRouterProps> = (props) => {
    const {
        isStatsViewActive, isSignaletiqueActive, lieux, signageReferences, selectedLieu, selectedModule, selectedStation, selectedDirection,
        selectedDat, selectedPrZone, selectedEquipment, selectedEca, ...handlers
    } = props;

    // Retour depuis un écran situé APRÈS le choix de direction (DATList, SignaletiqueAuditForm).
    // Règle décrémentale d'un seul cran, identique au fil d'Ariane et à DatGroupSelector.handleBack :
    //   - si la station a plusieurs directions → revient à l'écran de choix de direction ;
    //   - si elle n'en a qu'une (direction auto-sélectionnée) → revient au module, comme aujourd'hui.
    // Appelé uniquement depuis des branches où selectedModule/selectedStation sont non-nuls.
    const backFromDirectionLevel = () => {
        const stations = (selectedModule!.data as ModeData).stations;
        const currentStation = stations.find(s => s.id === selectedStation?.id);
        if (currentStation && currentStation.directions.length > 1) {
            handlers.selectDirection(null);
        } else {
            handlers.selectModule(null);
        }
    };

    if (isStatsViewActive) {
        return <StatsPage lieux={lieux} onBack={() => handlers.setIsStatsViewActive(false)} />;
    }

    // --- DEEPEST LEVEL: AUDIT FORMS ---

    // P+R Audit Form
    if (selectedModule?.type === AuditModuleType.PR && selectedPrZone && selectedEquipment) {
        return <PnrAdhesiveAuditForm
            module={selectedModule}
            equipment={selectedEquipment}
            prName={(selectedModule.data as Pr).name}
            signageReferences={signageReferences}
            onStatusChange={handlers.handlePrAdhesiveStatusChange}
            onCommentChange={handlers.handlePrAdhesiveCommentChange}
            onReset={handlers.handleResetPrAdhesiveRequest}
            onBack={() => handlers.selectEquipment(null)}
        />;
    }

    // ECA Audit Form or Decision Screen
    if (selectedModule?.type === AuditModuleType.ECA && selectedEca) {
        const isJauresPMR = (selectedModule.data as EcaData).stationName === 'Jean-Jaurès' && isPmrEcaType(selectedEca.type);
        if (canEcaBeNotApplicable(selectedEca.type) && typeof selectedEca.isNotApplicable === 'undefined' && !isJauresPMR) {
            return <EcaTripodeSortieDecision
                module={selectedModule}
                eca={selectedEca}
                stationName={(selectedModule.data as EcaData).stationName}
                onBack={() => handlers.selectEca(null)}
                onConfirmNA={() => handlers.handleSetEcaNotApplicable(true)}
                onAudit={() => handlers.handleSetEcaNotApplicable(false)}
            />;
        }
        return <EcaAdhesiveAuditForm
            module={selectedModule}
            eca={selectedEca}
            stationName={(selectedModule.data as EcaData).stationName}
            signageReferences={signageReferences}
            onStatusChange={handlers.handleEcaAdhesiveStatusChange}
            onCommentChange={handlers.handleEcaAdhesiveCommentChange}
            onReset={handlers.handleResetEcaAdhesiveRequest}
            onBack={() => handlers.selectEca(null)}
        />;
    }

    // DAT Audit Form
    if (selectedModule?.type === AuditModuleType.DAT && selectedStation && selectedDirection && selectedDat) {
         return <AdhesiveAuditForm
            module={selectedModule}
            dat={selectedDat}
            station={selectedStation}
            direction={selectedDirection}
            signageReferences={signageReferences}
            onStatusChange={handlers.handleDatStatusChange}
            onCommentChange={handlers.handleDatCommentChange}
            onReset={handlers.handleResetDatRequest}
            onBack={() => handlers.selectDat(null)}
        />
    }

    // PMR Floor Adhesive Form
    if (selectedModule?.type === AuditModuleType.PMR_FLOOR_ADHESIVE) {
        return <PMRFloorAdhesiveAuditForm
            module={selectedModule}
            onStatusChange={handlers.handlePmrFloorAdhesiveStatusChange}
            onCommentChange={handlers.handlePmrFloorAdhesiveCommentChange}
            onPhotoChange={handlers.handlePmrFloorAdhesivePhotoChange}
            onPhotoCapture={handlers.handlePmrFloorAdhesivePhotoCapture}
            onPhotoNoteChange={handlers.handlePmrFloorAdhesivePhotoNoteChange}
            onPhotoRotationChange={handlers.handlePmrFloorAdhesivePhotoRotationChange}
            onReset={handlers.handleResetPmrFloorAdhesiveRequest}
            onBack={() => handlers.selectModule(null)}
        />
    }

    // Cognitive Pictogram Form
    if (selectedModule?.type === AuditModuleType.COGNITIVE_PICTOGRAMS) {
        return <CognitivePictogramAuditForm
            module={selectedModule}
            onStatusChange={handlers.handleCognitivePictogramStatusChange}
            onCommentChange={handlers.handleCognitivePictogramCommentChange}
            onReset={handlers.handleResetCognitivePictogramRequest}
            onAddAccessPoint={handlers.handleAddCognitivePictogramAccessPoint}
            onRemoveAccessPoint={handlers.handleRemoveCognitivePictogramAccessPoint}
            onUpdateAccessPointName={handlers.handleUpdateCognitivePictogramAccessPointName}
            onBack={() => handlers.selectModule(null)}
        />
    }

    // Plans de quartier T1 : référentiel propre (2 plans, 1 par sens), audité
    // sur les emplacements Équipements Station de la station — jamais le
    // catalogue générique ci-dessous.
    if (selectedModule?.type === AuditModuleType.PLAN_QUARTIER && selectedModule.line === 'TRAM') {
        const signaletiqueModule = selectedLieu?.modules.find(m => m.type === AuditModuleType.SIGNALETIQUE && m.line === 'TRAM');
        const station = (signaletiqueModule?.data as ModeData | undefined)?.stations?.[0];
        if (signaletiqueModule && station?.signaletique) {
            return <T1PlanQuartierAudit
                module={selectedModule}
                signaletiqueModule={signaletiqueModule}
                station={station}
                onStatusChange={handlers.handleSignaletiqueStatusChange}
                onFieldChange={handlers.onFieldChange}
                onCommentChange={handlers.handleSignaletiqueCommentChange}
                onPhotoChange={handlers.handleSignaletiquePhotoChange}
                onPhotoCapture={handlers.handleSignaletiquePhotoCapture}
                onPhotoNoteChange={handlers.onPhotoNoteChange}
                onPhotoRotationChange={handlers.onPhotoRotationChange}
                onStationCommentChange={handlers.handleSignaletiqueStationCommentChange}
                onBack={() => handlers.selectModule(null)}
            />;
        }
    }

    // Plans de quartier (+ PEM 3D) Form
    if (selectedModule?.type === AuditModuleType.PLAN_QUARTIER) {
        // Plus de renvoi vers l'audit P+R : les plans posés sur les caisses
        // automatiques sont désormais des exemplaires de CE formulaire
        // (contexte « caisse auto »), plus un patrimoine parallèle à aller
        // consulter ailleurs.
        return <PlanQuartierAuditForm
            module={selectedModule}
            signageReferences={signageReferences}
            onAddOccurrence={handlers.handleAddPlanQuartierOccurrence}
            onRemoveOccurrence={handlers.handleRemovePlanQuartierOccurrence}
            onStatusChange={handlers.handlePlanQuartierOccurrenceStatusChange}
            onOccurrenceCommentChange={handlers.handlePlanQuartierOccurrenceCommentChange}
            onLocationChange={handlers.handlePlanQuartierOccurrenceLocationChange}
            onMeasuredDimensionsChange={handlers.handlePlanQuartierMeasuredDimensionsChange}
            onNewConstat={handlers.handlePlanQuartierNewConstat}
            onConfirmInventory={handlers.handlePlanQuartierConfirmInventory}
            onReopenInventory={handlers.handlePlanQuartierReopenInventory}
            onCommentChange={handlers.handlePlanQuartierCommentChange}
            onReset={handlers.handleResetPlanQuartierRequest}
            onBack={() => handlers.selectModule(null)}
        />
    }

    // --- INTERMEDIATE SELECTION SCREENS ---

    // P+R Equipment Selector
    if (selectedModule?.type === AuditModuleType.PR && selectedPrZone) {
        const prData = selectedModule.data as Pr;
        const handleBack = () => {
            if (prData.zones.length > 1) {
                handlers.selectPrZone(null); // Go back to zone selector for multi-zone P+R
            } else {
                handlers.selectModule(null); // Go back to module selector for single-zone P+R
            }
        };
        return <EquipmentSelector lieu={selectedLieu!} prData={prData} zone={selectedPrZone} signageReferences={signageReferences} onSelectEquipment={handlers.selectEquipment} onBack={handleBack}
            onAddCaisseAuto={handlers.handleAddPrCaisseAuto}
            onRemoveCaisseAuto={handlers.handleRemovePrCaisseAuto}
            getCaisseRemovalBlocker={(equipmentId: string) => getPrCaisseRemovalBlocker(selectedLieu!, selectedModule.id, selectedPrZone.id, equipmentId)} />;
    }
    
    // P+R Zone Selector
    if (selectedModule?.type === AuditModuleType.PR) {
        return <PrZoneSelector lieu={selectedLieu!} module={selectedModule} onSelectZone={handlers.selectPrZone} onBack={() => handlers.selectModule(null)} />;
    }
    
    // ECA Selector
    if (selectedModule?.type === AuditModuleType.ECA) {
        return <EcaSelector
            module={selectedModule}
            onSelectEca={handlers.selectEca}
            onBack={() => handlers.selectModule(null)}
            onAddEca={handlers.handleAddEca}
            onUpdateEca={handlers.handleUpdateEca}
            onRemoveEca={handlers.handleRemoveEca}
        />;
    }

    // DAT List (after selecting a direction)
    if (selectedModule?.type === AuditModuleType.DAT && selectedStation && selectedDirection) {
        return <DATList
            module={selectedModule}
            station={selectedStation}
            direction={selectedDirection}
            onSelectDat={handlers.selectDat}
            onAddDat={handlers.handleAddDat}
            onRemoveDat={handlers.handleRemoveDat}
            onUpdateDatName={handlers.handleUpdateDatName}
            onBack={backFromDirectionLevel}
        />;
    }

    // --- TOP LEVEL: LIEU SELECTOR (DASHBOARD) ---
    if (!selectedLieu) {
        return <LieuSelector
            lieux={lieux}
            onSelectLieu={handlers.selectLieu}
            activeFilter={handlers.activeFilter}
            onFilterChange={handlers.setActiveFilter}
            onExportByCategory={handlers.onExportByCategory}
            onExportByModuleType={handlers.onExportByModuleType}
            onExportAll={handlers.onExportAll}
            onExportCurrentView={handlers.onExportCurrentView}
            onExportJson={handlers.onExportJson}
            onImportJson={handlers.onImportJson}
            onResetCategory={handlers.onResetCategory}
            onResetByModuleType={handlers.onResetByModuleType}
            onResetAll={handlers.onResetAll}
            onRequestLogout={handlers.onRequestLogout}
        />;
    }

    // Module Selector (after selecting a lieu)
    if (!selectedModule) {
        return <ModuleSelector 
            lieu={selectedLieu!} 
            onSelectModule={handlers.selectModule} 
            onBack={() => handlers.selectLieu(null)} 
        />;
    }

    // --- DIRECTION SELECTION FOR MODULES ---

    // DAT Station/Direction Selector (if DAT selected and no direction yet)
    if (selectedModule.type === AuditModuleType.DAT && !selectedDirection) {
        // Auto-select station if missing (DAT modules are 1:1 with stations)
        if (!selectedStation && (selectedModule.data as ModeData).stations.length === 1) {
            const onlyStation = (selectedModule.data as ModeData).stations[0];
            handlers.selectStation(onlyStation.id);
            return null;
        }

        return <DatGroupSelector
            module={selectedModule}
            station={selectedStation}
            onSelectStation={handlers.selectStation}
            onSelectDirection={handlers.selectDirection}
            onBack={() => handlers.selectModule(null)}
        />;
    }

    // Signaletique Direction Selector (if no direction yet)
    if (selectedModule.type === AuditModuleType.SIGNALETIQUE && !selectedDirection) {
        // Auto-select station if missing (Signaletique modules are 1:1 with stations)
        if (!selectedStation && (selectedModule.data as ModeData).stations.length === 1) {
            const onlyStation = (selectedModule.data as ModeData).stations[0];
            handlers.selectStation(onlyStation.id);
            return null;
        }

        return <DatGroupSelector
            module={selectedModule}
            station={selectedStation}
            onSelectStation={handlers.selectStation}
            onSelectDirection={handlers.selectDirection}
            onBack={() => handlers.selectModule(null)}
            title="Choisir la direction de l'audit"
            hideProgress
        />;
    }

    // --- FINAL AUDIT FORMS ---

    // Signaletique Audit Form
    if (selectedModule?.type === AuditModuleType.SIGNALETIQUE) {
        const modeData = selectedModule.data as ModeData;
        const station = modeData.stations?.[0];
        if (!station) {
            console.error("No station found for Signaletique module:", selectedModule.id);
            return (
                <div className="flex flex-col items-center justify-center h-full p-8 text-center">
                    <p className="text-red-600 mb-4 font-medium dark:text-red-500">Erreur : Données de station manquantes pour ce module.</p>
                    <button onClick={() => handlers.selectModule(null)} className="px-4 py-2 bg-teal-700 text-white rounded-lg hover:bg-teal-800 transition-colors">Retour</button>
                </div>
            );
        }
        // Tram T1 : les plans de quartier s'auditent dans « Plans de
        // quartier T1 » ; Équipements Station les affiche en lecture seule.
        const t1PlanQuartierModule = selectedModule.line === 'TRAM'
            ? selectedLieu?.modules.find(m => m.type === AuditModuleType.PLAN_QUARTIER && m.line === 'TRAM')
            : undefined;
        return <SignaletiqueAuditForm
            onOpenT1PlanQuartierAudit={t1PlanQuartierModule ? () => handlers.selectModule(t1PlanQuartierModule.id) : undefined}
            module={selectedModule}
            station={station}
            direction={selectedDirection}
            onStatusChange={handlers.handleSignaletiqueStatusChange}
            onFieldChange={handlers.onFieldChange}
            onCommentChange={handlers.handleSignaletiqueCommentChange}
            onPhotoChange={handlers.handleSignaletiquePhotoChange}
            onPhotoCapture={handlers.handleSignaletiquePhotoCapture}
            onPhotoNoteChange={handlers.onPhotoNoteChange}
            onPhotoRotationChange={handlers.onPhotoRotationChange}
            onStationCommentChange={handlers.handleSignaletiqueStationCommentChange}
            onReset={handlers.handleResetSignaletiqueRequest}
            onBack={backFromDirectionLevel}
        />;
    }

    // Aucune branche ci-dessus n'a matché (ex. type de module inconnu/corrompu,
    // reçu depuis un import). Avant ce correctif, ceci rendait un écran
    // totalement vide et silencieux — sans exception, donc invisible même
    // pour l'ErrorBoundary — laissant l'utilisateur bloqué sans recours.
    console.error('AppRouter : aucun écran ne correspond à la sélection courante.', { selectedModule, selectedStation, selectedDirection });
    return (
        <div className="flex flex-col items-center justify-center h-full p-8 text-center">
            <p className="text-red-600 mb-4 font-medium dark:text-red-500">Cet élément n'est pas reconnu par l'application.</p>
            <button onClick={() => handlers.selectLieu(null)} className="px-4 py-2 bg-teal-700 text-white rounded-lg hover:bg-teal-800 transition-colors">Retour à l'accueil</button>
        </div>
    );
};

export default AppRouter;