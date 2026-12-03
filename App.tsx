import React, { useEffect, useMemo, useState, Suspense } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { LogOut } from 'lucide-react';
import { pageVariants } from './hooks/motion/transitions';
import useAuditStore from './store';
import { preloadCognitivePictograms } from './utils/cognitivePictogramPreload';
import Login from './components/Login';
import AppRouter, { selectRouterStoreActions } from './components/AppRouter';
import { useShallow } from 'zustand/react/shallow';
import { Breadcrumbs } from './components/Breadcrumbs';
import { AuditModuleType, Pr, EcaData, ModeData, Station, Direction, DAT } from './types';
import ConfirmationModal from './components/ConfirmationModal';
import ReminderModal from './components/ReminderModal';
import AboutModal from './components/AboutModal';
import ErrorBoundary from './components/ErrorBoundary';
import BackupsModal from './components/BackupsModal';
import { Toaster } from 'react-hot-toast';
import { useAppHandlers } from './hooks/useAppHandlers';

// A simple loading spinner component
const Loader: React.FC = () => (
  <div className="flex items-center justify-center min-h-screen bg-slate-50 dark:bg-slate-900" role="status" aria-live="polite">
    <div className="animate-spin rounded-full h-32 w-32 border-t-2 border-b-2 border-teal-500" aria-label="Chargement en cours..."></div>
  </div>
);

// Écran affiché quand store.init() a échoué à charger les données — sans lui,
// cet échec passait inaperçu et l'utilisateur atterrissait sur un tableau de
// bord vide, indiscernable d'un réseau réellement sans lieu (cf. store.ts::init).
// La restauration y reste accessible (B2) : les sauvegardes automatiques vivent
// dans une base distincte (utils/backups.ts), lisible même quand les données
// d'audit ne se chargent plus. Après restauration, rechargement complet.
const InitErrorScreen: React.FC<{ message: string }> = ({ message }) => {
  const [isBackupsOpen, setIsBackupsOpen] = useState(false);
  const handleRestoreBackup = useAuditStore(s => s.handleRestoreBackup);
  const handleImportJsonData = useAuditStore(s => s.handleImportJsonData);
  return (
    <div className="flex items-center justify-center min-h-screen bg-slate-50 dark:bg-slate-900 p-8">
      <div className="max-w-md text-center" role="alert">
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100 mb-2">Chargement impossible</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mb-6">{message}</p>
        <div className="flex flex-col items-center justify-center gap-3 sm:flex-row">
          <button
            onClick={() => window.location.reload()}
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 transition-colors"
          >
            Réessayer
          </button>
          <button
            onClick={() => setIsBackupsOpen(true)}
            className="inline-flex min-h-11 items-center gap-2 rounded-md px-4 py-2.5 text-sm font-medium text-teal-800 ring-1 ring-inset ring-teal-700 hover:bg-teal-50 dark:text-teal-300 dark:ring-teal-400 dark:hover:bg-slate-800 transition-colors"
          >
            Restaurer une sauvegarde
          </button>
        </div>
      </div>
      <BackupsModal
        isOpen={isBackupsOpen}
        onClose={() => setIsBackupsOpen(false)}
        onRestore={handleRestoreBackup}
        onImportFile={json => handleImportJsonData(json)}
        onRestored={() => window.location.reload()}
      />
    </div>
  );
};

// New success animation component as requested by the user.
const SuccessAnimation: React.FC = () => (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[9999]">
        <style>
            {`
            @keyframes fill-circle {
                to { stroke-dashoffset: 0; }
            }
            @keyframes draw-check {
                to { stroke-dashoffset: 0; }
            }
            `}
        </style>
        <svg className="w-32 h-32" viewBox="0 0 120 120">
            {/* Circle background */}
            <circle cx="60" cy="60" r="54" fill="none" stroke="#e0e0e0" strokeOpacity="0.5" strokeWidth="8" />

            {/* Animated filling circle. */}
            <circle
                className="text-teal-700 dark:text-teal-500"
                cx="60"
                cy="60"
                r="54"
                fill="none"
                stroke="currentColor"
                strokeWidth="8"
                strokeLinecap="round"
                transform="rotate(-90 60 60)"
                style={{
                    strokeDasharray: 339.292,
                    strokeDashoffset: 339.292,
                    animation: 'fill-circle 1s ease-in-out 0.2s forwards',
                }}
            />

            {/* Hand-drawn-style checkmark path */}
            <path
                d="M 38 62 L 55 78 L 82 50"
                fill="none"
                stroke="white"
                strokeWidth="10"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{
                    strokeDasharray: 100,
                    strokeDashoffset: 100,
                    animation: 'draw-check 0.5s ease-in-out 1.2s forwards',
                }}
            />
        </svg>
    </div>
);

