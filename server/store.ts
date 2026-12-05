import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BookPage, BookProject, PageImage } from '../src/types/book.ts';
import { INITIAL_BOOK_PROJECT } from './seedBook.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const BOOK_FILE = path.resolve(DATA_DIR, 'book.json');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
export const PUBLIC_ASSETS_DIR = path.resolve(process.cwd(), 'public', 'assets', 'aistudio');

function ensureDirectories() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
}

export function parseFolioSortKey(folio: string): number {
  const match = /(\d+)/.exec(folio);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

export function sortBookPages(pages: BookPage[]): BookPage[] {
  return [...pages].sort((a, b) => {
    const ka = parseFolioSortKey(a.folio);
    const kb = parseFolioSortKey(b.folio);
    if (ka !== kb) return ka - kb;
    return a.folio.localeCompare(b.folio, 'fr', { numeric: true });
  });
}

type LegacyBookPage = BookPage & { imageUrl?: string };

function normalizeLoadedBook(rawBook: Omit<BookProject, 'pages'> & { pages?: LegacyBookPage[] }): BookProject {
  const normalizedPages: BookPage[] = (rawBook.pages ?? []).map((p) => {
    const legacyUrl = p.imageUrl;
    let images: PageImage[] = Array.isArray(p.images) ? p.images : [];
    if (images.length === 0 && typeof legacyUrl === 'string' && legacyUrl) {
      images = [
        {
          id: `img-${p.id}-1`,
          url: legacyUrl,
          label: 'Page complète',
        },
      ];
    }
    return {
      id: p.id,
      folio: p.folio,
      runningHeader: p.runningHeader,
      chapter: p.chapter,
      images,
      blocks: Array.isArray(p.blocks) ? p.blocks : [],
      footnotes: Array.isArray(p.footnotes) ? p.footnotes : [],
      mentionedNames: Array.isArray(p.mentionedNames) ? p.mentionedNames : [],
      status: p.status,
      createdAt: p.createdAt,
    };
  });

  return {
    title: rawBook.title,
    subtitle: rawBook.subtitle,
    authorOrSubject: rawBook.authorOrSubject,
    pages: sortBookPages(normalizedPages),
    persons: Array.isArray(rawBook.persons) ? rawBook.persons : [],
    edges: Array.isArray(rawBook.edges) ? rawBook.edges : [],
    recomposedTrees: Array.isArray(rawBook.recomposedTrees) ? rawBook.recomposedTrees : [],
  };
}

export function loadBook(): BookProject {
  ensureDirectories();
  if (!fs.existsSync(BOOK_FILE)) {
    const initial = structuredClone(INITIAL_BOOK_PROJECT);
    saveBook(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(BOOK_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return normalizeLoadedBook(parsed);
  } catch {
    const initial = structuredClone(INITIAL_BOOK_PROJECT);
    saveBook(initial);
    return initial;
  }
}

export function saveBook(book: BookProject): void {
  ensureDirectories();
  book.pages = sortBookPages(book.pages);
  const tempPath = path.resolve(DATA_DIR, `book.${crypto.randomUUID()}.tmp`);
  fs.writeFileSync(tempPath, JSON.stringify(book, null, 2), 'utf-8');
  fs.renameSync(tempPath, BOOK_FILE);
}

export function resetBook(): BookProject {
  const initial = structuredClone(INITIAL_BOOK_PROJECT);
  saveBook(initial);
  return initial;
}

const ALLOWED_MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

export function saveUploadedImage(dataUrl: string): { filename: string; publicUrl: string } {
  ensureDirectories();
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!match) {
    throw new Error('Format image invalide. Formats acceptés : JPEG, PNG ou WebP.');
  }
  const mimeType = match[1].toLowerCase();
  const ext = ALLOWED_MIME_EXTENSIONS[mimeType];
  if (!ext) {
    throw new Error('Type MIME non autorisé.');
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.byteLength === 0 || buffer.byteLength > 15 * 1024 * 1024) {
    throw new Error("La taille de l'image doit être comprise entre 1 octet et 15 Mo.");
  }
  const filename = `scan_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`;
  const targetPath = path.resolve(UPLOADS_DIR, filename);
  if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('Chemin de fichier invalide.');
  }
  fs.writeFileSync(targetPath, buffer);
  return {
    filename,
    publicUrl: `/api/uploads/${filename}`,
  };
}

export function resolveSafeUploadPath(filename: string): string | null {
  const baseName = path.basename(filename);
  if (!/^[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp)$/i.test(baseName)) {
    return null;
  }
  const resolved = path.resolve(UPLOADS_DIR, baseName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return fs.existsSync(resolved) ? resolved : null;
}

export function readPageImageAsBase64(imageUrl: string): { mimeType: string; base64: string } {
  let filePath: string | null = null;

  if (imageUrl.startsWith('/assets/aistudio/')) {
    const fileName = path.basename(imageUrl);
    const candidate = path.resolve(PUBLIC_ASSETS_DIR, fileName);
    if (candidate.startsWith(PUBLIC_ASSETS_DIR + path.sep) && fs.existsSync(candidate)) {
      filePath = candidate;
    }
  } else if (imageUrl.startsWith('/api/uploads/')) {
    const fileName = path.basename(imageUrl);
    filePath = resolveSafeUploadPath(fileName);
  }

  if (!filePath) {
    throw new Error('Image source introuvable sur le serveur.');
  }

  const ext = path.extname(filePath).toLowerCase();
  const mimeType =
    ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  const buffer = fs.readFileSync(filePath);
  return {
    mimeType,
    base64: buffer.toString('base64'),
  };
}
