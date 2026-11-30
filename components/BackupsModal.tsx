import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DatabaseBackup, Download, Upload, X } from 'lucide-react';
import ConfirmationModal from './ConfirmationModal';
import { BackupMeta, listBackups, readBackupJson } from '../utils/backups';

// Liste des sauvegardes automatiques (utils/backups.ts) : chaque ligne est
// une sauvegarde réellement présente — date, motif et contenu correspondent
// toujours à ce qui sera restauré. Utilisée depuis le menu Sauvegarde et
// depuis l'écran « Chargement impossible » (restauration sans charger les
// données d'audit).

const SCOPE_LABELS: Record<string, string> = {
    'pre-import': 'Avant import',
    'pre-restore': 'Avant restauration',
    'reset-all': 'Avant réinitialisation complète',
    'hard-reset': 'Avant réinitialisation forcée',
    'pre-consolidation': 'Avant consolidation multi-agents',
    'pre-update': "Avant mise à jour de l'application",
    'eca-source-alignment': 'Avant alignement des valideurs',
    ancien: 'Ancienne sauvegarde',
};
export const backupScopeLabel = (scope: string) => SCOPE_LABELS[scope] ?? scope;

export const formatBackupDate = (iso: string) =>
    new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const formatSize = (chars: number) => `${(chars / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`;

/** Téléchargement du contenu exact d'une sauvegarde (peu fiable en PWA iOS :
 *  complément, jamais la seule copie). */
