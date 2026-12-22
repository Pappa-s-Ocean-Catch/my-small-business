import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatAnnouncementScheduleInput,
  parseAnnouncementScheduleInput,
  sortAnnouncements,
  uploadAnnouncementImage,
} from '../lib/announcements-helpers';

test('uploadAnnouncementImage uploads bytes with announcements prefix and inferred mime type', async () => {
  const bytes = new Uint8Array([1, 2, 3]).buffer;
  const url = await uploadAnnouncementImage(
    { uri: 'file:///cache/promo.webp', name: 'promo.webp' },
    {
      read: async () => bytes,
      upload: async (path, body, contentType) => {
        assert.match(path, /^announcements\/.+\.webp$/);
        assert.equal(body, bytes);
        assert.equal(contentType, 'image/webp');
        return 'https://cdn.example/announcements/promo.webp';
      },
    }
  );
  assert.equal(url, 'https://cdn.example/announcements/promo.webp');
});

test('uploadAnnouncementImage rejects empty image bytes', async () => {
  await assert.rejects(
    uploadAnnouncementImage(
      { uri: 'file:///cache/empty.png', name: 'empty.png', mimeType: 'image/png' },
      {
        read: async () => new ArrayBuffer(0),
        upload: async () => {
          assert.fail('must not upload empty file');
        },
      }
    ),
    /empty/i
  );
});

test('parseAnnouncementScheduleInput and formatAnnouncementScheduleInput round-trip', () => {
  assert.equal(parseAnnouncementScheduleInput(''), null);
  const iso = parseAnnouncementScheduleInput('2026-12-25 09:30');
  assert.ok(iso);
  assert.equal(formatAnnouncementScheduleInput(iso), '2026-12-25 09:30');
  assert.throws(() => parseAnnouncementScheduleInput('not-a-date'), /invalid date\/time/i);
});

test('sortAnnouncements orders published before draft before archived, then by priority desc', () => {
  const base = {
    body: null,
    image_url: null,
    action_button_text: null,
    action_button_link: null,
    starts_at: null,
    ends_at: null,
    created_by: null,
    updated_by: null,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
  };
  const sorted = sortAnnouncements([
    { ...base, id: '1', title: 'Archived', status: 'archived', priority: 10 },
    { ...base, id: '2', title: 'Low', status: 'published', priority: 1 },
    { ...base, id: '3', title: 'High', status: 'published', priority: 5 },
    { ...base, id: '4', title: 'Draft', status: 'draft', priority: 99 },
  ]);
  assert.deepEqual(
    sorted.map((a) => a.id),
    ['3', '2', '4', '1']
  );
});
