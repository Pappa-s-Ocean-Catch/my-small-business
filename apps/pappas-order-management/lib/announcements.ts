import type { Announcement, AnnouncementUpsertInput } from '@my-small-business/types';
import { supabase } from './supabase';
import {
  formatAnnouncementScheduleInput,
  parseAnnouncementScheduleInput,
  sortAnnouncements,
  uploadAnnouncementImage,
  type PickedAnnouncementImage,
} from './announcements-helpers';

export {
  formatAnnouncementScheduleInput,
  parseAnnouncementScheduleInput,
  sortAnnouncements,
  uploadAnnouncementImage,
  type PickedAnnouncementImage,
};

export async function fetchAnnouncements(): Promise<Announcement[]> {
  const { data, error } = await supabase
    .from('announcements')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) throw error;
  return sortAnnouncements((data ?? []) as Announcement[]);
}

export async function upsertAnnouncement(input: AnnouncementUpsertInput): Promise<Announcement> {
  const title = input.title?.trim();
  if (!title) throw new Error('Title is required.');

  const { data: userRes } = await supabase.auth.getUser();
  const userId = userRes?.user?.id ?? null;

  const payload: Record<string, unknown> = {
    title,
    body: input.body?.trim() || null,
    image_url: input.image_url?.trim() || null,
    action_button_text: input.action_button_text?.trim() || null,
    action_button_link: input.action_button_link?.trim() || null,
    status: input.status,
    priority: Number.isFinite(input.priority) ? input.priority : 0,
    starts_at: input.starts_at || null,
    ends_at: input.ends_at || null,
    updated_by: userId,
  };

  if (input.id) {
    payload.id = input.id;
  } else if (userId) {
    payload.created_by = userId;
  }

  const { data, error } = await supabase
    .from('announcements')
    .upsert(payload, { onConflict: 'id' })
    .select('*')
    .single();

  if (error) throw error;
  return data as Announcement;
}

export async function deleteAnnouncement(id: string): Promise<void> {
  const { error } = await supabase.from('announcements').delete().eq('id', id);
  if (error) throw error;
}