export const downloadBackup = async (backup: BackupMeta) => {
    const json = await readBackupJson(backup.id);
    if (!json) throw new Error('Sauvegarde introuvable.');
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `backup-audit-${backup.scope}-${backup.createdAt.slice(0, 16).replace(/[:T]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};

interface BackupsModalProps {
    isOpen: boolean;
    onClose: () => void;
    /** Restaure une sauvegarde précise (store.handleRestoreBackup). */
    onRestore: (backupId: string) => Promise<void>;
    /** Import d'un fichier .json (écran d'erreur uniquement). */
    onImportFile?: (json: string) => Promise<void>;
    /** Appelé après une restauration réussie. */
    onRestored?: () => void;
}

const BackupsModal: React.FC<BackupsModalProps> = ({ isOpen, onClose, onRestore, onImportFile, onRestored }) => {
    const [backups, setBackups] = useState<BackupMeta[] | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [rowError, setRowError] = useState<string | null>(null);
    const [target, setTarget] = useState<BackupMeta | null>(null);
    const [fileContent, setFileContent] = useState<string | null>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    const fileRef = useRef<HTMLInputElement>(null);

    const refresh = useCallback(() => {
        setLoadError(null);
        listBackups().then(setBackups, (e: unknown) => {
            setBackups([]);
            setLoadError(e instanceof Error ? e.message : 'Lecture des sauvegardes impossible.');
        });
    }, []);

    useEffect(() => {
        if (!isOpen) return;
        setRowError(null);
        refresh();
        const previous = document.activeElement as HTMLElement | null;
        closeRef.current?.focus();
        return () => { previous?.focus?.(); };
    }, [isOpen, refresh]);

    if (!isOpen) return null;

    const nested = !!target || !!fileContent;
    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (nested) return;
        if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
        if (e.key !== 'Tab' || !panelRef.current) return;
        const focusables = Array.from(panelRef.current.querySelectorAll<HTMLElement>('button:not([disabled])'));
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) return;
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };

    const handleDownload = (b: BackupMeta) => {
        setRowError(null);
        downloadBackup(b).catch((e: unknown) => setRowError(e instanceof Error ? e.message : 'Téléchargement impossible.'));
    };

    const handleFile = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        file.text().then(setFileContent, () => setRowError('Lecture du fichier impossible.'));
    };

    return (
        <>
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 dark:bg-black/80" onClick={() => { if (!nested) onClose(); }}>
                <div
                    ref={panelRef}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="backups-title"
                    onKeyDown={handleKeyDown}
                    onClick={e => e.stopPropagation()}
                    className="w-full max-w-2xl max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-white text-left shadow-2xl ring-1 ring-slate-900/10 dark:bg-slate-800 dark:ring-slate-700"
                >
                    <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-700">
                        <div className="flex items-center gap-3">
                            <DatabaseBackup className="h-5 w-5 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                            <div>
                                <h2 id="backups-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">Sauvegardes automatiques</h2>
                                <p className="text-xs text-slate-500 dark:text-slate-400">Enregistrées sur cet appareil avant chaque import, restauration, réinitialisation ou mise à jour.</p>
                            </div>
                        </div>
                        <button ref={closeRef} type="button" onClick={onClose} aria-label="Fermer" className="inline-flex h-11 w-11 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 dark:text-slate-400 dark:hover:bg-slate-700">
                            <X className="h-5 w-5" aria-hidden="true" />
                        </button>
                    </div>

                    <div className="px-5 py-4">
                        {backups === null && <p className="text-sm text-slate-500 dark:text-slate-400" role="status">Chargement…</p>}
                        {loadError && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-900/30 dark:text-red-200">{loadError}</p>}
                        {rowError && <p role="alert" className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-900/30 dark:text-red-200">{rowError}</p>}
                        {backups && backups.length === 0 && !loadError && (
                            <p className="text-sm text-slate-500 dark:text-slate-400">Aucune sauvegarde automatique sur cet appareil.</p>
                        )}
                        {backups && backups.length > 0 && (
                            <ul className="divide-y divide-slate-200 dark:divide-slate-700" data-testid="backups-list">
                                {backups.map(b => (
                                    <li key={b.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between" data-backup-id={b.id}>
                                        <div className="min-w-0">
                                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{formatBackupDate(b.createdAt)}</p>
                                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                                {backupScopeLabel(b.scope)} · {b.lieuxCount} lieu{b.lieuxCount > 1 ? 'x' : ''} · {formatSize(b.size)}
                                            </p>
                                        </div>
                                        <div className="flex shrink-0 gap-2">
                                            <button type="button" onClick={() => handleDownload(b)} className="inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-medium text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 dark:text-slate-200 dark:ring-slate-600 dark:hover:bg-slate-700">
                                                <Download className="h-4 w-4" aria-hidden="true" />Télécharger
                                            </button>
                                            <button type="button" onClick={() => setTarget(b)} className="inline-flex min-h-11 items-center gap-2 rounded-md bg-teal-700 px-3 text-sm font-semibold text-white hover:bg-teal-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-800">
                                                <Upload className="h-4 w-4" aria-hidden="true" />Restaurer
                                            </button>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>

                    {onImportFile && (
                        <div className="border-t border-slate-200 px-5 py-4 dark:border-slate-700">
                            <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={handleFile} />
                            <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-medium text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 dark:text-slate-200 dark:ring-slate-600 dark:hover:bg-slate-700">
                                <Upload className="h-4 w-4" aria-hidden="true" />Restaurer un fichier de sauvegarde (.json)
                            </button>
                        </div>
                    )}
                </div>
            </div>

            <ConfirmationModal
                isOpen={!!target}
                onClose={() => setTarget(null)}
                onConfirm={async () => {
                    if (!target) return;
                    await onRestore(target.id);
                    setTarget(null);
                    onRestored?.();
                    onClose();
                }}
                title="Restaurer cette sauvegarde"
                message={target ? `Sauvegarde : ${formatBackupDate(target.createdAt)} — ${backupScopeLabel(target.scope)}\nLes données actuelles seront remplacées. Elles sont d'abord sauvegardées ; vous pourrez revenir en arrière depuis cette liste.` : ''}
                confirmLabel="Restaurer"
                isDestructive
            />
            <ConfirmationModal
                isOpen={!!fileContent}
                onClose={() => setFileContent(null)}
                onConfirm={async () => {
                    if (!fileContent || !onImportFile) return;
                    await onImportFile(fileContent);
                    setFileContent(null);
                    onRestored?.();
                    onClose();
                }}
                title="Restaurer ce fichier"
                message="Les données actuelles seront remplacées par celles du fichier. Elles sont d'abord sauvegardées sur cet appareil."
                confirmLabel="Restaurer"
                isDestructive
            />
        </>
    );
};

export default BackupsModal;
