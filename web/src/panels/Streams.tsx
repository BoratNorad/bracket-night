import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import type { MatchupView } from '../../../shared/model';
import { chatUrl, loadTwitch, pageCanEmbed, PRIME_VIDEO_CHANNEL, twitchParents, type TwitchPlayer } from '../lib/twitch';
import { usePoll } from '../lib/hooks';
import { useStore } from '../lib/store';
import { CharIcon, IconBtn, Panel, Tag } from '../components/ui';

// ---- Helix live status, one poll for every channel on the page ----
interface ChannelStatus {
  login: string;
  live: boolean;
  viewers: number | null;
  title: string | null;
}
export const useTwitchStatus = create<{ byLogin: Record<string, ChannelStatus>; enabled: boolean }>(() => ({ byLogin: {}, enabled: false }));

export function TwitchStatusPoller() {
  const streams = useStore((s) => s.streams);
  const helix = useStore((s) => s.config?.twitchHelix);
  const channels = streams.map((s) => s.channel).sort().join(',');
  const { data } = usePoll<{ enabled: boolean; channels: Record<string, ChannelStatus> }>(helix && channels ? `/api/twitch/status?channels=${channels}` : null, 30_000);
  useEffect(() => {
    if (data) useTwitchStatus.setState({ byLogin: data.channels, enabled: data.enabled });
  }, [data]);
  return null;
}

type PlayerState = 'loading' | 'ready' | 'offline' | 'blocked' | 'badhost';

export function StreamPanel({ channel, overlay = false }: { channel: string; overlay?: boolean }) {
  const spec = useStore((s) => s.streams.find((x) => x.channel === channel));
  const parents = useStore((s) => s.config?.parents);
  const update = useStore((s) => s.updateStream);
  const remove = useStore((s) => s.removeStream);
  const solo = useStore((s) => s.soloAudio);
  const focus = useStore((s) => s.focus);
  const status = useTwitchStatus((s) => s.byLogin[channel]);
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<TwitchPlayer | null>(null);
  const [state, setState] = useState<PlayerState>('loading');
  const [attempt, setAttempt] = useState(0);
  const parentList = useMemo(() => twitchParents(parents), [parents]);

  useEffect(() => {
    if (!host.current) return;
    if (!pageCanEmbed()) return setState('badhost');
    let cancelled = false;
    setState('loading');
    const el = host.current;
    el.innerHTML = '';
    const timeout = setTimeout(() => !cancelled && setState((s) => (s === 'loading' ? 'blocked' : s)), 10_000);
    loadTwitch()
      .then((T) => {
        if (cancelled) return;
        const p = new T.Player(el, {
          channel,
          parent: parentList,
          width: '100%',
          height: '100%',
          muted: true,
          autoplay: true,
        });
        player.current = p;
        p.addEventListener(T.Player.READY, () => {
          if (cancelled) return;
          setState('ready');
          const cur = useStore.getState().streams.find((x) => x.channel === channel);
          if (cur) {
            p.setVolume(cur.volume);
            p.setMuted(cur.muted);
          }
        });
        p.addEventListener(T.Player.OFFLINE, () => !cancelled && setState('offline'));
        p.addEventListener(T.Player.ONLINE, () => !cancelled && setState('ready'));
      })
      .catch(() => !cancelled && setState('blocked'));
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      player.current = null;
      el.innerHTML = '';
    };
  }, [channel, parentList, attempt]);

  useEffect(() => {
    const p = player.current;
    if (!p || state === 'loading' || !spec) return;
    try {
      p.setVolume(spec.volume);
      p.setMuted(spec.muted);
    } catch {
      /* player not ready */
    }
  }, [spec?.volume, spec?.muted, state, spec]);

  if (!spec) return null;
  const popout = `https://www.twitch.tv/${channel}`;
  const isTnf = channel === PRIME_VIDEO_CHANNEL;
  return (
    <Panel
      name={`Stream ${channel}`}
      accent="magenta"
      bare
      title={
        <span className="flex items-center gap-2">
          {status?.live ? <span className="live-dot h-2 w-2 rounded-full bg-red" /> : status ? <span className="h-2 w-2 rounded-full bg-ink-600" /> : null}
          {channel}
          {status?.live && status.viewers != null && <span className="num hidden normal-case tracking-normal text-fog @lg:inline">{status.viewers.toLocaleString()} watching</span>}
        </span>
      }
      right={
        <>
          <IconBtn title={spec.muted ? 'Unmute' : 'Mute'} active={!spec.muted} onClick={() => update(channel, { muted: !spec.muted })}>
            {spec.muted ? '🔇' : '🔊'}
          </IconBtn>
          <input
            aria-label={`${channel} volume`}
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={spec.volume}
            onChange={(e) => update(channel, { volume: Number(e.target.value), muted: false })}
            className="hidden h-1 w-16 accent-cyan @md:block"
          />
          <IconBtn className="hidden @sm:flex" title="Audio focus: solo this stream" active={focus === channel} onClick={() => solo(focus === channel ? null : channel)}>
            Solo
          </IconBtn>
          <IconBtn title={spec.chat ? 'Hide chat' : 'Show chat'} active={spec.chat} onClick={() => update(channel, { chat: !spec.chat })}>
            Chat
          </IconBtn>
          <a href={popout} target="_blank" rel="noreferrer" className="hidden h-6 items-center @xs:flex rounded-md border border-line px-1.5 text-[0.7rem] text-mist hover:border-cyan/50" title="Pop out">
            ↗
          </a>
          <IconBtn title="Remove stream" onClick={() => remove(channel)}>
            ✕
          </IconBtn>
        </>
      }
    >
      <div className="relative h-full w-full bg-black">
        <div ref={host} className="absolute inset-0" />
        {state === 'loading' && <div className="absolute inset-0 grid place-items-center text-sm text-fog">Loading {channel}…</div>}
        {state === 'blocked' && (
          <FallbackCard
            channel={channel}
            title={isTnf ? 'Thursday Night Football may not be embeddable' : 'This stream would not load here'}
            body={
              isTnf
                ? 'Prime Video often restricts embedding or regions for NFL games. Open it in its own tab; the score ticker below keeps updating.'
                : 'The embed did not respond. It may be blocked by an extension, restricted by the broadcaster, or this hostname is missing from PUBLIC_HOSTNAMES.'
            }
            onRetry={() => setAttempt((a) => a + 1)}
          />
        )}
        {state === 'badhost' && (
          <FallbackCard
            channel={channel}
            title="Twitch won't embed on this address"
            body={`Twitch only embeds on a domain name over https (or localhost). This page is ${window.location.protocol}//${window.location.host}. Open the site by its domain, e.g. your onrender.com URL, or http://localhost:5173 on this machine.`}
            onRetry={() => setAttempt((a) => a + 1)}
          />
        )}
        {state === 'offline' && (
          <div className="pointer-events-none absolute left-2 top-2">
            <span className="chip bg-ink-800 text-fog">Offline</span>
          </div>
        )}
        {state === 'ready' && spec.muted && (
          <button onClick={() => update(channel, { muted: false })} className="chip absolute bottom-2 left-2 bg-cyan text-ink-950 shadow-lg">
            Click to enable audio
          </button>
        )}
        {overlay && <StreamOverlay channel={channel} />}
      </div>
    </Panel>
  );
}

