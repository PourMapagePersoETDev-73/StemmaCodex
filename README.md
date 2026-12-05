# StemmaCodex — Numérisation & Généalogie Historique

Atelier numérique de recomposition d'ouvrages historiques et prosopographiques à partir de photographies de pages : transcription par vision IA (texte, appels de notes et notes infrapaginales), reconstitution interactive d'arbres généalogiques (*stemmata*), rapprochements inter-pages, recherche globale et exportation.

## Fonctionnalités principales

- **Lecture & fac-similé côte à côte** : comparaison entre les clichés originaux (zoom, rotation, support de plusieurs photos pour une même page) et la page numérique recomposée avec notes de bas de page interactives.
- **Extraction intelligente par vision IA (Gemini)** : assemblage de 1 ou plusieurs clichés d'une même page pour restituer les paragraphes, les abréviations latines, les notes infrapaginales et la structure complète des *stemmata*.
- **Atelier de stemma interactif** : édition des fiches prosopographiques, déplacement libre, réorganisation hiérarchique par générations, distinction des liens (*filiation attestée*, *probable en tirets*, *ascendance indirecte en flèche pointillée*, *alliance ∞*, *adoption*, *rapprochement chercheur*).
- **Rapprochement inter-pages & arbres sauvegardés** : composition multi-pages, détection de correspondances, fusion de doublons entre folios et sauvegarde d'arbres personnalisés.
- **Recherche intégrale & exports** : indexation des noms, magistratures, textes et notes ; exportation en **Markdown (`.md`)**, **GEDCOM (`.ged`)**, **JSON**, **SVG** et **PNG haute résolution**.

## Prérequis

- **Node.js 22+** (support natif TypeScript pour `node server.ts` en production)
- Une clé API **Gemini** (`GEMINI_API_KEY`)

## Installation et lancement en local

1. **Cloner le dépôt et installer les dépendances :**

```bash
npm install
```

2. **Configurer les variables d'environnement :**

Copier `.env.example` vers `.env` et renseigner votre clé :

```bash
cp .env.example .env
```

```env
GEMINI_API_KEY="votre_cle_api_gemini"
```

3. **Lancer en mode développement :**

```bash
npm run dev
```

L'application est accessible sur `http://localhost:3000`.

4. **Compiler et lancer en production :**

```bash
npm run build
NODE_ENV=production npm start
```

## Vérification TypeScript

```bash
npm run lint
```

## Structure du projet

- `server.ts` — Serveur Express, routes API (`/api/book`, `/api/pages/*`, `/api/persons/*`, `/api/edges/*`, `/api/trees/*`) et middleware Vite en développement.
- `server/geminiService.ts` — Client `@google/genai` côté serveur pour l'analyse multi-clichés des pages et l'extraction structurée des *stemmata*.
- `server/store.ts` & `server/seedBook.ts` — Persistance JSON locale (`data/book.json`, ignoré par Git), stockage sécurisé des images importées (`data/uploads/`) et données initiales.
- `src/components/` — Lecteur éditorial (`BookReaderView`), éditeur généalogique (`StemmaStudioView`), recherche et index (`SearchIndexView`), sommaire/exports (`SummaryExportView`) et import multi-clichés (`UploadScanModal`).
