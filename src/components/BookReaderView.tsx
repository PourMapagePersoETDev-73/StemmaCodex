import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  Edit3,
  FileText,
  Image as ImageIcon,
  ImagePlus,
  Plus,
  RotateCw,
  Save,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { BookPage, BookProject, ContentBlock, Footnote } from '../types/book';
import { InlineStemmaPreview } from './InlineStemmaPreview';
import { RichBookText } from './RichBookText';
import { resolveAssetUrl } from '../utils/assetUrl';
import { isStaticMode } from '../services/api';

interface BookReaderViewProps {
  book: BookProject;
  activePageId: string;
  highlightQuery?: string;
  onSelectPage: (pageId: string) => void;
  onAnalyzePage: (pageId: string, replaceStemma: boolean) => Promise<void>;
  onAddImagesToPage: (pageId: string, imagesDataUrls: string[]) => Promise<void>;
  onDeletePageImage: (pageId: string, imageId: string) => Promise<void>;
  onSavePage: (
    pageId: string,
    payload: Partial<Pick<BookPage, 'folio' | 'runningHeader' | 'chapter' | 'blocks' | 'footnotes' | 'status'>>
  ) => Promise<void>;
  onDeletePage: (pageId: string) => Promise<void>;
  onOpenStemmaStudio: (pageId: string, focusPersonId?: string) => void;
}

