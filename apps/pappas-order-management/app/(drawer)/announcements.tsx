import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Image,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { ActivityIndicator, Text } from 'react-native-paper';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import type { Announcement, AnnouncementStatus } from '@my-small-business/types';
import { appDialog as Alert } from '@/lib/app-dialog';
import { designTokens as t } from '@/lib/redesign';
import { supabase } from '@/lib/supabase';
import {
  deleteAnnouncement,
  fetchAnnouncements,
  formatAnnouncementScheduleInput,
  parseAnnouncementScheduleInput,
  uploadAnnouncementImage,
  upsertAnnouncement,
} from '@/lib/announcements';
import { ChoiceTabs } from '@/components/ui/ChoiceTabs';
import { ActionButton as Button } from '@/components/ui/ActionButton';
import { FormField, StatusBadge, WorkspaceHeader } from '@/components/ui';
import { SettingsEditor } from '@/components/settings/SettingsEditor';

type EditorState = {
  id?: string;
  title: string;
  body: string;
  image_url: string;
  action_button_text: string;
  action_button_link: string;
  status: AnnouncementStatus;
  priorityText: string;
  startsAtText: string;
  endsAtText: string;
};

const EMPTY_EDITOR: EditorState = {
  title: '',
  body: '',
  image_url: '',
  action_button_text: '',
  action_button_link: '',
  status: 'published',
  priorityText: '0',
  startsAtText: '',
  endsAtText: '',
};

const STATUS_BADGE_MAP: Record<AnnouncementStatus, { tone: 'success' | 'warning' | 'neutral'; label: string }> = {
  published: { tone: 'success', label: 'Published' },
  draft: { tone: 'warning', label: 'Draft' },
  archived: { tone: 'neutral', label: 'Archived' },
};

