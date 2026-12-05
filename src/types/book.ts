export type EdgeType =
  | 'parent_child_certain'
  | 'parent_child_uncertain'
  | 'descent_indirect'
  | 'marriage'
  | 'adoption'
  | 'research_hypothesis';

export interface PageImage {
  id: string;
  url: string;
  label?: string;
}

export interface PersonNode {
  id: string;
  canonicalName: string;
  gens?: string;
  titles?: string;
  dates?: string;
  notes?: string;
  isUncertain?: boolean;
  pageRefs: string[];
  x: number;
  y: number;
}

export interface GenealogyEdge {
  id: string;
  sourceId: string;
  targetId: string;
  type: EdgeType;
  label?: string;
  pageId?: string;
}

export interface Footnote {
  number: number;
  text: string;
}

export interface ContentBlock {
  type: 'heading' | 'paragraph' | 'stemma';
  text?: string;
  stemmaTitle?: string;
  stemmaNodeIds?: string[];
}

export interface BookPage {
  id: string;
  folio: string;
  runningHeader: string;
  chapter: string;
  images: PageImage[];
  blocks: ContentBlock[];
  footnotes: Footnote[];
  mentionedNames: string[];
  status: 'verified' | 'ai_extracted' | 'draft';
  createdAt: string;
}

export interface RecomposedTree {
  id: string;
  title: string;
  description?: string;
  nodeIds: string[];
  createdAt: string;
}

export interface BookProject {
  title: string;
  subtitle: string;
  authorOrSubject: string;
  pages: BookPage[];
  persons: PersonNode[];
  edges: GenealogyEdge[];
  recomposedTrees: RecomposedTree[];
}
