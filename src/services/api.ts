import type {
  BookPage,
  BookProject,
  EdgeType,
  GenealogyEdge,
  PersonNode,
  RecomposedTree,
} from '../types/book';

async function handleResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Erreur serveur (${res.status})`);
  }
  return data as T;
}

export async function fetchBook(): Promise<BookProject> {
  const res = await fetch('/api/book');
  return handleResponse<BookProject>(res);
}

export async function updateBookMeta(payload: {
  title?: string;
  subtitle?: string;
  authorOrSubject?: string;
}): Promise<BookProject> {
  const res = await fetch('/api/book/meta', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<BookProject>(res);
}

export async function resetBookProject(): Promise<BookProject> {
  const res = await fetch('/api/book/reset', { method: 'POST' });
  return handleResponse<BookProject>(res);
}

export async function uploadPageScan(payload: {
  imagesDataUrls: string[];
  folio?: string;
  runningHeader?: string;
  targetPageId?: string;
  runAi?: boolean;
}): Promise<{ book: BookProject; page: BookPage }> {
  const res = await fetch('/api/pages/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<{ book: BookProject; page: BookPage }>(res);
}

export async function addImagesToPage(
  pageId: string,
  imagesDataUrls: string[]
): Promise<{ book: BookProject; page: BookPage }> {
  const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}/images`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imagesDataUrls }),
  });
  return handleResponse<{ book: BookProject; page: BookPage }>(res);
}

export async function deletePageImage(
  pageId: string,
  imageId: string
): Promise<{ book: BookProject; page: BookPage }> {
  const res = await fetch(
    `/api/pages/${encodeURIComponent(pageId)}/images/${encodeURIComponent(imageId)}`,
    { method: 'DELETE' }
  );
  return handleResponse<{ book: BookProject; page: BookPage }>(res);
}

export async function analyzePageWithAi(
  pageId: string,
  replaceStemma = false
): Promise<{ book: BookProject; page: BookPage }> {
  const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ replaceStemma }),
  });
  return handleResponse<{ book: BookProject; page: BookPage }>(res);
}

export async function updatePage(
  pageId: string,
  payload: Partial<
    Pick<BookPage, 'folio' | 'runningHeader' | 'chapter' | 'blocks' | 'footnotes' | 'mentionedNames' | 'status'>
  >
): Promise<BookProject> {
  const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<BookProject>(res);
}

export async function deletePage(pageId: string): Promise<BookProject> {
  const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}`, {
    method: 'DELETE',
  });
  return handleResponse<BookProject>(res);
}

export async function createPerson(
  payload: Omit<PersonNode, 'id'>
): Promise<{ book: BookProject; person: PersonNode }> {
  const res = await fetch('/api/persons', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<{ book: BookProject; person: PersonNode }>(res);
}

export async function updatePerson(
  personId: string,
  payload: Partial<Omit<PersonNode, 'id'>>
): Promise<{ book: BookProject; person: PersonNode }> {
  const res = await fetch(`/api/persons/${encodeURIComponent(personId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<{ book: BookProject; person: PersonNode }>(res);
}

export async function batchUpdatePersonPositions(
  positions: Array<{ id: string; x: number; y: number }>
): Promise<BookProject> {
  const res = await fetch('/api/persons/positions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ positions }),
  });
  return handleResponse<BookProject>(res);
}

export async function mergePersons(keepId: string, mergeId: string): Promise<BookProject> {
  const res = await fetch('/api/persons/merge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ keepId, mergeId }),
  });
  return handleResponse<BookProject>(res);
}

export async function deletePerson(personId: string): Promise<BookProject> {
  const res = await fetch(`/api/persons/${encodeURIComponent(personId)}`, {
    method: 'DELETE',
  });
  return handleResponse<BookProject>(res);
}

export async function createEdge(payload: {
  sourceId: string;
  targetId: string;
  type: EdgeType;
  label?: string;
  pageId?: string;
}): Promise<{ book: BookProject; edge: GenealogyEdge }> {
  const res = await fetch('/api/edges', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<{ book: BookProject; edge: GenealogyEdge }>(res);
}

export async function updateEdge(
  edgeId: string,
  payload: { type?: EdgeType; label?: string; swap?: boolean }
): Promise<BookProject> {
  const res = await fetch(`/api/edges/${encodeURIComponent(edgeId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<BookProject>(res);
}

export async function deleteEdge(edgeId: string): Promise<BookProject> {
  const res = await fetch(`/api/edges/${encodeURIComponent(edgeId)}`, {
    method: 'DELETE',
  });
  return handleResponse<BookProject>(res);
}

export async function createRecomposedTree(payload: {
  title: string;
  description?: string;
  nodeIds: string[];
}): Promise<{ book: BookProject; tree: RecomposedTree }> {
  const res = await fetch('/api/trees', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<{ book: BookProject; tree: RecomposedTree }>(res);
}

export async function deleteRecomposedTree(treeId: string): Promise<BookProject> {
  const res = await fetch(`/api/trees/${encodeURIComponent(treeId)}`, {
    method: 'DELETE',
  });
  return handleResponse<BookProject>(res);
}