function FallbackCard({ channel, title, body, onRetry }: { channel: string; title: string; body: string; onRetry: () => void }) {
  return (
    <div className="absolute inset-0 grid place-items-center bg-[radial-gradient(circle_at_30%_20%,rgba(255,47,180,0.15),transparent_60%),#060915] p-4">
      <div className="max-w-sm text-center">
        <div className="chip mb-2 bg-magenta/20 text-magenta">{channel}</div>
        <h3 className="font-display text-lg font-semibold text-snow">{title}</h3>
        <p className="mt-1 text-sm text-fog">{body}</p>
        <div className="mt-3 flex justify-center gap-2">
          <a className="rounded-lg bg-magenta px-3 py-1.5 text-sm font-semibold text-ink-950" href={`https://www.twitch.tv/${channel}`} target="_blank" rel="noreferrer">
            Pop out stream ↗
          </a>
          <button className="rounded-lg border border-line px-3 py-1.5 text-sm text-mist hover:border-cyan" onClick={onRetry}>
            Retry
          </button>
        </div>
      </div>
    </div>
  );
}

/** Theater overlay: the set currently on this stream, with matchup numbers. */
function StreamOverlay({ channel }: { channel: string }) {
  const snap = useStore((s) => s.snap);
  const slug = useStore((s) => s.slug);
  const set = snap ? Object.values(snap.sets).find((s) => s.streamName?.toLowerCase() === channel && s.state !== 'COMPLETED') : undefined;
  const { data } = usePoll<MatchupView>(set ? `/api/matchup?t=${encodeURIComponent(slug)}&set=${set.id}&auto=1` : null, 60_000);
  if (!set || !snap) return null;
  const [a, b] = set.slots.map((x) => (x.entrantId ? snap.entrants[x.entrantId] : null));
  const wp = data?.setId === set.id ? data.winProbA : null;
  const h2h = data?.setId === set.id ? data.h2h : null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center p-3">
      <div className="glass flex items-center gap-4 rounded-xl px-4 py-2">
        <span className="flex items-center gap-2 text-lg">
          {a?.mains[0] != null && <CharIcon id={a.mains[0]} size={24} />}
          <Tag e={a} />
          <span className="num text-fog">({a?.seed ?? '–'})</span>
        </span>
        <div className="text-center">
          <div className="panel-title text-[0.6rem] text-cyan">{set.fullRoundText}</div>
          {h2h && (
            <div className="num text-xs text-mist">
              H2H {h2h.aWins}–{h2h.bWins}
            </div>
          )}
          {wp && <div className="num text-xs text-lime">{Math.round(wp.value * 100)}% / {Math.round((1 - wp.value) * 100)}%</div>}
        </div>
        <span className="flex items-center gap-2 text-lg">
          <span className="num text-fog">({b?.seed ?? '–'})</span>
          <Tag e={b} />
          {b?.mains[0] != null && <CharIcon id={b.mains[0]} size={24} />}
        </span>
      </div>
    </div>
  );
}

