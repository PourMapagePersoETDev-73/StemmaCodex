import { GoogleGenAI, Type } from '@google/genai';
import type { EdgeType } from '../src/types/book.ts';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'Clé API Gemini manquante sur le serveur. Veuillez la configurer dans Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface ExtractedStemmaNode {
  localId: string;
  canonicalName: string;
  gens?: string;
  titles?: string;
  dates?: string;
  notes?: string;
  isUncertain?: boolean;
  xPercent: number;
  yPercent: number;
}

export interface ExtractedStemmaEdge {
  sourceLocalId: string;
  targetLocalId: string;
  type: EdgeType;
  label?: string;
}

export interface ExtractedPageData {
  folio: string;
  runningHeader: string;
  chapter: string;
  blocks: Array<{
    type: 'heading' | 'paragraph' | 'stemma';
    text?: string;
    stemmaTitle?: string;
  }>;
  footnotes: Array<{
    number: number;
    text: string;
  }>;
  mentionedNames: string[];
  stemmaNodes: ExtractedStemmaNode[];
  stemmaEdges: ExtractedStemmaEdge[];
}

export async function analyzeBookPageImages(
  images: Array<{ base64: string; mimeType: string; label?: string }>,
  hintFolio?: string
): Promise<ExtractedPageData> {
  if (images.length === 0) {
    throw new Error('Aucune image à analyser pour cette page.');
  }

  const ai = getAiClient();
  const isMultiShot = images.length > 1;

  const prompt = `Tu es un expert en paléographie, épigraphie, prosopographie romaine/historique et transcription d'ouvrages scientifiques.
Analyse attentivement ${
    isMultiShot
      ? `les ${images.length} photographies ci-jointes qui correspondent aux différentes portions d'une MÊME page (ex. haut/bas, gauche/droite ou zones qui se chevauchent). Tu dois les assembler logiquement sans dupliquer les lignes qui se recouvrent, pour reconstituer UNE SEULE page numérique complète`
      : 'la photographie de page de livre ci-jointe'
  }${hintFolio ? ` (numéro de page / folio indiqué par l'utilisateur : ${hintFolio})` : ''}.

Mission :
1. Reconstitue fidèlement l'intégralité de la page numérique :
   - folio : numéro de page (${hintFolio ? `utilise "${hintFolio}" si cohérent` : 'ex. "1", "336", "73-74"'}).
   - runningHeader : titre courant en haut de page (ex. "Les Neratii", "I] INTRODUCTION").
   - chapter : titre de section ou descriptif concis du contenu de la page.
   - blocks : liste ordonnée des blocs constituant la page :
     * "heading" pour un titre de chapitre/section.
     * "paragraph" pour chaque paragraphe du corps de texte complet (sans troncature). Remplace les appels de note en exposant (ex. 1, 2, ³) par la balise [fn:N] (ex. "trois ou quatre[fn:1]."). Préserve fidèlement les italiques/abréviations latines (cos., praet., sal. pal., PUR, trmcp, mag. eq., c.p., etc.).
     * "stemma" s'il y a un arbre généalogique imprimé à cet endroit de la page (avec un stemmaTitle explicite).
   - footnotes : liste complète des notes de bas de page numérotées ({ number, text }).
   - mentionedNames : tous les noms de personnes historiques, familles (gentes) ou auteurs cités dans le texte ou l'arbre.

