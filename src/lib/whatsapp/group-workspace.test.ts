import { describe, expect, it } from 'vitest';
import {
  activeGroupActivity,
  selectedPresetGroups,
  type GroupAudience,
  type WorkspaceGroup,
  type WorkspaceBroadcast,
  type GroupAutomation,
} from './group-workspace';

const groups: WorkspaceGroup[] = [
  { group_jid: 'a@g.us', subject: 'A', participant_count: 5, is_admin: true },
  { group_jid: 'b@g.us', subject: 'B', participant_count: 8, is_admin: false },
];
const preset: GroupAudience = {
  id: 'p',
  name: 'Clientes',
  sender_channel_id: 'number-a',
  group_jids: ['a@g.us', 'b@g.us', 'missing@g.us', 'a@g.us'],
};

describe('group workspace', () => {
  it('never applies another sender’s preset and ignores unavailable groups', () => {
    expect(selectedPresetGroups(preset, groups, 'number-b', false)).toEqual([]);
    expect(selectedPresetGroups(preset, groups, 'number-a', false)).toEqual([
      'a@g.us',
      'b@g.us',
    ]);
    expect(selectedPresetGroups(preset, groups, 'number-a', true)).toEqual([
      'a@g.us',
    ]);
  });
  it('supports legacy account presets without selecting nonexistent groups', () => {
    expect(
      selectedPresetGroups(
        { ...preset, sender_channel_id: null },
        groups,
        'number-b',
        true
      )
    ).toEqual(['a@g.us']);
  });
  it('combines all queued and running work chronologically, excluding finished records', () => {
    const broadcasts = [
      {
        id: 'old-queued',
        status: 'scheduled',
        scheduled_at: '2026-11-01T10:00:00Z',
        name: 'Old queue',
        total_groups: 3,
      },
      {
        id: 'sending',
        status: 'sending',
        scheduled_at: '2026-11-29T10:00:00Z',
        name: 'Sending',
        total_groups: 2,
      },
      { id: 'finished', status: 'sent', scheduled_at: '2026-11-29T09:00:00Z' },
    ] as WorkspaceBroadcast[];
    const actions = [
      {
        id: 'running',
        status: 'running',
        scheduled_at: '2026-11-29T09:00:00Z',
        action: 'announcement',
        group_subject: 'VIP',
      },
      {
        id: 'future',
        status: 'scheduled',
        scheduled_at: '2026-12-01T09:00:00Z',
        action: 'subject',
        group_subject: 'VIP',
      },
      {
        id: 'cancelled',
        status: 'cancelled',
        scheduled_at: '2026-11-01T09:00:00Z',
      },
    ] as GroupAutomation[];
    expect(
      activeGroupActivity(broadcasts, actions).map((row) => row.id)
    ).toEqual(['old-queued', 'running', 'sending', 'future']);
  });
});
