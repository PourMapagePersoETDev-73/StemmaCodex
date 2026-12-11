import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore';
import { INITIAL_BOOK_PROJECT } from '../../server/seedBook';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  BookPage,
  BookProject,
  ContentBlock,
  EdgeType,
  Footnote,
  GenealogyEdge,
  PageImage,
  PersonNode,
  RecomposedTree,
} from '../types/book';
import { compressScanDataUrl } from '../utils/imageCompression';
import { sortPages } from './staticBrowserEngine';

const DEFAULT_PROJECT_ID = 'default';
const FIRESTORE_IMG_PREFIX = 'firestore-img://';

const imageDataCache = new Map<string, string>();

function makeValidId(prefix: string): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).replace(/[^a-zA-Z0-9]/g, '').slice(0, 10);
  return `${prefix}-${raw}`;
}

function sanitizeId(id: string, prefix: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 120);
  return cleaned || makeValidId(prefix);
}

function projectPath(uid: string): string {
  return `users/${uid}/projects/${DEFAULT_PROJECT_ID}`;
}

function sanitizeBlocks(blocks: ContentBlock[]): ContentBlock[] {
  return (blocks ?? []).slice(0, 120).map((b) => {
    if (b.type === 'stemma') {
      return {
        type: 'stemma' as const,
        stemmaTitle: (b.stemmaTitle || 'Stemma').slice(0, 200),
        stemmaNodeIds: Array.isArray(b.stemmaNodeIds)
          ? b.stemmaNodeIds.filter((x): x is string => typeof x === 'string').slice(0, 200)
          : [],
      };
    }
    return {
      type: b.type === 'heading' ? ('heading' as const) : ('paragraph' as const),
      text: (b.text || '').slice(0, 15000),
    };
  });
}

function sanitizeFootnotes(footnotes: Footnote[]): Footnote[] {
  return (footnotes ?? []).slice(0, 120).map((fn, idx) => ({
    number: Number.isFinite(fn.number) ? fn.number : idx + 1,
    text: (fn.text || '').slice(0, 4000),
  }));
}

function sanitizeMentionedNames(names: string[]): string[] {
  return Array.from(
    new Set(
      (names ?? [])
        .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
        .map((n) => n.trim().slice(0, 200))
    )
  ).slice(0, 100);
}

function toStoredPageImages(images: PageImage[]): PageImage[] {
  return (images ?? []).slice(0, 12).map((img) => ({
    id: sanitizeId(img.id, 'img'),
    url: img.url.startsWith('data:image/') ? `${FIRESTORE_IMG_PREFIX}${img.id}` : img.url,
    label: (img.label || 'Cliché').slice(0, 120),
  }));
}

function hydratePageImages(images: PageImage[]): PageImage[] {
  return (images ?? []).map((img) => {
    if (img.url.startsWith(FIRESTORE_IMG_PREFIX)) {
      const imageId = img.url.slice(FIRESTORE_IMG_PREFIX.length);
      const cached = imageDataCache.get(imageId);
      if (cached) {
        return { ...img, url: cached };
      }
    }
    return img;
  });
}

function buildPersonDocPayload(uid: string, p: PersonNode, includeCreatedAt: boolean) {
  const base: Record<string, unknown> = {
    ownerId: uid,
    projectId: DEFAULT_PROJECT_ID,
    canonicalName: (p.canonicalName || 'Individu').trim().slice(0, 200),
    isUncertain: Boolean(p.isUncertain),
    pageRefs: (p.pageRefs ?? []).filter((r): r is string => typeof r === 'string').slice(0, 100),
    x: Math.max(-20000, Math.min(20000, Math.round(Number.isFinite(p.x) ? p.x : 320))),
    y: Math.max(-20000, Math.min(20000, Math.round(Number.isFinite(p.y) ? p.y : 200))),
    updatedAt: serverTimestamp(),
  };
  if (p.gens !== undefined) base.gens = String(p.gens).slice(0, 120);
  if (p.titles !== undefined) base.titles = String(p.titles).slice(0, 300);
  if (p.dates !== undefined) base.dates = String(p.dates).slice(0, 120);
  if (p.notes !== undefined) base.notes = String(p.notes).slice(0, 2000);
  if (includeCreatedAt) base.createdAt = serverTimestamp();
  return base;
}

function buildEdgeDocPayload(uid: string, e: GenealogyEdge, includeCreatedAt: boolean) {
  const base: Record<string, unknown> = {
    ownerId: uid,
    projectId: DEFAULT_PROJECT_ID,
    sourceId: sanitizeId(e.sourceId, 'p'),
    targetId: sanitizeId(e.targetId, 'p'),
    type: e.type,
    pageId: sanitizeId(e.pageId || 'unified', 'page'),
    updatedAt: serverTimestamp(),
  };
  if (e.label !== undefined) base.label = String(e.label).slice(0, 200);
  if (includeCreatedAt) base.createdAt = serverTimestamp();
  return base;
}