2. Si la page contient un arbre généalogique (stemma) — même réparti sur plusieurs clichés — extrais TOUS les individus (stemmaNodes) et TOUTES les relations (stemmaEdges) en une structure unifiée :
   - Pour chaque individu :
     * localId : identifiant court unique dans cette page (ex. "n1", "n2").
     * canonicalName : nom complet tel qu'imprimé (ex. "T. POMPONIUS PROCULUS VITRASIUS POLLIO", "(CAECILIA)").
     * gens : famille / gentilice principal si identifiable.
     * titles : magistratures, prêtrises, fonctions (ex. "cos. II 176", "pont. Vesta, PUR 357-9").
     * dates : dates de naissance/mort ou siècle (ex. "°290, † ap. 248").
     * notes : précisions complémentaires (ex. "mère de Caton", "ép. M. Aemilius Lepidus", "chrétienne").
     * isUncertain : true si le nom est entre parenthèses ou suivi de "?".
     * xPercent : position horizontale relative dans l'arbre (0 à 100).
     * yPercent : position verticale relative dans l'arbre (0 à 100, les générations anciennes en haut).
   - Pour chaque lien généalogique (stemmaEdges) :
     * "parent_child_certain" : trait plein vertical/horizontal reliant un parent à son enfant.
     * "parent_child_uncertain" : ligne en tirets (- - -) indiquant une filiation probable ou hypothétique.
     * "descent_indirect" : flèche pointillée (···>) indiquant une descendance indirecte sur plusieurs générations.
     * "marriage" : symbole ∞ ou "ép." reliant deux conjoints.
     * "adoption" : filiation adoptive.
     * label : précision éventuelle ("∞", "ép. 1)", etc.).

Sois extrêmement rigoureux sur les prénoms romains, chiffres romains, symboles (° pour naissance, † pour décès, ∞ pour mariage) et la fidélité des liens généalogiques.`;

  const parts = [
    ...images.map((img) => ({
      inlineData: {
        mimeType: img.mimeType,
        data: img.base64,
      },
    })),
    { text: prompt },
  ];

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: { parts },
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          folio: { type: Type.STRING },
          runningHeader: { type: Type.STRING },
          chapter: { type: Type.STRING },
          blocks: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                type: { type: Type.STRING },
                text: { type: Type.STRING },
                stemmaTitle: { type: Type.STRING },
              },
              required: ['type'],
            },
          },
          footnotes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                number: { type: Type.INTEGER },
                text: { type: Type.STRING },
              },
              required: ['number', 'text'],
            },
          },
          mentionedNames: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          stemmaNodes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                localId: { type: Type.STRING },
                canonicalName: { type: Type.STRING },
                gens: { type: Type.STRING },
                titles: { type: Type.STRING },
                dates: { type: Type.STRING },
                notes: { type: Type.STRING },
                isUncertain: { type: Type.BOOLEAN },
                xPercent: { type: Type.NUMBER },
                yPercent: { type: Type.NUMBER },
              },
              required: ['localId', 'canonicalName', 'xPercent', 'yPercent'],
            },
          },
          stemmaEdges: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                sourceLocalId: { type: Type.STRING },
                targetLocalId: { type: Type.STRING },
                type: { type: Type.STRING },
                label: { type: Type.STRING },
              },
              required: ['sourceLocalId', 'targetLocalId', 'type'],
            },
          },
        },
        required: [
          'folio',
          'runningHeader',
          'chapter',
          'blocks',
          'footnotes',
          'mentionedNames',
          'stemmaNodes',
          'stemmaEdges',
        ],
      },
    },
  });

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as ExtractedPageData;

  const validEdgeTypes = new Set<EdgeType>([
    'parent_child_certain',
    'parent_child_uncertain',
    'descent_indirect',
    'marriage',
    'adoption',
    'research_hypothesis',
  ]);

  return {
    folio: hintFolio?.trim() || parsed.folio || '?',
    runningHeader: parsed.runningHeader || 'Page numérisée',
    chapter: parsed.chapter || parsed.runningHeader || 'Section sans titre',
    blocks: Array.isArray(parsed.blocks) ? parsed.blocks : [],
    footnotes: Array.isArray(parsed.footnotes) ? parsed.footnotes : [],
    mentionedNames: Array.isArray(parsed.mentionedNames) ? parsed.mentionedNames : [],
    stemmaNodes: Array.isArray(parsed.stemmaNodes) ? parsed.stemmaNodes : [],
    stemmaEdges: Array.isArray(parsed.stemmaEdges)
      ? parsed.stemmaEdges.map((edge) => ({
          ...edge,
          type: validEdgeTypes.has(edge.type) ? edge.type : 'parent_child_certain',
        }))
      : [],
  };
}
