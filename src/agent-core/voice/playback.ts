// A live recording can be heard locally before choosing the separate speech
// transfer. Only the recorder's bounded, in-memory WAV is used. No microphone,
// provider, persistence, or network dependency is involved in this owner.
import { MAX_SECONDS } from './stt';
export type VoicePlaybackStatus = 'idle' | 'starting' | 'playing';
export const voicePlaybackUnavailable = 'Could not play this recording locally. You can still transcribe or discard it.';
type Player = Pick<HTMLAudioElement,'src'|'preload'|'onended'|'onerror'|'play'|'pause'|'removeAttribute'|'load'>;
interface PlaybackBackend {
  createPlayer(): Player;
  createURL(clip: Blob): string;
  revokeURL(url: string): void;
}
const browserBackend: PlaybackBackend = {
  createPlayer: () => new Audio(),
  createURL: clip => URL.createObjectURL(clip),
  revokeURL: url => URL.revokeObjectURL(url),
};
type Callback = (status: VoicePlaybackStatus, issue?: string) => void;
type Ticket = {
  player: Player;
  url: string;
  current: () => boolean;
  notify: Callback;
  revoked: boolean;
};
const canPlay = (clip: Blob) => clip instanceof Blob && clip.type === 'audio/wav'
  && clip.size >= 44 + 16000 / 4 * 2 && clip.size <= 44 + 16000 * MAX_SECONDS * 2
  && (clip.size - 44) % 2 === 0;
const safeCurrent = (current: () => boolean) => { try { return current(); } catch { return false; } };

export class VoicePlayback {
  private ticket?: Ticket;
  constructor(private readonly backend = browserBackend) {}
  private owns(ticket: Ticket) { return this.ticket === ticket && safeCurrent(ticket.current); }
  private detach(player: Player) {
    // Also detach a late-resolving play() promise, never a replacement player.
    try { player.onended = null; player.onerror = null; } catch {/* best effort */}
    try { player.pause(); } catch {/* continue release */}
    try { player.removeAttribute('src'); } catch {/* continue release */}
    try { player.load(); } catch {/* continue release */}
  }
  private release(ticket: Ticket) {
    if (this.ticket === ticket) this.ticket = undefined;
    this.detach(ticket.player);
    if (!ticket.revoked) {
      ticket.revoked = true;
      try { this.backend.revokeURL(ticket.url); } catch {/* fixed local error only */}
    }
  }
  private finish(ticket: Ticket, failed = false) {
    const notify = this.owns(ticket);
    this.release(ticket);
    if (notify) ticket.notify('idle', failed ? voicePlaybackUnavailable : undefined);
  }
  stop() {
    if (this.ticket) this.release(this.ticket);
  }
  // Called only by the explicit Play button, with the live composer clip.
  play(clip: Blob, current: () => boolean, notify: Callback): boolean {
    if (this.ticket || !safeCurrent(current)) return false;
    if (!canPlay(clip)) { notify('idle', voicePlaybackUnavailable); return false; }
    let player: Player | undefined, url: string | undefined, ticket: Ticket | undefined;
    try {
      player = this.backend.createPlayer();
      url = this.backend.createURL(clip);
      const owned: Ticket = { player, url, current, notify, revoked: false };
      this.ticket = ticket = owned;
      player.onended = () => this.finish(owned);
      player.onerror = () => this.finish(owned, true);
      player.preload = 'none';
      player.src = url;
      if (!this.owns(owned)) { this.release(owned); return false; }
      notify('starting');
      if (!this.owns(owned)) { this.release(owned); return false; }
      // A delayed browser/audio-device response cannot restore a stopped clip.
      void Promise.resolve(player.play()).then(() => {
        if (!this.owns(owned)) { this.release(owned); return; }
        notify('playing');
      }, () => this.finish(owned, true));
      return true;
    } catch {
      if (ticket) this.finish(ticket, true);
      else {
        if (player) this.detach(player);
        if (url) { try { this.backend.revokeURL(url); } catch {/* no raw URL */} }
        if (safeCurrent(current)) notify('idle', voicePlaybackUnavailable);
      }
      return false;
    }
  }
}
