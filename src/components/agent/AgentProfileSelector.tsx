import React, { useState } from 'react';
import { CheckCircle2, Plus, Trash2, UserRoundCog } from 'lucide-react';
import { AgentProfile, useAgentProfileStore } from '../../store/useAgentProfileStore';

interface AgentProfileSelectorProps {
  onProfileApplied?: (profile: AgentProfile) => void;
}

export const AgentProfileSelector: React.FC<AgentProfileSelectorProps> = ({ onProfileApplied }) => {
  const {
    profiles,
    activeProfileId,
    setActiveProfileId,
    upsertProfile,
    deleteProfile,
  } = useAgentProfileStore();
  const [showEditor, setShowEditor] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [profileInstructions, setProfileInstructions] = useState('');
  const activeProfile = profiles.find((profile) => profile.id === activeProfileId);

  const applyProfile = (profile: AgentProfile) => {
    setActiveProfileId(profile.id);
    onProfileApplied?.(profile);
  };

  const saveProfile = () => {
    const name = profileName.trim();
    const instructions = profileInstructions.trim();
    if (!name || !instructions) return;

    const profile: AgentProfile = {
      id: `profile_${Date.now()}`,
      name,
      description: instructions.slice(0, 120),
      instructions,
      defaultMode: 'auto',
      defaultContext: ['workspace', 'code', 'terminal'],
    };

    upsertProfile(profile);
    applyProfile(profile);
    setProfileName('');
    setProfileInstructions('');
    setShowEditor(false);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border-subtle bg-bg-secondary/50 p-1">
        <div className="flex items-center gap-1.5 px-2 text-[10px] font-bold uppercase tracking-wider text-text-tertiary">
          <UserRoundCog size={12} className="text-accent-purple" />
          Profile
        </div>
        {profiles.map((profile) => {
          const isActive = profile.id === activeProfileId;

          return (
            <button
              key={profile.id}
              onClick={() => applyProfile(profile)}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                isActive
                  ? 'bg-text-primary text-bg-primary shadow-sm'
                  : 'text-text-tertiary hover:bg-hover-overlay hover:text-text-secondary'
              }`}
              title={profile.description}
              type="button"
            >
              {profile.name}
              {isActive && <CheckCircle2 size={12} />}
            </button>
          );
        })}
        <button
          onClick={() => setShowEditor((value) => !value)}
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold text-text-tertiary hover:bg-hover-overlay hover:text-text-secondary"
          type="button"
          title="Create custom profile"
        >
          <Plus size={12} />
          New
        </button>
        {activeProfile && !activeProfile.isBuiltIn && (
          <button
            onClick={() => deleteProfile(activeProfile.id)}
            className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold text-text-tertiary hover:bg-hover-overlay hover:text-red-300"
            type="button"
            title="Delete active custom profile"
          >
            <Trash2 size={12} />
            Delete
          </button>
        )}
      </div>

      {showEditor && (
        <div className="grid gap-2 rounded-lg border border-border-subtle bg-bg-secondary/60 p-2 md:grid-cols-[0.55fr_1fr_auto]">
          <input
            value={profileName}
            onChange={(event) => setProfileName(event.target.value)}
            placeholder="Profile name"
            className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-xs text-text-primary outline-none focus:border-accent-purple/40"
          />
          <input
            value={profileInstructions}
            onChange={(event) => setProfileInstructions(event.target.value)}
            placeholder="Custom behavior instructions"
            className="rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-xs text-text-primary outline-none focus:border-accent-purple/40"
          />
          <button
            onClick={saveProfile}
            disabled={!profileName.trim() || !profileInstructions.trim()}
            className="rounded-lg bg-accent-purple px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
            type="button"
          >
            Save Profile
          </button>
        </div>
      )}
    </div>
  );
};