const App: React.FC = () => {
    const [isLogoutModalOpen, setIsLogoutModalOpen] = useState(false);
    const [isAboutModalOpen, setIsAboutModalOpen] = useState(false);
    
    // Sélecteurs ciblés : App ne se re-rend que pour l'état qu'elle affiche
    // ou transmet (lieux, référentiel, sélection, indicateurs d'écran) —
    // pas pour la recherche du tableau de bord, les filtres d'audit, le thème…
    const store = useAuditStore(useShallow(s => ({
        init: s.init, login: s.login, logout: s.logout, navigate: s.navigate,
        isLoading: s.isLoading, initError: s.initError, isAuthenticated: s.isAuthenticated,
        isStatsViewActive: s.isStatsViewActive, isSignaletiqueActive: s.isSignaletiqueActive,
        lieux: s.lieux, signageReferences: s.signageReferences, activeFilter: s.activeFilter,
        selectedLieuId: s.selectedLieuId, selectedModuleId: s.selectedModuleId,
        selectedStationId: s.selectedStationId, selectedDirectionId: s.selectedDirectionId,
        selectedDatId: s.selectedDatId, selectedPrZoneId: s.selectedPrZoneId,
        selectedEquipmentId: s.selectedEquipmentId, selectedEcaId: s.selectedEcaId,
    })));
    const routerActions = useAuditStore(useShallow(selectRouterStoreActions));

    // Initialize data on app load
    useEffect(() => {
        console.log(
            "%cAuditRef %c- Propriété de Florent Perez.",
            "color: #6366F1; font-weight: bold; font-size: 1.2em;",
            "color: initial; font-weight: normal; font-size: 1em;"
        );
        console.log("Contact: florent.perez@tisseo.fr ou 72 76");
        store.init();
    }, [store.init]);

    // Pictogrammes cognitifs gardés en mémoire pour la session (affichage
    // hors connexion des cartes et en-têtes) ; complété au retour du réseau.
    useEffect(() => {
        if (!store.isAuthenticated) return;
        const preload = () => { void preloadCognitivePictograms(); };
        preload();
        window.addEventListener('online', preload);
        return () => window.removeEventListener('online', preload);
    }, [store.isAuthenticated]);

    // FIX: Correctly destructure the return value of useAppHandlers. The original error was caused by a type inference failure within the hook itself, which is now fixed.
    const {
        showSuccessAnimation,
        handlers,
        modalState,
    } = useAppHandlers();
    
    // --- Data selection logic using useMemo for performance ---
    const selectedLieu = useMemo(() => store.lieux.find(l => l.id === store.selectedLieuId), [store.lieux, store.selectedLieuId]);
    const selectedModule = useMemo(() => selectedLieu?.modules.find(m => m.id === store.selectedModuleId), [selectedLieu, store.selectedModuleId]);
    
    // DAT/Signaletique flow data
    const selectedStation = useMemo(() => {
        if (!selectedLieu || !store.selectedStationId) return null;
        
        // Prioritize the station from the currently selected module if it's a DAT or SIGNALETIQUE module
        if (selectedModule?.type === AuditModuleType.DAT || selectedModule?.type === AuditModuleType.SIGNALETIQUE) {
            const modeData = selectedModule.data as ModeData;
            const station = modeData.stations.find((s: Station) => s.id === store.selectedStationId);
            if (station) return station;
        }

        // Fallback: Find the station in any module that has stations (DAT or SIGNALETIQUE)
        for (const module of selectedLieu.modules) {
            if (module.type === AuditModuleType.DAT || module.type === AuditModuleType.SIGNALETIQUE) {
                const modeData = module.data as ModeData;
                const station = modeData.stations.find((s: Station) => s.id === store.selectedStationId);
                if (station) return station;
            }
        }
        return null;
    }, [selectedLieu, selectedModule, store.selectedStationId]);

    const selectedDirection = useMemo(() => {
        if (!selectedStation || !store.selectedDirectionId) return null;
        return selectedStation.directions.find((d: Direction) => d.id === store.selectedDirectionId);
    }, [selectedStation, store.selectedDirectionId]);
    const selectedDat = useMemo(() => selectedDirection?.dats.find((d: DAT) => d.id === store.selectedDatId), [selectedDirection, store.selectedDatId]);

    // P+R flow data
    const selectedPrData = useMemo(() => (selectedModule?.type === AuditModuleType.PR ? selectedModule.data as Pr : null), [selectedModule]);
    const selectedPrZone = useMemo(() => selectedPrData?.zones.find(z => z.id === store.selectedPrZoneId), [selectedPrData, store.selectedPrZoneId]);
    const selectedEquipment = useMemo(() => selectedPrZone?.equipments.find(e => e.id === store.selectedEquipmentId), [selectedPrZone, store.selectedEquipmentId]);

    // ECA flow data
    const selectedEcaData = useMemo(() => (selectedModule?.type === AuditModuleType.ECA ? selectedModule.data as EcaData : null), [selectedModule]);
    const selectedEca = useMemo(() => selectedEcaData?.ecas.find(e => e.id === store.selectedEcaId), [selectedEcaData, store.selectedEcaId]);

    const handleLogoutConfirm = () => {
        store.logout();
        setIsLogoutModalOpen(false);
    };

    // --- Render logic ---
    if (store.isLoading) {
        return <Loader />;
    }

    if (store.initError) {
        return <InitErrorScreen message={store.initError} />;
    }

    if (!store.isAuthenticated) {
        return <Login onLoginSuccess={store.login} />;
    }
    
    return (
        <main className="bg-slate-50 dark:bg-slate-900 min-h-screen flex flex-col">
            {showSuccessAnimation && <SuccessAnimation />}
            <Toaster position="top-center" reverseOrder={false} toastOptions={{ style: { background: 'transparent', boxShadow: 'none', padding: 0 } }} />
            <div className="w-full max-w-7xl mx-auto px-2 sm:px-4 lg:px-8 py-6 flex-grow">
              <ErrorBoundary>
                <div className="mb-6">
                    <Breadcrumbs
                        isStatsPage={store.isStatsViewActive}
                        lieu={selectedLieu}
                        module={selectedModule}
                        station={selectedStation}
                        direction={selectedDirection}
                        dat={selectedDat}
                        prZone={selectedPrZone}
                        equipment={selectedEquipment}
                        eca={selectedEca}
                        onNavigate={store.navigate}
                    />
                </div>
                 <Suspense fallback={<Loader />}>
                  <AnimatePresence mode="wait">
                    <motion.div
                        key={`${store.isStatsViewActive}|${store.selectedLieuId}|${store.selectedModuleId}|${store.selectedStationId}|${store.selectedDirectionId}|${store.selectedDatId}|${store.selectedPrZoneId}|${store.selectedEquipmentId}|${store.selectedEcaId}|${store.isSignaletiqueActive}`}
                        variants={pageVariants}
                        initial="initial"
                        animate="enter"
                        exit="exit"
                    >
                    <AppRouter
                        isStatsViewActive={store.isStatsViewActive}
                        isSignaletiqueActive={store.isSignaletiqueActive}
                        // Pass selected data
                        lieux={store.lieux}
                        selectedLieu={selectedLieu}
                        selectedModule={selectedModule}
                        selectedStation={selectedStation}
                        selectedDirection={selectedDirection}
                        selectedDat={selectedDat}
                        selectedPrZone={selectedPrZone}
                        selectedEquipment={selectedEquipment}
                        selectedEca={selectedEca}
                        signageReferences={store.signageReferences}
                        activeFilter={store.activeFilter}
                        {...routerActions}
                        // Pass request handlers separately from the hook
                        handleResetDatRequest={() => handlers.handleResetDatRequest(selectedDat)}
                        handleResetPrAdhesiveRequest={() => handlers.handleResetPrAdhesiveRequest(selectedEquipment)}
                        handleResetEcaAdhesiveRequest={() => handlers.handleResetEcaAdhesiveRequest(selectedEca)}
                        handleResetPmrFloorAdhesiveRequest={() => handlers.handleResetPmrFloorAdhesiveRequest(selectedModule)}
                        handleResetCognitivePictogramRequest={() => handlers.handleResetCognitivePictogramRequest(selectedModule)}
                        handleResetSignaletiqueRequest={() => handlers.handleResetSignaletiqueRequest(selectedStation)}
                        handleResetPlanQuartierRequest={() => handlers.handleResetPlanQuartierRequest(selectedModule)}
                        onPhotoNoteChange={handlers.handleSignaletiquePhotoNoteChange}
                        onPhotoRotationChange={handlers.handleSignaletiquePhotoRotationChange}
                        onFieldChange={handlers.handleSignaletiqueFieldChange}
                        onExportByCategory={handlers.handleExportByCategory}
                        onExportByModuleType={handlers.handleExportByModuleType}
                        onExportAll={handlers.handleExportAll}
                        onExportCurrentView={handlers.handleExportCurrentView}
                        onExportJson={handlers.handleExportJson}
                        onImportJson={handlers.handleImportJson}
                        onResetCategory={handlers.handleResetCategoryRequest}
                        onResetByModuleType={handlers.handleResetByModuleTypeRequest}
                        onResetAll={handlers.handleResetAllRequest}
                        onRequestLogout={() => setIsLogoutModalOpen(true)}
                    />
                    </motion.div>
                  </AnimatePresence>
                </Suspense>
              </ErrorBoundary>
            </div>
      <footer className="text-center py-8 text-slate-500 dark:text-slate-400 text-[10px] font-light tracking-wider uppercase">
        <p>
          AuditRef &copy; {new Date().getFullYear()} - Tous droits réservés |{" "}
          <a
            href="mailto:florent.perez@tisseo.fr"
            className="text-teal-700 hover:underline font-normal dark:text-teal-500"
          >
            Contact
          </a>{" "}
          | 72 76 |{" "}
          <button
            onClick={() => setIsAboutModalOpen(true)}
            className="text-teal-700 hover:underline font-normal uppercase tracking-wider dark:text-teal-500"
          >
            À propos
          </button>
        </p>
      </footer>
      <AboutModal isOpen={isAboutModalOpen} onClose={() => setIsAboutModalOpen(false)} />
             <ConfirmationModal
                isOpen={isLogoutModalOpen}
                onClose={() => setIsLogoutModalOpen(false)}
                onConfirm={handleLogoutConfirm}
                title="Déconnexion"
                message="Voulez-vous vraiment vous déconnecter ?"
                mainIcon={
                    <div className="mx-auto flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-teal-50 dark:bg-teal-900/30 sm:mx-0 sm:h-10 sm:w-10">
                        <LogOut className="h-5 w-5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                    </div>
                }
                confirmButtonClass="inline-flex w-full justify-center rounded-md bg-teal-700 px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 sm:ml-3 sm:w-auto"
                confirmLabel="Se déconnecter"
            />
            {modalState.reminderOptions && modalState.pendingExport && (
                 <ReminderModal
                    isOpen={modalState.isReminderModalOpen}
                    onClose={modalState.handleCancelExport}
                    onConfirm={modalState.handleConfirmAndGenerateReminder}
                    onSkip={modalState.handleSkipReminderAndExport}
                    fileName={modalState.pendingExport.fileName}
                    initialDate={modalState.reminderOptions.initialDate}
                    titlePrefix={modalState.reminderOptions.titlePrefix}
                    titleSubject={modalState.reminderOptions.titleSubject}
                    reminderDescription={modalState.reminderOptions.reminderDescription}
                    categoryConfig={modalState.pendingExport.categoryConfig}
                />
            )}
        </main>
    );
};

export default App;