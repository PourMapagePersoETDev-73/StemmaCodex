import React, { useMemo, useState } from 'react';
import { BookOpen, GitFork, Search, X } from 'lucide-react';
import type { BookProject } from '../types/book';
import { RichBookText } from './RichBookText';

interface SearchIndexViewProps {
  book: BookProject;
  onOpenPage: (pageId: string, query?: string) => void;
  onOpenPersonInStemma: (pageId: string, personId: string) => void;
}

type SearchTab = 'all' | 'persons' | 'prose' | 'footnotes';

export const SearchIndexView: React.FC<SearchIndexViewProps> = ({
  book,
  onOpenPage,
  onOpenPersonInStemma,
}) => {
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState<SearchTab>('all');
  const [selectedGens, setSelectedGens] = useState<string>('all');

  const pageMap = useMemo(() => {
    const m = new Map<string, { folio: string; runningHeader: string }>();
    book.pages.forEach((p) => m.set(p.id, { folio: p.folio, runningHeader: p.runningHeader }));
    return m;
  }, [book.pages]);

  const gensList = useMemo(() => {
    const set = new Set<string>();
    book.persons.forEach((p) => {
      if (p.gens) set.add(p.gens);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [book.persons]);

  const q = query.trim().toLowerCase();

  const matchingPersons = useMemo(() => {
    return book.persons.filter((p) => {
      if (selectedGens !== 'all' && p.gens !== selectedGens) return false;
      if (!q) return true;
      return (
        p.canonicalName.toLowerCase().includes(q) ||
        (p.gens || '').toLowerCase().includes(q) ||
        (p.titles || '').toLowerCase().includes(q) ||
        (p.dates || '').toLowerCase().includes(q) ||
        (p.notes || '').toLowerCase().includes(q)
      );
    });
  }, [book.persons, q, selectedGens]);

  const matchingProse = useMemo(() => {
    const hits: Array<{
      pageId: string;
      folio: string;
      runningHeader: string;
      text: string;
    }> = [];
    for (const page of book.pages) {
      for (const blk of page.blocks) {
        if (!blk.text) continue;
        if (!q || blk.text.toLowerCase().includes(q) || page.chapter.toLowerCase().includes(q)) {
          hits.push({
            pageId: page.id,
            folio: page.folio,
            runningHeader: page.runningHeader,
            text: blk.text,
          });
        }
      }
    }
    return hits;
  }, [book.pages, q]);

  const matchingFootnotes = useMemo(() => {
    const hits: Array<{
      pageId: string;
      folio: string;
      runningHeader: string;
      number: number;
      text: string;
    }> = [];
    for (const page of book.pages) {
      for (const fn of page.footnotes) {
        if (!q || fn.text.toLowerCase().includes(q)) {
          hits.push({
            pageId: page.id,
            folio: page.folio,
            runningHeader: page.runningHeader,
            number: fn.number,
            text: fn.text,
          });
        }
      }
    }
    return hits;
  }, [book.pages, q]);

  return (
    <div className="max-w-5xl mx-auto px-6 py-8 space-y-8">
      {/* Search Header */}
      <div className="border-b border-stone-200 pb-6 space-y-4">
        <div>
          <h1 className="text-3xl font-serif font-semibold text-stone-900">
            Index prosopographique & recherche intégrale
          </h1>
          <p className="text-sm text-stone-600 mt-1">
            Recherchez un nom romain, une magistrature (cos., praet., PUR, pont. Vesta), un historien ou un mot-clé dans tout l’ouvrage.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ex. Praetextatus, Servilia, cos. 202, Caecilia Metella, Chausson…"
              className="w-full pl-10 pr-9 py-2.5 text-sm bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#8C2D19]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
                title="Effacer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <select
            value={selectedGens}
            onChange={(e) => setSelectedGens(e.target.value)}
            className="px-3 py-2.5 text-sm bg-white border border-stone-300 rounded-md text-stone-700"
          >
            <option value="all">Toutes les familles (gentes)</option>
            {gensList.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#EFEAE0] rounded-lg w-fit">
          {(
            [
              { id: 'all', label: `Tout (${matchingPersons.length + matchingProse.length + matchingFootnotes.length})` },
              { id: 'persons', label: `Individus (${matchingPersons.length})` },
              { id: 'prose', label: `Corps de texte (${matchingProse.length})` },
              { id: 'footnotes', label: `Notes (${matchingFootnotes.length})` },
            ] as Array<{ id: SearchTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Persons Results */}
      {(activeTab === 'all' || activeTab === 'persons') && (
        <section className="space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-xl font-serif font-semibold text-stone-900">
              Individus des stemmata
            </h2>
            <span className="text-xs font-mono tabular-nums text-stone-500">
              {matchingPersons.length} fiche{matchingPersons.length > 1 ? 's' : ''}
            </span>
          </div>

          {matchingPersons.length === 0 ? (
            <p className="text-sm text-stone-500 py-4">
              Aucun individu ne correspond à votre recherche.
            </p>
          ) : (
            <div className="divide-y divide-stone-200 border-y border-stone-200 bg-white">
              {matchingPersons.map((person) => {
                const firstPageId = person.pageRefs[0] || book.pages[0]?.id || 'unified';
                return (
                  <div
                    key={person.id}
                    className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#FBF9F5] transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-sm font-semibold text-stone-900">
                        <RichBookText text={person.canonicalName} highlightQuery={query} />
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
                        {person.gens && <span>{person.gens}</span>}
                        {person.titles && (
                          <>
                            {person.gens && <span aria-hidden="true">·</span>}
                            <span className="font-mono text-[#8C2D19]">
                              <RichBookText text={person.titles} highlightQuery={query} />
                            </span>
                          </>
                        )}
                        {person.dates && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{person.dates}</span>
                          </>
                        )}
                        {person.notes && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="italic">{person.notes}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-stone-500">
                          {person.pageRefs
                            .map((id) => `p. ${pageMap.get(id)?.folio ?? '?'}`)
                            .join(', ')}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenPersonInStemma(firstPageId, person.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#F7F4EE] border border-stone-300 rounded-md text-stone-800 hover:border-[#8C2D19] hover:text-[#8C2D19] whitespace-nowrap cursor-pointer"
                      >
                        <GitFork className="w-3.5 h-3.5" />
                        <span>Voir dans l’arbre</span>
                      </button>
                      {person.pageRefs[0] && (
                        <button
                          type="button"
                          onClick={() => onOpenPage(person.pageRefs[0], query)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-stone-200 rounded-md text-stone-700 hover:bg-stone-50 whitespace-nowrap cursor-pointer"
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>Page</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Prose Matches */}
      {(activeTab === 'all' || activeTab === 'prose') && (
        <section className="space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-xl font-serif font-semibold text-stone-900">
              Occurrences dans le texte
            </h2>
            <span className="text-xs font-mono tabular-nums text-stone-500">
              {matchingProse.length} passage{matchingProse.length > 1 ? 's' : ''}
            </span>
          </div>

          {matchingProse.length === 0 ? (
            <p className="text-sm text-stone-500 py-4">
              Aucun passage correspondant dans le corps du livre.
            </p>
          ) : (
            <div className="space-y-3">
              {matchingProse.map((hit, idx) => (
                <div
                  key={`prose-${idx}`}
                  onClick={() => onOpenPage(hit.pageId, query)}
                  className="p-4 bg-white border border-stone-200 rounded-md hover:border-stone-400 transition-colors cursor-pointer space-y-1.5"
                >
                  <div className="text-xs text-stone-500 flex items-center gap-2">
                    <span className="font-mono font-semibold text-[#8C2D19]">
                      Folio {hit.folio}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{hit.runningHeader}</span>
                  </div>
                  <p className="font-serif text-[16.5px] leading-relaxed text-stone-800">
                    <RichBookText text={hit.text} highlightQuery={query} />
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Footnotes Matches */}
      {(activeTab === 'all' || activeTab === 'footnotes') && (
        <section className="space-y-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-xl font-serif font-semibold text-stone-900">
              Notes de bas de page & citations
            </h2>
            <span className="text-xs font-mono tabular-nums text-stone-500">
              {matchingFootnotes.length} note{matchingFootnotes.length > 1 ? 's' : ''}
            </span>
          </div>

          {matchingFootnotes.length === 0 ? (
            <p className="text-sm text-stone-500 py-4">
              Aucune note infrapaginale correspondante.
            </p>
          ) : (
            <div className="divide-y divide-stone-200 border-y border-stone-200 bg-white">
              {matchingFootnotes.map((fn, idx) => (
                <div
                  key={`fn-hit-${idx}`}
                  onClick={() => onOpenPage(fn.pageId, query)}
                  className="px-4 py-3 hover:bg-[#FBF9F5] transition-colors cursor-pointer flex items-start gap-3"
                >
                  <span className="font-mono text-xs text-[#8C2D19] font-semibold shrink-0 pt-0.5">
                    p.{fn.folio} n.{fn.number}
                  </span>
                  <p className="font-serif text-[15.5px] leading-relaxed text-stone-700">
                    <RichBookText text={fn.text} highlightQuery={query} />
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
