import { useEffect, useRef, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { isTauri } from '@tauri-apps/api/core';
import { SettingRow, SettingsSection, useSettingsFilter } from './SharedUI';

const items = [
  { id: 'version', text: 'app version installed build desktop native package about' },
  { id: 'updates', text: 'updates upgrade download installer new release manual update about' },
];

export const AboutSettings = ({ searchQuery }: { searchQuery: string }) => {
  const desktop = isTauri();
  const matches = useSettingsFilter(items, searchQuery);
  const showVersion = matches.has('version');
  const [version, setVersion] = useState<string | null>(null);
  const [readVersion, setReadVersion] = useState(false);
  const versionRequest = useRef<Promise<string> | null>(null);

  useEffect(() => {
    if (!desktop || !showVersion) return;
    let active = true;
    // Tauri's package information is local. Don't substitute npm metadata or
    // perform a release check to decide which version this app is running.
    versionRequest.current ??= getVersion();
    void versionRequest.current.then(value => {
      if (!active) return;
      setVersion(typeof value === 'string' && value.trim() ? value.trim() : null);
      setReadVersion(true);
    }).catch(() => {
      if (!active) return;
      setVersion(null);
      setReadVersion(true);
    });
    return () => { active = false; };
  }, [desktop, showVersion]);

  const versionLabel = !desktop ? 'Browser preview' :
    version ?? (readVersion ? 'Version unavailable' : 'Reading app version…');

  return (
    <SettingsSection title="About Manus" isVisible={matches.size > 0}>
      <SettingRow
        title="App version"
        description={desktop
          ? 'Reported by this copy of the Manus desktop app.'
          : 'This page is running in a browser, not as a desktop installation.'}
        isMatch={showVersion}
        searchQuery={searchQuery}
      >
        <span role="status" className="text-right text-xs font-mono text-text-secondary">{versionLabel}</span>
      </SettingRow>

      <SettingRow
        title="Updates"
        description="Manus does not check for or install updates automatically. For a desktop update, use the trusted installer source or package manager you originally used."
        isMatch={matches.has('updates')}
        searchQuery={searchQuery}
      >
        <span className="text-right text-xs text-text-secondary">Manual updates only</span>
      </SettingRow>
    </SettingsSection>
  );
};
