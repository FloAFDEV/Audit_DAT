import { create } from 'zustand';
import toast from 'react-hot-toast';
import { Lieu, AuditModule, AuditModuleType, Station, DAT, AdhesiveStatus, EquipmentStatus, AuditCategory, Pr, Equipment, EcaData, ECA, PMRFloorAdhesiveData, FloorAdhesiveStatus, ModeData, CognitivePictogramData, CognitivePictogram, SignaletiqueData, EquipmentStatusType, SignageReference, SignageDimensions, SignageSupport, PlanQuartierData, PlanQuartierOccurrence, PlanQuartierConstat } from './types';
import { db } from './db';
import { generateInitialLieuxDataAsync } from './data/builder';
import { getInitialSignaletiqueData } from './data/signaletique_config';
import { ADHESIVES, getEcaAdhesiveOccurrences, getEquipmentAdhesives, getDatAdhesivesForLine } from './data/adhesives';
import { AUDIT_CATEGORIES } from './data/config';
import { v4 as uuidv4 } from 'uuid';
import { confirmInventory, reopenInventory } from './utils/pdqInventory';
import { parseImportPayload, applyImportPayload } from './utils/signageSerializer';
import { validateImportedLieux } from './utils/importValidation';
import { migrateLegacyLocalStorageBackups, readBackupJson } from './utils/backups';
import { recordLocalChanges, setLocalAgentName, buildLocalExchangeFile, previewExchangeFiles, consolidateExchangeFiles, ConsolidationOutcome } from './utils/exchange/observationLog';
import type { AuditExchangeFile } from './utils/exchange/format';
import type { ConsolidationPlan } from './utils/exchange/consolidate';
import { getEcaProgress } from './utils/progressCalculators';
import { applyEcaEdit, applyEcaSourceAlignment, carryOverEcaFieldTraces, carryOverEcaFieldTracesForLieux, EcaCarryOverResult, EcaEditResult, planEcaSourceAlignment } from './utils/ecaFieldCorrection';
import { NAV_KEYS, resolveRestoredNavigation, saveNavigationSelection } from './utils/navigationPersistence';
import { logEvent } from './utils/eventLog';
import { createFieldPhotoRecord, FieldPhotoContext, pmrAccessLabel, releaseFieldPhotos, renderAnnotatedPhoto, requestPersistentStorage, saveFieldPhoto } from './utils/fieldPhotos';
import { jsonClone } from './utils/jsonClone';
import { backupBeforeReset, saveHistoryEntry } from './utils/storeBackups';
import {
    addPrCaisseAuto,
    createInitialAdhesiveStatus,
    getPrCaisseRemovalBlocker,
    logArenesCognitiveMigration,
    logArenesT1PlanQuartierMigration,
    logEcaFieldTraceCarryOver,
    logEcaSourceAlignment,
    migrateArenesCognitivePictograms,
    migrateArenesT1PlanQuartier,
    migrateCognitivePictogramAccessNames,
    migrateDatAdhesiveScope,
    migratePmrFloorExtraAccessPoints,
    migratePrCaisseAutoPlansDeQuartier,
    migrateRemovedPmrFloorAccessPoints,
    migrateStationRenames,
    migrateT1PlanQuartierDimensions,
    migrateTramSingleDirectionDats,
    reconcilePlanQuartier,
    migrateLineBExtensionFuture,
    relinkPhotosToModule,
    logPlanQuartierSeedReport,
    removePrCaisseAuto,
    seedPlanQuartierInitialInventory,
    migrateDuplicateModuleIds,
    withPdqVitrophanieReference,
} from './utils/lieuxMigrations';


/** Emplacement Équipements Station visé explicitement par une action signalétique. */
export interface SignaletiqueTarget { moduleId: string; stationId: string }
/** Libellés affichés par le formulaire, repris dans le bandeau de la photo. */
export interface SignaletiquePhotoLabels { stationName: string; accessLabel: string; itemLabel: string }

/** Identifiant d'un équipement de station dans la table photos (unique dans
 *  le module ; préfixe `stationId:` pour viser toute la station). */
export const signaletiquePhotoItemId = (stationId: string, equipmentType: string, direction: string, index: number) =>
    `${stationId}:${equipmentType}:${direction}:${index}`;

export interface AppState {
    // Data
    lieux: Lieu[];
    /** Référentiel signalétique (Dexie, table signageReferences) — chargé une
     *  fois à init(), source distribuée par le code/build (data/signage_seed.ts).
     *  Source effective consommée par les formulaires terrain
     *  (utils/effectiveAdhesives.ts), qui préserve l'ordre et l'appartenance
     *  historiques tout en résolvant le contenu depuis cette liste (R1 :
     *  aucune régression sur les ids existants). */
    signageReferences: SignageReference[];
    isLoading: boolean;
    isAuthenticated: boolean;
    /** Message affichable si init() a échoué à charger les données — sans lui,
     *  un échec (ex. IndexedDB inaccessible) passait inaperçu : l'app quittait
     *  simplement l'écran de chargement, isAuthenticated restait éventuellement
     *  true, et l'utilisateur atterrissait sur un tableau de bord vide, comme
     *  si le réseau n'avait aucun lieu — indiscernable d'une vraie base vide. */
    initError: string | null;

    // UI State
    theme: 'light' | 'dark';
    isStatsViewActive: boolean;

    // Navigation
    activeFilter: AuditCategory | 'ALL';
    activeAuditFilters: AuditModuleType[];
    selectedLieuId: string | null;
    selectedModuleId: string | null;
    selectedStationId: string | null;
    selectedDirectionId: string | null;
    selectedDatId: string | null;
    selectedPrZoneId: string | null;
    selectedEquipmentId: string | null;
    selectedEcaId: string | null;
    /** DAT/ECA qu'on vient de quitter (retour depuis le formulaire d'audit),
     *  pour que DATList/EcaSelector puissent s'y repositionner (scroll +
     *  surbrillance) au remontage. Mémoire de session pure : jamais écrite
     *  dans localStorage (absente de NAV_KEYS/navigationPersistence.ts),
     *  consommée et effacée par la liste dès qu'elle l'a utilisée — jamais
     *  une préférence utilisateur durable. */
    lastCompletedDatId: string | null;
    lastCompletedEcaId: string | null;
    isSignaletiqueActive: boolean;
    /** Recherche du tableau de bord (LieuSelector) — la liste entière est
     *  démontée/remontée en quittant puis en revenant d'un lieu (App.tsx clé
     *  son arbre sur selectedLieuId), donc un simple useState local y serait
     *  perdu. Mémoire de session pure, jamais écrite dans localStorage. */
    dashboardSearchQuery: string;

    // Actions
    init: () => Promise<void>;
    login: () => void;
    logout: () => void;

    // UI Actions
    setTheme: (theme: 'light' | 'dark') => void;
    setIsStatsViewActive: (isActive: boolean) => void;

    // Navigation Actions
    setActiveFilter: (filter: AuditCategory | 'ALL') => void;
    setActiveAuditFilters: (filters: AuditModuleType[]) => void;
    setDashboardSearchQuery: (query: string) => void;
    selectLieu: (lieuId: string | null) => void;
    selectModule: (moduleId: string | null) => void;
    navigate: (level: 'home' | 'lieu' | 'module' | 'station' | 'direction') => void;
    
    // DAT Flow Actions
    selectStation: (stationId: string | null) => void;
    selectDirection: (directionId: string | null) => void;
    selectDat: (datId: string | null) => void;
    /** Consomme lastCompletedDatId (DATList l'appelle après avoir tenté le
     *  scroll/la surbrillance, qu'elle ait trouvé l'élément ou non). */
    clearLastCompletedDat: () => void;
    handleDatStatusChange: (adhesiveId: string, status: AdhesiveStatus) => Promise<void>;
    handleDatCommentChange: (comment: string) => Promise<void>;
    handleResetDat: () => Promise<void>;
    handleAddDat: () => Promise<void>;
    handleRemoveDat: (datId: string) => Promise<void>;
    handleUpdateDatName: (datId: string, newName: string) => Promise<void>;

    // P+R Flow Actions
    selectPrZone: (zoneId: string | null) => void;
    selectEquipment: (equipmentId: string | null) => void;
    /** Ajoute une caisse automatique à la zone P+R sélectionnée. */
    handleAddPrCaisseAuto: () => Promise<void>;
    /** Retire une caisse jamais auditée de la zone P+R sélectionnée. */
    handleRemovePrCaisseAuto: (equipmentId: string) => Promise<void>;
    handlePrAdhesiveStatusChange: (adhesiveId: string, status: AdhesiveStatus) => Promise<void>;
    handlePrAdhesiveCommentChange: (comment: string) => Promise<void>;
    handleResetPrAdhesive: () => Promise<void>;
    
    // ECA Flow Actions
    selectEca: (ecaId: string | null) => void;
    /** Consomme lastCompletedEcaId (EcaSelector l'appelle après avoir tenté
     *  le scroll/la surbrillance, qu'elle ait trouvé l'élément ou non). */
    clearLastCompletedEca: () => void;
    handleEcaAdhesiveStatusChange: (adhesiveId: string, status: AdhesiveStatus) => Promise<void>;
    handleEcaAdhesiveCommentChange: (comment: string) => Promise<void>;
    handleResetEcaAdhesive: () => Promise<void>;
    handleSetEcaNotApplicable: (isNA: boolean) => Promise<void>;
    handleAddEca: (ecaData: Omit<ECA, 'id' | 'adhesives' | 'comment' | 'isNotApplicable'>) => Promise<void>;
    handleUpdateEca: (ecaData: Partial<Omit<ECA, 'adhesives' | 'comment'>> & { id: string }) => Promise<void>;
    handleRemoveEca: (ecaId: string) => Promise<void>;

    // PMR Floor Adhesive Actions
    handlePmrFloorAdhesiveStatusChange: (adhesiveId: string, status: FloorAdhesiveStatus) => Promise<void>;
    handlePmrFloorAdhesiveCommentChange: (comment: string) => Promise<void>;
    handleResetPmrFloorAdhesive: () => Promise<void>;
    handlePmrFloorAdhesivePhotoChange: (adhesiveId: string, photo_base64: string | null) => Promise<void>;
    /** Prise de vue : original conservé (table photos), copie annotée affichée. */
    handlePmrFloorAdhesivePhotoCapture: (adhesiveId: string, file: File) => Promise<void>;
    handlePmrFloorAdhesivePhotoNoteChange: (adhesiveId: string, note: string) => Promise<void>;
    handlePmrFloorAdhesivePhotoRotationChange: (adhesiveId: string, rotation: number) => Promise<void>;

    // Plans de quartier (+ PEM 3D) Actions — recensement patrimonial dans
    // le temps, comme les anciens audits configurables (cf. types.ts) mais
    // ici un type fixe et permanent.
    handleAddPlanQuartierOccurrence: (input: { modelId?: string; adHocLabel?: string; adHocSupport?: SignageSupport; location?: string }) => Promise<PlanQuartierOccurrence>;
    handleRemovePlanQuartierOccurrence: (occurrenceId: string) => Promise<void>;
    handlePlanQuartierOccurrenceStatusChange: (occurrenceId: string, status: AdhesiveStatus) => Promise<void>;
    handlePlanQuartierOccurrenceCommentChange: (occurrenceId: string, comment: string) => Promise<void>;
    handlePlanQuartierOccurrenceLocationChange: (occurrenceId: string, location: string) => Promise<void>;
    handlePlanQuartierMeasuredDimensionsChange: (occurrenceId: string, dimensions: SignageDimensions | undefined) => Promise<void>;
    handlePlanQuartierNewConstat: (occurrenceId: string) => Promise<void>;
    handlePlanQuartierConfirmInventory: (note?: string) => Promise<void>;
    handlePlanQuartierReopenInventory: () => Promise<void>;
    handlePlanQuartierCommentChange: (comment: string) => Promise<void>;
    handleResetPlanQuartier: () => Promise<void>;

    // Cognitive Pictogram Actions
    handleCognitivePictogramStatusChange: (pictogramId: string, status: FloorAdhesiveStatus) => Promise<void>;
    handleCognitivePictogramCommentChange: (comment: string) => Promise<void>;
    handleResetCognitivePictogram: () => Promise<void>;
    handleAddCognitivePictogramAccessPoint: () => Promise<void>;
    handleRemoveCognitivePictogramAccessPoint: (pictogramId: string) => Promise<void>;
    handleUpdateCognitivePictogramAccessPointName: (pictogramId: string, newName: string) => Promise<void>;
    
