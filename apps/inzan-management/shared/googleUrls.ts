import type { DocumentSourceType } from './types';

export interface ParsedGoogleResource {
  valid: boolean;
  sourceType: DocumentSourceType;
  normalizedUrl: string;
  embedUrl: string | null;
  googleFileId: string | null;
  label: string;
  error?: string;
}

const SOURCE_LABELS: Record<DocumentSourceType, string> = {
  google_doc: 'Google Doc',
  google_sheet: 'Google Sheet',
  google_slide: 'Google Slides',
  google_form: 'Google Form',
  google_drive_file: 'Google Drive File',
  google_drive_folder: 'Google Drive Folder',
  pdf: 'PDF Document',
  link: 'Web Link',
};

export function getSourceTypeLabel(sourceType: DocumentSourceType): string {
  return SOURCE_LABELS[sourceType] ?? 'Resource';
}

export function parseGoogleResourceUrl(rawUrl: string): ParsedGoogleResource {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      sourceType: 'link',
      normalizedUrl: '',
      embedUrl: null,
      googleFileId: null,
      label: SOURCE_LABELS.link,
      error: 'URL is required.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      sourceType: 'link',
      normalizedUrl: trimmed,
      embedUrl: null,
      googleFileId: null,
      label: SOURCE_LABELS.link,
      error: 'Please enter a valid http(s) URL.',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      sourceType: 'link',
      normalizedUrl: trimmed,
      embedUrl: null,
      googleFileId: null,
      label: SOURCE_LABELS.link,
      error: 'Only http:// and https:// URLs are permitted.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname;

  // Google Docs
  if (host === 'docs.google.com') {
    const docMatch = pathname.match(/\/document\/d\/([A-Za-z0-9_-]+)/);
    if (docMatch?.[1]) {
      const id = docMatch[1];
      return {
        valid: true,
        sourceType: 'google_doc',
        normalizedUrl: `https://docs.google.com/document/d/${id}/edit`,
        embedUrl: `https://docs.google.com/document/d/${id}/preview`,
        googleFileId: id,
        label: SOURCE_LABELS.google_doc,
      };
    }

    const sheetMatch = pathname.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
    if (sheetMatch?.[1]) {
      const id = sheetMatch[1];
      return {
        valid: true,
        sourceType: 'google_sheet',
        normalizedUrl: `https://docs.google.com/spreadsheets/d/${id}/edit`,
        embedUrl: `https://docs.google.com/spreadsheets/d/${id}/preview`,
        googleFileId: id,
        label: SOURCE_LABELS.google_sheet,
      };
    }

    const slideMatch = pathname.match(/\/presentation\/d\/([A-Za-z0-9_-]+)/);
    if (slideMatch?.[1]) {
      const id = slideMatch[1];
      return {
        valid: true,
        sourceType: 'google_slide',
        normalizedUrl: `https://docs.google.com/presentation/d/${id}/edit`,
        embedUrl: `https://docs.google.com/presentation/d/${id}/embed?start=false&loop=false&delayms=5000`,
        googleFileId: id,
        label: SOURCE_LABELS.google_slide,
      };
    }

    // Google Forms: public responder link (/forms/d/e/<id>/viewform) or editor link (/forms/d/<id>/edit)
    const formPublicMatch = pathname.match(/\/forms\/d\/e\/([A-Za-z0-9_-]+)/);
    if (formPublicMatch?.[1]) {
      const id = formPublicMatch[1];
      return {
        valid: true,
        sourceType: 'google_form',
        normalizedUrl: `https://docs.google.com/forms/d/e/${id}/viewform`,
        embedUrl: `https://docs.google.com/forms/d/e/${id}/viewform?embedded=true`,
        googleFileId: id,
        label: SOURCE_LABELS.google_form,
      };
    }

    const formDirectMatch = pathname.match(/\/forms\/d\/([A-Za-z0-9_-]+)/);
    if (formDirectMatch?.[1]) {
      const id = formDirectMatch[1];
      return {
        valid: true,
        sourceType: 'google_form',
        normalizedUrl: `https://docs.google.com/forms/d/${id}/viewform`,
        embedUrl: `https://docs.google.com/forms/d/${id}/viewform?embedded=true`,
        googleFileId: id,
        label: SOURCE_LABELS.google_form,
      };
    }
  }

  // Google Drive Files & Folders
  if (host === 'drive.google.com') {
    const folderMatch = pathname.match(/\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]+)/);
    if (folderMatch?.[1]) {
      const id = folderMatch[1];
      return {
        valid: true,
        sourceType: 'google_drive_folder',
        normalizedUrl: `https://drive.google.com/drive/folders/${id}`,
        embedUrl: `https://drive.google.com/embeddedfolderview?id=${id}#list`,
        googleFileId: id,
        label: SOURCE_LABELS.google_drive_folder,
      };
    }

    const fileMatch = pathname.match(/\/file\/d\/([A-Za-z0-9_-]+)/);
    if (fileMatch?.[1]) {
      const id = fileMatch[1];
      return {
        valid: true,
        sourceType: 'google_drive_file',
        normalizedUrl: `https://drive.google.com/file/d/${id}/view`,
        embedUrl: `https://drive.google.com/file/d/${id}/preview`,
        googleFileId: id,
        label: SOURCE_LABELS.google_drive_file,
      };
    }

    const idParam = parsed.searchParams.get('id');
    if (idParam && /^[A-Za-z0-9_-]+$/.test(idParam)) {
      return {
        valid: true,
        sourceType: 'google_drive_file',
        normalizedUrl: `https://drive.google.com/file/d/${idParam}/view`,
        embedUrl: `https://drive.google.com/file/d/${idParam}/preview`,
        googleFileId: idParam,
        label: SOURCE_LABELS.google_drive_file,
      };
    }
  }

  if (pathname.toLowerCase().endsWith('.pdf')) {
    return {
      valid: true,
      sourceType: 'pdf',
      normalizedUrl: trimmed,
      embedUrl: trimmed,
      googleFileId: null,
      label: SOURCE_LABELS.pdf,
    };
  }

  return {
    valid: true,
    sourceType: 'link',
    normalizedUrl: trimmed,
    embedUrl: null,
    googleFileId: null,
    label: SOURCE_LABELS.link,
  };
}
