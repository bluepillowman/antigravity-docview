export type DeliverableStatus = 'completed' | 'partial' | 'ready_for_review';

export type DeliverableKind = 'file' | 'directory' | 'url' | 'snippet';

export type DeliverableRole = 'primary' | 'secondary';

export type DeliverableCategory =
  | 'code'
  | 'markdown'
  | 'html'
  | 'image'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'pdf'
  | 'archive'
  | 'data'
  | 'text'
  | 'directory'
  | 'url'
  | 'snippet'
  | 'binary';

export interface DeliverableItemInput {
  title?: string;
  path?: string;
  url?: string;
  kind?: DeliverableKind;
  role?: DeliverableRole;
  description?: string;
  badge?: string;
  snippet?: string;
  language?: string;
}

export interface NextActionInput {
  label: string;
  prompt: string;
}

export interface PresentDeliverablesInput {
  title: string;
  summary?: string;
  status?: DeliverableStatus;
  workspace?: string;
  items: DeliverableItemInput[];
  nextActions?: NextActionInput[];
}

export interface DeliverableItemView {
  id: string;
  title: string;
  kind: DeliverableKind;
  role: DeliverableRole;
  category: DeliverableCategory;
  description: string;
  badge?: string;
  path?: string;
  relativePath?: string;
  fileUri?: string;
  url?: string;
  previewUrl?: string;
  pdfFileUri?: string;
  extension?: string;
  exists: boolean;
  sizeBytes?: number;
  sizeText?: string;
  modifiedAt?: string;
  lineCount?: number;
  childCount?: number;
  language?: string;
  snippet?: string;
  htmlTitle?: string;
  imageWidth?: number;
  imageHeight?: number;
  previewable: boolean;
  prefersBuiltinBrowser: boolean;
  canOpenInSidePane: boolean;
  canOpenSystem: boolean;
  canReveal: boolean;
}

export interface DeliverableRecord {
  id: string;
  createdAt: string;
  title: string;
  summary: string;
  status: DeliverableStatus;
  workspace?: string;
  workspaceName?: string;
  items: DeliverableItemView[];
  nextActions: NextActionInput[];
}

export interface ImageThumbnailResult {
  ok: boolean;
  imageDataUri?: string;
  imageWidth?: number;
  imageHeight?: number;
  error?: string;
}
