import React, { useMemo, useState } from 'react';
import { pdqSharedOwnerLine } from '../utils/pdqSharedStations';
import { AuditModule, AdhesiveStatus, PlanQuartierData, PlanQuartierOccurrence, SignageReference, SignageSupport, SignageDimensions } from '../types';
import { CheckCircle2, XCircle, AlertTriangle, Trash2, PlusCircle, History, RotateCcw, ShieldCheck, Ruler } from 'lucide-react';
import AuditFormLayout from './AuditFormLayout';
import { ModuleIcon } from './ModuleIcon';
import { ReferenceVisual } from './ReferenceVisual';
import { formatDimensions, STATUS_LABELS } from './cockpit/labels';
import ConfirmDeleteModal from './ConfirmDeleteModal';
import { isInventoryConfirmed, inventoryNeedsReconfirmation } from '../utils/pdqInventory';

interface PlanQuartierAuditFormProps {
  module: AuditModule;
  signageReferences: SignageReference[];
  onAddOccurrence: (input: { modelId?: string; adHocLabel?: string; adHocSupport?: SignageSupport; location?: string }) => void;
  onRemoveOccurrence: (occurrenceId: string) => void | Promise<unknown>;
  onStatusChange: (occurrenceId: string, status: AdhesiveStatus) => void;
  onOccurrenceCommentChange: (occurrenceId: string, comment: string) => void;
  onLocationChange: (occurrenceId: string, location: string) => void;
  onMeasuredDimensionsChange: (occurrenceId: string, dimensions: SignageDimensions | undefined) => void;
  onNewConstat: (occurrenceId: string) => void;
  onConfirmInventory: (note?: string) => void | Promise<unknown>;
  onReopenInventory: () => void | Promise<unknown>;
  onCommentChange: (comment: string) => void;
  onReset: () => void;
  onBack: () => void;
}

const STATUS_BUTTONS: { status: AdhesiveStatus; label: string; Icon: typeof CheckCircle2; activeClass: string; idleClass: string }[] = [
  { status: AdhesiveStatus.OK, label: 'OK', Icon: CheckCircle2,
    activeClass: 'bg-teal-700 text-white shadow-sm dark:bg-teal-700',
    idleClass: 'bg-white text-teal-700 ring-1 ring-inset ring-teal-500 hover:bg-teal-50 dark:bg-slate-700/50 dark:text-teal-300 dark:ring-slate-600 dark:hover:bg-slate-700' },
  { status: AdhesiveStatus.Absent, label: 'Absent', Icon: XCircle,
    activeClass: 'bg-red-600 text-white shadow-sm dark:bg-red-600',
    idleClass: 'bg-white text-red-700 ring-1 ring-inset ring-red-600 hover:bg-red-50 dark:bg-slate-700/50 dark:text-red-300 dark:ring-slate-600 dark:hover:bg-slate-700' },
  { status: AdhesiveStatus.ToBeReplaced, label: 'À remplacer', Icon: AlertTriangle,
    activeClass: 'bg-amber-700 text-white shadow-sm',
    idleClass: 'bg-white text-amber-700 ring-1 ring-inset ring-amber-500 hover:bg-amber-50 dark:bg-slate-700/50 dark:text-amber-300 dark:ring-slate-600 dark:hover:bg-slate-700' },
  // Pas de statut "Non applicable" ici : une occurrence n'existe que si
  // l'exemplaire est réellement présent — si l'audit ne s'applique pas à
  // cet endroit, l'occurrence n'est simplement pas créée.
];

// Modèles à quantité connue et fermée (donnée directement par l'exploitant,
// jamais un recensement encore ouvert) : pas de champ Emplacement ni de date
// de constat/recensement — juste le statut et un commentaire éventuel.
const FIXED_COUNT_MODEL_IDS = new Set(['pem3d-120x80']);

const SUPPORT_OPTIONS: SignageSupport[] = ['plastifie', 'adhesif', 'dibond', 'pvc', 'vitrophanie', 'autre'];

