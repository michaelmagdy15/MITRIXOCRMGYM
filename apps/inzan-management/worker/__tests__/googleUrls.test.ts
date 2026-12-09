import { describe, expect, it } from 'vitest';
import { parseGoogleResourceUrl } from '../../shared/googleUrls';

describe('Google Drive, Docs, Sheets, Slides & Forms URL parser', () => {
  it('parses Google Docs, Sheets, and Slides into embeddable preview URLs', () => {
    const doc = parseGoogleResourceUrl('https://docs.google.com/document/d/abc123_XYZ/edit?usp=sharing');
    expect(doc.valid).toBe(true);
    expect(doc.sourceType).toBe('google_doc');
    expect(doc.googleFileId).toBe('abc123_XYZ');
    expect(doc.embedUrl).toBe('https://docs.google.com/document/d/abc123_XYZ/preview');

    const sheet = parseGoogleResourceUrl('https://docs.google.com/spreadsheets/d/sheet999/edit#gid=0');
    expect(sheet.valid).toBe(true);
    expect(sheet.sourceType).toBe('google_sheet');
    expect(sheet.embedUrl).toBe('https://docs.google.com/spreadsheets/d/sheet999/preview');

    const slide = parseGoogleResourceUrl('https://docs.google.com/presentation/d/deck42/edit');
    expect(slide.valid).toBe(true);
    expect(slide.sourceType).toBe('google_slide');
    expect(slide.embedUrl).toContain('/presentation/d/deck42/embed');
  });

  it('parses both /forms/d/e/ and /forms/d/ Google Forms URLs', () => {
    const publicForm = parseGoogleResourceUrl('https://docs.google.com/forms/d/e/1FAIpQLSeDemoForm/viewform');
    expect(publicForm.valid).toBe(true);
    expect(publicForm.sourceType).toBe('google_form');
    expect(publicForm.embedUrl).toBe('https://docs.google.com/forms/d/e/1FAIpQLSeDemoForm/viewform?embedded=true');

    const directForm = parseGoogleResourceUrl('https://docs.google.com/forms/d/1DirectFormId/edit');
    expect(directForm.valid).toBe(true);
    expect(directForm.sourceType).toBe('google_form');
    expect(directForm.embedUrl).toBe('https://docs.google.com/forms/d/1DirectFormId/viewform?embedded=true');
  });

  it('parses Google Drive files and folders', () => {
    const file = parseGoogleResourceUrl('https://drive.google.com/file/d/driveFile77/view?usp=drive_link');
    expect(file.valid).toBe(true);
    expect(file.sourceType).toBe('google_drive_file');
    expect(file.embedUrl).toBe('https://drive.google.com/file/d/driveFile77/preview');

    const folder = parseGoogleResourceUrl('https://drive.google.com/drive/folders/folderABC123?usp=sharing');
    expect(folder.valid).toBe(true);
    expect(folder.sourceType).toBe('google_drive_folder');
    expect(folder.embedUrl).toBe('https://drive.google.com/embeddedfolderview?id=folderABC123#list');
  });

  it('detects PDFs and rejects unsafe non-http protocols', () => {
    const pdf = parseGoogleResourceUrl('https://cdn.inzanathletics.com/handbook.pdf');
    expect(pdf.valid).toBe(true);
    expect(pdf.sourceType).toBe('pdf');

    const xss = parseGoogleResourceUrl('javascript:alert(1)');
    expect(xss.valid).toBe(false);
  });
});
