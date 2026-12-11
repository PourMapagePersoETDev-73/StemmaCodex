import React, { useEffect, useRef, useState } from 'react';
import {
  Bold,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Edit3,
  Eye,
  FileText,
  Image as ImageIcon,
  ImagePlus,
  Italic,
  Plus,
  RotateCw,
  Save,
  Sparkles,
  SpellCheck,
  Superscript,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { BookPage, BookProject, ContentBlock, Footnote } from '../types/book';
import { InlineStemmaPreview } from './InlineStemmaPreview';
import { RichBookText } from './RichBookText';
import { resolveAssetUrl } from '../utils/assetUrl';
import { isStaticMode, proofreadPageDraft } from '../services/api';

interface BookReaderViewProps {
  book: BookProject;
  activePageId: string;
  highlightQuery?: string;
  serverAiAvailable?: boolean;
  onSelectPage: (pageId: string) => void;
  onAnalyzePage: (pageId: string, replaceStemma: boolean, rotationDeg?: number) => Promise<void>;
  onAddImagesToPage: (pageId: string, imagesDataUrls: string[]) => Promise<void>;
  onDeletePageImage: (pageId: string, imageId: string) => Promise<void>;
  onSavePage: (
    pageId: string,
    payload: Partial<Pick<BookPage, 'folio' | 'runningHeader' | 'chapter' | 'blocks' | 'footnotes' | 'status'>>
  ) => Promise<void>;
  onDeletePage: (pageId: string) => Promise<void>;
  onOpenStemmaStudio: (pageId: string, focusPersonId?: string) => void;
}

type EditorTarget =
  | { kind: 'block'; index: number }
  | { kind: 'footnote'; index: number };

export const BookReaderView: React.FC<BookReaderViewProps> = ({
  book,
  activePageId,
  highlightQuery,
  serverAiAvailable,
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
  const [activeTarget, setActiveTarget] = useState<EditorTarget | null>(null);
  const [showEditPreview, setShowEditPreview] = useState(false);
  const [isProofreading, setIsProofreading] = useState(false);
  const [proofreadMessage, setProofreadMessage] = useState<string | null>(null);

  const blockTextareaRefs = useRef<Record<number, HTMLTextAreaElement | null>>({});
  const footnoteTextareaRefs = useRef<Record<number, HTMLTextAreaElement | null>>({});

  useEffect(() => {
    setImageFailed(false);
    setActiveImageIdx(0);
    setZoom(1);
    setRotation(0);
    setActiveFootnote(null);
    setAnalyzeError(null);
    setIsEditing(false);
    setShowEditPreview(false);
    setProofreadMessage(null);
    setActiveTarget(null);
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
    const clonedBlocks = structuredClone(activePage.blocks);
    setDraftBlocks(clonedBlocks);
    setDraftFootnotes(structuredClone(activePage.footnotes));
    const firstEditableIdx = clonedBlocks.findIndex((b) => b.type !== 'stemma');
    setActiveTarget(firstEditableIdx >= 0 ? { kind: 'block', index: firstEditableIdx } : null);
    setShowEditPreview(false);
    setProofreadMessage(null);
    setIsEditing(true);
  };

  const resolveActiveEditor = (): {
    target: EditorTarget;
    el: HTMLTextAreaElement;
    text: string;
  } | null => {
    if (activeTarget?.kind === 'block') {
      const el = blockTextareaRefs.current[activeTarget.index];
      const block = draftBlocks[activeTarget.index];
      if (el && block && block.type !== 'stemma') {
        return { target: activeTarget, el, text: block.text || '' };
      }
    }
    if (activeTarget?.kind === 'footnote') {
      const el = footnoteTextareaRefs.current[activeTarget.index];
      const fn = draftFootnotes[activeTarget.index];
      if (el && fn) {
        return { target: activeTarget, el, text: fn.text };
      }
    }
    const fallbackIdx = draftBlocks.findIndex((b) => b.type !== 'stemma');
    if (fallbackIdx >= 0 && blockTextareaRefs.current[fallbackIdx]) {
      return {
        target: { kind: 'block', index: fallbackIdx },
        el: blockTextareaRefs.current[fallbackIdx]!,
        text: draftBlocks[fallbackIdx].text || '',
      };
    }
    return null;
  };

  const applyTextReplacement = (
    target: EditorTarget,
    el: HTMLTextAreaElement,
    nextValue: string,
    selStart: number,
    selEnd: number
  ) => {
    if (target.kind === 'block') {
      setDraftBlocks((prev) =>
        prev.map((b, i) => (i === target.index ? { ...b, text: nextValue } : b))
      );
    } else {
      setDraftFootnotes((prev) =>
        prev.map((fn, i) => (i === target.index ? { ...fn, text: nextValue } : fn))
      );
    }
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(selStart, selEnd);
    });
  };

  const wrapSelection = (prefix: string, suffix: string, placeholder: string) => {
    const active = resolveActiveEditor();
    if (!active) return;
    const { target, el, text } = active;
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const selected = text.slice(start, end);

    if (selected && selected.startsWith(prefix) && selected.endsWith(suffix) && selected.length > prefix.length + suffix.length) {
      const unwrapped = selected.slice(prefix.length, selected.length - suffix.length);
      const next = text.slice(0, start) + unwrapped + text.slice(end);
      applyTextReplacement(target, el, next, start, start + unwrapped.length);
      return;
    }

    const inner = selected || placeholder;
    const inserted = `${prefix}${inner}${suffix}`;
    const next = text.slice(0, start) + inserted + text.slice(end);
    applyTextReplacement(
      target,
      el,
      next,
      start + prefix.length,
      start + prefix.length + inner.length
    );
  };

  const insertSnippetAtCursor = (snippet: string, cursorOffsetInside?: number) => {
    const active = resolveActiveEditor();
    if (!active) return;
    const { target, el, text } = active;
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = text.slice(0, start) + snippet + text.slice(end);
    const nextPos = start + (cursorOffsetInside ?? snippet.length);
    applyTextReplacement(target, el, next, nextPos, nextPos);
  };

  const insertFootnoteCallout = () => {
    const active = resolveActiveEditor();
    if (!active) return;
    const { target, el, text } = active;
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const selected = text.slice(start, end).trim();
    const numericMatch = /^(\d+)$/.exec(selected);
    const maxExisting = draftFootnotes.reduce((max, fn) => Math.max(max, fn.number), 0);
    const fnNum = numericMatch ? Number(numericMatch[1]) : maxExisting + 1;
    const marker = `[fn:${fnNum}]`;
    const next = text.slice(0, start) + marker + text.slice(end);
    applyTextReplacement(target, el, next, start + marker.length, start + marker.length);

    setDraftFootnotes((prev) => {
      if (prev.some((f) => f.number === fnNum)) return prev;
      return [...prev, { number: fnNum, text: '' }].sort((a, b) => a.number - b.number);
    });
  };

  const handleProofread = async () => {
    setIsProofreading(true);
    setProofreadMessage(null);
    try {
      const result = await proofreadPageDraft(draftBlocks, draftFootnotes);
      setDraftBlocks(result.blocks);
      setDraftFootnotes(result.footnotes);
      if (result.usedAi) {
        setProofreadMessage(
          result.correctionsCount > 0
            ? `Correcteur IA (FR) : ${result.correctionsCount} correction(s) appliquée(s).`
            : 'Correcteur IA (FR) : aucune faute détectée.'
        );
      } else {
        setProofreadMessage(
          result.correctionsCount > 0
            ? `Correcteur local (FR) : ${result.correctionsCount} retouche(s) typographique(s) appliquée(s). Le correcteur orthographique du navigateur souligne les mots à vérifier.`
            : 'Typographie française vérifiée. Le correcteur orthographique du navigateur souligne les éventuelles fautes.'
        );
      }
    } catch (err) {
      setProofreadMessage(
        err instanceof Error ? err.message : 'Erreur lors de la correction orthographique.'
      );
    } finally {
      setIsProofreading(false);
    }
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
      setShowEditPreview(false);
      setProofreadMessage(null);
    } finally {
      setIsSaving(false);
    }
  };

  const handleRunAi = async () => {
    setIsAnalyzing(true);
    setAnalyzeError(null);
    try {
      const shouldReplaceStemma = pagePersons.length <= 2 || activePage.status !== 'verified';
      await onAnalyzePage(activePage.id, shouldReplaceStemma, rotation);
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

  const staticMode = serverAiAvailable === undefined ? isStaticMode() : !serverAiAvailable;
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
                onClick={() => {
                  setIsEditing(false);
                  setShowEditPreview(false);
                  setProofreadMessage(null);
                }}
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
                      spellCheck={false}
                      value={draftFolio}
                      onChange={(e) => setDraftFolio(e.target.value)}
                      placeholder="ex. 336 ou 3-4"
                      className="w-full px-2.5 py-1.5 text-sm bg-white border border-stone-300 rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-stone-600 mb-1">
                      Titre courant
                    </label>
                    <input
                      type="text"
                      lang="fr"
                      spellCheck={true}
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
                      lang="fr"
                      spellCheck={true}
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
                {/* Editorial Formatting & French Spellcheck Toolbar */}
                <div className="sticky top-0 z-10 p-2.5 bg-[#F7F4EE] border border-stone-300 rounded-md shadow-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => wrapSelection('*', '*', 'italique')}
                        disabled={showEditPreview}
                        title="Italique (*mot*)"
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-white border border-stone-300 rounded hover:bg-stone-100 disabled:opacity-40 cursor-pointer"
                      >
                        <Italic className="w-3.5 h-3.5" />
                        <span>Italique</span>
                      </button>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => wrapSelection('**', '**', 'gras')}
                        disabled={showEditPreview}
                        title="Gras (**mot**)"
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-white border border-stone-300 rounded hover:bg-stone-100 disabled:opacity-40 cursor-pointer"
                      >
                        <Bold className="w-3.5 h-3.5" />
                        <span>Gras</span>
                      </button>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => wrapSelection('^', '^', 'e')}
                        disabled={showEditPreview}
                        title="Exposant (ex. V^e^ → Vᵉ, I^er^ → Iᵉʳ)"
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-white border border-stone-300 rounded hover:bg-stone-100 disabled:opacity-40 cursor-pointer"
                      >
                        <Superscript className="w-3.5 h-3.5" />
                        <span>Exposant Vᵉ</span>
                      </button>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={insertFootnoteCallout}
                        disabled={showEditPreview}
                        title="Insérer un appel de note [fn:N] (sélectionnez un chiffre pour le convertir)"
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-white border border-stone-300 rounded hover:bg-stone-100 disabled:opacity-40 cursor-pointer"
                      >
                        <span className="font-mono text-[11px] text-[#8C2D19] font-semibold">[fn]</span>
                        <span>Appel de note</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={handleProofread}
                        disabled={isProofreading}
                        title="Corriger l’orthographe française et nettoyer la ponctuation OCR"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-[#1C1917] text-[#FBF9F5] rounded hover:bg-stone-800 disabled:opacity-50 cursor-pointer"
                      >
                        <SpellCheck className="w-3.5 h-3.5" />
                        <span>
                          {isProofreading ? 'Correction FR…' : 'Corriger orthographe (FR)'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowEditPreview((v) => !v)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border cursor-pointer ${
                          showEditPreview
                            ? 'bg-[#8C2D19] text-white border-[#8C2D19]'
                            : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-100'
                        }`}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>{showEditPreview ? 'Retour édition' : 'Aperçu'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Quick French & Epigraphic Glyphs */}
                  {!showEditPreview && (
                    <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-stone-200/80 text-[11px] text-stone-600">
                      <span className="mr-1 text-stone-500">Caractères :</span>
                      {[
                        { label: 'ᵉ', insert: '^e^', title: 'Exposant e (V^e^)' },
                        { label: 'ᵉʳ', insert: '^er^', title: 'Exposant er (I^er^)' },
                        { label: 'œ', insert: 'œ', title: 'Ligature œ' },
                        { label: 'æ', insert: 'æ', title: 'Ligature æ' },
                        { label: '°', insert: '°', title: 'Degré / numéro (n°)' },
                        { label: '†', insert: '†', title: 'Décédé(e)' },
                        { label: '∞', insert: '∞', title: 'Alliance / mariage' },
                        { label: '« »', insert: '«  »', offset: 2, title: 'Guillemets français' },
                      ].map((sym) => (
                        <button
                          key={sym.label}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => insertSnippetAtCursor(sym.insert, sym.offset)}
                          title={sym.title}
                          className="px-2 py-0.5 font-serif text-xs bg-white border border-stone-300 rounded hover:bg-stone-100 text-stone-800 cursor-pointer"
                        >
                          {sym.label}
                        </button>
                      ))}
                      <span className="ml-auto text-[11px] text-stone-500 hidden sm:inline">
                        Syntaxes : <code className="font-mono">*italique*</code> ·{' '}
                        <code className="font-mono">^e^</code> ·{' '}
                        <code className="font-mono">[fn:1]</code>
                      </span>
                    </div>
                  )}

                  {proofreadMessage && (
                    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs bg-white border border-stone-200 rounded text-stone-700">
                      <span>{proofreadMessage}</span>
                      <button
                        type="button"
                        onClick={() => setProofreadMessage(null)}
                        className="text-stone-400 hover:text-stone-700 cursor-pointer"
                      >
                        ×
                      </button>
                    </div>
                  )}
                </div>

                {showEditPreview ? (
                  <div className="p-5 bg-white border border-stone-200 rounded-md space-y-5 font-serif text-[18px] leading-[1.75] text-stone-800">
                    {draftBlocks.map((block, idx) => {
                      if (block.type === 'heading') {
                        return (
                          <h2
                            key={`prev-blk-${idx}`}
                            className="text-2xl font-serif font-semibold text-stone-900 pt-1"
                          >
                            <RichBookText text={block.text || ''} />
                          </h2>
                        );
                      }
                      if (block.type === 'stemma') {
                        return (
                          <div
                            key={`prev-blk-${idx}`}
                            className="px-3 py-2 text-xs font-sans bg-stone-100 border border-stone-200 rounded text-stone-600"
                          >
                            Arbre intégré : {block.stemmaTitle || `Stemma — p. ${draftFolio || activePage.folio}`}
                          </div>
                        );
                      }
                      return (
                        <p key={`prev-blk-${idx}`} className="text-pretty">
                          <RichBookText text={block.text || ''} />
                        </p>
                      );
                    })}
                  </div>
                ) : (
                  <>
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
                            lang="fr"
                            spellCheck={true}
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
                            ref={(el) => {
                              blockTextareaRefs.current[idx] = el;
                            }}
                            lang="fr"
                            spellCheck={true}
                            rows={block.type === 'heading' ? 2 : 5}
                            value={block.text || ''}
                            onFocus={() => setActiveTarget({ kind: 'block', index: idx })}
                            onChange={(e) => {
                              const val = e.target.value;
                              setDraftBlocks((prev) =>
                                prev.map((b, i) => (i === idx ? { ...b, text: val } : b))
                              );
                            }}
                            className="w-full px-3 py-2 text-sm font-serif leading-relaxed border border-stone-300 rounded focus:outline-none focus:border-[#8C2D19]"
                          />
                        )}
                      </div>
                    ))}

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const nextIndex = draftBlocks.length;
                          setDraftBlocks((prev) => [...prev, { type: 'paragraph', text: '' }]);
                          setActiveTarget({ kind: 'block', index: nextIndex });
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Ajouter un paragraphe</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const nextIndex = draftBlocks.length;
                          setDraftBlocks((prev) => [...prev, { type: 'heading', text: '' }]);
                          setActiveTarget({ kind: 'block', index: nextIndex });
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Ajouter un titre</span>
                      </button>
                    </div>
                  </>
                )}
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
                ) : showEditPreview ? (
                  <ol className="space-y-2.5 text-sm leading-relaxed text-stone-700">
                    {draftFootnotes.map((fn) => (
                      <li key={`prev-fn-${fn.number}`} className="flex gap-3">
                        <span className="font-mono tabular-nums text-xs font-semibold text-[#8C2D19] pt-0.5 shrink-0 w-6">
                          {fn.number}.
                        </span>
                        <span className="font-serif text-[15.5px] leading-relaxed">
                          <RichBookText text={fn.text} />
                        </span>
                      </li>
                    ))}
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
                          ref={(el) => {
                            footnoteTextareaRefs.current[idx] = el;
                          }}
                          lang="fr"
                          spellCheck={true}
                          rows={2}
                          value={fn.text}
                          onFocus={() => setActiveTarget({ kind: 'footnote', index: idx })}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDraftFootnotes((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, text: val } : item))
                            );
                          }}
                          className="flex-1 px-2.5 py-1.5 text-xs font-serif border border-stone-300 rounded bg-white focus:outline-none focus:border-[#8C2D19]"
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
                      onClick={() => {
                        const nextIdx = draftFootnotes.length;
                        setDraftFootnotes((prev) => [
                          ...prev,
                          { number: (prev[prev.length - 1]?.number ?? 0) + 1, text: '' },
                        ]);
                        setActiveTarget({ kind: 'footnote', index: nextIdx });
                      }}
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
