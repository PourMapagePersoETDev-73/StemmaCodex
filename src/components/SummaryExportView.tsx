import React, { useState } from 'react';
import { BookOpen, Download, FileCode2, GitFork, RefreshCw, RotateCcw, Save, Upload } from 'lucide-react';
import type { BookProject } from '../types/book';
import { APP_BUILD_DATE, APP_VERSION, forceAppUpdate } from '../version';

interface SummaryExportViewProps {
  book: BookProject;
  onUpdateMeta: (payload: {
    title?: string;
    subtitle?: string;
    authorOrSubject?: string;
  }) => Promise<void>;
  onResetBook: () => Promise<void>;
  onImportArchive: (book: BookProject) => Promise<void>;
  onOpenPage: (pageId: string) => void;
  onOpenStemma: (scopeId: string) => void;
}

function downloadFile(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const SummaryExportView: React.FC<SummaryExportViewProps> = ({
  book,
  onUpdateMeta,
  onResetBook,
  onImportArchive,
  onOpenPage,
  onOpenStemma,
}) => {
  const [title, setTitle] = useState(book.title);
  const [subtitle, setSubtitle] = useState(book.subtitle);
  const [authorOrSubject, setAuthorOrSubject] = useState(book.authorOrSubject);
  const [savedNotice, setSavedNotice] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    await onUpdateMeta({ title, subtitle, authorOrSubject });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleExportMarkdown = () => {
    const lines: string[] = [
      `# ${book.title}`,
      `_${book.subtitle}_`,
      '',
      book.authorOrSubject,
      '',
      '---',
      '',
    ];

    for (const page of book.pages) {
      lines.push(`## Page ${page.folio} — ${page.runningHeader}`);
      lines.push(`**${page.chapter}**`);
      lines.push('');
      for (const blk of page.blocks) {
        if (blk.type === 'heading') {
          lines.push(`### ${blk.text || ''}`);
          lines.push('');
        } else if (blk.type === 'paragraph') {
          lines.push(
            (blk.text || '')
              .replace(/\[fn:(\d+)\]/g, '<sup>$1</sup>')
              .replace(/\^([^^\n\s]{1,12})\^/g, '<sup>$1</sup>')
          );
          lines.push('');
        } else if (blk.type === 'stemma') {
          lines.push(`> **[Arbre généalogique : ${blk.stemmaTitle || 'Stemma'}]**`);
          lines.push('');
        }
      }
      if (page.footnotes.length > 0) {
        lines.push('#### Notes');
        for (const fn of page.footnotes) {
          lines.push(`${fn.number}. ${fn.text}`);
        }
        lines.push('');
      }
      lines.push('---', '');
    }

    lines.push('## Index prosopographique des stemmata', '');
    for (const person of book.persons) {
      const details = [person.gens, person.titles, person.dates, person.notes]
        .filter(Boolean)
        .join(' · ');
      lines.push(`- **${person.canonicalName}**${details ? ` — ${details}` : ''}`);
    }

    downloadFile(lines.join('\n'), 'livre-recompose.md', 'text/markdown;charset=utf-8');
  };

  const handleExportJson = () => {
    downloadFile(
      JSON.stringify(book, null, 2),
      'stemmacodex-archive.json',
      'application/json;charset=utf-8'
    );
  };

  const handleImportJson = async (file: File | null) => {
    if (!file) return;
    setIsImporting(true);
    setImportStatus(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as BookProject;
      if (!parsed || !Array.isArray(parsed.pages)) {
        throw new Error('Fichier archive invalide (pages manquantes).');
      }
      await onImportArchive(parsed);
      setImportStatus('Archive restaurée et enregistrée.');
    } catch (err) {
      setImportStatus(
        err instanceof Error ? err.message : "Impossible d'importer l'archive JSON."
      );
    } finally {
      setIsImporting(false);
    }
  };

  const handleExportGedcom = () => {
    const lines: string[] = [
      '0 HEAD',
      '1 SOUR StemmaCodex',
      '1 CHAR UTF-8',
      '1 GEDC',
      '2 VERS 5.5.1',
    ];

    const idToGed = new Map<string, string>();
    book.persons.forEach((p, idx) => {
      idToGed.set(p.id, `@I${idx + 1}@`);
    });

    for (const p of book.persons) {
      const gedId = idToGed.get(p.id)!;
      lines.push(`0 ${gedId} INDI`);
      lines.push(`1 NAME ${p.canonicalName}`);
      if (p.titles) lines.push(`1 TITL ${p.titles}`);
      if (p.dates || p.notes) {
        lines.push(`1 NOTE ${[p.dates, p.notes, p.gens].filter(Boolean).join(' | ')}`);
      }
    }

    let famCounter = 1;
    for (const edge of book.edges) {
      const s = idToGed.get(edge.sourceId);
      const t = idToGed.get(edge.targetId);
      if (!s || !t) continue;
      const famId = `@F${famCounter++}@`;
      lines.push(`0 ${famId} FAM`);
      if (edge.type === 'marriage') {
        lines.push(`1 HUSB ${s}`);
        lines.push(`1 WIFE ${t}`);
      } else {
        lines.push(`1 HUSB ${s}`);
        lines.push(`1 CHIL ${t}`);
      }
    }

    lines.push('0 TRLR');
    downloadFile(lines.join('\n'), 'stemmata-export.ged', 'text/plain;charset=utf-8');
  };

  return (
    <div className="max-w-5xl mx-auto px-6 py-8 space-y-10">
      {/* Header & Stats */}
      <div className="border-b border-stone-200 pb-6 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-serif font-semibold text-stone-900">
            Sommaire & exportation de l’ouvrage
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-stone-600 font-mono tabular-nums">
            <span>{book.pages.length} pages numérisées</span>
            <span aria-hidden="true">·</span>
            <span>{book.persons.length} individus indexés</span>
            <span aria-hidden="true">·</span>
            <span>{book.edges.length} liens généalogiques</span>
            <span aria-hidden="true">·</span>
            <span>{book.recomposedTrees.length} arbre(s) reconstitué(s)</span>
            <span aria-hidden="true">·</span>
            <span>v{APP_VERSION} ({APP_BUILD_DATE})</span>
            <button
              type="button"
              onClick={() => void forceAppUpdate()}
              className="inline-flex items-center gap-1 text-[#8C2D19] hover:underline cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>MàJ</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportMarkdown}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#1C1917] text-white rounded-md hover:bg-stone-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Livre Markdown (.md)</span>
          </button>
          <button
            type="button"
            onClick={handleExportGedcom}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white border border-stone-300 text-stone-800 rounded-md hover:bg-stone-50 cursor-pointer"
          >
            <GitFork className="w-3.5 h-3.5" />
            <span>Généalogie GEDCOM (.ged)</span>
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white border border-stone-300 text-stone-800 rounded-md hover:bg-stone-50 cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            <span>Archive JSON</span>
          </button>
          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white border border-stone-300 text-stone-800 rounded-md hover:border-[#8C2D19] cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>{isImporting ? 'Restauration…' : 'Restaurer JSON'}</span>
            <input
              type="file"
              accept="application/json,.json"
              className="sr-only"
              disabled={isImporting}
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                void handleImportJson(file);
                e.target.value = '';
              }}
            />
          </label>
        </div>
      </div>

      {importStatus && (
        <div className="bg-stone-100 border border-stone-300 rounded-md px-4 py-2.5 text-xs text-stone-800">
          {importStatus}
        </div>
      )}

      {/* Table of Contents (Sorted by Folio) */}
      <section className="space-y-4">
        <h2 className="text-xl font-serif font-semibold text-stone-900">
          Pages de l’ouvrage (classées par numéro)
        </h2>
        <div className="divide-y divide-stone-200 border-y border-stone-200 bg-white">
          {book.pages.map((page) => {
            const nodeCount = book.persons.filter((p) => p.pageRefs.includes(page.id)).length;
            const shotCount = page.images?.length ?? 0;
            return (
              <div
                key={page.id}
                className="px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-xs text-stone-500 flex-wrap">
                    <span className="font-mono font-semibold text-[#8C2D19] tabular-nums">
                      Page {page.folio}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{page.runningHeader}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {shotCount} cliché{shotCount > 1 ? 's' : ''}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {page.footnotes.length} note{page.footnotes.length > 1 ? 's' : ''}
                    </span>
                    {nodeCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {nodeCount} individus dans le stemma
                        </span>
                      </>
                    )}
                  </div>
                  <p className="text-base font-serif font-medium text-stone-900 truncate">
                    {page.chapter}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenPage(page.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#F7F4EE] border border-stone-300 rounded-md text-stone-800 hover:border-[#8C2D19] cursor-pointer"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Lire la page</span>
                  </button>
                  {nodeCount > 0 && (
                    <button
                      type="button"
                      onClick={() => onOpenStemma(page.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-stone-300 rounded-md text-stone-800 hover:bg-stone-50 cursor-pointer"
                    >
                      <GitFork className="w-3.5 h-3.5" />
                      <span>Éditer le stemma</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Saved Recomposed Trees */}
      {book.recomposedTrees.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-xl font-serif font-semibold text-stone-900">
            Arbres reconstitués & rapprochements sauvegardés
          </h2>
          <div className="divide-y divide-stone-200 border-y border-stone-200 bg-white">
            {book.recomposedTrees.map((tree) => (
              <div
                key={tree.id}
                className="px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <p className="text-base font-serif font-medium text-stone-900">
                    {tree.title}
                  </p>
                  <p className="text-xs text-stone-500">
                    {tree.nodeIds.length} individus
                    {tree.description ? ` · ${tree.description}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenStemma(`tree:${tree.id}`)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#F7F4EE] border border-stone-300 rounded-md text-stone-800 hover:border-[#14532D] shrink-0 cursor-pointer"
                >
                  <GitFork className="w-3.5 h-3.5" />
                  <span>Ouvrir & exporter</span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Book Metadata Form */}
      <section className="pt-4 grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div>
          <h2 className="text-xl font-serif font-semibold text-stone-900">
            Notice bibliographique
          </h2>
          <p className="text-xs text-stone-600 mt-1 leading-relaxed">
            Personnalisez le titre, l’auteur ou le sujet de votre édition numérique avant exportation.
          </p>
        </div>

        <form onSubmit={handleSaveMeta} className="lg:col-span-2 space-y-4 bg-white border border-stone-200 rounded-md p-5">
          <div>
            <label className="block text-xs font-medium text-stone-700 mb-1">
              Titre de l’ouvrage
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-700 mb-1">
              Sous-titre
            </label>
            <input
              type="text"
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-700 mb-1">
              Auteur / Référence
            </label>
            <input
              type="text"
              value={authorOrSubject}
              onChange={(e) => setAuthorOrSubject(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded"
            />
          </div>

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={onResetBook}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-stone-500 hover:text-red-700 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Réinitialiser les 3 pages d’exemple</span>
            </button>
            <div className="flex items-center gap-3">
              {savedNotice && (
                <span className="text-xs text-[#14532D] font-medium">Enregistré</span>
              )}
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#1C1917] text-white rounded-md hover:bg-stone-800 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Enregistrer la notice</span>
              </button>
            </div>
          </div>
        </form>
      </section>
    </div>
  );
};
