/**
 * UserJourneyService - Dynamic Onboarding, Tips & Notification Flow Configuration
 * Task 14: Dynamic Onboarding, Tips & Notification Flow Configuration
 */

import { configManager } from '../config/ConfigManager';
import { JourneyConfig, JourneyStepConfig, TipConfig, NotificationChannelConfig } from '../config/types';

export interface JourneyState {
  journeyId: string;
  currentStepIndex: number;
  completed: boolean;
  skipped: boolean;
  data: Record<string, unknown>;
}

export class UserJourneyService {
  private static instance: UserJourneyService;
  private activeJourneys: Map<string, JourneyState> = new Map();
  private shownTips: Set<string> = new Set();
  private tipCounts: Map<string, number> = new Map();

  static getInstance(): UserJourneyService {
    if (!UserJourneyService.instance) {
      UserJourneyService.instance = new UserJourneyService();
    }
    return UserJourneyService.instance;
  }

  getJourneys(): JourneyConfig[] {
    return configManager.getSection('journeys').definitions;
  }

  getJourney(id: string): JourneyConfig | undefined {
    return this.getJourneys().find((j) => j.id === id);
  }

  getOnboardingJourney(): JourneyConfig | undefined {
    return this.getJourneys().find((j) => j.type === 'onboarding' && j.enabled);
  }

  startJourney(journeyId: string): JourneyState {
    const state: JourneyState = {
      journeyId,
      currentStepIndex: 0,
      completed: false,
      skipped: false,
      data: {},
    };
    this.activeJourneys.set(journeyId, state);
    return state;
  }

  getCurrentStep(journeyId: string): { step: JourneyStepConfig; isLast: boolean } | undefined {
    const state = this.activeJourneys.get(journeyId);
    const journey = this.getJourney(journeyId);
    if (!state || !journey) return undefined;

    const step = journey.steps[state.currentStepIndex];
    if (!step) return undefined;

    // Check skip conditions
    if (this.shouldSkipStep(step, state)) {
      this.advance(journeyId);
      return this.getCurrentStep(journeyId);
    }

    return { step, isLast: state.currentStepIndex === journey.steps.length - 1 };
  }

  advance(journeyId: string): JourneyState | undefined {
    const state = this.activeJourneys.get(journeyId);
    const journey = this.getJourney(journeyId);
    if (!state || !journey) return undefined;

    if (state.currentStepIndex < journey.steps.length - 1) {
      state.currentStepIndex++;
    } else {
      state.completed = true;
    }

    this.activeJourneys.set(journeyId, state);
    return state;
  }

  skipJourney(journeyId: string): void {
    const state = this.activeJourneys.get(journeyId);
    if (state) {
      state.skipped = true;
      this.activeJourneys.set(journeyId, state);
    }
  }

  setJourneyData(journeyId: string, key: string, value: unknown): void {
    const state = this.activeJourneys.get(journeyId);
    if (state) {
      state.data[key] = value;
    }
  }

  private shouldSkipStep(step: JourneyStepConfig, state: JourneyState): boolean {
    if (!step.skipConditions) return false;
    for (const condition of step.skipConditions) {
      const value = state.data[condition.field];
      if (condition.condition === 'is-set' && value !== undefined) return true;
      if (condition.condition === 'is-true' && value === true) return true;
    }
    return false;
  }

  // Tips
  getTips(): TipConfig[] {
    return configManager.getSection('journeys').tips;
  }

  shouldShowTip(tipId: string): boolean {
    const tip = this.getTips().find((t) => t.id === tipId);
    if (!tip) return false;

    if (this.shownTips.has(tipId) && tip.dismissPersistence) return false;

    const count = this.tipCounts.get(tipId) || 0;
    return count < tip.frequencyCap;
  }

  markTipShown(tipId: string): void {
    this.shownTips.add(tipId);
    this.tipCounts.set(tipId, (this.tipCounts.get(tipId) || 0) + 1);

    try {
      localStorage.setItem(`tip-shown-${tipId}`, Date.now().toString());
    } catch {
      // ignore
    }
  }

  // Notifications
  getNotificationChannels(): NotificationChannelConfig[] {
    return configManager.getSection('journeys').notifications.channels;
  }

  async sendNotification(type: string, payload: { title: string; message: string }): Promise<void> {
    const channels = this.getNotificationChannels().filter((c) => c.enabled);
    for (const channel of channels) {
      switch (channel.type) {
        case 'in-app':
          window.dispatchEvent(
            new CustomEvent('in-app-notification', { detail: payload })
          );
          break;
        case 'os':
          if ('Notification' in window && Notification.permission === 'granted') {
            new Notification(payload.title, { body: payload.message });
          }
          break;
        case 'slack-webhook':
          // TODO: Implement Slack webhook
          break;
        case 'email':
          // TODO: Implement email
          break;
      }
    }
  }
}

export const userJourneyService = UserJourneyService.getInstance();
