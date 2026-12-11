import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { Cloud, CloudOff, LogIn, LogOut, RefreshCw } from 'lucide-react';
import { BookReaderView } from './components/BookReaderView';
import { SearchIndexView } from './components/SearchIndexView';
import { StemmaStudioView } from './components/StemmaStudioView';
import { SummaryExportView } from './components/SummaryExportView';
import { UploadScanModal } from './components/UploadScanModal';
import { auth, googleProvider } from './firebase';
import * as api from './services/api';
import type { BookPage, BookProject, EdgeType, PersonNode } from './types/book';
import { APP_BUILD_DATE, APP_VERSION, forceAppUpdate } from './version';

type WorkspaceTab = 'reader' | 'stemma' | 'index' | 'summary';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [book, setBook] = useState<BookProject | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('reader');
  const [activePageId, setActivePageId] = useState<string>('page-336');
  const [stemmaScope, setStemmaScope] = useState<string>('page-73-74');
  const [focusPersonId, setFocusPersonId] = useState<string | null>(null);
  const [highlightQuery, setHighlightQuery] = useState<string>('');
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isUpdatingApp, setIsUpdatingApp] = useState(false);
  const [serverAiAvailable, setServerAiAvailable] = useState<boolean | undefined>(undefined);

  const loadBookData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const data = await api.fetchBook();
      setBook(data);
      setActivePageId((prev) =>
        data.pages.length > 0 && !data.pages.some((p) => p.id === prev) ? data.pages[0].id : prev
      );
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Impossible de charger l’ouvrage.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void api.detectServerCapability(true).then((available) => {
      setServerAiAvailable(available);
    });
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      api.setCloudUserId(firebaseUser?.uid ?? null);
      setAuthReady(true);
      void loadBookData();
    });
    return unsubscribe;
  }, [loadBookData]);

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Connexion Google annulée ou bloquée.');
    }
  };

  const handleSignOut = async () => {
    setAuthError(null);
    await signOut(auth);
  };

  const handleUploadPage = async (payload: {
    imagesDataUrls: string[];
    folio?: string;
    runningHeader?: string;
    targetPageId?: string;
    runAi: boolean;
  }) => {
    const { book: updated, page } = await api.uploadPageScan(payload);
    setBook(updated);
    setActivePageId(page.id);
    setActiveTab('reader');
  };

  const handleAnalyzePage = async (pageId: string, replaceStemma: boolean, rotationDeg = 0) => {
    const { book: updated } = await api.analyzePageWithAi(pageId, replaceStemma, rotationDeg);
    setBook(updated);
  };

  const handleAddImagesToPage = async (pageId: string, imagesDataUrls: string[]) => {
    const { book: updated } = await api.addImagesToPage(pageId, imagesDataUrls);
    setBook(updated);
  };

  const handleDeletePageImage = async (pageId: string, imageId: string) => {
    const { book: updated } = await api.deletePageImage(pageId, imageId);
    setBook(updated);
  };

  const handleSavePage = async (
    pageId: string,
    payload: Partial<
      Pick<BookPage, 'folio' | 'runningHeader' | 'chapter' | 'blocks' | 'footnotes' | 'status'>
    >
  ) => {
    const updated = await api.updatePage(pageId, payload);
    setBook(updated);
  };

  const handleDeletePage = async (pageId: string) => {
    const updated = await api.deletePage(pageId);
    setBook(updated);
    if (activePageId === pageId && updated.pages.length > 0) {
      setActivePageId(updated.pages[0].id);
    }
  };

  const handleCreatePerson = async (payload: Omit<PersonNode, 'id'>): Promise<PersonNode> => {
    const { book: updated, person } = await api.createPerson(payload);
    setBook(updated);
    return person;
  };

  const handleUpdatePerson = async (
    personId: string,
    payload: Partial<Omit<PersonNode, 'id'>>
  ) => {
    const { book: updated } = await api.updatePerson(personId, payload);
    setBook(updated);
  };

  const handleBatchPositions = async (
    positions: Array<{ id: string; x: number; y: number }>
  ) => {
    const updated = await api.batchUpdatePersonPositions(positions);
    setBook(updated);
  };

  const handleDeletePerson = async (personId: string) => {
    const updated = await api.deletePerson(personId);
    setBook(updated);
  };

  const handleMergePersons = async (keepId: string, mergeId: string) => {
    const updated = await api.mergePersons(keepId, mergeId);
    setBook(updated);
  };

  const handleCreateEdge = async (payload: {
    sourceId: string;
    targetId: string;
    type: EdgeType;
    label?: string;
    pageId?: string;
  }) => {
    const { book: updated } = await api.createEdge(payload);
    setBook(updated);
  };

  const handleUpdateEdge = async (
    edgeId: string,
    payload: { type?: EdgeType; label?: string; swap?: boolean }
  ) => {
    const updated = await api.updateEdge(edgeId, payload);
    setBook(updated);
  };

  const handleDeleteEdge = async (edgeId: string) => {
    const updated = await api.deleteEdge(edgeId);
    setBook(updated);
  };

  const handleSaveRecomposedTree = async (payload: {
    title: string;
    description?: string;
    nodeIds: string[];
  }) => {
    const { book: updated, tree } = await api.createRecomposedTree(payload);
    setBook(updated);
    return tree;
  };

  const handleDeleteRecomposedTree = async (treeId: string) => {
    const updated = await api.deleteRecomposedTree(treeId);
    setBook(updated);
  };

  const handleImportArchive = async (importedBook: BookProject) => {
    const updated = await api.importBookArchive(importedBook);
    setBook(updated);
    if (updated.pages.length > 0) {
      setActivePageId(updated.pages[0].id);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FBF9F5] text-[#1C1917]">
      {/* Strict 3-Zone Top Bar */}
      <header className="h-16 border-b border-stone-200 bg-[#FBF9F5] px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0">
        <button
          type="button"
          onClick={() => setActiveTab('reader')}
          className="text-2xl font-serif font-semibold tracking-tight text-stone-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          StemmaCodex
        </button>

        <nav className="flex items-center gap-6 overflow-x-auto" aria-label="Navigation principale">
          {(
            [
              { id: 'reader', label: 'Lecture' },
              { id: 'stemma', label: 'Arbres' },
              { id: 'index', label: 'Index' },
              { id: 'summary', label: 'Sommaire' },
            ] as Array<{ id: WorkspaceTab; label: string }>
          ).map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`py-1.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'border-[#8C2D19] text-stone-900'
                    : 'border-transparent text-stone-600 hover:text-stone-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden lg:flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-stone-500 mr-1">
            <span>v{APP_VERSION}</span>
            <span aria-hidden="true">·</span>
            <span>{APP_BUILD_DATE}</span>
          </div>

          <button
            type="button"
            disabled={isUpdatingApp}
            onClick={() => {
              setIsUpdatingApp(true);
              void forceAppUpdate();
            }}
            title={`Version ${APP_VERSION} (${APP_BUILD_DATE}) — Recharger et appliquer la dernière mise à jour`}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white text-stone-700 border border-stone-300 rounded-md hover:border-stone-500 hover:text-stone-900 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isUpdatingApp ? 'animate-spin' : ''}`} />
            <span>MàJ</span>
          </button>

          {authReady && (
            user ? (
              <button
                type="button"
                onClick={handleSignOut}
                title={`Connecté en tant que ${user.email || 'utilisateur'} — Cliquer pour se déconnecter`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#14532D]/10 text-[#14532D] border border-[#14532D]/25 rounded-md hover:bg-[#14532D]/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Cloud actif</span>
                <LogOut className="w-3 h-3 opacity-70 ml-0.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white text-stone-800 border border-stone-300 rounded-md hover:border-[#8C2D19] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5 text-[#8C2D19]" />
                <span>Sauvegarde cloud</span>
              </button>
            )
          )}

          <button
            type="button"
            onClick={() => setIsUploadOpen(true)}
            className="px-4 py-2 text-xs font-medium text-white bg-[#8C2D19] rounded-md hover:bg-[#742312] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Numériser une page
          </button>
        </div>
      </header>

      {/* Cloud persistence reminder when not signed in */}
      {authReady && !user && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
          <div className="flex items-center gap-2">
            <CloudOff className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Mode local uniquement : connectez-vous avec Google pour enregistrer vos pages, corrections et arbres de façon permanente dans le cloud.
            </span>
          </div>
          <button
            type="button"
            onClick={handleSignIn}
            className="px-3 py-1 text-xs font-medium bg-[#1C1917] text-white rounded hover:bg-stone-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Connexion Google
          </button>
        </div>
      )}

      {authError && (
        <div className="bg-red-50 border-b border-red-200 px-6 py-2 text-xs text-red-800 flex items-center justify-between">
          <span>{authError}</span>
          <button
            type="button"
            onClick={() => setAuthError(null)}
            className="text-red-700 hover:underline cursor-pointer"
          >
            Fermer
          </button>
        </div>
      )}

      <main className="flex-1 min-h-0">
        {!authReady || isLoading ? (
          <div className="max-w-5xl mx-auto px-6 py-12 space-y-6">
            <div className="h-8 w-72 bg-stone-200/70 rounded animate-pulse" />
            <div className="h-4 w-full bg-stone-200/50 rounded animate-pulse" />
            <div className="h-4 w-5/6 bg-stone-200/50 rounded animate-pulse" />
            <div className="h-64 w-full bg-stone-200/40 rounded animate-pulse" />
          </div>
        ) : loadError || !book ? (
          <div className="max-w-xl mx-auto px-6 py-20 text-center space-y-4">
            <h2 className="text-2xl font-serif font-semibold text-stone-900">
              Chargement interrompu
            </h2>
            <p className="text-sm text-stone-600">{loadError || 'Ouvrage indisponible.'}</p>
            <button
              type="button"
              onClick={loadBookData}
              className="px-4 py-2 text-xs font-medium bg-[#1C1917] text-white rounded-md cursor-pointer"
            >
              Réessayer
            </button>
          </div>
        ) : (
          <>
            {activeTab === 'reader' && (
              <BookReaderView
                book={book}
                activePageId={activePageId}
                highlightQuery={highlightQuery}
                serverAiAvailable={serverAiAvailable}
                onSelectPage={(id) => {
                  setActivePageId(id);
                  setHighlightQuery('');
                }}
                onAnalyzePage={handleAnalyzePage}
                onAddImagesToPage={handleAddImagesToPage}
                onDeletePageImage={handleDeletePageImage}
                onSavePage={handleSavePage}
                onDeletePage={handleDeletePage}
                onOpenStemmaStudio={(pageId, personId) => {
                  setStemmaScope(pageId);
                  setFocusPersonId(personId ?? null);
                  setActiveTab('stemma');
                }}
              />
            )}

            {activeTab === 'stemma' && (
              <StemmaStudioView
                book={book}
                initialScope={stemmaScope}
                focusPersonId={focusPersonId}
                onJumpToPage={(pageId) => {
                  setActivePageId(pageId);
                  setActiveTab('reader');
                }}
                onCreatePerson={handleCreatePerson}
                onUpdatePerson={handleUpdatePerson}
                onBatchPositions={handleBatchPositions}
                onDeletePerson={handleDeletePerson}
                onMergePersons={handleMergePersons}
                onCreateEdge={handleCreateEdge}
                onUpdateEdge={handleUpdateEdge}
                onDeleteEdge={handleDeleteEdge}
                onSaveRecomposedTree={handleSaveRecomposedTree}
                onDeleteRecomposedTree={handleDeleteRecomposedTree}
              />
            )}

            {activeTab === 'index' && (
              <SearchIndexView
                book={book}
                onOpenPage={(pageId, query) => {
                  setActivePageId(pageId);
                  setHighlightQuery(query || '');
                  setActiveTab('reader');
                }}
                onOpenPersonInStemma={(pageId, personId) => {
                  setStemmaScope(pageId);
                  setFocusPersonId(personId);
                  setActiveTab('stemma');
                }}
              />
            )}

            {activeTab === 'summary' && (
              <SummaryExportView
                book={book}
                onUpdateMeta={async (payload) => {
                  const updated = await api.updateBookMeta(payload);
                  setBook(updated);
                }}
                onResetBook={async () => {
                  const updated = await api.resetBookProject();
                  setBook(updated);
                  setActivePageId(updated.pages[0]?.id || 'page-1');
                }}
                onImportArchive={handleImportArchive}
                onOpenPage={(pageId) => {
                  setActivePageId(pageId);
                  setActiveTab('reader');
                }}
                onOpenStemma={(scopeId) => {
                  setStemmaScope(scopeId);
                  setFocusPersonId(null);
                  setActiveTab('stemma');
                }}
              />
            )}
          </>
        )}
      </main>

      <UploadScanModal
        isOpen={isUploadOpen}
        existingPages={book?.pages ?? []}
        onClose={() => setIsUploadOpen(false)}
        onUpload={handleUploadPage}
      />
    </div>
  );
}