export const BookReaderView: React.FC<BookReaderViewProps> = ({
  book,
  activePageId,
  highlightQuery,
  onSelectPage,
  onAnalyzePage,
  onAddImagesToPage,
  onDeletePageImage,
  onSavePage,
  onDeletePage,
  onOpenStemmaStudio,
}) => {
  const pageIndex = Math.max(
    0,
    book.pages.findIndex((p) => p.id === activePageId)
  );
  const activePage = book.pages[pageIndex];

  const [showFacsimile, setShowFacsimile] = useState(true);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [activeFootnote, setActiveFootnote] = useState<number | null>(null);

  const [isEditing, setIsEditing] = useState(false);
  const [draftFolio, setDraftFolio] = useState('');
  const [draftHeader, setDraftHeader] = useState('');
  const [draftChapter, setDraftChapter] = useState('');
  const [draftBlocks, setDraftBlocks] = useState<ContentBlock[]>([]);
  const [draftFootnotes, setDraftFootnotes] = useState<Footnote[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setImageFailed(false);
    setActiveImageIdx(0);
    setZoom(1);
    setRotation(0);
    setActiveFootnote(null);
    setAnalyzeError(null);
    setIsEditing(false);
  }, [activePage?.id]);

  if (!activePage) {
    return (
      <div className="max-w-3xl mx-auto py-20 px-6 text-center">
        <FileText className="w-10 h-10 text-stone-400 mx-auto mb-3" />
        <h2 className="text-2xl font-serif text-stone-900">Aucune page dans cet ouvrage</h2>
        <p className="text-sm text-stone-600 mt-2">
          Utilisez « Numériser une page » en haut à droite pour importer la première photographie de votre livre.
        </p>
      </div>
    );
  }

  const images = activePage.images ?? [];
  const safeImageIdx = Math.min(activeImageIdx, Math.max(0, images.length - 1));
  const currentImage = images[safeImageIdx];

  const startEditing = () => {
    setDraftFolio(activePage.folio);
    setDraftHeader(activePage.runningHeader);
    setDraftChapter(activePage.chapter);
    setDraftBlocks(structuredClone(activePage.blocks));
    setDraftFootnotes(structuredClone(activePage.footnotes));
    setIsEditing(true);
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSavePage(activePage.id, {
        folio: draftFolio.trim() || activePage.folio,
        runningHeader: draftHeader.trim() || activePage.runningHeader,
        chapter: draftChapter.trim() || activePage.chapter,
        blocks: draftBlocks,
        footnotes: draftFootnotes,
        status: 'verified',
      });
      setIsEditing(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handleRunAi = async () => {
    setIsAnalyzing(true);
    setAnalyzeError(null);
    try {
      const hasExistingStemma = book.persons.some((p) => p.pageRefs.includes(activePage.id));
      await onAnalyzePage(activePage.id, !hasExistingStemma);
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : "Échec de l'analyse IA.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleAddExtraShots = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const urls: string[] = [];
    for (const file of Array.from(files)) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) continue;
      if (file.size > 15 * 1024 * 1024) continue;
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(file);
      });
      if (dataUrl) urls.push(dataUrl);
    }
    if (urls.length > 0) {
      await onAddImagesToPage(activePage.id, urls);
      setActiveImageIdx(images.length);
    }
  };

  const handleFootnoteJump = (num: number) => {
    setActiveFootnote(num);
    const el = document.getElementById(`footnote-${activePage.id}-${num}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  const pagePersons = book.persons.filter((p) => p.pageRefs.includes(activePage.id));
  const pagePersonIds = new Set(pagePersons.map((p) => p.id));
  const pageEdges = book.edges.filter(
    (e) =>
      e.pageId === activePage.id ||
      (pagePersonIds.has(e.sourceId) && pagePersonIds.has(e.targetId))
  );

  const staticMode = isStaticMode();
  const statusLabel =
    activePage.status === 'verified'
      ? 'Vérifié'
      : activePage.status === 'ai_extracted'
        ? staticMode
          ? 'Transcrit (OCR)'
          : 'Reconstitué par IA'
        : 'Brouillon';

  return (
    <div className="flex flex-col h-[calc(100vh-65px)]">
      {/* Sub-header Workspace Toolbar */}
      <div className="border-b border-stone-200 bg-[#F7F4EE] px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
        {/* Page Tabs (sorted numerically by folio) */}
        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full">
          {book.pages.map((p) => {
            const isActive = p.id === activePage.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectPage(p.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-[#1C1917] text-[#FBF9F5]'
                    : 'text-stone-700 hover:bg-stone-200/70'
                }`}
              >
                <span className="font-mono tabular-nums">p. {p.folio}</span>
                <span className="mx-1.5 opacity-40">·</span>
                <span className="max-w-[140px] truncate inline-block align-bottom">
                  {p.runningHeader}
                </span>
              </button>
            );
          })}
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowFacsimile((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showFacsimile
                ? 'bg-white border-stone-300 text-stone-900'
                : 'bg-[#1C1917] border-[#1C1917] text-white'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>{showFacsimile ? 'Vue livre seul' : 'Afficher fac-similé'}</span>
          </button>

          <button
            type="button"
            onClick={handleRunAi}
            disabled={isAnalyzing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#8C2D19] text-white hover:bg-[#742312] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              {isAnalyzing
                ? staticMode
                  ? 'Transcription OCR en cours…'
                  : 'Reconstitution en cours…'
                : images.length > 1
                  ? staticMode
                    ? `Transcrire (${images.length} clichés · OCR)`
                    : `Reconstituer (${images.length} clichés)`
                  : staticMode
                    ? 'Transcrire la page (OCR)'
                    : 'Reconstituer la page (IA)'}
            </span>
          </button>

          {!isEditing ? (
            <button
              type="button"
              onClick={startEditing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-white border border-stone-300 text-stone-800 hover:bg-stone-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Éditer / Folio</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={handleSave}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#14532D] text-white hover:bg-[#0F3F22] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isSaving ? 'Enregistrement…' : 'Enregistrer'}</span>
              </button>
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md text-stone-600 hover:bg-stone-200/70 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Annuler</span>
              </button>
            </>
          )}
        </div>
      </div>

      {analyzeError && (
        <div className="bg-red-50 border-b border-red-200 px-6 py-2 text-xs text-red-800 flex items-center justify-between">
          <span>{analyzeError}</span>
          <button
            type="button"
            onClick={() => setAnalyzeError(null)}
            className="text-red-700 hover:underline cursor-pointer"
          >
            Fermer
          </button>
        </div>
      )}

      {/* Main Split Reading Canvas */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12">
        {/* Left Pane: Multi-Photo Facsimile Viewer */}
        {showFacsimile && (
          <section className="lg:col-span-5 bg-[#EBE6DF] border-b lg:border-b-0 lg:border-r border-stone-200 flex flex-col min-h-[340px]">
            <div className="px-4 py-2 border-b border-stone-300/70 flex items-center justify-between gap-2 text-xs text-stone-600 bg-[#E4DDD4]">
              <span className="font-medium truncate">
                Fac-similé · Page {activePage.folio}
                {images.length > 1 ? ` (cliché ${safeImageIdx + 1}/${images.length})` : ''}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <label
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded bg-white/80 hover:bg-white text-stone-800 border border-stone-300 cursor-pointer"
                  title="Ajouter un cliché supplémentaire pour cette page"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>+ Cliché</span>
                  <input
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(e) => handleAddExtraShots(e.target.files)}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  className="p-1.5 rounded hover:bg-stone-300/60 text-stone-700 cursor-pointer"
                  title="Zoom arrière"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono tabular-nums px-1 text-[11px]">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  className="p-1.5 rounded hover:bg-stone-300/60 text-stone-700 cursor-pointer"
                  title="Zoom avant"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                  className="p-1.5 rounded hover:bg-stone-300/60 text-stone-700 cursor-pointer"
                  title="Pivoter de 90°"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Multi-shot thumbnail bar when page has 2+ photos */}
            {images.length > 1 && (
              <div className="px-4 py-2 border-b border-stone-300/60 bg-[#E8E2D9] flex items-center gap-2 overflow-x-auto">
                {images.map((img, idx) => (
                  <div key={img.id} className="relative group shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveImageIdx(idx);
                        setImageFailed(false);
                      }}
                      className={`px-2.5 py-1 text-[11px] font-mono rounded border transition-colors cursor-pointer ${
                        idx === safeImageIdx
                          ? 'bg-[#1C1917] text-white border-[#1C1917]'
                          : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
                      }`}
                    >
                      Cliché {idx + 1}
                    </button>
                    {images.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeletePageImage(activePage.id, img.id)}
                        className="ml-1 text-[10px] text-stone-400 hover:text-red-700 cursor-pointer"
                        title="Retirer ce cliché"
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="flex-1 overflow-auto p-4 flex items-start justify-center">
              {!currentImage || imageFailed ? (
                <div className="w-full max-w-md aspect-[3/4] border border-stone-300 bg-[#F7F4EE] rounded flex flex-col items-center justify-center p-6 text-center">
                  <ImageIcon className="w-8 h-8 text-stone-400 mb-2" />
                  <p className="text-sm font-medium text-stone-700">
                    Scan indisponible — Folio {activePage.folio}
                  </p>
                  <p className="text-xs text-stone-500 mt-1">{currentImage?.url || ''}</p>
                </div>
              ) : (
                <img
                  src={resolveAssetUrl(currentImage.url)}
                  alt={`Page numérisée — Folio ${activePage.folio} (${activePage.runningHeader})`}
                  referrerPolicy="no-referrer"
                  onError={() => setImageFailed(true)}
                  style={{
                    transform: `scale(${zoom}) rotate(${rotation}deg)`,
                    transformOrigin: 'top center',
                  }}
                  className="max-w-full h-auto shadow-md rounded-xs transition-transform duration-150"
                />
              )}
            </div>
          </section>
        )}

        {/* Right Pane: Reconstructed Book Page */}
        <section
          className={`${
            showFacsimile ? 'lg:col-span-7' : 'lg:col-span-12'
          } overflow-y-auto bg-[#FBF9F5] px-6 sm:px-10 lg:px-14 py-8`}
        >
          <article className="max-w-prose mx-auto bg-white/60 sm:bg-transparent sm:p-0 p-4 rounded">
            {/* Authentic Book Running Header + Folio Number */}
            <header className="pb-5 mb-7 border-b border-stone-200">
              <div className="flex items-center justify-between gap-4 text-xs text-stone-500">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="font-mono tabular-nums font-semibold text-stone-900">
                    p. {activePage.folio}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="italic font-serif text-sm text-stone-700">
                    {activePage.runningHeader}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{statusLabel}</span>
                  {images.length > 1 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{images.length} clichés</span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={pageIndex <= 0}
                    onClick={() => onSelectPage(book.pages[pageIndex - 1].id)}
                    className="p-1 rounded hover:bg-stone-200/70 disabled:opacity-30 cursor-pointer"
                    title="Page précédente"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="font-mono tabular-nums text-[11px] px-1">
                    {pageIndex + 1}/{book.pages.length}
                  </span>
                  <button
                    type="button"
                    disabled={pageIndex >= book.pages.length - 1}
                    onClick={() => onSelectPage(book.pages[pageIndex + 1].id)}
                    className="p-1 rounded hover:bg-stone-200/70 disabled:opacity-30 cursor-pointer"
                    title="Page suivante"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {!isEditing ? (
                <h1 className="mt-3 text-3xl font-serif font-semibold text-stone-900 tracking-tight">
                  {activePage.chapter}
                </h1>
              ) : (
                <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-stone-600 mb-1">
                      Numéro de page (folio)
                    </label>
                    <input
                      type="text"
                      value={draftFolio}
                      onChange={(e) => setDraftFolio(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-sm bg-white border border-stone-300 rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-stone-600 mb-1">
                      Titre courant
                    </label>
                    <input
                      type="text"
                      value={draftHeader}
                      onChange={(e) => setDraftHeader(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-sm bg-white border border-stone-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-stone-600 mb-1">
                      Chapitre / Section
                    </label>
                    <input
                      type="text"
                      value={draftChapter}
                      onChange={(e) => setDraftChapter(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-sm bg-white border border-stone-300 rounded"
                    />
                  </div>
                </div>
              )}
            </header>

            {/* Body Blocks */}
            {!isEditing ? (
              <div className="space-y-5 font-serif text-[18px] leading-[1.75] text-stone-800">
                {activePage.blocks.map((block, idx) => {
                  if (block.type === 'heading') {
                    return (
                      <h2
                        key={`blk-${idx}`}
                        className="text-2xl font-serif font-semibold text-stone-900 pt-2"
                      >
                        <RichBookText
                          text={block.text || ''}
                          highlightQuery={highlightQuery}
                          activeFootnote={activeFootnote}
                          onFootnoteClick={handleFootnoteJump}
                        />
                      </h2>
                    );
                  }
                  if (block.type === 'stemma') {
                    const blockNodeIds = block.stemmaNodeIds?.length
                      ? new Set(block.stemmaNodeIds)
                      : pagePersonIds;
                    const nodes = book.persons.filter((p) => blockNodeIds.has(p.id));
                    const edges = book.edges.filter(
                      (e) => blockNodeIds.has(e.sourceId) && blockNodeIds.has(e.targetId)
                    );
                    return (
                      <div key={`blk-${idx}`} className="font-sans">
                        <InlineStemmaPreview
                          title={block.stemmaTitle || `Stemma — p. ${activePage.folio}`}
                          persons={nodes}
                          edges={edges}
                          onOpenInStudio={(focusId) => onOpenStemmaStudio(activePage.id, focusId)}
                        />
                      </div>
                    );
                  }
                  return (
                    <p key={`blk-${idx}`} className="text-pretty">
                      <RichBookText
                        text={block.text || ''}
                        highlightQuery={highlightQuery}
                        activeFootnote={activeFootnote}
                        onFootnoteClick={handleFootnoteJump}
                      />
                    </p>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-xs text-stone-500">
                  Astuce : insérez <code className="font-mono bg-stone-100 px-1">[fn:1]</code> dans un paragraphe pour créer un appel de note cliquable.
                </p>
                {draftBlocks.map((block, idx) => (
                  <div key={`edit-blk-${idx}`} className="p-3 bg-white border border-stone-200 rounded-md space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-stone-600">
                        {block.type === 'heading'
                          ? 'Titre de section'
                          : block.type === 'stemma'
                            ? 'Arbre généalogique intégré'
                            : 'Paragraphe'}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setDraftBlocks((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-xs text-stone-400 hover:text-red-700 cursor-pointer"
                      >
                        Supprimer
                      </button>
                    </div>
                    {block.type === 'stemma' ? (
                      <input
                        type="text"
                        value={block.stemmaTitle || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDraftBlocks((prev) =>
                            prev.map((b, i) => (i === idx ? { ...b, stemmaTitle: val } : b))
                          );
                        }}
                        className="w-full px-2.5 py-1.5 text-sm border border-stone-300 rounded"
                        placeholder="Titre du stemma"
                      />
                    ) : (
                      <textarea
                        rows={block.type === 'heading' ? 2 : 5}
                        value={block.text || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDraftBlocks((prev) =>
                            prev.map((b, i) => (i === idx ? { ...b, text: val } : b))
                          );
                        }}
                        className="w-full px-3 py-2 text-sm font-serif leading-relaxed border border-stone-300 rounded"
                      />
                    )}
                  </div>
                ))}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setDraftBlocks((prev) => [...prev, { type: 'paragraph', text: '' }])
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Ajouter un paragraphe</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftBlocks((prev) => [...prev, { type: 'heading', text: '' }])
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Ajouter un titre</span>
                  </button>
                </div>
              </div>
            )}

            {/* Footnotes Section */}
            {(activePage.footnotes.length > 0 || isEditing) && (
              <section className="mt-10 pt-6 border-t border-stone-200">
                <h3 className="text-xs font-semibold tracking-wider text-stone-500 mb-4">
                  Notes de bas de page
                </h3>

                {!isEditing ? (
                  <ol className="space-y-2.5 text-sm leading-relaxed text-stone-700">
                    {activePage.footnotes.map((fn) => {
                      const isActive = activeFootnote === fn.number;
                      return (
                        <li
                          key={fn.number}
                          id={`footnote-${activePage.id}-${fn.number}`}
                          onClick={() => setActiveFootnote(fn.number)}
                          className={`flex gap-3 p-2 -mx-2 rounded transition-colors cursor-pointer ${
                            isActive ? 'bg-[#8C2D19]/8 text-stone-900' : 'hover:bg-stone-100/80'
                          }`}
                        >
                          <span className="font-mono tabular-nums text-xs font-semibold text-[#8C2D19] pt-0.5 shrink-0 w-6">
                            {fn.number}.
                          </span>
                          <span className="font-serif text-[15.5px] leading-relaxed">
                            <RichBookText text={fn.text} highlightQuery={highlightQuery} />
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <div className="space-y-2.5">
                    {draftFootnotes.map((fn, idx) => (
                      <div key={`edit-fn-${idx}`} className="flex items-start gap-2">
                        <input
                          type="number"
                          value={fn.number}
                          onChange={(e) => {
                            const num = Number(e.target.value) || 1;
                            setDraftFootnotes((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, number: num } : item))
                            );
                          }}
                          className="w-16 px-2 py-1.5 text-xs font-mono border border-stone-300 rounded bg-white"
                        />
                        <textarea
                          rows={2}
                          value={fn.text}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDraftFootnotes((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, text: val } : item))
                            );
                          }}
                          className="flex-1 px-2.5 py-1.5 text-xs border border-stone-300 rounded bg-white"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setDraftFootnotes((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="p-1.5 text-stone-400 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setDraftFootnotes((prev) => [
                          ...prev,
                          { number: (prev[prev.length - 1]?.number ?? 0) + 1, text: '' },
                        ])
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Ajouter une note</span>
                    </button>
                  </div>
                )}
              </section>
            )}

            {/* Mentioned Entities Footer */}
            <footer className="mt-10 pt-5 border-t border-stone-200 flex flex-wrap items-center justify-between gap-4 text-xs text-stone-500">
              {activePage.mentionedNames.length > 0 ? (
                <div className="leading-relaxed">
                  <span className="font-medium text-stone-700 mr-2">Noms indexés :</span>
                  {activePage.mentionedNames.join(' · ')}
                </div>
              ) : (
                <span />
              )}
              {book.pages.length > 1 && (
                <button
                  type="button"
                  onClick={() => onDeletePage(activePage.id)}
                  className="text-stone-400 hover:text-red-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Supprimer cette page
                </button>
              )}
            </footer>
          </article>
        </section>
      </div>
    </div>
  );
};