const formatDate = (iso: string): string => {
  try {
    return new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch {
    return iso;
  }
};

const PlanQuartierAuditForm: React.FC<PlanQuartierAuditFormProps> = (props) => {
  const {
    module, signageReferences, onAddOccurrence, onRemoveOccurrence, onStatusChange, onOccurrenceCommentChange,
    onLocationChange, onMeasuredDimensionsChange, onNewConstat, onConfirmInventory, onReopenInventory, onCommentChange, onReset, onBack,
  } = props;
  const data = module.data as PlanQuartierData;
  const sharedOwner = pdqSharedOwnerLine(module.line, data.stationName);

  // Catalogue figé (signageReferences, scope PDQ) — jamais administrable
  // depuis cet écran, cf. types.ts en-tête.
  const models = useMemo(
    () => signageReferences.filter(r => r.scope.auditType === 'PDQ' && !r.isDisabled),
    [signageReferences]
  );

  const occurrencesByModel = useMemo(() => {
    const map = new Map<string, PlanQuartierOccurrence[]>();
    for (const occ of data.occurrences) {
      if (!occ.modelId) continue;
      const list = map.get(occ.modelId) ?? [];
      list.push(occ);
      map.set(occ.modelId, list);
    }
    return map;
  }, [data.occurrences]);

  const adHocOccurrences = useMemo(
    () => data.occurrences.filter(occ => !occ.modelId),
    [data.occurrences]
  );

  // Ratio sur les exemplaires réellement contrôlés — un exemplaire connu dès
  // le premier recensement (statut Non contrôlé) ne compte pas comme audité
  // tant que son état réel n'a pas été renseigné sur le terrain.
  const relevantOccurrences = data.occurrences.filter(o => o.status !== AdhesiveStatus.NotApplicable);
  const progress = relevantOccurrences.length > 0
    ? (relevantOccurrences.filter(o => o.status !== AdhesiveStatus.NotChecked).length / relevantOccurrences.length) * 100
    : (data.inventoryConfirmedAt || data.lastCheckedAt ? 100 : 0);

  // Exhaustivité de l'inventaire de la station : notion distincte de la
  // progression des contrôles (barre de progression ci-dessus).
  const inventoryConfirmed = isInventoryConfirmed(data);
  const needsReconfirm = inventoryNeedsReconfirmation(data);
  const [askConfirmInventory, setAskConfirmInventory] = useState(false);
  const [showAbsentModels, setShowAbsentModels] = useState(false);
  const absentModels = inventoryConfirmed ? models.filter(r => !(occurrencesByModel.get(r.id)?.length)) : [];
  const listedModels = inventoryConfirmed ? models.filter(r => !!occurrencesByModel.get(r.id)?.length) : models;

  const [expandedHistory, setExpandedHistory] = useState<Record<string, boolean>>({});
  const [showAdHocForm, setShowAdHocForm] = useState(false);
  const [adHocLabel, setAdHocLabel] = useState('');
  // Exemplaire à retirer : confirmé par la fenêtre commune de suppression.
  const [occToRemove, setOccToRemove] = useState<{ id: string; label: string } | null>(null);
  const [adHocSupport, setAdHocSupport] = useState<SignageSupport>('autre');
  const [adHocLocation, setAdHocLocation] = useState('');

  const handleAddAdHoc = () => {
    if (!adHocLabel.trim()) return;
    onAddOccurrence({ adHocLabel, adHocSupport, location: adHocLocation });
    setAdHocLabel('');
    setAdHocLocation('');
    setShowAdHocForm(false);
  };

  const renderOccurrence = (occ: PlanQuartierOccurrence, refLabel: string, simplified: boolean = false) => {
    const isBlank = occ.status === AdhesiveStatus.NotChecked && !occ.comment && !occ.measuredDimensions
      && (occ.previousConstats ?? []).length === 0;
    const history = occ.previousConstats ?? [];
    const historyOpen = !!expandedHistory[occ.id];

    return (
      <li key={occ.id} className="p-6 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="flex-1 min-w-0">
            {!simplified && (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={occ.location ?? ''}
                  onChange={(e) => onLocationChange(occ.id, e.target.value)}
                  placeholder="Emplacement (ex. Quai direction X)"
                  className="text-sm font-medium text-slate-800 dark:text-slate-100 bg-transparent border-b border-dashed border-slate-300 dark:border-slate-600 focus:outline-none focus:border-teal-500 py-0.5"
                />
                {isBlank && (
                  <button
                    onClick={() => setOccToRemove({ id: occ.id, label: [refLabel, occ.location?.trim()].filter(Boolean).join(' — ') })}
                    className="p-1 rounded text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 dark:text-slate-400"
                    title="Retirer (erreur de saisie — aucun constat encore saisi)"
                    aria-label="Retirer cet exemplaire"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}
            {!simplified && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Constat du {formatDate(occ.constatedAt)} · recensé le {formatDate(occ.discoveredAt)}
                {history.length > 0 && (
                  <button
                    onClick={() => setExpandedHistory(prev => ({ ...prev, [occ.id]: !prev[occ.id] }))}
                    className="ml-2 inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 hover:underline"
                  >
                    <History className="w-3.5 h-3.5" /> Historique ({history.length})
                  </button>
                )}
              </p>
            )}
            {simplified && history.length > 0 && (
              <button
                onClick={() => setExpandedHistory(prev => ({ ...prev, [occ.id]: !prev[occ.id] }))}
                className="inline-flex items-center gap-1 text-xs text-teal-700 dark:text-teal-400 hover:underline"
              >
                <History className="w-3.5 h-3.5" /> Historique ({history.length})
              </button>
            )}
            {historyOpen && (
              <ul className="mt-2 space-y-1 border-l-2 border-slate-200 dark:border-slate-700 pl-3">
                {[...history].reverse().map((c, i) => (
                  <li key={i} className="text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-semibold">{formatDate(c.constatedAt)}</span> — {STATUS_LABELS[c.status] ?? c.status}
                    {c.comment && <span className="italic"> · {c.comment}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex-shrink-0 flex items-center flex-wrap justify-start sm:justify-end gap-3">
            {STATUS_BUTTONS.map(({ status, label, Icon, activeClass, idleClass }) => (
              <button
                key={status}
                onClick={() => onStatusChange(occ.id, occ.status === status ? AdhesiveStatus.NotChecked : status)}
                className={`flex items-center justify-center px-3 py-1.5 text-sm font-normal rounded-md transition-all duration-75 active:scale-95 whitespace-nowrap ${occ.status === status ? activeClass : idleClass}`}
              >
                <Icon className="w-5 h-5 mr-2" /> {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 pt-4 border-t border-dashed border-gray-200 dark:border-slate-700">
          <textarea
            value={occ.comment ?? ''}
            onChange={(e) => onOccurrenceCommentChange(occ.id, e.target.value)}
            placeholder="Commentaire sur cet exemplaire (facultatif)..."
            rows={1}
            className="w-full text-sm bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-md p-2 resize-none focus:outline-none focus:ring-1 focus:ring-teal-500"
          />
          <div className="flex flex-wrap items-center gap-3 mt-3">
            <label className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <Ruler className="w-3.5 h-3.5" /> Mesure particulière :
            </label>
            <input
              type="text"
              defaultValue={occ.measuredDimensions ? `${occ.measuredDimensions.width ?? ''}x${occ.measuredDimensions.height ?? ''}` : ''}
              placeholder={`ex. ${refLabel.includes('78') ? '78x119' : '78x100'}`}
              onBlur={(e) => {
                const m = e.target.value.trim().match(/^(\d+(?:[.,]\d+)?)\s*[xX]\s*(\d+(?:[.,]\d+)?)$/);
                if (!m) { if (!e.target.value.trim()) onMeasuredDimensionsChange(occ.id, undefined); return; }
                onMeasuredDimensionsChange(occ.id, { width: parseFloat(m[1].replace(',', '.')), height: parseFloat(m[2].replace(',', '.')), unit: 'cm' });
              }}
              className="text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-2 py-1 w-28 focus:outline-none focus:ring-1 focus:ring-teal-500"
            />
            <button
              onClick={() => onNewConstat(occ.id)}
              disabled={occ.status === AdhesiveStatus.NotChecked}
              className="flex items-center justify-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600 disabled:opacity-40 disabled:cursor-not-allowed"
              title={occ.status === AdhesiveStatus.NotChecked ? 'Aucun constat à archiver pour l\'instant' : 'Archiver ce constat et démarrer un nouveau relevé'}
            >
              <RotateCcw className="w-4 h-4" /> Nouveau constat
            </button>
          </div>
        </div>
      </li>
    );
  };

  const renderModel = (ref: SignageReference) => {
    const occurrences = occurrencesByModel.get(ref.id) ?? [];
          const dimensions = formatDimensions(ref.dimensions);
          const isFixedCount = FIXED_COUNT_MODEL_IDS.has(ref.id);

          return (
            <li key={ref.id} className="bg-slate-50/50 dark:bg-slate-900/20">
              <div className="p-6 pb-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <ReferenceVisual referenceId={ref.id} label={ref.name} />
                  <h3 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                    {ref.name}
                    <span className="text-base font-normal text-slate-500 dark:text-slate-400 ml-2">
                      // <span className="font-medium text-slate-600 dark:text-slate-400">{dimensions}</span>
                    </span>
                  </h3>
                </div>
                <span className={`flex-shrink-0 text-xs font-bold uppercase tracking-wider px-2 py-1 rounded-full ${occurrences.length > 0 ? 'text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-900/30' : 'text-slate-600 dark:text-slate-300 bg-slate-200/70 dark:bg-slate-700'}`}>
                  {occurrences.length > 0
                    ? <>{occurrences.length} recensé{occurrences.length > 1 ? 's' : ''}</>
                    : inventoryConfirmed ? 'Absent (inventaire confirmé)' : 'Non renseigné'}
                </span>
              </div>
              <ul className="divide-y divide-gray-200 dark:divide-slate-700 bg-white dark:bg-slate-800">
                {occurrences.map(occ => renderOccurrence(occ, ref.name, isFixedCount))}
              </ul>
              {!isFixedCount && (
                <div className="px-6 py-3 bg-white dark:bg-slate-800 border-t border-dashed border-gray-200 dark:border-slate-700">
                  <button
                    onClick={() => onAddOccurrence({ modelId: ref.id })}
                    aria-label={`Ajouter un exemplaire — ${ref.name}`}
                    className="flex items-center gap-1.5 text-sm font-medium text-teal-700 dark:text-teal-300 hover:underline"
                  >
                    <PlusCircle className="w-4 h-4" /> Ajouter un exemplaire
                  </button>
                </div>
              )}
            </li>
          );
  };

  return (
    <AuditFormLayout
      module={module}
      customIcon={<ModuleIcon type={module.type} className="w-8 h-8 text-gray-700 dark:text-slate-300 flex-shrink-0" />}
      title={module.name}
      station={data.stationName}
      progress={progress}
      onBack={onBack}
      onReset={onReset}
      resetConfirmTitle="Réinitialiser l'audit"
      resetConfirmMessage={`Êtes-vous sûr de vouloir réinitialiser « ${module.name} » ?\n\nStation : ${data.stationName}\n\nTous les exemplaires recensés et leur historique de constats seront supprimés (une trace reste dans Archives).`}
      comment={data.comment}
      onCommentChange={onCommentChange}
    >
      {sharedOwner ? (
        <div className="p-6 bg-slate-50 dark:bg-slate-800/50 border-b border-dashed border-gray-200 dark:border-slate-700">
          <p className="text-sm text-slate-500 dark:text-slate-400">Station commune : les plans de quartier sont recensés sur le module de la ligne {sharedOwner} (aucun doublon ici).</p>
        </div>
      ) : (
        <div className="p-6 bg-slate-50 dark:bg-slate-800/50 border-b border-dashed border-gray-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="text-sm text-slate-500 dark:text-slate-400">
            {inventoryConfirmed ? (
              <>
                <span className="mr-2 text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-900/30 px-2 py-1 rounded-full">Inventaire confirmé exhaustif</span>
                Confirmé le {formatDate(data.inventoryConfirmedAt!)}{data.inventoryNote ? ` — ${data.inventoryNote}` : ''}. Les modèles sans exemplaire sont considérés absents.
              </>
            ) : (
              <>
                <span className="mr-2 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 bg-slate-200/70 dark:bg-slate-700 px-2 py-1 rounded-full">Inventaire partiel</span>
                {needsReconfirm
                  ? <>Inventaire rouvert le {formatDate(data.inventoryHistory![data.inventoryHistory!.length - 1].reopenedAt)} (exemplaire {data.inventoryHistory![data.inventoryHistory!.length - 1].reason === 'occurrence-removed' ? 'retiré' : data.inventoryHistory![data.inventoryHistory!.length - 1].reason === 'reset' ? 'réinitialisé' : 'ajouté'}) — l'exhaustivité doit être reconfirmée.</>
                  : <>Les modèles « Non renseigné » ne prouvent pas une absence sur le terrain.</>}
                {data.occurrences.length === 0 && data.lastCheckedAt && (
                  <> Ancien contrôle du {formatDate(data.lastCheckedAt)} : aucun plan trouvé, non confirmé comme inventaire exhaustif.</>
                )}
              </>
            )}
          </div>
          {inventoryConfirmed ? (
            <button
              onClick={() => onReopenInventory()}
              className="flex items-center justify-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md bg-white text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 dark:bg-slate-700/50 dark:text-slate-200 dark:ring-slate-600 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" /> Rouvrir l'inventaire
            </button>
          ) : askConfirmInventory ? (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <span className="text-sm text-slate-700 dark:text-slate-200">Tous les plans de la station sont-ils recensés ?</span>
              <button
                onClick={async () => { await onConfirmInventory(); setAskConfirmInventory(false); }}
                className="px-3 py-1.5 text-sm font-medium rounded-md bg-teal-700 text-white hover:bg-teal-800 whitespace-nowrap"
              >Oui, confirmer</button>
              <button
                onClick={() => setAskConfirmInventory(false)}
                className="px-3 py-1.5 text-sm font-medium rounded-md bg-white text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 dark:bg-slate-700/50 dark:text-slate-200 dark:ring-slate-600 whitespace-nowrap"
              >Annuler</button>
            </div>
          ) : (
            <button
              onClick={() => setAskConfirmInventory(true)}
              className="flex items-center justify-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md bg-white text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 dark:bg-slate-700/50 dark:text-slate-200 dark:ring-slate-600 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <ShieldCheck className="w-4 h-4" /> Confirmer l'inventaire exhaustif
            </button>
          )}
        </div>
      )}

      <ul className="divide-y divide-gray-200 dark:divide-slate-700">
        {listedModels.map(renderModel)}

        {absentModels.length > 0 && (
          <li className="bg-slate-50/50 dark:bg-slate-900/20">
            <button
              onClick={() => setShowAbsentModels(v => !v)}
              aria-expanded={showAbsentModels}
              className="w-full px-6 py-3 text-left text-sm font-medium text-slate-600 dark:text-slate-300 hover:underline"
            >
              {absentModels.length} modèle{absentModels.length > 1 ? 's' : ''} absent{absentModels.length > 1 ? 's' : ''} (inventaire confirmé) — {showAbsentModels ? 'masquer' : 'afficher / ajouter un exemplaire'}
            </button>
            {showAbsentModels && <ul className="divide-y divide-gray-200 dark:divide-slate-700">{absentModels.map(renderModel)}</ul>}
          </li>
        )}

        {(adHocOccurrences.length > 0 || showAdHocForm) && (
          <li className="bg-amber-50/60 dark:bg-amber-900/10">
            <div className="p-6 pb-3">
              <h3 className="text-sm font-semibold text-amber-700 dark:text-amber-300">
                Découvertes non cataloguées ({adHocOccurrences.length})
              </h3>
              <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
                Élément trouvé sur le terrain qui ne correspond à aucun modèle connu — reste compté et audité normalement, à intégrer au référentiel lors d'une prochaine mise à jour du code.
              </p>
            </div>
            <ul className="divide-y divide-gray-200 dark:divide-slate-700 bg-white dark:bg-slate-800">
              {adHocOccurrences.map(occ => renderOccurrence(occ, occ.adHocLabel ?? 'découverte'))}
            </ul>
          </li>
        )}

        <li className="p-4">
          {!showAdHocForm ? (
            <button
              onClick={() => setShowAdHocForm(true)}
              className="flex items-center gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-300 hover:underline"
            >
              <PlusCircle className="w-4 h-4" /> Élément trouvé qui ne correspond à aucun modèle ci-dessus
            </button>
          ) : (
            // Brouillon local (ajouté seulement au clic « Ajouter ») : une
            // mise à jour de l'application attend qu'il soit validé ou vidé.
            <div data-unsaved={adHocLabel.trim() || adHocLocation.trim() ? 'true' : undefined} className="p-4 rounded-lg bg-amber-50/60 dark:bg-amber-900/10 space-y-2">
              <input
                type="text"
                value={adHocLabel}
                onChange={(e) => setAdHocLabel(e.target.value)}
                placeholder="Description libre (obligatoire)"
                className="w-full text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
              <div className="flex flex-wrap gap-2">
                <select
                  value={adHocSupport}
                  onChange={(e) => setAdHocSupport(e.target.value as SignageSupport)}
                  className="text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-2 py-1.5"
                >
                  {SUPPORT_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
                <input
                  type="text"
                  value={adHocLocation}
                  onChange={(e) => setAdHocLocation(e.target.value)}
                  placeholder="Emplacement (facultatif)"
                  className="flex-1 min-w-[160px] text-sm bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-2 py-1.5"
                />
              </div>
              <div className="flex gap-2 justify-end">
                <button onClick={() => setShowAdHocForm(false)} className="px-3 py-1.5 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-md">Annuler</button>
                <button onClick={handleAddAdHoc} disabled={!adHocLabel.trim()} className="px-3 py-1.5 text-sm font-medium rounded-md bg-amber-700 text-white hover:bg-amber-800 disabled:opacity-40">Ajouter</button>
              </div>
            </div>
          )}
        </li>
      </ul>
      <ConfirmDeleteModal
        items={occToRemove ? [`Plan de quartier — ${occToRemove.label}`] : null}
        detail="Exemplaire sans constat saisi (erreur de saisie)."
        onCancel={() => setOccToRemove(null)}
        onConfirm={async () => { if (occToRemove) await onRemoveOccurrence(occToRemove.id); setOccToRemove(null); }}
      />
    </AuditFormLayout>
  );
};

export default PlanQuartierAuditForm;