    // Signaletique Actions — `target` désigne explicitement le module/la
    // station Équipements Station (audit T1 ouvert depuis le module Plans de
    // quartier) ; absent, c'est la sélection courante, comme avant.
    handleSignaletiqueStatusChange: (equipmentType: keyof SignaletiqueData, direction: 'meett' | 'pdj' | 'direction1' | 'direction2', index: number, status: EquipmentStatusType | 'NotChecked', target?: SignaletiqueTarget) => Promise<void>;
    handleSignaletiqueCommentChange: (equipmentType: keyof SignaletiqueData, direction: 'meett' | 'pdj' | 'direction1' | 'direction2', index: number, comment: string, target?: SignaletiqueTarget) => Promise<void>;
    handleSignaletiqueFieldChange: (equipmentType: keyof SignaletiqueData, direction: 'meett' | 'pdj' | 'direction1' | 'direction2', index: number, field: string, value: any, target?: SignaletiqueTarget) => Promise<void>;
    handleSignaletiquePhotoChange: (equipmentType: keyof SignaletiqueData, direction: 'meett' | 'pdj' | 'direction1' | 'direction2', index: number, photo_base64: string | null, target?: SignaletiqueTarget) => Promise<void>;
    /** Prise de vue d'un équipement de station (Équipements Station, plans
     *  de quartier T1) : même circuit que les adhésifs PMR au sol. */
    handleSignaletiquePhotoCapture: (equipmentType: keyof SignaletiqueData, direction: 'meett' | 'pdj' | 'direction1' | 'direction2', index: number, file: File, labels: SignaletiquePhotoLabels, target?: SignaletiqueTarget) => Promise<void>;
    handleSignaletiquePhotoNoteChange: (equipmentType: keyof SignaletiqueData, direction: 'meett' | 'pdj' | 'direction1' | 'direction2', index: number, note: string, target?: SignaletiqueTarget) => Promise<void>;
    handleSignaletiquePhotoRotationChange: (equipmentType: keyof SignaletiqueData, direction: 'meett' | 'pdj' | 'direction1' | 'direction2', index: number, rotation: number, target?: SignaletiqueTarget) => Promise<void>;
    handleResetSignaletique: () => Promise<void>;
    handleSignaletiqueStationCommentChange: (comment: string, target?: SignaletiqueTarget) => Promise<void>;
    setIsSignaletiqueActive: (isActive: boolean) => void;
    
    // Reset actions
    handleResetCategory: (category: AuditCategory) => Promise<void>;
    handleResetByModuleType: (moduleType: AuditModuleType) => Promise<void>;
    handleResetAll: () => Promise<void>;

    // Import action
    handleImportJsonData: (jsonString: string, options?: { sourceBackupId?: string }) => Promise<void>;
    /** Restaure une sauvegarde automatique précise (utils/backups.ts) —
     *  jamais « la dernière » : sa source ne change pas d'une restauration à l'autre. */
    handleRestoreBackup: (backupId: string) => Promise<void>;
    /** Sauvegarde locale VÉRIFIÉE (écrite puis relue) avant d'appliquer une
     *  mise à jour de l'application. Renvoie la clé, ou '' en cas d'échec
     *  (jamais considérée réussie sans relecture). */
    backupBeforeUpdate: () => Promise<string>;
    hardResetApplication: () => Promise<void>;

    // Échange multi-agents (utils/exchange/) — n'écrase jamais rien.
    handleBuildExchangeExport: (agentName: string) => Promise<AuditExchangeFile>;
    handlePreviewExchange: (files: { name: string; content: string }[]) => Promise<ConsolidationPlan>;
    handleConsolidateExchange: (files: { name: string; content: string }[]) => Promise<ConsolidationOutcome>;
}

export const DATA_VERSION = 'v13.2';

/** Migrations et opérations structurelles : interface publique inchangée. */
export {
    migrateStationRenames,
    migrateLineBExtensionFuture,
    migrateDatAdhesiveScope,
    migratePmrFloorExtraAccessPoints,
    migrateTramSingleDirectionDats,
    PDQ_AGENCE_VITROPHANIE_MODEL_ID,
    migrateAgencePlanQuartierVitrophanie,
    withPdqVitrophanieReference,
    migratePrCaisseAutoPlansDeQuartier,
    migrateT1PlanQuartierDimensions,
    migrateArenesT1PlanQuartier,
    migrateRemovedPmrFloorAccessPoints,
    migrateArenesCognitivePictograms,
    migrateCognitivePictogramAccessNames,
    addPrCaisseAuto,
    getPrCaisseRemovalBlocker,
    removePrCaisseAuto,
} from './utils/lieuxMigrations';

