import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Sparkles, Trash2, Upload, X } from 'lucide-react';
import type { BookPage } from '../types/book';
import { isStaticMode } from '../services/api';

interface QueuedPhoto {
  id: string;
  name: string;
  dataUrl: string;
}

interface UploadScanModalProps {
  isOpen: boolean;
  existingPages: BookPage[];
  onClose: () => void;
  onUpload: (payload: {
    imagesDataUrls: string[];
    folio?: string;
    runningHeader?: string;
    targetPageId?: string;
    runAi: boolean;
  }) => Promise<void>;
}

export const UploadScanModal: React.FC<UploadScanModalProps> = ({
  isOpen,
  existingPages,
  onClose,
  onUpload,
}) => {
  const [photos, setPhotos] = useState<QueuedPhoto[]>([]);
  const [mode, setMode] = useState<'new' | 'append'>('new');
  const [targetPageId, setTargetPageId] = useState<string>('');
  const [folio, setFolio] = useState('');
  const [runningHeader, setRunningHeader] = useState('');
  const [runAi, setRunAi] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleFiles = async (fileList: FileList | File[]) => {
    setError(null);
    const files = Array.from(fileList);
    const loaded: QueuedPhoto[] = [];

    for (const file of files) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        setError('Certains fichiers ont été ignorés (formats acceptés : JPEG, PNG, WebP).');
        continue;
      }
      if (file.size > 15 * 1024 * 1024) {
        setError(`L'image ${file.name} dépasse 15 Mo.`);
        continue;
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Lecture impossible'));
        reader.readAsDataURL(file);
      });
      loaded.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: file.name,
        dataUrl,
      });
    }

    setPhotos((prev) => [...prev, ...loaded]);
  };

  const movePhoto = (index: number, delta: -1 | 1) => {
    setPhotos((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (photos.length === 0) {
      setError('Sélectionnez au moins une photographie de la page.');
      return;
    }
    if (mode === 'append' && !targetPageId) {
      setError('Sélectionnez la page existante à compléter.');
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await onUpload({
        imagesDataUrls: photos.map((p) => p.dataUrl),
        folio: folio.trim() || undefined,
        runningHeader: runningHeader.trim() || undefined,
        targetPageId: mode === 'append' ? targetPageId : undefined,
        runAi,
      });
      setPhotos([]);
      setFolio('');
      setRunningHeader('');
      setTargetPageId('');
      setMode('new');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de l'importation.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
      <div className="bg-[#FBF9F5] border border-stone-300 rounded-lg w-full max-w-xl p-6 shadow-xl space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4 border-b border-stone-200 pb-3">
          <div>
            <h2 className="text-xl font-serif font-semibold text-stone-900">
              Numériser une page (1 ou plusieurs clichés)
            </h2>
            <p className="text-xs text-stone-600 mt-0.5">
              Indiquez le numéro de page (ex. <span className="font-mono">336</span> ou double page <span className="font-mono">3-4</span>) et importez un ou plusieurs clichés de cette page.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-stone-400 hover:text-stone-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Destination: New page vs Append to existing page */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#EFEAE0] rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setMode('new')}
              className={`py-2 px-3 rounded-md font-medium transition-colors cursor-pointer ${
                mode === 'new' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              Créer une nouvelle page
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('append');
                if (!targetPageId && existingPages[0]) {
                  setTargetPageId(existingPages[0].id);
                }
              }}
              className={`py-2 px-3 rounded-md font-medium transition-colors cursor-pointer ${
                mode === 'append' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              Compléter une page existante
            </button>
          </div>

          {mode === 'new' ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Numéro de page (folio) *
                </label>
                <input
                  type="text"
                  lang="fr"
                  spellCheck={false}
                  required
                  value={folio}
                  onChange={(e) => setFolio(e.target.value)}
                  placeholder="ex. 336 ou 3-4"
                  className="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Titre courant / chapitre (optionnel)
                </label>
                <input
                  type="text"
                  value={runningHeader}
                  onChange={(e) => setRunningHeader(e.target.value)}
                  placeholder="ex. Les Neratii"
                  className="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded"
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Page existante à compléter
              </label>
              <select
                value={targetPageId}
                onChange={(e) => setTargetPageId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded"
              >
                {existingPages.map((p) => (
                  <option key={p.id} value={p.id}>
                    Page {p.folio} — {p.runningHeader} ({p.images.length} cliché{p.images.length > 1 ? 's' : ''})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Multi-file Dropzone */}
          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (e.dataTransfer.files?.length) {
                handleFiles(e.dataTransfer.files);
              }
            }}
            className="block border border-dashed border-stone-400 bg-[#F4F0E8] hover:border-[#8C2D19] rounded-md p-5 text-center cursor-pointer transition-colors"
          >
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(e) => {
                if (e.target.files?.length) {
                  handleFiles(e.target.files);
                }
              }}
            />
            <Upload className="w-6 h-6 text-stone-500 mx-auto mb-1.5" />
            <p className="text-sm font-medium text-stone-800">
              {photos.length === 0
                ? 'Déposez 1 ou plusieurs photos ici (ou cliquez)'
                : 'Ajouter d’autres clichés pour cette même page'}
            </p>
            <p className="text-xs text-stone-500 mt-0.5">
              Sélection multiple possible · JPG, PNG ou WebP (max 15 Mo/photo)
            </p>
          </label>

          {/* Queued Photos Preview & Reorder */}
          {photos.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-stone-600">
                <span className="font-medium">
                  {photos.length} cliché{photos.length > 1 ? 's' : ''} dans l’ordre de lecture :
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {photos.map((photo, idx) => (
                  <div
                    key={photo.id}
                    className="bg-white border border-stone-200 rounded p-2 space-y-1.5"
                  >
                    <img
                      src={photo.dataUrl}
                      alt={photo.name}
                      className="w-full h-24 object-cover rounded-xs border border-stone-100"
                    />
                    <div className="flex items-center justify-between gap-1 text-[10px] text-stone-600">
                      <span className="font-mono font-semibold">#{idx + 1}</span>
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => movePhoto(idx, -1)}
                          className="p-1 hover:bg-stone-100 rounded disabled:opacity-30 cursor-pointer"
                          title="Déplacer avant"
                        >
                          <ArrowLeft className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === photos.length - 1}
                          onClick={() => movePhoto(idx, 1)}
                          className="p-1 hover:bg-stone-100 rounded disabled:opacity-30 cursor-pointer"
                          title="Déplacer après"
                        >
                          <ArrowRight className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPhotos((prev) => prev.filter((item) => item.id !== photo.id))
                          }
                          className="p-1 hover:bg-red-50 text-stone-400 hover:text-red-700 rounded cursor-pointer"
                          title="Retirer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <label className="flex items-start gap-2.5 p-3 bg-white border border-stone-200 rounded-md cursor-pointer">
            <input
              type="checkbox"
              checked={runAi}
              onChange={(e) => setRunAi(e.target.checked)}
              className="mt-0.5"
            />
            <span className="text-xs text-stone-700 leading-relaxed">
              <strong className="font-semibold text-stone-900 flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-[#8C2D19]" />
                {isStaticMode()
                  ? 'Transcrire automatiquement la page (OCR navigateur)'
                  : 'Reconstituer toute la page numérique par vision IA'}
              </strong>
              {isStaticMode()
                ? 'Extrait automatiquement le texte, les notes et les noms depuis vos clichés directement dans le navigateur.'
                : 'Assemble automatiquement tous les clichés de cette page pour extraire le texte intégral, les notes infrapaginales et les liens du stemma.'}
            </span>
          </label>

          {error && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-stone-600 hover:bg-stone-200/70 rounded cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={isSubmitting || photos.length === 0}
              className="px-4 py-2 text-xs font-medium bg-[#8C2D19] text-white rounded hover:bg-[#742312] disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting
                ? runAi
                  ? isStaticMode()
                    ? 'Transcription OCR en cours…'
                    : 'Reconstitution IA en cours…'
                  : 'Enregistrement…'
                : mode === 'append'
                  ? 'Ajouter à la page'
                  : 'Importer la page'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