export function ChatPanel({ channel }: { channel: string }) {
  const parents = useStore((s) => s.config?.parents);
  const update = useStore((s) => s.updateStream);
  const src = useMemo(() => chatUrl(channel, twitchParents(parents)), [channel, parents]);
  return (
    <Panel
      name={`Chat ${channel}`}
      title={`${channel} chat`}
      accent="violet"
      bare
      right={
        <IconBtn title="Close chat" onClick={() => update(channel, { chat: false })}>
          ✕
        </IconBtn>
      }
    >
      {!pageCanEmbed() ? (
        <div className="p-3 text-xs text-fog">Twitch chat only embeds on a domain name over https (or localhost).</div>
      ) : (
      <iframe
        title={`${channel} chat`}
        src={src}
        className="h-full w-full border-0 bg-ink-950"
        sandbox="allow-storage-access-by-user-activation allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-modals"
      />
      )}
    </Panel>
  );
}

interface NflGame {
  state: 'pre' | 'in' | 'post';
  detail: string;
  home: { abbr: string; name: string; score: number | null; logo: string | null };
  away: { abbr: string; name: string; score: number | null; logo: string | null };
  possession: string | null;
  downDistance: string | null;
  homeWinPct: number | null;
  network: string | null;
}

export function useNfl() {
  const enabled = useStore((s) => s.config?.nfl);
  return usePoll<{ enabled: boolean; game: NflGame | null }>(enabled ? '/api/nfl' : null, 20_000);
}

export function NflPanel() {
  const { data, error } = useNfl();
  const g = data?.game;
  return (
    <Panel name="NFL" title="Thursday Night Football" accent="amber">
      {!g ? (
        <div className="p-3 text-xs text-fog">{error ? 'Score unavailable.' : data && !data.enabled ? 'NFL ticker is off.' : 'No game found.'}</div>
      ) : (
        <div className="flex h-full flex-col justify-center gap-1 p-3">
          {[g.away, g.home].map((t) => (
            <div key={t.abbr} className="flex items-center gap-2">
              {t.logo && <img src={t.logo} alt="" className="h-6 w-6" />}
              <span className="font-display text-sm font-semibold">{t.name}</span>
              {g.possession === t.abbr && <span className="text-amber" title="Possession">●</span>}
              <span className="num ml-auto text-xl font-bold">{t.score ?? '–'}</span>
            </div>
          ))}
          <div className="flex items-center justify-between text-[0.7rem] text-fog">
            <span className={g.state === 'in' ? 'text-amber' : ''}>{g.detail}</span>
            <span>{g.downDistance ?? g.network ?? ''}</span>
          </div>
          {g.homeWinPct != null && (
            <div className="mt-1" title="ESPN win probability">
              <div className="flex h-1.5 overflow-hidden rounded-full bg-ink-700">
                <div className="bg-cyan" style={{ width: `${(1 - g.homeWinPct) * 100}%` }} />
                <div className="bg-amber" style={{ width: `${g.homeWinPct * 100}%` }} />
              </div>
              <div className="num mt-0.5 flex justify-between text-[0.62rem] text-fog">
                <span>
                  {g.away.abbr} {Math.round((1 - g.homeWinPct) * 100)}%
                </span>
                <span>
                  {g.home.abbr} {Math.round(g.homeWinPct * 100)}%
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