function buildTreeDocPayload(uid: string, t: RecomposedTree, includeCreatedAt: boolean) {
  const base: Record<string, unknown> = {
    ownerId: uid,
    projectId: DEFAULT_PROJECT_ID,
    title: (t.title || 'Arbre').trim().slice(0, 200),
    nodeIds: (t.nodeIds ?? []).filter((id): id is string => typeof id === 'string').slice(0, 500),
    updatedAt: serverTimestamp(),
  };
  if (t.description !== undefined) base.description = String(t.description).slice(0, 1000);
  if (includeCreatedAt) base.createdAt = serverTimestamp();
  return base;
}

async function commitBatchedWrites(
  ops: Array<(batch: WriteBatch) => void>,
  uid: string,
  opLabel: string
): Promise<void> {
  const CHUNK_SIZE = 380;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + CHUNK_SIZE);
    for (const fn of slice) {
      fn(batch);
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `${projectPath(uid)} (${opLabel})`);
    }
  }
}

export async function seedBookToFirestore(uid: string, sourceBook: BookProject): Promise<void> {
  const rootPath = projectPath(uid);
  const projectRef = doc(db, rootPath);

  const ops: Array<(batch: WriteBatch) => void> = [];

  ops.push((batch) =>
    batch.set(projectRef, {
      ownerId: uid,
      title: (sourceBook.title || INITIAL_BOOK_PROJECT.title).slice(0, 200),
      subtitle: (sourceBook.subtitle || INITIAL_BOOK_PROJECT.subtitle).slice(0, 300),
      authorOrSubject: (sourceBook.authorOrSubject || INITIAL_BOOK_PROJECT.authorOrSubject).slice(0, 300),
      seeded: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  for (const page of sourceBook.pages) {
    const pageId = sanitizeId(page.id, 'page');
    const storedImages: PageImage[] = [];

    for (const img of (page.images ?? []).slice(0, 12)) {
      const imgId = sanitizeId(img.id, 'img');
      if (img.url.startsWith('data:image/')) {
        const compressed = await compressScanDataUrl(img.url);
        imageDataCache.set(imgId, compressed);
        const imgRef = doc(db, `${rootPath}/pageImages/${imgId}`);
        ops.push((batch) =>
          batch.set(imgRef, {
            ownerId: uid,
            projectId: DEFAULT_PROJECT_ID,
            pageId,
            dataUrl: compressed,
            mimeType: 'image/jpeg',
            createdAt: serverTimestamp(),
          })
        );
        storedImages.push({
          id: imgId,
          url: `${FIRESTORE_IMG_PREFIX}${imgId}`,
          label: (img.label || 'Cliché').slice(0, 120),
        });
      } else {
        storedImages.push({
          id: imgId,
          url: img.url,
          label: (img.label || 'Page complète').slice(0, 120),
        });
      }
    }

    const pageRef = doc(db, `${rootPath}/pages/${pageId}`);
    ops.push((batch) =>
      batch.set(pageRef, {
        ownerId: uid,
        projectId: DEFAULT_PROJECT_ID,
        folio: (page.folio || '1').slice(0, 40),
        runningHeader: (page.runningHeader || '').slice(0, 200),
        chapter: (page.chapter || '').slice(0, 300),
        images: storedImages,
        blocks: sanitizeBlocks(page.blocks),
        footnotes: sanitizeFootnotes(page.footnotes),
        mentionedNames: sanitizeMentionedNames(page.mentionedNames),
        status: page.status || 'draft',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  for (const person of sourceBook.persons) {
    const personId = sanitizeId(person.id, 'p');
    const personRef = doc(db, `${rootPath}/persons/${personId}`);
    ops.push((batch) => batch.set(personRef, buildPersonDocPayload(uid, person, true)));
  }

  for (const edge of sourceBook.edges) {
    if (!edge.sourceId || !edge.targetId || edge.sourceId === edge.targetId) continue;
    const edgeId = sanitizeId(edge.id, 'e');
    const edgeRef = doc(db, `${rootPath}/edges/${edgeId}`);
    ops.push((batch) => batch.set(edgeRef, buildEdgeDocPayload(uid, edge, true)));
  }

  for (const tree of sourceBook.recomposedTrees) {
    const treeId = sanitizeId(tree.id, 'tree');
    const treeRef = doc(db, `${rootPath}/recomposedTrees/${treeId}`);
    ops.push((batch) => batch.set(treeRef, buildTreeDocPayload(uid, tree, true)));
  }

  await commitBatchedWrites(ops, uid, 'seed');
}

export async function clearProjectInFirestore(uid: string): Promise<void> {
  const rootPath = projectPath(uid);
  const subcollections = ['pages', 'pageImages', 'persons', 'edges', 'recomposedTrees'];
  const deleteOps: Array<(batch: WriteBatch) => void> = [];

  for (const sub of subcollections) {
    const colPath = `${rootPath}/${sub}`;
    try {
      const snap = await getDocs(
        query(collection(db, colPath), where('ownerId', '==', uid), limit(500))
      );
      for (const d of snap.docs) {
        deleteOps.push((batch) => batch.delete(d.ref));
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, colPath);
    }
  }

  deleteOps.push((batch) => batch.delete(doc(db, rootPath)));
  await commitBatchedWrites(deleteOps, uid, 'clear');
}

export async function fetchFirestoreBook(uid: string): Promise<BookProject> {
  const rootPath = projectPath(uid);
  const projRef = doc(db, rootPath);

  let projSnap;
  try {
    projSnap = await getDoc(projRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, rootPath);
  }

  if (!projSnap.exists()) {
    await seedBookToFirestore(uid, structuredClone(INITIAL_BOOK_PROJECT));
    projSnap = await getDoc(projRef);
  }

  const meta = projSnap.data() as {
    title?: string;
    subtitle?: string;
    authorOrSubject?: string;
  } | undefined;

  const [pagesSnap, imagesSnap, personsSnap, edgesSnap, treesSnap] = await Promise.all([
    getDocs(query(collection(db, `${rootPath}/pages`), where('ownerId', '==', uid), limit(300))).catch(
      (err) => handleFirestoreError(err, OperationType.LIST, `${rootPath}/pages`)
    ),
    getDocs(
      query(collection(db, `${rootPath}/pageImages`), where('ownerId', '==', uid), limit(500))
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, `${rootPath}/pageImages`)),
    getDocs(
      query(collection(db, `${rootPath}/persons`), where('ownerId', '==', uid), limit(500))
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, `${rootPath}/persons`)),
    getDocs(query(collection(db, `${rootPath}/edges`), where('ownerId', '==', uid), limit(500))).catch(
      (err) => handleFirestoreError(err, OperationType.LIST, `${rootPath}/edges`)
    ),
    getDocs(
      query(collection(db, `${rootPath}/recomposedTrees`), where('ownerId', '==', uid), limit(100))
    ).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, `${rootPath}/recomposedTrees`)
    ),
  ]);

  for (const imgDoc of imagesSnap.docs) {
    const data = imgDoc.data() as { dataUrl?: string };
    if (data.dataUrl) {
      imageDataCache.set(imgDoc.id, data.dataUrl);
    }
  }

  const pages: BookPage[] = pagesSnap.docs.map((d) => {
    const data = d.data() as Omit<BookPage, 'id' | 'createdAt'> & {
      createdAt?: { toDate?: () => Date } | string;
    };
    const createdAtIso =
      typeof data.createdAt === 'object' && data.createdAt?.toDate
        ? data.createdAt.toDate().toISOString()
        : new Date().toISOString();
    return {
      id: d.id,
      folio: data.folio,
      runningHeader: data.runningHeader,
      chapter: data.chapter,
      images: hydratePageImages(data.images ?? []),
      blocks: data.blocks ?? [],
      footnotes: data.footnotes ?? [],
      mentionedNames: data.mentionedNames ?? [],
      status: data.status || 'draft',
      createdAt: createdAtIso,
    };
  });

  const persons: PersonNode[] = personsSnap.docs.map((d) => {
    const data = d.data() as Omit<PersonNode, 'id'>;
    return {
      id: d.id,
      canonicalName: data.canonicalName,
      gens: data.gens || undefined,
      titles: data.titles || undefined,
      dates: data.dates || undefined,
      notes: data.notes || undefined,
      isUncertain: Boolean(data.isUncertain),
      pageRefs: data.pageRefs ?? [],
      x: data.x ?? 320,
      y: data.y ?? 200,
    };
  });

  const edges: GenealogyEdge[] = edgesSnap.docs.map((d) => {
    const data = d.data() as Omit<GenealogyEdge, 'id'>;
    return {
      id: d.id,
      sourceId: data.sourceId,
      targetId: data.targetId,
      type: data.type,
      label: data.label || undefined,
      pageId: data.pageId,
    };
  });

  const recomposedTrees: RecomposedTree[] = treesSnap.docs.map((d) => {
    const data = d.data() as Omit<RecomposedTree, 'id' | 'createdAt'> & {
      createdAt?: { toDate?: () => Date } | string;
    };
    const createdAtIso =
      typeof data.createdAt === 'object' && data.createdAt?.toDate
        ? data.createdAt.toDate().toISOString()
        : new Date().toISOString();
    return {
      id: d.id,
      title: data.title,
      description: data.description || undefined,
      nodeIds: data.nodeIds ?? [],
      createdAt: createdAtIso,
    };
  });

  return {
    title: meta?.title || INITIAL_BOOK_PROJECT.title,
    subtitle: meta?.subtitle || INITIAL_BOOK_PROJECT.subtitle,
    authorOrSubject: meta?.authorOrSubject || INITIAL_BOOK_PROJECT.authorOrSubject,
    pages: sortPages(pages),
    persons,
    edges,
    recomposedTrees,
  };
}

export async function updateFirestoreBookMeta(
  uid: string,
  payload: { title?: string; subtitle?: string; authorOrSubject?: string }
): Promise<BookProject> {
  const path = projectPath(uid);
  const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (payload.title?.trim()) updates.title = payload.title.trim().slice(0, 200);
  if (payload.subtitle !== undefined) updates.subtitle = payload.subtitle.trim().slice(0, 300);
  if (payload.authorOrSubject !== undefined) {
    updates.authorOrSubject = payload.authorOrSubject.trim().slice(0, 300);
  }
  try {
    await updateDoc(doc(db, path), updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
  return fetchFirestoreBook(uid);
}

export async function saveNewOrUpdatedFirestorePage(
  uid: string,
  page: BookPage,
  isNew: boolean,
  newRawDataUrls: Array<{ id: string; dataUrl: string; label: string }> = []
): Promise<void> {
  const rootPath = projectPath(uid);
  const pageId = sanitizeId(page.id, 'page');
  const ops: Array<(batch: WriteBatch) => void> = [];

  for (const item of newRawDataUrls) {
    const compressed = await compressScanDataUrl(item.dataUrl);
    imageDataCache.set(item.id, compressed);
    const imgRef = doc(db, `${rootPath}/pageImages/${item.id}`);
    ops.push((batch) =>
      batch.set(imgRef, {
        ownerId: uid,
        projectId: DEFAULT_PROJECT_ID,
        pageId,
        dataUrl: compressed,
        mimeType: 'image/jpeg',
        createdAt: serverTimestamp(),
      })
    );
  }

  const storedImages = toStoredPageImages(page.images);
  const pageRef = doc(db, `${rootPath}/pages/${pageId}`);

  if (isNew) {
    ops.push((batch) =>
      batch.set(pageRef, {
        ownerId: uid,
        projectId: DEFAULT_PROJECT_ID,
        folio: (page.folio || '1').slice(0, 40),
        runningHeader: (page.runningHeader || '').slice(0, 200),
        chapter: (page.chapter || '').slice(0, 300),
        images: storedImages,
        blocks: sanitizeBlocks(page.blocks),
        footnotes: sanitizeFootnotes(page.footnotes),
        mentionedNames: sanitizeMentionedNames(page.mentionedNames),
        status: page.status || 'draft',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  } else {
    ops.push((batch) =>
      batch.update(pageRef, {
        folio: (page.folio || '1').slice(0, 40),
        runningHeader: (page.runningHeader || '').slice(0, 200),
        chapter: (page.chapter || '').slice(0, 300),
        images: storedImages,
        blocks: sanitizeBlocks(page.blocks),
        footnotes: sanitizeFootnotes(page.footnotes),
        mentionedNames: sanitizeMentionedNames(page.mentionedNames),
        status: page.status || 'draft',
        updatedAt: serverTimestamp(),
      })
    );
  }

  await commitBatchedWrites(ops, uid, 'save-page');
}

export async function updateFirestorePageFields(
  uid: string,
  pageId: string,
  payload: Partial<
    Pick<
      BookPage,
      'folio' | 'runningHeader' | 'chapter' | 'images' | 'blocks' | 'footnotes' | 'mentionedNames' | 'status'
    >
  >
): Promise<BookProject> {
  const path = `${projectPath(uid)}/pages/${pageId}`;
  const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (payload.folio !== undefined) updates.folio = (payload.folio.trim() || '1').slice(0, 40);
  if (payload.runningHeader !== undefined) {
    updates.runningHeader = payload.runningHeader.slice(0, 200);
  }
  if (payload.chapter !== undefined) updates.chapter = payload.chapter.slice(0, 300);
  if (payload.images !== undefined) updates.images = toStoredPageImages(payload.images);
  if (payload.blocks !== undefined) updates.blocks = sanitizeBlocks(payload.blocks);
  if (payload.footnotes !== undefined) updates.footnotes = sanitizeFootnotes(payload.footnotes);
  if (payload.mentionedNames !== undefined) {
    updates.mentionedNames = sanitizeMentionedNames(payload.mentionedNames);
  }
  if (payload.status !== undefined) updates.status = payload.status;

  try {
    await updateDoc(doc(db, path), updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
  return fetchFirestoreBook(uid);
}

export async function removeFirestorePageImage(
  uid: string,
  page: BookPage,
  imageId: string
): Promise<BookProject> {
  const rootPath = projectPath(uid);
  const nextImages = page.images.filter((img) => img.id !== imageId);
  const ops: Array<(batch: WriteBatch) => void> = [
    (batch) =>
      batch.update(doc(db, `${rootPath}/pages/${page.id}`), {
        images: toStoredPageImages(nextImages),
        updatedAt: serverTimestamp(),
      }),
  ];
  if (page.images.some((img) => img.id === imageId && img.url.startsWith('data:image/'))) {
    ops.push((batch) => batch.delete(doc(db, `${rootPath}/pageImages/${imageId}`)));
    imageDataCache.delete(imageId);
  }
  await commitBatchedWrites(ops, uid, 'remove-page-image');
  return fetchFirestoreBook(uid);
}

export async function deleteFirestorePage(uid: string, book: BookProject, pageId: string): Promise<BookProject> {
  const rootPath = projectPath(uid);
  const page = book.pages.find((p) => p.id === pageId);
  const orphanIds = new Set(
    book.persons.filter((p) => p.pageRefs.length === 1 && p.pageRefs[0] === pageId).map((p) => p.id)
  );

  const ops: Array<(batch: WriteBatch) => void> = [
    (batch) => batch.delete(doc(db, `${rootPath}/pages/${pageId}`)),
  ];

  if (page) {
    for (const img of page.images) {
      if (img.url.startsWith('data:image/') || img.url.startsWith(FIRESTORE_IMG_PREFIX)) {
        ops.push((batch) => batch.delete(doc(db, `${rootPath}/pageImages/${img.id}`)));
        imageDataCache.delete(img.id);
      }
    }
  }

  for (const person of book.persons) {
    if (orphanIds.has(person.id)) {
      ops.push((batch) => batch.delete(doc(db, `${rootPath}/persons/${person.id}`)));
    } else if (person.pageRefs.includes(pageId)) {
      ops.push((batch) =>
        batch.update(doc(db, `${rootPath}/persons/${person.id}`), {
          pageRefs: person.pageRefs.filter((r) => r !== pageId),
          updatedAt: serverTimestamp(),
        })
      );
    }
  }

  for (const edge of book.edges) {
    if (edge.pageId === pageId || orphanIds.has(edge.sourceId) || orphanIds.has(edge.targetId)) {
      ops.push((batch) => batch.delete(doc(db, `${rootPath}/edges/${edge.id}`)));
    }
  }

  await commitBatchedWrites(ops, uid, 'delete-page');
  return fetchFirestoreBook(uid);
}

export async function createFirestorePerson(
  uid: string,
  payload: Omit<PersonNode, 'id'>
): Promise<{ book: BookProject; person: PersonNode }> {
  const id = makeValidId('p');
  const person: PersonNode = { ...payload, id };
  const path = `${projectPath(uid)}/persons/${id}`;
  const batch = writeBatch(db);
  batch.set(doc(db, path), buildPersonDocPayload(uid, person, true));
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
  const book = await fetchFirestoreBook(uid);
  return { book, person };
}

export async function updateFirestorePerson(
  uid: string,
  personId: string,
  payload: Partial<Omit<PersonNode, 'id'>>
): Promise<{ book: BookProject; person: PersonNode }> {
  const path = `${projectPath(uid)}/persons/${personId}`;
  const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (payload.canonicalName !== undefined) {
    updates.canonicalName = (payload.canonicalName.trim() || 'Individu').slice(0, 200);
  }
  if (payload.gens !== undefined) updates.gens = String(payload.gens || '').slice(0, 120);
  if (payload.titles !== undefined) updates.titles = String(payload.titles || '').slice(0, 300);
  if (payload.dates !== undefined) updates.dates = String(payload.dates || '').slice(0, 120);
  if (payload.notes !== undefined) updates.notes = String(payload.notes || '').slice(0, 2000);
  if (payload.isUncertain !== undefined) updates.isUncertain = Boolean(payload.isUncertain);
  if (payload.pageRefs !== undefined) updates.pageRefs = payload.pageRefs.slice(0, 100);
  if (payload.x !== undefined && Number.isFinite(payload.x)) {
    updates.x = Math.max(-20000, Math.min(20000, Math.round(payload.x)));
  }
  if (payload.y !== undefined && Number.isFinite(payload.y)) {
    updates.y = Math.max(-20000, Math.min(20000, Math.round(payload.y)));
  }

  try {
    await updateDoc(doc(db, path), updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
  const book = await fetchFirestoreBook(uid);
  const person = book.persons.find((p) => p.id === personId) || {
    id: personId,
    canonicalName: payload.canonicalName || '',
    isUncertain: Boolean(payload.isUncertain),
    pageRefs: payload.pageRefs ?? [],
    x: payload.x ?? 0,
    y: payload.y ?? 0,
  };
  return { book, person };
}

export async function batchUpdateFirestorePositions(
  uid: string,
  positions: Array<{ id: string; x: number; y: number }>
): Promise<BookProject> {
  const rootPath = projectPath(uid);
  const ops: Array<(batch: WriteBatch) => void> = positions.map((pos) => (batch) =>
    batch.update(doc(db, `${rootPath}/persons/${pos.id}`), {
      x: Math.max(-20000, Math.min(20000, Math.round(pos.x))),
      y: Math.max(-20000, Math.min(20000, Math.round(pos.y))),
      updatedAt: serverTimestamp(),
    })
  );
  await commitBatchedWrites(ops, uid, 'batch-positions');
  return fetchFirestoreBook(uid);
}

export async function mergeFirestorePersons(
  uid: string,
  book: BookProject,
  keepId: string,
  mergeId: string
): Promise<BookProject> {
  const rootPath = projectPath(uid);
  const keep = book.persons.find((p) => p.id === keepId);
  const target = book.persons.find((p) => p.id === mergeId);
  if (!keep || !target) throw new Error('Personnage introuvable.');

  const mergedRefs = Array.from(new Set([...keep.pageRefs, ...target.pageRefs])).slice(0, 100);
  const personUpdates: Record<string, unknown> = {
    pageRefs: mergedRefs,
    updatedAt: serverTimestamp(),
  };
  if (!keep.gens && target.gens) personUpdates.gens = target.gens.slice(0, 120);
  if (!keep.titles && target.titles) personUpdates.titles = target.titles.slice(0, 300);
  if (!keep.dates && target.dates) personUpdates.dates = target.dates.slice(0, 120);
  if (target.notes && keep.notes !== target.notes) {
    personUpdates.notes = (keep.notes ? `${keep.notes} · ${target.notes}` : target.notes).slice(
      0,
      2000
    );
  }

  const ops: Array<(batch: WriteBatch) => void> = [
    (batch) => batch.update(doc(db, `${rootPath}/persons/${keepId}`), personUpdates),
    (batch) => batch.delete(doc(db, `${rootPath}/persons/${mergeId}`)),
  ];

  const seenKeys = new Set<string>();
  for (const edge of book.edges) {
    const sourceId = edge.sourceId === mergeId ? keepId : edge.sourceId;
    const targetId = edge.targetId === mergeId ? keepId : edge.targetId;
    if (sourceId === targetId) {
      ops.push((batch) => batch.delete(doc(db, `${rootPath}/edges/${edge.id}`)));
      continue;
    }
    const key = `${sourceId}|${targetId}|${edge.type}`;
    if (seenKeys.has(key)) {
      ops.push((batch) => batch.delete(doc(db, `${rootPath}/edges/${edge.id}`)));
    } else {
      seenKeys.add(key);
      if (sourceId !== edge.sourceId || targetId !== edge.targetId) {
        ops.push((batch) =>
          batch.update(doc(db, `${rootPath}/edges/${edge.id}`), {
            sourceId,
            targetId,
            updatedAt: serverTimestamp(),
          })
        );
      }
    }
  }

  for (const page of book.pages) {
    let changed = false;
    const nextBlocks = page.blocks.map((blk) => {
      if (blk.type === 'stemma' && blk.stemmaNodeIds?.includes(mergeId)) {
        changed = true;
        return {
          ...blk,
          stemmaNodeIds: Array.from(
            new Set(blk.stemmaNodeIds.map((nid) => (nid === mergeId ? keepId : nid)))
          ),
        };
      }
      return blk;
    });
    if (changed) {
      ops.push((batch) =>
        batch.update(doc(db, `${rootPath}/pages/${page.id}`), {
          blocks: sanitizeBlocks(nextBlocks),
          updatedAt: serverTimestamp(),
        })
      );
    }
  }

  for (const tree of book.recomposedTrees) {
    if (tree.nodeIds.includes(mergeId)) {
      ops.push((batch) =>
        batch.update(doc(db, `${rootPath}/recomposedTrees/${tree.id}`), {
          nodeIds: Array.from(
            new Set(tree.nodeIds.map((nid) => (nid === mergeId ? keepId : nid)))
          ).slice(0, 500),
          updatedAt: serverTimestamp(),
        })
      );
    }
  }

  await commitBatchedWrites(ops, uid, 'merge-persons');
  return fetchFirestoreBook(uid);
}

export async function deleteFirestorePerson(
  uid: string,
  book: BookProject,
  personId: string
): Promise<BookProject> {
  const rootPath = projectPath(uid);
  const ops: Array<(batch: WriteBatch) => void> = [
    (batch) => batch.delete(doc(db, `${rootPath}/persons/${personId}`)),
  ];

  for (const edge of book.edges) {
    if (edge.sourceId === personId || edge.targetId === personId) {
      ops.push((batch) => batch.delete(doc(db, `${rootPath}/edges/${edge.id}`)));
    }
  }

  for (const page of book.pages) {
    let changed = false;
    const nextBlocks = page.blocks.map((blk) => {
      if (blk.type === 'stemma' && blk.stemmaNodeIds?.includes(personId)) {
        changed = true;
        return {
          ...blk,
          stemmaNodeIds: blk.stemmaNodeIds.filter((nid) => nid !== personId),
        };
      }
      return blk;
    });
    if (changed) {
      ops.push((batch) =>
        batch.update(doc(db, `${rootPath}/pages/${page.id}`), {
          blocks: sanitizeBlocks(nextBlocks),
          updatedAt: serverTimestamp(),
        })
      );
    }
  }

  for (const tree of book.recomposedTrees) {
    if (tree.nodeIds.includes(personId)) {
      ops.push((batch) =>
        batch.update(doc(db, `${rootPath}/recomposedTrees/${tree.id}`), {
          nodeIds: tree.nodeIds.filter((nid) => nid !== personId),
          updatedAt: serverTimestamp(),
        })
      );
    }
  }

  await commitBatchedWrites(ops, uid, 'delete-person');
  return fetchFirestoreBook(uid);
}

export async function createFirestoreEdge(
  uid: string,
  payload: { sourceId: string; targetId: string; type: EdgeType; label?: string; pageId?: string }
): Promise<{ book: BookProject; edge: GenealogyEdge }> {
  const id = makeValidId('e');
  const edge: GenealogyEdge = {
    id,
    sourceId: payload.sourceId,
    targetId: payload.targetId,
    type: payload.type,
    label: payload.label,
    pageId: payload.pageId || 'unified',
  };
  const path = `${projectPath(uid)}/edges/${id}`;
  const batch = writeBatch(db);
  batch.set(doc(db, path), buildEdgeDocPayload(uid, edge, true));
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
  const book = await fetchFirestoreBook(uid);
  return { book, edge };
}

export async function updateFirestoreEdge(
  uid: string,
  currentEdge: GenealogyEdge,
  payload: { type?: EdgeType; label?: string; swap?: boolean }
): Promise<BookProject> {
  const path = `${projectPath(uid)}/edges/${currentEdge.id}`;
  const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (payload.type) updates.type = payload.type;
  if (payload.label !== undefined) updates.label = String(payload.label || '').slice(0, 200);
  if (payload.swap) {
    updates.sourceId = currentEdge.targetId;
    updates.targetId = currentEdge.sourceId;
  }
  try {
    await updateDoc(doc(db, path), updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
  return fetchFirestoreBook(uid);
}

export async function deleteFirestoreEdge(uid: string, edgeId: string): Promise<BookProject> {
  const path = `${projectPath(uid)}/edges/${edgeId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
  return fetchFirestoreBook(uid);
}

export async function createFirestoreRecomposedTree(
  uid: string,
  payload: { title: string; description?: string; nodeIds: string[] }
): Promise<{ book: BookProject; tree: RecomposedTree }> {
  const id = makeValidId('tree');
  const tree: RecomposedTree = {
    id,
    title: payload.title,
    description: payload.description,
    nodeIds: payload.nodeIds,
    createdAt: new Date().toISOString(),
  };
  const path = `${projectPath(uid)}/recomposedTrees/${id}`;
  const batch = writeBatch(db);
  batch.set(doc(db, path), buildTreeDocPayload(uid, tree, true));
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
  const book = await fetchFirestoreBook(uid);
  return { book, tree };
}

export async function deleteFirestoreRecomposedTree(
  uid: string,
  treeId: string
): Promise<BookProject> {
  const path = `${projectPath(uid)}/recomposedTrees/${treeId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
  return fetchFirestoreBook(uid);
}

export async function replaceBookInFirestore(uid: string, book: BookProject): Promise<BookProject> {
  await clearProjectInFirestore(uid);
  await seedBookToFirestore(uid, book);
  return fetchFirestoreBook(uid);
}

export async function applyAiExtractionToFirestore(
  uid: string,
  book: BookProject,
  page: BookPage,
  extracted: {
    folio?: string;
    runningHeader?: string;
    chapter?: string;
    blocks: Array<{ type: 'heading' | 'paragraph' | 'stemma'; text?: string; stemmaTitle?: string }>;
    footnotes: Array<{ number: number; text: string }>;
    mentionedNames: string[];
    stemmaNodes?: Array<{
      localId: string;
      canonicalName: string;
      gens?: string;
      titles?: string;
      dates?: string;
      notes?: string;
      isUncertain?: boolean;
      xPercent: number;
      yPercent: number;
    }>;
    stemmaEdges?: Array<{
      sourceLocalId: string;
      targetLocalId: string;
      type: EdgeType;
      label?: string;
    }>;
  },
  replaceStemma: boolean,
  explicitFolio?: string
): Promise<void> {
  const rootPath = projectPath(uid);
  const ops: Array<(batch: WriteBatch) => void> = [];

  const nextFolio = explicitFolio?.trim() || extracted.folio || page.folio;
  const nextHeader = extracted.runningHeader || page.runningHeader;
  const nextChapter = extracted.chapter || page.chapter;
  const nextFootnotes =
    extracted.footnotes.length > 0 ? extracted.footnotes : page.footnotes;
  const nextNames = sanitizeMentionedNames([
    ...(page.mentionedNames ?? []),
    ...(extracted.mentionedNames ?? []),
  ]);

  const existingPagePersonIds = book.persons
    .filter((p) => p.pageRefs.includes(page.id))
    .map((p) => p.id);

  let stemmaNodeIds = existingPagePersonIds;
  const incomingNodes = extracted.stemmaNodes ?? [];
  const incomingEdges = extracted.stemmaEdges ?? [];

  if ((replaceStemma || existingPagePersonIds.length === 0) && incomingNodes.length > 0) {
    if (replaceStemma) {
      const removeSet = new Set(
        book.persons
          .filter((p) => p.pageRefs.length === 1 && p.pageRefs[0] === page.id)
          .map((p) => p.id)
      );
      for (const person of book.persons) {
        if (removeSet.has(person.id)) {
          ops.push((batch) => batch.delete(doc(db, `${rootPath}/persons/${person.id}`)));
        } else if (person.pageRefs.includes(page.id)) {
          ops.push((batch) =>
            batch.update(doc(db, `${rootPath}/persons/${person.id}`), {
              pageRefs: person.pageRefs.filter((r) => r !== page.id),
              updatedAt: serverTimestamp(),
            })
          );
        }
      }
      for (const edge of book.edges) {
        if (edge.pageId === page.id || removeSet.has(edge.sourceId) || removeSet.has(edge.targetId)) {
          ops.push((batch) => batch.delete(doc(db, `${rootPath}/edges/${edge.id}`)));
        }
      }
    }

    const localToGlobalId = new Map<string, string>();
    const newPersonIds: string[] = [];

    const isDenseTree = incomingNodes.length > 16;
    const spanX = isDenseTree ? 1550 : 1100;
    const spanY = isDenseTree ? 1320 : 700;

    incomingNodes.forEach((node, idx) => {
      const id = makeValidId('p');
      localToGlobalId.set(node.localId, id);
      newPersonIds.push(id);
      const person: PersonNode = {
        id,
        canonicalName: node.canonicalName,
        gens: node.gens,
        titles: node.titles,
        dates: node.dates,
        notes: node.notes,
        isUncertain: Boolean(node.isUncertain),
        pageRefs: [page.id],
        x: Math.round(
          ((Number.isFinite(node.xPercent) ? node.xPercent : (idx % 4) * 25 + 12) / 100) * spanX +
            80
        ),
        y: Math.round(
          ((Number.isFinite(node.yPercent) ? node.yPercent : Math.floor(idx / 4) * 25 + 12) / 100) *
            spanY +
            60
        ),
      };
      ops.push((batch) =>
        batch.set(doc(db, `${rootPath}/persons/${id}`), buildPersonDocPayload(uid, person, true))
      );
    });

    for (const edge of incomingEdges) {
      const sourceId = localToGlobalId.get(edge.sourceLocalId);
      const targetId = localToGlobalId.get(edge.targetLocalId);
      if (sourceId && targetId && sourceId !== targetId) {
        const edgeId = makeValidId('e');
        const gEdge: GenealogyEdge = {
          id: edgeId,
          sourceId,
          targetId,
          type: edge.type,
          label: edge.label,
          pageId: page.id,
        };
        ops.push((batch) =>
          batch.set(doc(db, `${rootPath}/edges/${edgeId}`), buildEdgeDocPayload(uid, gEdge, true))
        );
      }
    }

    stemmaNodeIds = newPersonIds;
  }

  const nextBlocks: ContentBlock[] = extracted.blocks.map((block) =>
    block.type === 'stemma'
      ? {
          type: 'stemma' as const,
          stemmaTitle: block.stemmaTitle || `Stemma — p. ${nextFolio}`,
          stemmaNodeIds,
        }
      : {
          type: block.type,
          text: block.text || '',
        }
  );

  if (stemmaNodeIds.length > 0 && !nextBlocks.some((b) => b.type === 'stemma')) {
    nextBlocks.push({
      type: 'stemma',
      stemmaTitle: `Stemma — p. ${nextFolio}`,
      stemmaNodeIds,
    });
  }

  ops.push((batch) =>
    batch.update(doc(db, `${rootPath}/pages/${page.id}`), {
      folio: nextFolio.slice(0, 40),
      runningHeader: nextHeader.slice(0, 200),
      chapter: nextChapter.slice(0, 300),
      blocks: sanitizeBlocks(nextBlocks),
      footnotes: sanitizeFootnotes(nextFootnotes),
      mentionedNames: nextNames,
      status: 'ai_extracted',
      updatedAt: serverTimestamp(),
    })
  );

  await commitBatchedWrites(ops, uid, 'apply-ai-extraction');
}
