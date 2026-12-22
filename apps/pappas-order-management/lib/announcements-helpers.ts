import type { Announcement, AnnouncementStatus } from '@my-small-business/types';

export type PickedAnnouncementImage = {
  uri: string;
  name: string;
  mimeType?: string | null;
};

type UploadDependencies = {
  read: (file: PickedAnnouncementImage) => Promise<ArrayBuffer>;
  upload: (path: string, bytes: ArrayBuffer, contentType: string) => Promise<string>;
};

const STATUS_ORDER: Record<AnnouncementStatus, number> = {
  published: 0,
  draft: 1,
  archived: 2,
};

export function sortAnnouncements(items: Announcement[]): Announcement[] {
  return [...items].sort((a, b) => {
    const statusDiff = (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9);
    if (statusDiff !== 0) return statusDiff;
    if ((b.priority ?? 0) !== (a.priority ?? 0)) return (b.priority ?? 0) - (a.priority ?? 0);
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
}

export function formatAnnouncementScheduleInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function parseAnnouncementScheduleInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid date/time "${trimmed}". Use YYYY-MM-DD HH:mm (for example 2026-12-25 09:00).`);
  }
  return d.toISOString();
}

export async function uploadAnnouncementImage(
  file: PickedAnnouncementImage,
  dependencies: UploadDependencies
): Promise<string> {
  const bytes = await dependencies.read(file);
  if (!bytes.byteLength) {
    throw new Error('The selected image is empty.');
  }
  const extension = file.name.match(/\.([a-zA-Z0-9]+)$/)?.[1]?.toLowerCase() || 'jpg';
  const contentType =
    file.mimeType ||
    ({
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
      gif: 'image/gif',
    } as Record<string, string>)[extension] ||
    'application/octet-stream';
  const path = `announcements/${Date.now()}-${Math.random().toString(36).slice(2)}.${extension}`;
  return dependencies.upload(path, bytes, contentType);
}