const useAuditStore = create<AppState>((set, get) => {
    /**
     * Écrit une modification sur UNE station : clone, applique updateFn,
     * l'affiche immédiatement puis la persiste via la file d'écriture
     * (cf. _enqueue) — en cas d'échec, l'écran revient au contenu enregistré :
     * Dexie et Zustand ne divergent jamais durablement. Deux façons de désigner la
     * station, avec un comportement d'absence volontairement différent :
     *  - `mode: 'selected'` (terrain) : si aucune station n'est sélectionnée,
     *    ou si elle est introuvable, ne fait RIEN (silencieux) — état
     *    courant normal du terrain avant sélection, jamais une erreur.
     *  - `mode: 'byId'` : la station DOIT exister (id choisi explicitement) —
     *    une absence lève une erreur explicite plutôt que d'échouer en silence.
     */
    /** Journal d'observations (échange multi-agents, utils/exchange/) —
     *  best-effort : un échec de journalisation n'invalide jamais une
     *  écriture terrain déjà persistée. */
    const _recordChanges = async (before: Lieu[], after: Lieu[]) => {
        try {
            await recordLocalChanges(before, after);
        } catch (error) {
            console.warn("Journal d'observations non mis à jour :", error);
        }
    };

    // -----------------------------------------------------------------
    // File d'écriture (B1) — une seule écriture Dexie à la fois.
    // -----------------------------------------------------------------
    // Auparavant, chaque modification partait d'un instantané de TOUT le
    // tableau lieux pris au début de l'appel, puis le réécrivait après
    // l'écriture en base : deux saisies rapprochées (deux statuts, statut +
    // commentaire, photo + statut, ou un changement de station pendant une
    // écriture) se neutralisaient — la seconde réécrivait l'état d'avant la
    // première, en mémoire puis en base à l'écriture suivante.
    // Désormais :
    //   1. la modification s'applique IMMÉDIATEMENT à l'état le plus récent,
    //      pour la seule station visée (aucun autre lieu réécrit) — l'écran
    //      ne revient jamais à une valeur dépassée pendant la frappe ;
    //   2. l'écriture en base passe par une file unique et écrit l'état le
    //      plus récent de la station au moment où elle s'exécute ;
    //   3. en cas d'échec, la station revient à son contenu réellement
    //      enregistré (écran = base), l'agent est prévenu et la promesse
    //      rejette — jamais une modification affichée que la base n'a pas.
    // Les opérations sur tout le réseau (import, restauration, resets,
    // consolidation) s'exécutent en exclusivité dans cette même file.
    let writeChain: Promise<unknown> = Promise.resolve();
    let exclusiveDepth = 0;
    const lastPersisted = new Map<string, Lieu>();
    // Révision par station : une écriture échouée annule aussi les
    // modifications de la même station saisies avant son échec (l'écran est
    // revenu au contenu enregistré) — elles ne sont ni écrites ni journalisées.
    const revisions = new Map<string, number>();
    const discardedUpTo = new Map<string, number>();

    const _enqueue = <T>(task: () => Promise<T>): Promise<T> => {
        // Appel imbriqué depuis une opération exclusive déjà en cours : la
        // file attend justement cette opération — exécution directe.
        if (exclusiveDepth > 0) return task();
        const run = writeChain.then(task, task);
        writeChain = run.catch(() => undefined);
        return run;
    };

    const _exclusive = <T>(task: () => Promise<T>): Promise<T> => _enqueue(async () => {
        exclusiveDepth++;
        try { return await task(); } finally { exclusiveDepth--; }
    });

    /** Remplace UNE station dans l'état le plus récent (jamais un instantané). */
    const _replaceLieuInState = (lieu: Lieu) =>
        set(state => ({ lieux: state.lieux.map(l => l.id === lieu.id ? lieu : l) }));

    const _updateLieuById = async (
        target: { mode: 'selected' } | { mode: 'byId'; id: string },
        updateFn: (lieu: Lieu) => void,
    ): Promise<Lieu | undefined> => {
        const { selectedLieuId, lieux } = get();
        const id = target.mode === 'selected' ? selectedLieuId : target.id;
        if (!id) {
            if (target.mode === 'byId') throw new Error('Station introuvable : identifiant manquant.');
            return undefined;
        }

        const lieuToUpdate = lieux.find(l => l.id === id);
        if (!lieuToUpdate) {
            if (target.mode === 'byId') throw new Error(`Station introuvable : ${id}`);
            return undefined;
        }

        // Deep clone to avoid direct state mutation
        const clonedLieu: Lieu = jsonClone(lieuToUpdate);
        updateFn(clonedLieu);
        const revision = (revisions.get(id) ?? 0) + 1;
        revisions.set(id, revision);
        _replaceLieuInState(clonedLieu);

        return _enqueue(async () => {
            if ((discardedUpTo.get(id) ?? 0) >= revision) {
                throw new Error("Modification non enregistrée : l'enregistrement précédent de cette station a échoué.");
            }
            // État le plus récent de la station : inclut les modifications
            // saisies depuis (elles sont donc toutes écrites, dans l'ordre).
            const latest = get().lieux.find(l => l.id === id);
            if (!latest) return clonedLieu; // station retirée entre-temps (import, reset)
            if (lastPersisted.get(id) !== latest) {
                try {
                    await db.lieux.put(latest);
                    lastPersisted.set(id, latest);
                } catch (error) {
                    // Écriture IndexedDB échouée (ex. quota de stockage dépassé) :
                    // l'écran revient au contenu réellement enregistré — un agent
                    // terrain ne doit jamais croire sauvegardée une observation
                    // qui serait perdue au rechargement suivant.
                    console.error("Échec de l'enregistrement en base :", error);
                    let persisted: Lieu | undefined;
                    try { persisted = await db.lieux.get(id); } catch { /* lecture impossible */ }
                    discardedUpTo.set(id, revisions.get(id) ?? revision);
                    _replaceLieuInState(persisted ?? lieuToUpdate);
                    if (persisted) lastPersisted.set(id, persisted);
                    toast.error("Échec de l'enregistrement — vérifiez l'espace de stockage disponible. Votre dernière modification n'a pas été sauvegardée, réessayez.", { duration: 8000 });
                    // Best-effort : journalise l'échec pour le diagnostic ultérieur.
                    await logEvent({
                        type: 'PERSISTENCE_ERROR', entityType: 'lieu', entityId: id, entityLabel: lieuToUpdate.name,
                        summary: `Échec d'enregistrement — ${lieuToUpdate.name}`,
                        metadata: { message: error instanceof Error ? error.message : String(error) },
                    });
                    // Relancée : les resets construits sur _updateLieu (via
                    // showPromiseToast) ne doivent jamais afficher un faux succès.
                    throw error;
                }
            }
            await _recordChanges([lieuToUpdate], [clonedLieu]);
            return clonedLieu;
        });
    };

    /** Terrain : opère toujours sur la station actuellement sélectionnée. */
    const _updateLieu = (updateFn: (lieu: Lieu) => void) => _updateLieuById({ mode: 'selected' }, updateFn);

    /** Module/station Équipements Station visés : cible explicite, sinon la sélection courante. */
    const signaletiqueIds = (target?: SignaletiqueTarget) =>
        target ? { selectedModuleId: target.moduleId, selectedStationId: target.stationId } : get();

    /** Équipement de station (totem/bandeau : un par extrémité ; autres
     *  catégories : liste par sens). */
    const signaletiqueEquipmentOf = (
        lieu: Lieu, moduleId: string | null, stationId: string | null,
        equipmentType: keyof SignaletiqueData, direction: string, index: number,
    ): EquipmentStatus | undefined => {
        const module = lieu.modules.find(m => m.id === moduleId) as AuditModule & { data: ModeData } | undefined;
        const sig = module?.data.stations?.find(s => s.id === stationId)?.signaletique;
        if (!sig) return undefined;
        const isSingle = equipmentType === 'totem' || equipmentType === 'bandeauStation';
        return isSingle ? (sig[equipmentType] as any)[direction] : (sig[equipmentType] as any)[direction]?.[index];
    };

    // -----------------------------------------------------------------
    // Photos terrain — même circuit pour tous les audits avec photos
    // (utils/fieldPhotos.ts). L'élément photographié est retrouvé dans la
    // station par `locate` ; la cible (lieu) est figée au moment de la prise
    // de vue, l'agent pouvant changer d'écran pendant le traitement.
    // -----------------------------------------------------------------
    type PhotoHolder = { photo_base64?: string | null; photo_note?: string; photo_rotation?: number; photo_id?: string; photo_taken_at?: string };

    const clearPhoto = (holder: PhotoHolder) => {
        delete holder.photo_base64;
        delete holder.photo_note;
        delete holder.photo_rotation;
        delete holder.photo_id;
        delete holder.photo_taken_at;
    };

    /** Prise de vue : original conservé (table photos), copie annotée affichée. */
    const _captureFieldPhoto = async (file: File, context: FieldPhotoContext, locate: (lieu: Lieu) => PhotoHolder | undefined) => {
        void requestPersistentStorage();
        const photo = await createFieldPhotoRecord(file, context);
        const annotated = await renderAnnotatedPhoto(photo);
        await saveFieldPhoto(db, photo);
        await _updateLieuById({ mode: 'byId', id: context.lieuId }, lieu => {
            const holder = locate(lieu);
            if (!holder) return;
            holder.photo_base64 = annotated;
            holder.photo_id = photo.id;
            holder.photo_taken_at = photo.takenAt;
            // Rotation désormais portée par les pixels de la copie annotée.
            delete holder.photo_rotation;
        });
    };

    /** Rotation d'une photo dont l'original est présent sur cet appareil :
     *  copie annotée régénérée avec la rotation dans les pixels (bandeau
     *  lisible). `rotation` arrive comme photo_rotation + 90. Renvoie false
     *  sans rien écrire si l'original est absent (photo historique ou
     *  sauvegarde importée) : l'appelant garde la rotation d'affichage. */
    const _rotateFieldPhoto = async (lieuId: string | null, rotation: number, locate: (lieu: Lieu) => PhotoHolder | undefined): Promise<boolean> => {
        const lieu = get().lieux.find(l => l.id === lieuId);
        const current = lieu ? locate(lieu) : undefined;
        const photo = current?.photo_id ? await db.photos.get(current.photo_id) : undefined;
        if (!lieu || !current || !photo) return false;
        const delta = rotation - (current.photo_rotation || 0);
        const nextRotation = (((photo.rotation + delta) % 360) + 360) % 360;
        const annotated = await renderAnnotatedPhoto({ ...photo, rotation: nextRotation });
        await db.photos.update(photo.id, { rotation: nextRotation });
        await _updateLieuById({ mode: 'byId', id: lieu.id }, target => {
            const holder = locate(target);
            if (holder?.photo_id !== photo.id) return;
            holder.photo_base64 = annotated;
            delete holder.photo_rotation;
        });
        return true;
    };

    const pmrAdhesiveOf = (lieu: Lieu, moduleId: string | null, adhesiveId: string) =>
        (lieu.modules.find(m => m.id === moduleId)?.data as PMRFloorAdhesiveData | undefined)?.adhesives?.find(a => a.id === adhesiveId);


    const applyTheme = (theme: 'light' | 'dark') => {
        localStorage.setItem('tisseo-audit-theme', theme);
        if (theme === 'dark') {
            document.documentElement.classList.add('dark');
        } else {
            document.documentElement.classList.remove('dark');
        }
    };

    return {
    // =================================================================
    // Initial State
    // =================================================================
    lieux: [],
    signageReferences: [],
    isLoading: true,
    isAuthenticated: false,
    initError: null,
    theme: 'light',
    isStatsViewActive: false,
    activeFilter: (() => {
        try {
            const saved = localStorage.getItem('tisseo-audit-active-filter') as AuditCategory | 'ALL' | null;
            if (saved === 'ALL') return 'ALL';
            if (saved && AUDIT_CATEGORIES.some(c => c.key === saved)) return saved;
        } catch { /* ignore */ }
        return 'ALL';
    })(),
    activeAuditFilters: [],
    selectedLieuId: null,
    selectedModuleId: null,
    selectedStationId: null,
    selectedDirectionId: null,
    selectedDatId: null,
    selectedPrZoneId: null,
    selectedEquipmentId: null,
    selectedEcaId: null,
    lastCompletedDatId: null,
    lastCompletedEcaId: null,
    isSignaletiqueActive: false,
    dashboardSearchQuery: '',

    // =================================================================
    // Initialization & Auth
    // =================================================================
    init: async () => {
        try {
            // Protection IndexedDB : demande au navigateur de marquer le stockage
            // comme persistant (réduit le risque d'éviction silencieuse de la base
            // sous pression de stockage). Non bloquant, sans UI : un refus est
            // simplement journalisé — l'app fonctionne à l'identique.
            try {
                if (navigator.storage?.persist) {
                    navigator.storage.persist().then(granted => {
                        if (!granted) console.warn('Stockage persistant refusé par le navigateur — pensez à exporter régulièrement (JSON).');
                    }).catch(() => { /* ignore */ });
                }
            } catch { /* environnement sans navigator.storage */ }

            const storedAuth = localStorage.getItem('tisseo-audit-auth');
            const isAuthenticated = storedAuth === 'true';

            const storedTheme = localStorage.getItem('tisseo-audit-theme') as 'light' | 'dark' | null;
            const initialTheme = storedTheme || 'light';
            applyTheme(initialTheme);
            
            set({ isAuthenticated, theme: initialTheme });

            // Anciennes sauvegardes localStorage → base de sauvegardes dédiée
            // (utils/backups.ts) : copie relue avant toute libération, jamais
            // concernée par la rotation. Un échec laisse tout en place.
            const legacyBackups = await migrateLegacyLocalStorageBackups().catch(error => {
                console.warn('Reprise des anciennes sauvegardes reportée :', error);
                return { migrated: 0, kept: 0 };
            });
            if (legacyBackups.migrated > 0) {
                await logEvent({
                    type: 'DATA_MIGRATION', entityType: 'backup',
                    summary: `${legacyBackups.migrated} sauvegarde(s) automatique(s) reprise(s) dans le stockage dédié`,
                    metadata: { reprises: legacyBackups.migrated, conservees: legacyBackups.kept },
                });
            }

            const count = await db.lieux.count();
            let data: Lieu[] = [];
            if (count > 0) {
                data = await db.lieux.toArray();

                // DATA MIGRATION v8: Ajouter les lieux LAE (Aéroport Express) si absents.
                // ACTIVE_LINES.AEROPORT était false avant v8 → aucun module AEROPORT en base.
                // On génère les données fraîches et on n'extrait que les lieux AEROPORT.
                let dataChanged = false;
                const hasAeroportModules = data.some(l => l.modules.some(m => m.line === 'AEROPORT'));
                if (!hasAeroportModules) {
                    const freshData = await generateInitialLieuxDataAsync();
                    const aeroportLieux = freshData
                        .filter(l => l.modules.some(m => m.line === 'AEROPORT'))
                        .map(l => ({ ...l, modules: l.modules.filter(m => m.line === 'AEROPORT') }));
                    data.push(...aeroportLieux);
                    dataChanged = true;
                }

                // DATA MIGRATION v9: Supprimer les modules TRAM BLA orphelins (sta-t1-27 / sta-sig-t1-27).
                // Ces modules ont été créés lorsque BLA était dupliqué dans TRAM_STATIONS.
                // Désormais BLA est modélisé UNE SEULE FOIS dans REGISTRY_INTERCHANGE_HUBS,
                // traité via AEROPORT_EXPRESS_STATIONS. Les modules TRAM BLA sont devenus orphelins
                // et doivent être retirés pour éviter les doublons dans la carte "Blagnac".
                const ORPHAN_MODULE_IDS = new Set(['module-dat-sta-t1-27', 'module-sig-sta-t1-27']);
                data = data.map(lieu => {
                    const before = lieu.modules.length;
                    const filtered = lieu.modules.filter(m => !ORPHAN_MODULE_IDS.has(m.id));
                    if (filtered.length !== before) {
                        dataChanged = true;
                        return { ...lieu, modules: filtered };
                    }
                    return lieu;
                }).filter(lieu => lieu.modules.length > 0);

                // DATA MIGRATION v10: Corriger le flag isFuture sur les modules DAT AEROPORT.
                // Avec l'ancien code, createDatModule héritait station.isFuture = true pour BLA,
                // ce qui désactivait le bouton dans ModuleSelector (disabled={module.isFuture}).
                // Désormais les modules DAT AEROPORT sont toujours actifs (isFuture: false)
                // même si la station hub est marquée future dans le registre.
                data = data.map(lieu => {
                    let changed = false;
                    const fixedModules = lieu.modules.map(m => {
                        if (m.type === AuditModuleType.DAT && m.line === 'AEROPORT' && m.isFuture) {
                            changed = true;
                            return { ...m, isFuture: false };
                        }
                        return m;
                    });
                    if (changed) {
                        dataChanged = true;
                        return { ...lieu, modules: fixedModules };
                    }
                    return lieu;
                });

                // DATA MIGRATION: Ensure TRAM stations have signaletique data initialized (incl. hap field)

                const migrateStation = (station: any, line: 'TRAM' | 'AEROPORT') => {
                    if (station.isFuture) return;
                    if (!station.signaletique) {
                        station.signaletique = getInitialSignaletiqueData(station.name || '', line);
                        dataChanged = true;
                        return;
                    }
                    const sig = station.signaletique;

                    // Ensure hap exists
                    if (!sig.hap) {
                        sig.hap = getInitialSignaletiqueData(station.name || '', line).hap;
                        dataChanged = true;
                    }

                    // Migrate totem: old { meett: [], pdj: [] } → new { direction1: {}, direction2: {} }
                    if (sig.totem && !sig.totem.direction1) {
                        const d1 = sig.totem.meett?.[0] ?? { status: 'NotChecked', comment: '', dimensions: '61,6 x 91,6 cm' };
                        const d2 = sig.totem.pdj?.[0] ?? { status: 'NotChecked', comment: '', dimensions: '61,6 x 91,6 cm' };
                        sig.totem = { direction1: d1, direction2: d2 };
                        dataChanged = true;
                    }

                    // Initialize bandeauStation if missing
                    if (!sig.bandeauStation) {
                        sig.bandeauStation = getInitialSignaletiqueData(station.name || '', line).bandeauStation;
                        dataChanged = true;
                    }

                    // Remove terminusCase/relayInfo from planQuartier items
                    if (sig.planQuartier) {
                        (['meett', 'pdj'] as const).forEach(dir => {
                            (sig.planQuartier[dir] as any[] ?? []).forEach((item: any) => {
                                if (item.terminusCase !== undefined) { delete item.terminusCase; dataChanged = true; }
                                if (item.relayInfo !== undefined) { delete item.relayInfo; dataChanged = true; }
                            });
                        });
                    }

                    // Migrate BIV items to add missing adhesive fields
                    if (sig.biv) {
                        (['meett', 'pdj'] as const).forEach(dir => {
                            (sig.biv[dir] as any[]).forEach((bivItem: any) => {
                                let changed = false;
                                if (bivItem.ligneCaisson === undefined) { bivItem.ligneCaisson = 'NotChecked'; changed = true; }
                                if (bivItem.destinationCaisson === undefined) { bivItem.destinationCaisson = 'NotChecked'; changed = true; }
                                if (bivItem.attenteMinCaisson === undefined) { bivItem.attenteMinCaisson = 'NotChecked'; changed = true; }
                                if (bivItem.dureeApproxCaisson === undefined) { bivItem.dureeApproxCaisson = 'NotChecked'; changed = true; }
                                if (bivItem.quaiCaisson === undefined) { bivItem.quaiCaisson = 'NotChecked'; changed = true; }
                                if (changed) dataChanged = true;
                            });
                        });
                    }
                };
                data.forEach(lieu => {
                    lieu.modules.forEach(module => {
                        const isTramDat = module.type === AuditModuleType.DAT && module.line === 'TRAM';
                        const isSignaletique = module.type === AuditModuleType.SIGNALETIQUE;
                        if (isTramDat || isSignaletique) {
                            const line = module.line as 'TRAM' | 'AEROPORT';
                            (module.data as ModeData).stations.forEach(station => migrateStation(station, line));
                        }
                    });
                });

                // Plans de quartier T1 : ancienne cote 83 x 100 → 80 x 100 (après
                // l'initialisation Équipements Station ci-dessus).
                if (migrateT1PlanQuartierDimensions(data)) dataChanged = true;
                const arenesT1 = migrateArenesT1PlanQuartier(data);
                if (arenesT1.changed) dataChanged = true;
                const arenesCognitive = migrateArenesCognitivePictograms(data);
                if (arenesCognitive.changed) dataChanged = true;
                if (migrateCognitivePictogramAccessNames(data)) dataChanged = true;

                // Stations renommées (ex. Parc Technologique du Canal → Parc du Canal) —
                // avant la réconciliation PDQ, qui rapproche les lieux par nom.
                if (migrateStationRenames(data)) dataChanged = true;
                if (migrateTramSingleDirectionDats(data)) dataChanged = true;
                if (migratePmrFloorExtraAccessPoints(data)) dataChanged = true;
                const removedPmr = migrateRemovedPmrFloorAccessPoints(data);
                if (removedPmr.changed) {
                    dataChanged = true;
                    await logEvent({
                        type: 'DATA_MIGRATION', entityType: 'pmrFloor', entityId: 'capitole-pmr-pri',
                        summary: 'Capitole : adhésif PMR au sol de l\'accès haut (PRI) retiré — entrée ascenseur seulement (relevé terrain)',
                    });
                }
                if (removedPmr.keptAudited.length > 0 && !(await db.events.toArray()).some(e => e.entityId === 'capitole-pmr-pri-audite')) {
                    await logEvent({
                        type: 'DATA_MIGRATION', entityType: 'pmrFloor', entityId: 'capitole-pmr-pri-audite',
                        summary: `Adhésif PMR au sol CONSERVÉ (données d'audit présentes) — à vérifier : ${removedPmr.keptAudited.join(', ')}`,
                    });
                }
                if (migrateDatAdhesiveScope(data)) dataChanged = true;

                // Plans de quartier (+ PEM 3D) : ajoute les modules manquants et
                // sème/enrichit l'inventaire initial connu, à chaque démarrage
                // (cf. reconcilePlanQuartier — jamais de perte des modules déjà
                // audités, jamais un constat terrain écrasé).
                const pdqReconciled = await reconcilePlanQuartier(data);
                data = pdqReconciled.lieux;
                if (pdqReconciled.changed) dataChanged = true;
                // Extension B (CLB) : stations futures tant que non ouvertes.
                if (migrateLineBExtensionFuture(data)) dataChanged = true;

                // ECA : valideurs corrigés dans la source d'après les relevés
                // terrain — alignés seulement si non audités, de type exactement
                // égal à l'ancienne valeur source et de correspondance certaine
                // (utils/ecaFieldCorrection.ts). Sauvegarde complète d'abord ;
                // sans elle, rien n'est aligné (nouvel essai au démarrage suivant).
                let ecaAlignment = planEcaSourceAlignment(data);
                let ecaAlignmentBackupFailed = false;
                if (ecaAlignment.some(e => e.outcome === 'aligned')) {
                    // Copie locale relue obligatoire : un téléchargement de
                    // secours ne vaut pas sauvegarde.
                    const backupKey = await backupBeforeReset('eca-source-alignment', { requireLocalCopy: true })
                        .catch(error => { console.error('Sauvegarde avant alignement ECA impossible :', error); return ''; });
                    if (backupKey) {
                        applyEcaSourceAlignment(ecaAlignment);
                        dataChanged = true;
                    } else {
                        console.error("Sauvegarde locale non écrite — alignement ECA reporté au prochain démarrage.");
                        ecaAlignmentBackupFailed = true;
                        ecaAlignment = ecaAlignment.filter(e => e.outcome !== 'aligned');
                    }
                }

                if (dataChanged) {
                    await db.lieux.bulkPut(data);
                    await logEvent({
                        type: 'DATA_MIGRATION',
                        summary: 'Données du réseau migrées vers le format courant au démarrage',
                    });
                }
                // Après l'écriture : photos suivant un module renommé, conflits d'inventaire.
                await relinkPhotosToModule(pdqReconciled.moduleRenames);
                await logPlanQuartierSeedReport(pdqReconciled.seedReport);
                await logArenesT1PlanQuartierMigration(arenesT1);
                await logArenesCognitiveMigration(arenesCognitive);
                await logEcaSourceAlignment(ecaAlignment, ecaAlignmentBackupFailed);

                set({ lieux: data });
            } else {
                const initialData = await generateInitialLieuxDataAsync();
                // Base neuve : le premier recensement connu est semé ici aussi,
                // et les plans des caisses automatiques y sont rapatriés de la
                // même façon — sinon un appareil fraîchement provisionné
                // démarrerait avec un patrimoine incomplet, là où un appareil
                // migré l'aurait complet.
                migrateDuplicateModuleIds(initialData); // identifiants uniques dès l'installation (aucune photo à relier)
                seedPlanQuartierInitialInventory(initialData);
                migratePrCaisseAutoPlansDeQuartier(initialData);
                await db.lieux.bulkPut(initialData);
                set({ lieux: initialData });
            }

            // Référentiel signalétique : chargé une fois ici, jamais rechargé par
            // polling. C'est la même table que useSignageReferences (Cockpit),
            // simplement aussi exposée aux formulaires terrain via le store.
            // Modèle vitrophanie (agences) : ajouté au catalogue local s'il
            // manque — ajout seul, aucune fiche existante modifiée.
            const stored = await db.signageReferences.toArray();
            const references = stored.length > 0 ? withPdqVitrophanieReference(stored) : stored;
            if (references.length > stored.length) await db.signageReferences.bulkAdd(references.slice(stored.length));
            set({ signageReferences: references });

            // Reprise de navigation : ne restaure QUE ce qui résout encore
            // réellement contre les données qui viennent d'être chargées
            // (cf. utils/navigationPersistence.ts — jamais un identifiant
            // orphelin après un import/reset survenu entre-temps).
            const restoredNav = resolveRestoredNavigation(get().lieux);
            if (Object.keys(restoredNav).length > 0) set(restoredNav);
        } catch (error) {
            // Auparavant, cette erreur était relancée sans jamais être
            // interceptée par l'appelant (App.tsx ne fait qu'un fire-and-forget
            // de store.init()) : un échec de chargement (permissions, migration
            // en erreur...) passait totalement inaperçu — l'utilisateur
            // atterrissait sur un tableau de bord vide, indiscernable d'un
            // réseau réellement sans lieu. `initError` rend cet échec visible.
            console.error("Échec de l'initialisation de l'application :", error);
            set({ initError: "Impossible de charger les données. Vérifiez les permissions de stockage, puis rafraîchissez la page." });
        } finally {
            set({ isLoading: false });
        }
    },

    login: () => {
        localStorage.setItem('tisseo-audit-auth', 'true');
        set({ isAuthenticated: true });
    },

    logout: () => {
        localStorage.removeItem('tisseo-audit-auth');
        set({
            isAuthenticated: false,
            activeFilter: 'ALL',
            activeAuditFilters: [],
            selectedLieuId: null,
            selectedModuleId: null,
            selectedStationId: null,
            selectedDirectionId: null,
            selectedDatId: null,
            selectedPrZoneId: null,
            selectedEquipmentId: null,
            selectedEcaId: null,
            isStatsViewActive: false,
            dashboardSearchQuery: '',
        });
    },

    setTheme: (theme) => {
        applyTheme(theme);
        set({ theme });
    },
    setIsStatsViewActive: (isActive) => set({ 
        isStatsViewActive: isActive,
        selectedLieuId: null,
        selectedModuleId: null,
        selectedStationId: null,
        selectedDirectionId: null,
        selectedDatId: null,
        selectedPrZoneId: null,
        selectedEquipmentId: null,
        selectedEcaId: null,
    }),
    setActiveFilter: (filter) => {
        try { localStorage.setItem('tisseo-audit-active-filter', filter); } catch { /* ignore */ }
        set({ activeFilter: filter, activeAuditFilters: [] });
    },
    setActiveAuditFilters: (filters) => set({ activeAuditFilters: filters }),

    setDashboardSearchQuery: (query) => set({ dashboardSearchQuery: query }),

    selectLieu: (lieuId) => {
        set({
            isStatsViewActive: false,
            isSignaletiqueActive: false,
            selectedLieuId: lieuId,
            selectedModuleId: null,
            selectedStationId: null,
            selectedDirectionId: null,
            selectedDatId: null,
            selectedPrZoneId: null,
            selectedEquipmentId: null,
            selectedEcaId: null,
        });
    },

    selectModule: (moduleId) => {
        const { lieux, selectedLieuId, selectedStationId, selectedDirectionId } = get();
        const lieu = lieux.find(l => l.id === selectedLieuId);
        // Pour les lieux tram/AEROPORT, la direction est choisie AVANT le module (via TramDirectionSelector).
        // Il faut donc préserver station et direction lors de la sélection du module.
        // BLA (Blagnac) n'a que des modules AEROPORT — sans ce OR, isTramLieu serait false
        // et station+direction seraient réinitialisés → boucle infinie sur TramDirectionSelector.
        const isTramLieu = lieu?.modules.some(m => m.line === 'TRAM' || m.line === 'AEROPORT');
        const module = lieu?.modules.find(m => m.id === moduleId);

        const baseState = {
            selectedModuleId: moduleId,
            selectedStationId: isTramLieu ? selectedStationId : null,
            selectedDirectionId: isTramLieu ? selectedDirectionId : null,
            selectedDatId: null,
            selectedPrZoneId: null,
            selectedEquipmentId: null,
            selectedEcaId: null,
            isSignaletiqueActive: false,
        };

        if (!isTramLieu && module?.type === AuditModuleType.DAT) {
            const modeData = module.data as ModeData;
            if (modeData.stations.length === 1 && !modeData.stations[0].isFuture) {
                baseState.selectedStationId = modeData.stations[0].id;
                // La direction sera sélectionnée automatiquement par DatGroupSelector
                // via useEffect quand la station n'a qu'une seule direction.
            }
        }

        if (module?.type === AuditModuleType.PR) {
            const prData = module.data as Pr;
            if (prData.zones.length === 1) {
                baseState.selectedPrZoneId = prData.zones[0].id;
            }
        }

        set(baseState);
    },

    selectStation: (stationId) => {
        const { selectedModuleId, lieux, selectedLieuId } = get();
        const lieu = lieux.find(l => l.id === selectedLieuId);
        const module = lieu?.modules.find(m => m.id === selectedModuleId);

        if (module?.type === AuditModuleType.DAT) {
             const modeData = module.data as ModeData;
             const station = modeData.stations.find(s => s.id === stationId);
             if (station?.directions.length === 1) {
                 set({ selectedStationId: stationId, selectedDirectionId: station.directions[0].id, selectedDatId: null, isSignaletiqueActive: false });
                 return;
             }
        }
        set({ selectedStationId: stationId, selectedDirectionId: null, selectedDatId: null, isSignaletiqueActive: false });
    },
    
    selectDirection: (directionId) => set({ selectedDirectionId: directionId, selectedDatId: null, isSignaletiqueActive: false }),
    setIsSignaletiqueActive: (isActive) => set({ isSignaletiqueActive: isActive }),
    // Retour depuis le formulaire d'audit (datId passe à null) : mémorise le
    // DAT qu'on vient de quitter pour que DATList puisse s'y repositionner à
    // son prochain montage. N'importe quel autre appel (sélection d'un DAT,
    // resets globaux qui mettent selectedDatId à null ailleurs dans ce
    // fichier) ne passe pas par cette action et ne déclenche donc rien ici.
    selectDat: (datId) => set(state => ({
        selectedDatId: datId,
        lastCompletedDatId: (datId === null && state.selectedDatId) ? state.selectedDatId : state.lastCompletedDatId,
    })),
    clearLastCompletedDat: () => set({ lastCompletedDatId: null }),
    selectPrZone: (zoneId) => set({ selectedPrZoneId: zoneId, selectedEquipmentId: null }),
    selectEquipment: (equipmentId) => set({ selectedEquipmentId: equipmentId }),
    // Même principe que selectDat ci-dessus, pour l'ECA qu'on vient de quitter.
    selectEca: (ecaId) => set(state => ({
        selectedEcaId: ecaId,
        lastCompletedEcaId: (ecaId === null && state.selectedEcaId) ? state.selectedEcaId : state.lastCompletedEcaId,
    })),
    clearLastCompletedEca: () => set({ lastCompletedEcaId: null }),

    navigate: (level) => {
        switch (level) {
            case 'home':
                get().selectLieu(null);
                get().setActiveFilter('ALL');
                get().setIsStatsViewActive(false);
                break;
            case 'lieu':
                get().selectModule(null);
                break;
            case 'module':
                get().selectStation(null);
                get().selectPrZone(null);
                get().selectEquipment(null);
                get().selectEca(null);
                break;
            case 'station':
                get().selectDirection(null);
                break;
            case 'direction':
                get().selectDat(null);
                break;
        }
    },

    handleDatStatusChange: async (adhesiveId, status) => {
        const { selectedModuleId, selectedStationId, selectedDirectionId, selectedDatId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: ModeData };
            const station = module.data.stations.find(s => s.id === selectedStationId);
            const direction = station?.directions.find(d => d.id === selectedDirectionId);
            const dat = direction?.dats.find(d => d.id === selectedDatId);
            if (dat) {
                dat.adhesives[adhesiveId] = status;
                const isComplete = Object.values(dat.adhesives).every(s => s !== AdhesiveStatus.NotChecked);
                if (isComplete && !dat.completionDate) dat.completionDate = new Date().toISOString();
                else if (!isComplete && dat.completionDate) delete dat.completionDate;
            }
        });
    },

    handleDatCommentChange: async (comment) => {
        const { selectedModuleId, selectedStationId, selectedDirectionId, selectedDatId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: ModeData };
            const station = module.data.stations.find(s => s.id === selectedStationId);
            const direction = station?.directions.find(d => d.id === selectedDirectionId);
            const dat = direction?.dats.find(d => d.id === selectedDatId);
            if (dat) dat.comment = comment;
        });
    },

    handleResetDat: async () => {
        const { selectedModuleId, selectedStationId, selectedDirectionId, selectedDatId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: ModeData };
            const station = module.data.stations.find(s => s.id === selectedStationId);
            const direction = station?.directions.find(d => d.id === selectedDirectionId);
            const dat = direction?.dats.find(d => d.id === selectedDatId);
            if (dat) {
                // HISTORY SNAPSHOT
                // We don't save history for individual DAT reset typically, as it's too granular.
                // But we can if requested. For now, skipping detailed DAT history to avoid clutter.
                
                dat.adhesives = createInitialAdhesiveStatus(getDatAdhesivesForLine(ADHESIVES, module.line));
                dat.comment = '';
                delete dat.completionDate;
            }
        });
    },

    handleAddDat: async () => {
        const { selectedModuleId, selectedStationId, selectedDirectionId, selectedLieuId, lieux } = get();
        let createdDat: DAT | null = null;
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: ModeData };
            const station = module.data.stations.find(s => s.id === selectedStationId);
            const direction = station?.directions.find(d => d.id === selectedDirectionId);
            if (direction) {
                const newDatNumber = direction.dats.length + 1;
                const newDat: DAT = {
                    id: uuidv4(),
                    name: `DAT ${String(newDatNumber).padStart(2, '0')}`,
                    adhesives: createInitialAdhesiveStatus(getDatAdhesivesForLine(ADHESIVES, module.line)),
                    comment: '',
                };
                direction.dats.push(newDat);
                createdDat = newDat;
            }
        });
        if (createdDat) {
            const lieuName = lieux.find(l => l.id === selectedLieuId)?.name;
            const dat: DAT = createdDat;
            await logEvent({
                type: 'AUDIT_ITEM_ADDED', entityType: 'dat', entityId: dat.id, entityLabel: dat.name,
                summary: `DAT ajouté — ${dat.name}${lieuName ? ` (${lieuName})` : ''}`,
            });
        }
    },

    handleRemoveDat: async (datId) => {
        const { selectedModuleId, selectedStationId, selectedDirectionId, selectedLieuId, lieux } = get();
        const lieuBefore = lieux.find(l => l.id === selectedLieuId);
        const moduleBefore = lieuBefore?.modules.find(m => m.id === selectedModuleId);
        const stationBefore = (moduleBefore?.data as ModeData | undefined)?.stations.find(s => s.id === selectedStationId);
        const directionBefore = stationBefore?.directions.find(d => d.id === selectedDirectionId);
        const datName = directionBefore?.dats.find(d => d.id === datId)?.name;

        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: ModeData };
            const station = module.data.stations.find(s => s.id === selectedStationId);
            const direction = station?.directions.find(d => d.id === selectedDirectionId);
            if (direction) {
                direction.dats = direction.dats.filter(d => d.id !== datId);
            }
        });

        if (datName) {
            await logEvent({
                type: 'AUDIT_ITEM_REMOVED', entityType: 'dat', entityId: datId, entityLabel: datName,
                summary: `DAT supprimé — ${datName}${lieuBefore ? ` (${lieuBefore.name})` : ''}`,
            });
        }
    },

    handleUpdateDatName: async (datId, newName) => {
        const { selectedModuleId, selectedStationId, selectedDirectionId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: ModeData };
            const station = module.data.stations.find(s => s.id === selectedStationId);
            const direction = station?.directions.find(d => d.id === selectedDirectionId);
            const dat = direction?.dats.find(d => d.id === datId);
            if (dat) dat.name = newName;
        });
    },

    handleAddPrCaisseAuto: async () => {
        const { selectedModuleId, selectedPrZoneId, selectedLieuId, lieux } = get();
        if (!selectedModuleId || !selectedPrZoneId) return;
        let created: Equipment | undefined;
        await _updateLieu(lieu => { created = addPrCaisseAuto(lieu, selectedModuleId, selectedPrZoneId); });
        if (created) {
            const lieuName = lieux.find(l => l.id === selectedLieuId)?.name;
            const caisse: Equipment = created;
            await logEvent({
                type: 'AUDIT_ITEM_ADDED', entityType: 'pr-caisse-auto', entityId: caisse.id, entityLabel: caisse.name,
                summary: `Caisse automatique ajoutée — ${caisse.name}${lieuName ? ` (${lieuName})` : ''}`,
            });
        }
    },

    handleRemovePrCaisseAuto: async (equipmentId) => {
        const { selectedModuleId, selectedPrZoneId, selectedLieuId, lieux } = get();
        if (!selectedModuleId || !selectedPrZoneId) return;
        const lieuBefore = lieux.find(l => l.id === selectedLieuId);
        if (!lieuBefore) return;
        const blocker = getPrCaisseRemovalBlocker(lieuBefore, selectedModuleId, selectedPrZoneId, equipmentId);
        // Échec explicite : affiché dans la fenêtre de confirmation, qui reste ouverte.
        if (blocker) throw new Error(blocker);
        const name = (lieuBefore.modules.find(m => m.id === selectedModuleId)?.data as Pr | undefined)
            ?.zones.find(z => z.id === selectedPrZoneId)?.equipments.find(e => e.id === equipmentId)?.name;
        let removed = false;
        await _updateLieu(lieu => { removed = removePrCaisseAuto(lieu, selectedModuleId, selectedPrZoneId, equipmentId); });
        if (removed && name) {
            await logEvent({
                type: 'AUDIT_ITEM_REMOVED', entityType: 'pr-caisse-auto', entityId: equipmentId, entityLabel: name,
                summary: `Caisse automatique retirée — ${name} (${lieuBefore.name})`,
            });
        }
    },

    handlePrAdhesiveStatusChange: async (adhesiveId, status) => {
        const { selectedModuleId, selectedPrZoneId, selectedEquipmentId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: Pr };
            const zone = module.data.zones.find(z => z.id === selectedPrZoneId);
            const equipment = zone?.equipments.find(e => e.id === selectedEquipmentId);
            if (equipment) {
                equipment.adhesives[adhesiveId] = status;
                const isComplete = Object.values(equipment.adhesives).every(s => s !== AdhesiveStatus.NotChecked);
                if (isComplete && !equipment.completionDate) equipment.completionDate = new Date().toISOString();
                else if (!isComplete && equipment.completionDate) delete equipment.completionDate;
            }
        });
    },

    handlePrAdhesiveCommentChange: async (comment) => {
        const { selectedModuleId, selectedPrZoneId, selectedEquipmentId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: Pr };
            const zone = module.data.zones.find(z => z.id === selectedPrZoneId);
            const equipment = zone?.equipments.find(e => e.id === selectedEquipmentId);
            if (equipment) equipment.comment = comment;
        });
    },

    handleResetPrAdhesive: async () => {
        const { selectedModuleId, selectedPrZoneId, selectedEquipmentId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: Pr };
            const zone = module.data.zones.find(z => z.id === selectedPrZoneId);
            const equipment = zone?.equipments.find(e => e.id === selectedEquipmentId);
            if (equipment) {
                equipment.adhesives = createInitialAdhesiveStatus(getEquipmentAdhesives(equipment.type, equipment.adhesiveIds));
                equipment.comment = '';
                delete equipment.completionDate;
            }
        });
    },

    handleEcaAdhesiveStatusChange: async (adhesiveId, status) => {
        const { selectedModuleId, selectedEcaId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: EcaData };
            const eca = module.data.ecas.find(e => e.id === selectedEcaId);
            if (eca) {
                eca.adhesives[adhesiveId] = status;
                const progress = getEcaProgress(eca);
                if (progress.isComplete && !eca.completionDate) eca.completionDate = new Date().toISOString();
                else if (!progress.isComplete && eca.completionDate) delete eca.completionDate;
            }
        });
    },

    handleEcaAdhesiveCommentChange: async (comment) => {
        const { selectedModuleId, selectedEcaId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: EcaData };
            const eca = module.data.ecas.find(e => e.id === selectedEcaId);
            if (eca) eca.comment = comment;
        });
    },

    handleResetEcaAdhesive: async () => {
        const { selectedModuleId, selectedEcaId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: EcaData };
            const eca = module.data.ecas.find(e => e.id === selectedEcaId);
            if (eca) {
                eca.adhesives = createInitialAdhesiveStatus(
                    getEcaAdhesiveOccurrences(eca.type).map(occ => ({ id: occ.statusKey }))
                );
                eca.comment = '';
                delete eca.completionDate;
            }
        });
    },

    handleSetEcaNotApplicable: async (isNA) => {
        const { selectedModuleId, selectedEcaId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: EcaData };
            const eca = module.data.ecas.find(e => e.id === selectedEcaId);
            if (eca) {
                eca.isNotApplicable = isNA;
                if (isNA) eca.completionDate = new Date().toISOString();
                else delete eca.completionDate;
            }
        });
        // Passe par l'action selectEca (pas un set direct) : un ECA confirmé
        // « Non applicable » retourne directement à la liste sans passer par
        // le formulaire d'audit — il doit bénéficier du même repositionnement
        // que n'importe quel autre retour.
        if (isNA) get().selectEca(null);
    },
    
    handleAddEca: async (ecaData) => {
        const { selectedModuleId, selectedLieuId, lieux } = get();
        let createdEca: ECA | null = null;
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: EcaData };
            if (module) {
                const newEca: ECA = {
                    ...ecaData,
                    id: uuidv4(),
                    adhesives: createInitialAdhesiveStatus(
                        getEcaAdhesiveOccurrences(ecaData.type).map(occ => ({ id: occ.statusKey }))
                    ),
                    comment: '',
                };
                module.data.ecas.push(newEca);
                createdEca = newEca;
            }
        });
        if (createdEca) {
            const lieuName = lieux.find(l => l.id === selectedLieuId)?.name;
            const eca: ECA = createdEca;
            await logEvent({
                type: 'AUDIT_ITEM_ADDED', entityType: 'eca', entityId: eca.id, entityLabel: eca.name,
                summary: `ECA ajouté — ${eca.name}${lieuName ? ` (${lieuName})` : ''}`,
            });
        }
    },

    handleUpdateEca: async (ecaData) => {
        const { selectedModuleId, selectedLieuId, lieux } = get();
        // Hors PMR, un changement de type conserve les statuts compatibles,
        // archive les autres et trace la correction (utils/ecaFieldCorrection.ts) ;
        // un type PMR en jeu garde le comportement historique.
        const result: { edit?: EcaEditResult } = {};
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: EcaData };
            const ecaIndex = module.data.ecas.findIndex(e => e.id === ecaData.id);
            if (ecaIndex > -1) {
                result.edit = applyEcaEdit(module.data.ecas[ecaIndex], ecaData, new Date().toISOString());
                module.data.ecas[ecaIndex] = result.edit.eca;
            }
        });
        const typeChange = result.edit?.typeChange;
        if (result.edit && typeChange) {
            const { eca } = result.edit;
            const lieuName = lieux.find(l => l.id === selectedLieuId)?.name;
            await logEvent({
                type: 'AUDIT_ITEM_UPDATED', entityType: 'eca', entityId: eca.id, entityLabel: eca.name,
                summary: `ECA corrigé sur le terrain — ${eca.name}${lieuName ? ` (${lieuName})` : ''} : ${typeChange.from} → ${typeChange.to}`,
                metadata: {
                    module: selectedModuleId ?? '', accessPoint: eca.accessPoint, number: eca.number,
                    from: typeChange.from, to: typeChange.to,
                    archived: typeChange.archived.join(', '), restored: typeChange.restored.join(', '),
                },
            });
        }
    },

    handleRemoveEca: async (ecaId) => {
        const { selectedModuleId, selectedLieuId, lieux } = get();
        const lieuBefore = lieux.find(l => l.id === selectedLieuId);
        const moduleBefore = lieuBefore?.modules.find(m => m.id === selectedModuleId);
        const ecaName = (moduleBefore?.data as EcaData | undefined)?.ecas.find(e => e.id === ecaId)?.name;

        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: EcaData };
            if (module) {
                module.data.ecas = module.data.ecas.filter(e => e.id !== ecaId);
            }
        });

        if (ecaName) {
            await logEvent({
                type: 'AUDIT_ITEM_REMOVED', entityType: 'eca', entityId: ecaId, entityLabel: ecaName,
                summary: `ECA supprimé — ${ecaName}${lieuBefore ? ` (${lieuBefore.name})` : ''}`,
            });
        }
    },

    handlePmrFloorAdhesiveStatusChange: async (adhesiveId, status) => {
        const { selectedModuleId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: PMRFloorAdhesiveData };
            const adhesive = module.data.adhesives.find(a => a.id === adhesiveId);
            if (adhesive) {
                adhesive.status = status;
                const isComplete = module.data.adhesives.every(a => a.status !== FloorAdhesiveStatus.NotChecked);
                if (isComplete && !module.data.completionDate) module.data.completionDate = new Date().toISOString();
                else if (!isComplete && module.data.completionDate) delete module.data.completionDate;
            }
        });
    },

    handlePmrFloorAdhesiveCommentChange: async (comment) => {
        const { selectedModuleId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: PMRFloorAdhesiveData };
            if (module) module.data.comment = comment;
        });
    },

    handleResetPmrFloorAdhesive: () => _exclusive(async () => {
        const { selectedLieuId, selectedModuleId, lieux } = get();
        if (!selectedLieuId || !selectedModuleId) return;

        const newLieux = jsonClone(lieux);
        const lieuToUpdate = newLieux.find((l: Lieu) => l.id === selectedLieuId);
        if (!lieuToUpdate) return;
        const moduleToUpdate = lieuToUpdate.modules.find((m: AuditModule) => m.id === selectedModuleId);
        if (!moduleToUpdate) return;

        // Instantané capturé AVANT la mutation (c'est l'état pré-reset qu'on
        // veut archiver), mais écrit en base seulement APRÈS confirmation que
        // le reset a réellement été persisté (voir plus bas) — jamais avant :
        // si db.lieux.put échouait, l'archive affirmerait à tort qu'un reset
        // a eu lieu alors que les données n'ont pas bougé.
        const snapshotBeforeReset = jsonClone(moduleToUpdate);

        const currentData = moduleToUpdate.data as PMRFloorAdhesiveData;
        currentData.comment = '';
        delete currentData.completionDate;
        currentData.adhesives.forEach(adhesive => {
            adhesive.status = FloorAdhesiveStatus.NotChecked;
            clearPhoto(adhesive);
        });

        await db.lieux.put(lieuToUpdate);
        // Seule la station réinitialisée est remplacée (B1 : jamais un
        // instantané de tout le réseau réécrit par-dessus d'autres saisies).
        _replaceLieuInState(lieuToUpdate);
        await _recordChanges(lieux.filter(l => l.id === selectedLieuId), [lieuToUpdate]);
        // Originaux conservés (marqués 'removed'), jamais effacés.
        await releaseFieldPhotos(db, selectedModuleId);

        await saveHistoryEntry(
            `Audit Sol PMR - ${lieuToUpdate.name}`,
            'SINGLE_AUDIT',
            snapshotBeforeReset,
            undefined
        );
        await logEvent({
            type: 'RESET_AUDIT', entityType: 'lieu', entityId: lieuToUpdate.id, entityLabel: lieuToUpdate.name,
            summary: `Audit Sol PMR réinitialisé — ${lieuToUpdate.name}`,
        });
    }),

    handlePmrFloorAdhesivePhotoChange: async (adhesiveId, photo_base64) => {
        const { selectedModuleId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: PMRFloorAdhesiveData };
            const adhesive = module.data.adhesives.find(a => a.id === adhesiveId);
            if (adhesive) {
                if (photo_base64) adhesive.photo_base64 = photo_base64;
                else clearPhoto(adhesive);
            }
        });
        // Suppression : l'original reste enregistré, marqué 'removed'.
        if (!photo_base64 && selectedModuleId) await releaseFieldPhotos(db, selectedModuleId, adhesiveId);
    },

    handlePmrFloorAdhesivePhotoCapture: async (adhesiveId, file) => {
        // Cible figée au moment de la prise de vue : l'agent peut changer
        // d'écran pendant le traitement, la photo reste rattachée ici.
        const { selectedLieuId, selectedModuleId, lieux } = get();
        const lieu = lieux.find(l => l.id === selectedLieuId);
        const module = lieu?.modules.find(m => m.id === selectedModuleId);
        if (!lieu || !module || module.type !== AuditModuleType.PMR_FLOOR_ADHESIVE) return;
        const data = module.data as PMRFloorAdhesiveData;
        const adhesive = data.adhesives.find(a => a.id === adhesiveId);
        if (!adhesive) return;

        await _captureFieldPhoto(file, {
            lieuId: lieu.id, stationName: data.stationName, stationCode: data.stationCode,
            moduleId: module.id, moduleName: module.name, accessLabel: pmrAccessLabel(module.name),
            itemId: adhesive.id, itemLabel: adhesive.name,
        }, target => pmrAdhesiveOf(target, module.id, adhesiveId));
    },

    handlePmrFloorAdhesivePhotoNoteChange: async (adhesiveId, note) => {
        const { selectedModuleId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: PMRFloorAdhesiveData };
            const adhesive = module.data.adhesives.find(a => a.id === adhesiveId);
            if (adhesive) adhesive.photo_note = note;
        });
    },

    handlePmrFloorAdhesivePhotoRotationChange: async (adhesiveId, rotation) => {
        const { selectedModuleId, selectedLieuId } = get();
        if (await _rotateFieldPhoto(selectedLieuId, rotation, lieu => pmrAdhesiveOf(lieu, selectedModuleId, adhesiveId))) return;
        // Photo historique, ou original resté sur l'appareil de prise de vue
        // (sauvegarde importée) : rotation d'affichage, comme avant.
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: PMRFloorAdhesiveData };
            const adhesive = module.data.adhesives.find(a => a.id === adhesiveId);
            if (adhesive) adhesive.photo_rotation = rotation;
        });
    },

    // -----------------------------------------------------------------
    // Plans de quartier (+ PEM 3D) — saisie terrain.
    // -----------------------------------------------------------------
    // Même esprit que les anciens audits configurables (recensement
    // patrimonial dans le temps, occurrences comptées individuellement),
    // mais ici un type FIXE et permanent (cf. types.ts en-tête) : une
    // occurrence référence un modèle catalogué (modelId) ou, faute de
    // modèle correspondant dans le code, porte sa propre description
    // libre (adHocLabel/adHocSupport) — jamais bloquant pour le terrain.
    // -----------------------------------------------------------------
    handleAddPlanQuartierOccurrence: async (input) => {
        const { selectedModuleId } = get();
        let created: PlanQuartierOccurrence | undefined;
        let reopenedByAdd = false;
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: PlanQuartierData };
            if (!module) return;
            const now = new Date().toISOString();
            created = {
                id: uuidv4(),
                modelId: input.modelId,
                adHocLabel: input.adHocLabel?.trim() || undefined,
                adHocSupport: input.adHocSupport,
                location: input.location?.trim() || undefined,
                status: AdhesiveStatus.NotChecked,
                constatedAt: now,
                discoveredAt: now,
            };
            module.data.occurrences.push(created);
            module.data.lastCheckedAt = now;
            if (reopenInventory(module.data, now, 'occurrence-added')) reopenedByAdd = true;
        });
        if (created && reopenedByAdd) {
            await logEvent({
                type: 'AUDIT_ITEM_UPDATED', entityType: 'planQuartierInventory', entityId: selectedModuleId ?? undefined,
                summary: "Inventaire PDQ rouvert (exemplaire ajouté) — l'exhaustivité doit être reconfirmée",
            });
        }
        if (created) {
            await logEvent({
                type: 'AUDIT_ITEM_ADDED', entityType: 'planQuartierOccurrence', entityId: created.id,
                entityLabel: input.adHocLabel?.trim() || input.location?.trim() || undefined,
                summary: `Plan de quartier recensé — ${input.adHocLabel?.trim() || input.location?.trim() || 'sans emplacement précisé'}`,
            });
        }
        return created!;
    },

    // Retrait — même règle que les anciens audits configurables : refusé
    // dès qu'un constat réel existe (statut, commentaire, photo, mesure ou
    // historique) ; corrige une erreur de saisie, jamais un objet réel.
    handleRemovePlanQuartierOccurrence: async (occurrenceId) => {
        const { selectedModuleId } = get();
        let reopenedByRemove = false;
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: PlanQuartierData };
            if (!module) return;
            const occ = module.data.occurrences.find(o => o.id === occurrenceId);
            if (!occ) return;
            const isBlank = occ.status === AdhesiveStatus.NotChecked && !occ.comment && !occ.measuredDimensions
                && (!occ.photos || occ.photos.length === 0) && (occ.previousConstats ?? []).length === 0;
            if (!isBlank) {
                throw new Error('Impossible de retirer cet élément : un constat a déjà été saisi (utilisez le statut Absent si l\'objet a disparu).');
            }
            module.data.occurrences = module.data.occurrences.filter(o => o.id !== occurrenceId);
            // Un retrait remet en cause l'exhaustivité : réévaluation explicite requise.
            // Aucun plan supprimé n'est restauré (les marqueurs du semis restent).
            if (reopenInventory(module.data, new Date().toISOString(), 'occurrence-removed')) reopenedByRemove = true;
        });
        if (reopenedByRemove) {
            await logEvent({
                type: 'AUDIT_ITEM_UPDATED', entityType: 'planQuartierInventory', entityId: selectedModuleId ?? undefined,
                summary: "Inventaire PDQ rouvert (exemplaire retiré) — l'exhaustivité doit être reconfirmée",
            });
        }
    },

    handlePlanQuartierOccurrenceStatusChange: async (occurrenceId, status) => {
        const { selectedModuleId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: PlanQuartierData };
            const occ = module?.data.occurrences.find(o => o.id === occurrenceId);
            if (!occ) return;
            occ.status = status;
            occ.constatedAt = new Date().toISOString();
            module!.data.lastCheckedAt = occ.constatedAt;
        });
    },

    handlePlanQuartierOccurrenceCommentChange: async (occurrenceId, comment) => {
        const { selectedModuleId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: PlanQuartierData };
            const occ = module?.data.occurrences.find(o => o.id === occurrenceId);
            if (occ) occ.comment = comment;
        });
    },

    handlePlanQuartierOccurrenceLocationChange: async (occurrenceId, location) => {
        const { selectedModuleId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: PlanQuartierData };
            const occ = module?.data.occurrences.find(o => o.id === occurrenceId);
            if (occ) occ.location = location.trim() || undefined;
        });
    },

    // Mesure réelle divergente du modèle catalogué (ex. Empalot : modèle
    // 78×120, mesuré 78×119) — vit uniquement sur l'exemplaire, ne
    // remplace jamais la dimension du modèle catalogué.
    handlePlanQuartierMeasuredDimensionsChange: async (occurrenceId, dimensions) => {
        const { selectedModuleId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: PlanQuartierData };
            const occ = module?.data.occurrences.find(o => o.id === occurrenceId);
            if (occ) occ.measuredDimensions = dimensions;
        });
    },

    // « Nouveau constat » — SEUL point d'écriture de previousConstats, sans
    // effet si le constat courant est encore Non contrôlé.
    handlePlanQuartierNewConstat: async (occurrenceId) => {
        const { selectedModuleId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: PlanQuartierData };
            const occ = module?.data.occurrences.find(o => o.id === occurrenceId);
            if (!occ || occ.status === AdhesiveStatus.NotChecked) return;
            const archived: PlanQuartierConstat = { status: occ.status, comment: occ.comment, constatedAt: occ.constatedAt };
            occ.previousConstats = [...(occ.previousConstats ?? []), archived];
            occ.status = AdhesiveStatus.NotChecked;
            occ.comment = undefined;
            occ.constatedAt = new Date().toISOString();
        });
    },

    // Confirmation MÉTIER explicite de l'exhaustivité de l'inventaire de la
    // station (jamais automatique) — distincte des constats individuels.
    handlePlanQuartierConfirmInventory: async (note) => {
        const { selectedModuleId } = get();
        let confirmed = false;
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: PlanQuartierData };
            if (!module || module.data.inventoryConfirmedAt) return;
            confirmInventory(module.data, new Date().toISOString(), note);
            confirmed = true;
        });
        if (confirmed) {
            await logEvent({
                type: 'AUDIT_ITEM_UPDATED', entityType: 'planQuartierInventory', entityId: selectedModuleId ?? undefined,
                summary: 'Inventaire PDQ confirmé exhaustif',
            });
        }
    },

    handlePlanQuartierReopenInventory: async () => {
        const { selectedModuleId } = get();
        let reopened = false;
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: PlanQuartierData };
            if (module) reopened = reopenInventory(module.data, new Date().toISOString(), 'manual');
        });
        if (reopened) {
            await logEvent({
                type: 'AUDIT_ITEM_UPDATED', entityType: 'planQuartierInventory', entityId: selectedModuleId ?? undefined,
                summary: 'Inventaire PDQ rouvert manuellement',
            });
        }
    },

    handlePlanQuartierCommentChange: async (comment) => {
        const { selectedModuleId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: PlanQuartierData };
            if (module) module.data.comment = comment;
        });
    },

    handleResetPlanQuartier: () => _exclusive(async () => {
        const { selectedLieuId, selectedModuleId, lieux } = get();
        if (!selectedLieuId || !selectedModuleId) return;

        const newLieux = jsonClone(lieux);
        const lieuToUpdate = newLieux.find((l: Lieu) => l.id === selectedLieuId);
        if (!lieuToUpdate) return;
        const moduleToUpdate = lieuToUpdate.modules.find((m: AuditModule) => m.id === selectedModuleId);
        if (!moduleToUpdate) return;

        // Instantané AVANT la mutation, écrit en base seulement APRÈS
        // confirmation de la persistance — même règle que les autres resets.
        const snapshotBeforeReset = jsonClone(moduleToUpdate);

        const currentData = moduleToUpdate.data as PlanQuartierData;
        currentData.occurrences = [];
        currentData.comment = '';
        delete currentData.lastCheckedAt;
        reopenInventory(currentData, new Date().toISOString(), 'reset'); // confirmation consignée à l'historique

        await db.lieux.put(lieuToUpdate);
        // Seule la station réinitialisée est remplacée (B1 : jamais un
        // instantané de tout le réseau réécrit par-dessus d'autres saisies).
        _replaceLieuInState(lieuToUpdate);
        await _recordChanges(lieux.filter(l => l.id === selectedLieuId), [lieuToUpdate]);

        await saveHistoryEntry(
            `${moduleToUpdate.name} - ${lieuToUpdate.name}`,
            'SINGLE_AUDIT',
            snapshotBeforeReset,
            undefined
        );
        await logEvent({
            type: 'RESET_AUDIT', entityType: 'lieu', entityId: lieuToUpdate.id, entityLabel: lieuToUpdate.name,
            summary: `${moduleToUpdate.name} réinitialisé — ${lieuToUpdate.name}`,
        });
    }),

    handleCognitivePictogramStatusChange: async (pictogramId, status) => {
        const { selectedModuleId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: CognitivePictogramData };
            const pictogram = module.data.pictograms.find(p => p.id === pictogramId);
            if (pictogram) {
                pictogram.status = status;
                const isComplete = module.data.pictograms.every(p => p.status !== FloorAdhesiveStatus.NotChecked);
                if (isComplete && !module.data.completionDate) module.data.completionDate = new Date().toISOString();
                else if (!isComplete && module.data.completionDate) delete module.data.completionDate;
            }
        });
    },

    handleCognitivePictogramCommentChange: async (comment) => {
        const { selectedModuleId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: CognitivePictogramData };
            if (module) module.data.comment = comment;
        });
    },

    handleResetCognitivePictogram: async () => {
        const { selectedModuleId, selectedLieuId, lieux } = get();
        // Snapshot logic duplicate logic due to _updateLieu only allowing state modification
        // Need to fetch the *current* state before reset
        const lieuToSnapshot = lieux.find(l => l.id === selectedLieuId);
        const moduleToSnapshot = lieuToSnapshot?.modules.find(m => m.id === selectedModuleId);

        // _updateLieu D'ABORD : si l'écriture échoue, elle relance désormais
        // (cf. correctif Lot 2) — on n'atteint jamais l'archivage ci-dessous,
        // qui n'affirmerait donc jamais à tort qu'un reset a eu lieu.
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: CognitivePictogramData };
            if (module) {
                module.data.pictograms.forEach(p => {
                    p.status = FloorAdhesiveStatus.NotChecked;
                });
                module.data.comment = '';
                delete module.data.completionDate;
            }
        });

        if (moduleToSnapshot) {
            await saveHistoryEntry(
                `Audit Pictogrammes - ${lieuToSnapshot?.name}`,
                'SINGLE_AUDIT',
                moduleToSnapshot,
                undefined
            );
            await logEvent({
                type: 'RESET_AUDIT', entityType: 'lieu', entityId: lieuToSnapshot?.id, entityLabel: lieuToSnapshot?.name,
                summary: `Audit Pictogrammes réinitialisé — ${lieuToSnapshot?.name}`,
            });
        }
    },
    
    handleAddCognitivePictogramAccessPoint: async () => {
        const { selectedModuleId, selectedLieuId, lieux } = get();
        let createdPoint: CognitivePictogram | null = null;
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: CognitivePictogramData };
            if (module) {
                const newAccessPoint: CognitivePictogram = {
                    id: uuidv4(),
                    accessPointName: `Nouvel Accès ${module.data.pictograms.length + 1}`,
                    status: FloorAdhesiveStatus.NotChecked,
                };
                module.data.pictograms.push(newAccessPoint);
                delete module.data.completionDate;
                createdPoint = newAccessPoint;
            }
        });
        if (createdPoint) {
            const lieuName = lieux.find(l => l.id === selectedLieuId)?.name;
            const point: CognitivePictogram = createdPoint;
            await logEvent({
                type: 'AUDIT_ITEM_ADDED', entityType: 'pictogram', entityId: point.id, entityLabel: point.accessPointName,
                summary: `Accès pictogrammes ajouté — ${point.accessPointName}${lieuName ? ` (${lieuName})` : ''}`,
            });
        }
    },

    handleRemoveCognitivePictogramAccessPoint: async (pictogramId: string) => {
        const { selectedModuleId, selectedLieuId, lieux } = get();
        const lieuBefore = lieux.find(l => l.id === selectedLieuId);
        const moduleBefore = lieuBefore?.modules.find(m => m.id === selectedModuleId);
        const pointName = (moduleBefore?.data as CognitivePictogramData | undefined)?.pictograms.find(p => p.id === pictogramId)?.accessPointName;

        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: CognitivePictogramData };
            if (module) {
                module.data.pictograms = module.data.pictograms.filter(p => p.id !== pictogramId);
                const isComplete = module.data.pictograms.length > 0 && module.data.pictograms.every(p => p.status !== FloorAdhesiveStatus.NotChecked);
                if (isComplete && !module.data.completionDate) module.data.completionDate = new Date().toISOString();
                else if (!isComplete && module.data.completionDate) delete module.data.completionDate;
            }
        });

        if (pointName) {
            await logEvent({
                type: 'AUDIT_ITEM_REMOVED', entityType: 'pictogram', entityId: pictogramId, entityLabel: pointName,
                summary: `Accès pictogrammes supprimé — ${pointName}${lieuBefore ? ` (${lieuBefore.name})` : ''}`,
            });
        }
    },
    
    handleUpdateCognitivePictogramAccessPointName: async (pictogramId: string, newName: string) => {
        const { selectedModuleId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: CognitivePictogramData };
            const pictogram = module.data.pictograms.find(p => p.id === pictogramId);
            if (pictogram) pictogram.accessPointName = newName;
        });
    },

    handleSignaletiqueStatusChange: async (equipmentType, direction, index, status, target) => {
        const { selectedModuleId, selectedStationId } = signaletiqueIds(target);
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: ModeData };
            const station = module.data.stations.find(s => s.id === selectedStationId);
            if (station?.signaletique) {
                const isSingle = equipmentType === 'totem' || equipmentType === 'bandeauStation';
                const equipment = isSingle
                    ? (station.signaletique[equipmentType] as any)[direction]
                    : (station.signaletique[equipmentType] as any)[direction][index];
                if (equipment) equipment.status = status;
            }
        });
    },

    handleSignaletiqueCommentChange: async (equipmentType, direction, index, comment, target) => {
        const { selectedModuleId, selectedStationId } = signaletiqueIds(target);
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: ModeData };
            const station = module.data.stations.find(s => s.id === selectedStationId);
            if (station?.signaletique) {
                const isSingle = equipmentType === 'totem' || equipmentType === 'bandeauStation';
                const equipment = isSingle
                    ? (station.signaletique[equipmentType] as any)[direction]
                    : (station.signaletique[equipmentType] as any)[direction][index];
                if (equipment) equipment.comment = comment;
            }
        });
    },

    handleSignaletiqueFieldChange: async (equipmentType, direction, index, field, value, target) => {
        const { selectedModuleId, selectedStationId } = signaletiqueIds(target);
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: ModeData };
            const station = module.data.stations.find(s => s.id === selectedStationId);
            if (station?.signaletique) {
                const isSingle = equipmentType === 'totem' || equipmentType === 'bandeauStation';
                const equipment = isSingle
                    ? (station.signaletique[equipmentType] as any)[direction]
                    : (station.signaletique[equipmentType] as any)[direction][index];
                if (equipment) (equipment as any)[field] = value;
            }
        });
    },

    handleSignaletiquePhotoChange: async (equipmentType, direction, index, photo_base64, target) => {
        const { selectedModuleId, selectedStationId } = signaletiqueIds(target);
        await _updateLieu(lieu => {
            const equipment = signaletiqueEquipmentOf(lieu, selectedModuleId, selectedStationId, equipmentType, direction, index);
            if (equipment) {
                if (photo_base64) equipment.photo_base64 = photo_base64;
                else clearPhoto(equipment);
            }
        });
        // Suppression : l'original reste enregistré, marqué 'removed'.
        if (!photo_base64 && selectedModuleId && selectedStationId) {
            await releaseFieldPhotos(db, selectedModuleId, signaletiquePhotoItemId(selectedStationId, equipmentType, direction, index));
        }
    },

    handleSignaletiquePhotoCapture: async (equipmentType, direction, index, file, labels, target) => {
        const { selectedModuleId, selectedStationId } = signaletiqueIds(target);
        const { selectedLieuId, lieux } = get();
        const lieu = lieux.find(l => l.id === selectedLieuId);
        const module = lieu?.modules.find(m => m.id === selectedModuleId);
        const station = (module?.data as ModeData | undefined)?.stations?.find(s => s.id === selectedStationId);
        if (!lieu || !module || !station || !signaletiqueEquipmentOf(lieu, module.id, station.id, equipmentType, direction, index)) return;
        await _captureFieldPhoto(file, {
            lieuId: lieu.id, stationName: labels.stationName, stationCode: station.code ?? '',
            moduleId: module.id, moduleName: module.name, accessLabel: labels.accessLabel,
            itemId: signaletiquePhotoItemId(station.id, equipmentType, direction, index), itemLabel: labels.itemLabel,
        }, target => signaletiqueEquipmentOf(target, module.id, station.id, equipmentType, direction, index));
    },

    handleSignaletiquePhotoNoteChange: async (equipmentType, direction, index, note, target) => {
        const { selectedModuleId, selectedStationId } = signaletiqueIds(target);
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: ModeData };
            const station = module.data.stations.find(s => s.id === selectedStationId);
            if (station?.signaletique) {
                const isSingle = equipmentType === 'totem' || equipmentType === 'bandeauStation';
                const equipment = isSingle
                    ? (station.signaletique[equipmentType] as any)[direction]
                    : (station.signaletique[equipmentType] as any)[direction][index];
                if (equipment) equipment.photo_note = note;
            }
        });
    },

    handleSignaletiquePhotoRotationChange: async (equipmentType, direction, index, rotation, target) => {
        const { selectedModuleId, selectedStationId } = signaletiqueIds(target);
        const locate = (lieu: Lieu) => signaletiqueEquipmentOf(lieu, selectedModuleId, selectedStationId, equipmentType, direction, index);
        if (await _rotateFieldPhoto(get().selectedLieuId, rotation, locate)) return;
        // Photo historique, ou original resté sur l'appareil de prise de vue :
        // rotation d'affichage, comme avant.
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: ModeData };
            const station = module.data.stations.find(s => s.id === selectedStationId);
            if (station?.signaletique) {
                const isSingle = equipmentType === 'totem' || equipmentType === 'bandeauStation';
                const equipment = isSingle
                    ? (station.signaletique[equipmentType] as any)[direction]
                    : (station.signaletique[equipmentType] as any)[direction][index];
                if (equipment) equipment.photo_rotation = rotation;
            }
        });
    },

    handleSignaletiqueStationCommentChange: async (comment, target) => {
        const { selectedModuleId, selectedStationId } = signaletiqueIds(target);
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: ModeData };
            const station = module.data.stations.find(s => s.id === selectedStationId);
            if (station) {
                station.comment = comment;
            }
        });
    },

    handleResetSignaletique: async () => {
        const { selectedModuleId, selectedStationId } = get();
        await _updateLieu(lieu => {
            const module = lieu.modules.find(m => m.id === selectedModuleId) as AuditModule & { data: ModeData };
            const station = module.data.stations.find(s => s.id === selectedStationId);
            if (station?.signaletique) {
                const sig = station.signaletique!;
                const resetBase = (eq: any) => {
                    eq.status = 'NotChecked';
                    eq.comment = '';
                    clearPhoto(eq);
                };

                // totem — single objects per direction
                (['direction1', 'direction2'] as const).forEach(dir => {
                    resetBase(sig.totem[dir]);
                });

                // bandeauStation — single objects per direction with sub-fields
                (['direction1', 'direction2'] as const).forEach(dir => {
                    const eq = sig.bandeauStation[dir];
                    resetBase(eq);
                    eq.directionContent = 'NotChecked';
                    eq.stationNameContent = 'NotChecked';
                });

                // array-based categories
                (['biv', 'planReseau', 'planQuartier', 'hap'] as const).forEach(type => {
                    (['meett', 'pdj'] as const).forEach(dir => {
                        sig[type][dir].forEach((eq: any) => {
                            resetBase(eq);
                            if (type === 'biv') {
                                eq.screenFunctioning = 'NotChecked';
                                eq.whiteTextAdhesives = 'NotChecked';
                                eq.ligneCaisson = 'NotChecked';
                                eq.destinationCaisson = 'NotChecked';
                                eq.attenteMinCaisson = 'NotChecked';
                                eq.dureeApproxCaisson = 'NotChecked';
                                eq.quaiCaisson = 'NotChecked';
                            } else if (type === 'planReseau') {
                                eq.bannerStationName = 'NotChecked';
                                eq.hap = 'NotChecked';
                            } else if (type === 'planQuartier') {
                                eq.bannerDirection = 'NotChecked';
                                eq.hap = 'NotChecked';
                            }
                        });
                    });
                });

                station.comment = '';
            }
        });
        // Originaux de la station conservés (marqués 'removed'), jamais effacés.
        if (selectedModuleId && selectedStationId) {
            await releaseFieldPhotos(db, selectedModuleId, { prefix: `${selectedStationId}:` });
        }
    },

    handleResetCategory: (category) => _exclusive(async () => {
        try {
            const categoryConfig = AUDIT_CATEGORIES.find(c => c.key === category);
            if (!categoryConfig) return;

            const currentLieux = get().lieux;
            
            // SNAPSHOT HISTORY for CATEGORY
            const lieuxToSnapshot = currentLieux.filter(lieu => lieu.modules.some(module => categoryConfig.predicate(module)));
            // We only snapshot the relevant modules in the history entry
            const snapshotData = lieuxToSnapshot.map(lieu => ({
                ...lieu,
                modules: lieu.modules.filter(m => categoryConfig.predicate(m))
            })).filter(l => l.modules.length > 0);

            const freshLieux = await generateInitialLieuxDataAsync();
            const freshLieuxMap = new Map(freshLieux.map(l => [l.name, l]));
            const updatedLieux = jsonClone(currentLieux);

            // Corrections terrain ECA reportées sur les modules reconstruits.
            const ecaCarry: EcaCarryOverResult = { carried: 0, unmatched: [] };
            for (const lieu of updatedLieux) {
                const modulesToKeep = lieu.modules.filter((m: AuditModule) => !categoryConfig.predicate(m));
                const freshLieu = freshLieuxMap.get(lieu.name);
                const freshModulesToAdd = freshLieu ? freshLieu.modules.filter((m: AuditModule) => categoryConfig.predicate(m)) : [];
                const carry = carryOverEcaFieldTraces(lieu.modules.filter((m: AuditModule) => categoryConfig.predicate(m)), freshModulesToAdd);
                ecaCarry.carried += carry.carried;
                ecaCarry.unmatched.push(...carry.unmatched);
                lieu.modules = [...modulesToKeep, ...freshModulesToAdd];
            }

            // Écriture réelle D'ABORD : l'archive ci-dessous ne doit jamais
            // affirmer qu'une réinitialisation a eu lieu si bulkPut a échoué.
            await db.lieux.bulkPut(updatedLieux);
            await _recordChanges(currentLieux, updatedLieux);
            set({
                lieux: updatedLieux,
                activeFilter: 'ALL', activeAuditFilters: [], selectedLieuId: null, selectedModuleId: null, selectedStationId: null, selectedDirectionId: null, selectedDatId: null, selectedEquipmentId: null, selectedEcaId: null,
            });

            await saveHistoryEntry(
                `Historique complet - ${categoryConfig.label}`,
                'CATEGORY',
                snapshotData,
                category
            );
            await logEvent({
                type: 'RESET_CATEGORY', entityType: 'category', entityId: category, entityLabel: categoryConfig.label,
                summary: `Catégorie « ${categoryConfig.label} » réinitialisée`,
                metadata: { lieuxConcernes: lieuxToSnapshot.length },
            });
            await logEcaFieldTraceCarryOver(ecaCarry, categoryConfig.label);

        } catch (error) {
            console.error(`Failed to reset category ${category}:`, error);
            throw error;
        }
    }),

    handleResetByModuleType: (moduleType) => _exclusive(async () => {
        try {
            // SNAPSHOT HISTORY
            const currentLieux = get().lieux;
            const snapshotData = currentLieux.map(lieu => ({
                ...lieu,
                modules: lieu.modules.filter(m => m.type === moduleType)
            })).filter(l => l.modules.length > 0);

            const freshLieux = await generateInitialLieuxDataAsync();
            const freshLieuxMap = new Map(freshLieux.map(l => [l.name, l]));
            const updatedLieux = jsonClone(currentLieux);

            const ecaCarry: EcaCarryOverResult = { carried: 0, unmatched: [] };
            for (const lieu of updatedLieux) {
                const modulesToKeep = lieu.modules.filter((m: AuditModule) => m.type !== moduleType);
                const freshLieu = freshLieuxMap.get(lieu.name);
                const freshModulesToAdd = freshLieu ? freshLieu.modules.filter((m: AuditModule) => m.type === moduleType) : [];
                const carry = carryOverEcaFieldTraces(lieu.modules.filter((m: AuditModule) => m.type === moduleType), freshModulesToAdd);
                ecaCarry.carried += carry.carried;
                ecaCarry.unmatched.push(...carry.unmatched);
                lieu.modules = [...modulesToKeep, ...freshModulesToAdd];
            }

            // Écriture réelle D'ABORD (même raison que handleResetCategory).
            await db.lieux.bulkPut(updatedLieux);
            await _recordChanges(currentLieux, updatedLieux);
            set({ lieux: updatedLieux });

            await saveHistoryEntry(
                `Historique - ${moduleType}`,
                'MODULE_TYPE',
                snapshotData,
                undefined
            );
            await logEvent({
                type: 'RESET_MODULE_TYPE', entityType: 'moduleType', entityId: moduleType, entityLabel: moduleType,
                summary: `Type d'audit « ${moduleType} » réinitialisé`,
                metadata: { lieuxConcernes: snapshotData.length },
            });
            await logEcaFieldTraceCarryOver(ecaCarry, moduleType);

        } catch (error) {
            console.error(`Failed to reset module type ${moduleType}:`, error);
            throw error;
        }
    }),
    
    hardResetApplication: () => _exclusive(async () => {
        try {
            // Sauvegarde automatique avant suppression totale de la base.
            await backupBeforeReset('hard-reset');
            await db.delete();
            window.location.reload();
        } catch (error) {
            console.error("Failed to hard reset the application:", error);
            throw new Error("La réinitialisation forcée a échoué.");
        }
    }),
    
    handleResetAll: () => _exclusive(async () => {
        try {
            // Instantané capturé maintenant (avant effacement), écrit en
            // archive seulement après confirmation que le reset a réellement
            // eu lieu (voir plus bas) — même raison que handleResetCategory.
            const currentLieux = get().lieux;

            // Sauvegarde automatique avant effacement.
            await backupBeforeReset('reset-all');
            const initialData = await generateInitialLieuxDataAsync();
            // Corrections terrain ECA reportées (l'avancement, lui, repart de zéro).
            const ecaCarry = carryOverEcaFieldTracesForLieux(currentLieux, initialData);
            await db.lieux.clear();
            await db.lieux.bulkPut(initialData);
            await _recordChanges(currentLieux, initialData);
            set({
                lieux: initialData,
                activeFilter: 'ALL', activeAuditFilters: [], selectedLieuId: null, selectedModuleId: null, selectedStationId: null, selectedDirectionId: null, selectedDatId: null, selectedEquipmentId: null, selectedEcaId: null,
            });

            await saveHistoryEntry(
                `Historique Complet Réseau`,
                'GLOBAL',
                currentLieux,
                undefined
            );
            await logEvent({
                type: 'RESET_GLOBAL',
                summary: 'Réinitialisation complète du réseau',
                metadata: { lieuxConcernes: currentLieux.length },
            });
            await logEcaFieldTraceCarryOver(ecaCarry, 'réseau complet');
        } catch (error) {
            console.error("Failed to reset all data:", error);
            throw error;
        }
    }),

    handleBuildExchangeExport: async (agentName) => {
        setLocalAgentName(agentName);
        const file = await buildLocalExchangeFile(get().lieux, DATA_VERSION);
        await logEvent({
            type: 'EXPORT', entityType: 'exchange', entityId: file.exportId, entityLabel: agentName,
            summary: `Export des relevés — ${agentName} (${file.observations.length} observation${file.observations.length > 1 ? 's' : ''})`,
            metadata: { observations: file.observations.length, referentiel: file.referentiel.version },
        });
        return file;
    },

    handlePreviewExchange: (files) => previewExchangeFiles(files),

    handleConsolidateExchange: (files) => _exclusive(async () => {
        // Sauvegarde complète préalable dès que l'import apporte du nouveau :
        // l'historique est conservé, mais l'état courant peut changer.
        const preview = await previewExchangeFiles(files);
        if (preview.added.length) await backupBeforeReset('pre-consolidation');
        const outcome = await consolidateExchangeFiles(get().lieux, files);
        if (outcome.apply.changedLieuIds.size) set({ lieux: outcome.lieux });
        await logEvent({
            type: 'IMPORT', entityType: 'exchange',
            summary: `Consolidation multi-agents — ${files.length} fichier${files.length > 1 ? 's' : ''}, ${outcome.plan.added.length} observation(s) nouvelle(s), ${outcome.apply.updated} état(s) mis à jour`,
            metadata: { fichiers: files.length, nouvelles: outcome.plan.added.length, connues: outcome.plan.alreadyKnown, misesAJour: outcome.apply.updated },
        });
        return outcome;
    }),

    backupBeforeUpdate: async () => {
        // Copie relue obligatoire (aucun téléchargement de repli) ; la
        // rotation de la base de sauvegardes borne leur nombre — l'ancienne
        // sauvegarde de mise à jour n'est plus supprimée à la main.
        return backupBeforeReset('pre-update', { requireLocalCopy: true });
    },

    handleImportJsonData: (jsonString: string, options: { sourceBackupId?: string } = {}) => _exclusive(async () => {
        try {
            // 1. Parsing + validation COMPLÈTE (utils/importValidation.ts), formats
            //    v1 (lieux seuls) et v2 (complet). RÈGLE : un import au format
            //    ancien (sans signageReferences) ne touche JAMAIS au référentiel
            //    local — ni écrasement, ni régénération.
            const parsed = parseImportPayload(jsonString);
            const payload = parsed.signageReferences !== undefined
                ? { ...parsed, signageReferences: withPdqVitrophanieReference(parsed.signageReferences) }
                : parsed;

            // 2. Réconciliation et migrations EN MÉMOIRE, avant toute écriture :
            //    une erreur ici laisse la base strictement intacte (auparavant,
            //    elles s'exécutaient après le remplacement de la table lieux).
            //    Un import v1 (antérieur à Plans de quartier) ne porte aucun
            //    module PLAN_QUARTIER — ajouté ici (cf. reconcilePlanQuartier) ;
            //    un ancien export peut porter la cote T1 83 x 100, corrigée ici.
            const pdqReconciled = await reconcilePlanQuartier(payload.lieux);
            const finalLieux = pdqReconciled.lieux;
            migrateLineBExtensionFuture(finalLieux);
            migrateT1PlanQuartierDimensions(finalLieux);
            const arenesT1 = migrateArenesT1PlanQuartier(finalLieux);
            const arenesCognitive = migrateArenesCognitivePictograms(finalLieux);
            migrateCognitivePictogramAccessNames(finalLieux);
            const finalCheck = validateImportedLieux(finalLieux);
            if (!finalCheck.ok) throw new Error(`Données invalides après mise à niveau. ${finalCheck.error}`);

            // 3. Sauvegarde vérifiée des données actuelles, OBLIGATOIRE : sans
            //    elle, rien n'est remplacé. La source d'une restauration est
            //    protégée de la rotation — elle reste restaurable à l'identique.
            const backupId = await backupBeforeReset(options.sourceBackupId ? 'pre-restore' : 'pre-import', {
                requireLocalCopy: true,
                protectIds: options.sourceBackupId ? [options.sourceBackupId] : [],
            });
            if (!backupId) {
                throw new Error("Import annulé : les données actuelles n'ont pas pu être sauvegardées (stockage plein ou indisponible). Aucune donnée n'a été modifiée. Exportez vos données (.json) puis réessayez.");
            }

            // 4. Écriture unique, dans une seule transaction (lieux + référentiel).
            await applyImportPayload({ ...payload, lieux: finalLieux });
            await relinkPhotosToModule(pdqReconciled.moduleRenames);
            await logPlanQuartierSeedReport(pdqReconciled.seedReport);
            await logArenesT1PlanQuartierMigration(arenesT1);
            await logArenesCognitiveMigration(arenesCognitive);

            set({
                lieux: finalLieux,
                // Un import v2 remplace aussi signageReferences en base
                // (applyImportPayload) — sans cette ligne, le store restait sur
                // l'ancien référentiel jusqu'au prochain rechargement complet,
                // et les formulaires terrain (utils/effectiveAdhesives.ts) en
                // divergeaient silencieusement de ce qui venait d'être écrit
                // dans Dexie. Un import v1 (signageReferences absent) laisse
                // le référentiel courant strictement intact, comme prévu.
                ...(payload.signageReferences !== undefined ? { signageReferences: payload.signageReferences } : {}),
                selectedLieuId: null, selectedModuleId: null, selectedStationId: null, selectedDirectionId: null, selectedDatId: null, selectedEquipmentId: null, selectedEcaId: null,
            });
            await logEvent({
                type: 'IMPORT',
                summary: options.sourceBackupId
                    ? `Restauration d'une sauvegarde automatique — ${finalLieux.length} lieu${finalLieux.length > 1 ? 'x' : ''}`
                    : `Import d'une sauvegarde — ${finalLieux.length} lieu${finalLieux.length > 1 ? 'x' : ''}`,
                metadata: {
                    lieux: finalLieux.length,
                    referentiel: payload.signageReferences !== undefined,
                    sauvegardePrealable: backupId,
                    ...(options.sourceBackupId ? { source: options.sourceBackupId } : {}),
                },
            });
        } catch (error) {
            console.error("Échec de l'importation :", error);
            throw error;
        }
    }),

    handleRestoreBackup: async (backupId: string) => {
        const json = await readBackupJson(backupId);
        if (!json) throw new Error('Sauvegarde introuvable : elle a peut-être été supprimée.');
        await get().handleImportJsonData(json, { sourceBackupId: backupId });
    },
}});

// Persistance de la position de navigation (reprise après interruption,
// Lot 2.4) : enregistrée dès qu'un des 8 identifiants de sélection change —
// jamais à chaque frappe (les mutations de champs, via _updateLieu, ne
// touchent aucune de ces clés). Abonnement unique, module-level : le store
// est un singleton importé une seule fois, cette souscription vit donc
// pendant toute la durée de vie de l'application.
useAuditStore.subscribe((state, prevState) => {
    const navChanged = NAV_KEYS.some(key => state[key] !== prevState[key]);
    if (!navChanged) return;
    saveNavigationSelection({
        selectedLieuId: state.selectedLieuId,
        selectedModuleId: state.selectedModuleId,
        selectedStationId: state.selectedStationId,
        selectedDirectionId: state.selectedDirectionId,
        selectedDatId: state.selectedDatId,
        selectedPrZoneId: state.selectedPrZoneId,
        selectedEquipmentId: state.selectedEquipmentId,
        selectedEcaId: state.selectedEcaId,
    });
});

export default useAuditStore;