export default function AnnouncementsScreen() {
  const { width: windowWidth } = useWindowDimensions();
  const compact = windowWidth < 600;
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | AnnouncementStatus>('all');

  const [editorVisible, setEditorVisible] = useState(false);
  const [editor, setEditor] = useState<EditorState>(EMPTY_EDITOR);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);

  const loadAnnouncements = useCallback(async (isRefresh = false) => {
    try {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      const data = await fetchAnnouncements();
      setAnnouncements(data);
    } catch (error) {
      Alert.alert(
        'Failed to load announcements',
        error instanceof Error ? error.message : 'Unable to fetch announcements.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadAnnouncements();
  }, [loadAnnouncements]);

  const filteredAnnouncements = useMemo(() => {
    if (statusFilter === 'all') return announcements;
    return announcements.filter((a) => a.status === statusFilter);
  }, [announcements, statusFilter]);

  const openCreate = () => {
    setEditor(EMPTY_EDITOR);
    setEditorVisible(true);
  };

  const openEdit = (item: Announcement) => {
    setEditor({
      id: item.id,
      title: item.title,
      body: item.body ?? '',
      image_url: item.image_url ?? '',
      action_button_text: item.action_button_text ?? '',
      action_button_link: item.action_button_link ?? '',
      status: item.status,
      priorityText: String(item.priority ?? 0),
      startsAtText: formatAnnouncementScheduleInput(item.starts_at),
      endsAtText: formatAnnouncementScheduleInput(item.ends_at),
    });
    setEditorVisible(true);
  };

  const handlePickAndUploadImage = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'image/*',
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets || result.assets.length === 0) return;

      setUploadingImage(true);
      const file = result.assets[0];
      const url = await uploadAnnouncementImage(file, {
        read: async (asset) => {
          if (Platform.OS !== 'web') return new File(asset.uri).arrayBuffer();
          const response = await fetch(asset.uri);
          if (!response.ok) throw new Error(`File read failed (${response.status})`);
          return response.arrayBuffer();
        },
        upload: async (path, bytes, contentType) => {
          const { error } = await supabase.storage
            .from('tv_menus')
            .upload(path, bytes, { contentType, upsert: false });
          if (error) throw error;
          return supabase.storage.from('tv_menus').getPublicUrl(path).data.publicUrl;
        },
      });
      setEditor((prev) => ({ ...prev, image_url: url }));
    } catch (error) {
      Alert.alert(
        'Image upload failed',
        error instanceof Error ? error.message : 'Unable to upload announcement image.'
      );
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSave = async () => {
    if (!editor.title.trim()) {
      Alert.alert('Title required', 'Please enter an announcement title.');
      return;
    }

    let startsAt: string | null;
    let endsAt: string | null;
    try {
      startsAt = parseAnnouncementScheduleInput(editor.startsAtText);
      endsAt = parseAnnouncementScheduleInput(editor.endsAtText);
    } catch (error) {
      Alert.alert('Invalid schedule', error instanceof Error ? error.message : 'Invalid date/time.');
      return;
    }

    if (startsAt && endsAt && new Date(endsAt).getTime() < new Date(startsAt).getTime()) {
      Alert.alert('Invalid schedule', 'End date/time must be after start date/time.');
      return;
    }

    const priority = Number.parseInt(editor.priorityText.trim() || '0', 10);

    try {
      setSaving(true);
      await upsertAnnouncement({
        id: editor.id,
        title: editor.title.trim(),
        body: editor.body.trim() || null,
        image_url: editor.image_url.trim() || null,
        action_button_text: editor.action_button_text.trim() || null,
        action_button_link: editor.action_button_link.trim() || null,
        status: editor.status,
        priority: Number.isFinite(priority) ? priority : 0,
        starts_at: startsAt,
        ends_at: endsAt,
      });
      setEditorVisible(false);
      await loadAnnouncements(true);
    } catch (error) {
      Alert.alert(
        'Save failed',
        error instanceof Error ? error.message : 'Unable to save announcement.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (item: Announcement) => {
    Alert.alert(
      'Delete announcement',
      `Delete "${item.title}"? This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteAnnouncement(item.id);
              await loadAnnouncements(true);
            } catch (error) {
              Alert.alert(
                'Delete failed',
                error instanceof Error ? error.message : 'Unable to delete announcement.'
              );
            }
          },
        },
      ]
    );
  };

  return (
    <View style={styles.screen}>
      <WorkspaceHeader
        title="Announcements"
        actions={
          <Button mode="contained" icon="plus" onPress={openCreate}>
            New announcement
          </Button>
        }
      />

      <View style={[styles.filterBar, { paddingHorizontal: compact ? 12 : 20 }]}>
        <View style={styles.filterRow}>
          {(['all', 'published', 'draft', 'archived'] as const).map((status) => (
            <Button
              key={status}
              mode="outlined"
              contentStyle={{ minHeight: 42 }}
              style={{
                backgroundColor: statusFilter === status ? t.color.primaryTint : t.color.surface,
                borderColor: statusFilter === status ? t.color.primary : t.color.border,
              }}
              onPress={() => setStatusFilter(status)}
            >
              {status.charAt(0).toUpperCase() + status.slice(1)}
            </Button>
          ))}
        </View>
        <Button mode="outlined" icon="refresh" onPress={() => void loadAnnouncements(true)} loading={refreshing}>
          Refresh
        </Button>
      </View>

      <ScrollView
        contentContainerStyle={[styles.container, { padding: compact ? 12 : 20 }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadAnnouncements(true)} />}
      >
        {loading && !refreshing ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" />
            <Text style={styles.muted}>Loading announcements...</Text>
          </View>
        ) : filteredAnnouncements.length === 0 ? (
          <View style={styles.center}>
            <MaterialCommunityIcons name="bullhorn-variant-outline" size={52} color={t.color.muted} />
            <Text style={styles.emptyTitle}>No announcements</Text>
            <Text style={styles.muted}>Create an image or message modal to display on the website home page.</Text>
            <Button mode="contained" icon="plus" onPress={openCreate} style={{ marginTop: 8 }}>
              Create announcement
            </Button>
          </View>
        ) : (
          <View style={styles.grid}>
            {filteredAnnouncements.map((item) => {
              const badge = STATUS_BADGE_MAP[item.status] ?? STATUS_BADGE_MAP.draft;
              const startLabel = formatAnnouncementScheduleInput(item.starts_at) || 'Immediate';
              const endLabel = formatAnnouncementScheduleInput(item.ends_at) || 'No end';
              return (
                <View key={item.id} style={[styles.card, { width: compact ? '100%' : '48.8%' }]}>
                  {item.image_url ? (
                    <Image source={{ uri: item.image_url }} style={styles.cardImage} resizeMode="cover" />
                  ) : null}
                  <View style={styles.cardBody}>
                    <View style={styles.cardHeader}>
                      <Text style={styles.cardTitle} numberOfLines={2}>
                        {item.title}
                      </Text>
                      <StatusBadge tone={badge.tone} label={badge.label} />
                    </View>
                    {item.body ? (
                      <Text style={styles.cardText} numberOfLines={3}>
                        {item.body}
                      </Text>
                    ) : null}
                    <Text style={styles.metaText}>
                      Priority {item.priority ?? 0} • {startLabel} → {endLabel}
                    </Text>
                    {item.action_button_text ? (
                      <Text style={styles.metaText} numberOfLines={1}>
                        Button: {item.action_button_text}
                        {item.action_button_link ? ` (${item.action_button_link})` : ''}
                      </Text>
                    ) : null}
                    <View style={styles.cardActions}>
                      <Button mode="outlined" icon="pencil-outline" onPress={() => openEdit(item)}>
                        Edit
                      </Button>
                      <Button
                        mode="outlined"
                        icon="delete-outline"
                        textColor={t.color.danger}
                        style={{ backgroundColor: t.color.dangerTint }}
                        onPress={() => handleDelete(item)}
                      >
                        Delete
                      </Button>
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      <SettingsEditor
        visible={editorVisible}
        page={false}
        pending={saving}
        wide
        title={editor.id ? 'Edit announcement' : 'New announcement'}
        primaryLabel={editor.id ? 'Save announcement' : 'Create announcement'}
        primaryDisabled={!editor.title.trim() || uploadingImage}
        onCancel={() => setEditorVisible(false)}
        onDone={() => void handleSave()}
      >
        <View style={{ gap: 16 }}>
          <FormField
            label="Title *"
            value={editor.title}
            placeholder="Holiday Hours or Special Offer"
            onChangeText={(title) => setEditor((prev) => ({ ...prev, title }))}
          />

          <FormField
            label="Message body (optional)"
            value={editor.body}
            placeholder="Details shown below the image in the home page modal"
            multiline
            numberOfLines={3}
            onChangeText={(body) => setEditor((prev) => ({ ...prev, body }))}
            style={{ minHeight: 88 }}
          />

          <View style={styles.imagePanel}>
            <View style={styles.imageHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionLabel}>Modal Image</Text>
                <Text style={styles.muted}>Upload an image from this tablet or paste an image URL.</Text>
              </View>
              <Button
                mode="outlined"
                icon="image-plus"
                loading={uploadingImage}
                disabled={uploadingImage}
                onPress={() => void handlePickAndUploadImage()}
              >
                {uploadingImage ? 'Uploading...' : 'Upload image'}
              </Button>
            </View>

            {editor.image_url ? (
              <View style={styles.previewWrap}>
                <Image source={{ uri: editor.image_url }} style={styles.previewImage} resizeMode="contain" />
                <Button
                  mode="outlined"
                  textColor={t.color.danger}
                  style={{ alignSelf: 'flex-start', backgroundColor: t.color.dangerTint }}
                  onPress={() => setEditor((prev) => ({ ...prev, image_url: '' }))}
                >
                  Remove image
                </Button>
              </View>
            ) : null}

            <FormField
              label="Image URL"
              value={editor.image_url}
              placeholder="https://..."
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={(image_url) => setEditor((prev) => ({ ...prev, image_url }))}
            />
          </View>

          <View style={{ gap: 8 }}>
            <Text style={styles.sectionLabel}>Status</Text>
            <ChoiceTabs
              value={editor.status}
              onValueChange={(value) => setEditor((prev) => ({ ...prev, status: value as AnnouncementStatus }))}
              buttons={[
                { value: 'published', label: 'Published' },
                { value: 'draft', label: 'Draft' },
                { value: 'archived', label: 'Archived' },
              ]}
            />
          </View>

          <View style={{ flexDirection: compact ? 'column' : 'row', gap: 12 }}>
            <FormField
              style={{ flex: 1 }}
              label="Priority (higher shows first)"
              value={editor.priorityText}
              keyboardType="number-pad"
              placeholder="0"
              onChangeText={(priorityText) => setEditor((prev) => ({ ...prev, priorityText }))}
            />
            <FormField
              style={{ flex: 1 }}
              label="Action button text (optional)"
              value={editor.action_button_text}
              placeholder="Order Now"
              onChangeText={(action_button_text) => setEditor((prev) => ({ ...prev, action_button_text }))}
            />
          </View>

          <FormField
            label="Action button link (optional)"
            value={editor.action_button_link}
            placeholder="/order"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(action_button_link) => setEditor((prev) => ({ ...prev, action_button_link }))}
          />

          <View style={{ flexDirection: compact ? 'column' : 'row', gap: 12 }}>
            <FormField
              style={{ flex: 1 }}
              label="Starts at (YYYY-MM-DD HH:mm, optional)"
              value={editor.startsAtText}
              placeholder="2026-12-24 09:00"
              onChangeText={(startsAtText) => setEditor((prev) => ({ ...prev, startsAtText }))}
            />
            <FormField
              style={{ flex: 1 }}
              label="Ends at (YYYY-MM-DD HH:mm, optional)"
              value={editor.endsAtText}
              placeholder="2026-12-26 21:00"
              onChangeText={(endsAtText) => setEditor((prev) => ({ ...prev, endsAtText }))}
            />
          </View>
        </View>
      </SettingsEditor>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.color.background },
  filterBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: t.color.border,
    backgroundColor: t.color.surface,
  },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  container: { gap: 16, paddingBottom: 32 },
  center: { alignItems: 'center', justifyContent: 'center', paddingVertical: 64, gap: 10 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: t.color.text },
  muted: { fontSize: 13, color: t.color.muted, textAlign: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  card: {
    backgroundColor: t.color.surface,
    borderRadius: t.radius.card,
    borderWidth: 1,
    borderColor: t.color.border,
    overflow: 'hidden',
  },
  cardImage: { width: '100%', height: 170, backgroundColor: t.color.background },
  cardBody: { padding: 16, gap: 10 },
  cardHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  cardTitle: { flex: 1, fontSize: 17, fontWeight: '700', color: t.color.text },
  cardText: { fontSize: 14, color: t.color.text, lineHeight: 20 },
  metaText: { fontSize: 12, color: t.color.muted },
  cardActions: { flexDirection: 'row', gap: 10, paddingTop: 8, borderTopWidth: 1, borderColor: t.color.border },
  imagePanel: {
    padding: 14,
    borderRadius: t.radius.control,
    borderWidth: 1,
    borderColor: t.color.border,
    backgroundColor: t.color.background,
    gap: 12,
  },
  imageHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  sectionLabel: { fontSize: 14, fontWeight: '700', color: t.color.text },
  previewWrap: { gap: 10 },
  previewImage: {
    width: '100%',
    height: 180,
    borderRadius: t.radius.control,
    backgroundColor: t.color.surface,
  },
});
