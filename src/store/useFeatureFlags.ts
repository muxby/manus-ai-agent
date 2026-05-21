/**
 * Feature Flag Store with Dynamic Feature Flag Service
 * Task 4: Runtime Feature Flag & Capability System
 */

import { create } from 'zustand';
import { featureFlagService, FeatureFlagService } from '../features/FeatureFlagService';

export interface FeatureFlags {
  enableVoiceInput: boolean;
  enableComputerUse: boolean;
  enableMultiAgent: boolean;
  enablePlugins: boolean;
  enableWorkflows: boolean;
  enableThemes: boolean;
  enableFileUpload: boolean;
  enableMessageSearch: boolean;
  enableSessionTemplates: boolean;
  enableNotifications: boolean;
  enableActivityDashboard: boolean;
  enablePromptLibrary: boolean;
  enablePinnedMessages: boolean;
  enableSessionFolders: boolean;
  enableAccentColors: boolean;
  enableThreadReplies: boolean;
  enableMessageReactions: boolean;
  betaFeatures: boolean;
  [key: string]: boolean;
}

interface FeatureFlagStore {
  flags: FeatureFlags;
  loadRemoteFlags: () => Promise<void>;
  setFlag: (key: keyof FeatureFlags, value: boolean) => void;
  isEnabled: (key: string) => boolean;
}

function getFlagsFromService(): FeatureFlags {
  const allFlags: FeatureFlags = {
    enableVoiceInput: featureFlagService.isEnabled('enableVoiceInput'),
    enableComputerUse: featureFlagService.isEnabled('enableComputerUse'),
    enableMultiAgent: featureFlagService.isEnabled('enableMultiAgent'),
    enablePlugins: featureFlagService.isEnabled('enablePlugins'),
    enableWorkflows: featureFlagService.isEnabled('enableWorkflows'),
    enableThemes: featureFlagService.isEnabled('enableThemes'),
    enableFileUpload: featureFlagService.isEnabled('enableFileUpload'),
    enableMessageSearch: featureFlagService.isEnabled('enableMessageSearch'),
    enableSessionTemplates: featureFlagService.isEnabled('enableSessionTemplates'),
    enableNotifications: featureFlagService.isEnabled('enableNotifications'),
    enableActivityDashboard: featureFlagService.isEnabled('enableActivityDashboard'),
    enablePromptLibrary: featureFlagService.isEnabled('enablePromptLibrary'),
    enablePinnedMessages: featureFlagService.isEnabled('enablePinnedMessages'),
    enableSessionFolders: featureFlagService.isEnabled('enableSessionFolders'),
    enableAccentColors: featureFlagService.isEnabled('enableAccentColors'),
    enableThreadReplies: featureFlagService.isEnabled('enableThreadReplies'),
    enableMessageReactions: featureFlagService.isEnabled('enableMessageReactions'),
    betaFeatures: featureFlagService.isEnabled('betaFeatures'),
  };

  // Add any additional flags defined in config
  const allRegistered = featureFlagService.getAllFlags();
  for (const key of Object.keys(allRegistered)) {
    if (!(key in allFlags)) {
      allFlags[key] = featureFlagService.isEnabled(key);
    }
  }

  return allFlags;
}

export const useFeatureFlags = create<FeatureFlagStore>((set) => {
  // Subscribe to feature flag service changes
  featureFlagService.onChange(() => {
    set({ flags: getFlagsFromService() });
  });

  return {
    flags: getFlagsFromService(),
    loadRemoteFlags: async () => {
      // Remote flags are automatically polled by FeatureFlagService
      // This method just triggers a state refresh
      set({ flags: getFlagsFromService() });
    },
    setFlag: (key, value) => {
      featureFlagService.setLocalOverride(key as string, value);
      set({ flags: getFlagsFromService() });
    },
    isEnabled: (key) => featureFlagService.isEnabled(key),
  };
});
