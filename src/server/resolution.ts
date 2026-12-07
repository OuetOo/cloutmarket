// Pluggable resolution sources. The admin always proposes/finalizes; a source can only *suggest*.
import type { Market } from '@prisma/client';

export interface SourceCheck {
  suggestedOutcome: 'YES' | 'NO' | null;
  evidence: string;
}

export interface ResolutionSource {
  type: string;
  label: string;
  check(market: Pick<Market, 'sourceConfig' | 'sourceUrl' | 'closeAt'>): Promise<SourceCheck>;
}

const config = (m: { sourceConfig: string }): Record<string, unknown> => {
  try {
    return JSON.parse(m.sourceConfig) as Record<string, unknown>;
  } catch {
    return {};
  }
};

export const manualSource: ResolutionSource = {
  type: 'manual',
  label: 'Manual (admin reads the resolution source)',
  async check(m) {
    return { suggestedOutcome: null, evidence: `Check ${m.sourceUrl} by hand and resolve per the rules.` };
  },
};

/**
 * Stub: YouTube subscriber milestone. sourceConfig = {"channelId":"UC…","threshold":500000000}.
 * With YOUTUBE_API_KEY set it reads the public subscriber count (YouTube Data API v3, channels?part=statistics).
 */
export const youtubeSubscribersSource: ResolutionSource = {
  type: 'youtube_subscribers',
  label: 'YouTube subscriber count (stub)',
  async check(m) {
    const cfg = config(m);
    const channelId = String(cfg.channelId ?? '');
    const threshold = Number(cfg.threshold ?? 0);
    const key = process.env.YOUTUBE_API_KEY;
    if (!channelId || !threshold) return { suggestedOutcome: null, evidence: 'sourceConfig needs channelId and threshold.' };
    if (!key) return { suggestedOutcome: null, evidence: 'YOUTUBE_API_KEY is not set — automated check disabled (stub).' };
    const url = `https://www.googleapis.com/youtube/v3/channels?part=statistics&id=${encodeURIComponent(channelId)}&key=${encodeURIComponent(key)}`;
    const res = await fetch(url);
    if (!res.ok) return { suggestedOutcome: null, evidence: `YouTube API error ${res.status}` };
    const json = (await res.json()) as { items?: Array<{ statistics?: { subscriberCount?: string } }> };
    const subs = Number(json.items?.[0]?.statistics?.subscriberCount ?? NaN);
    if (!Number.isFinite(subs)) return { suggestedOutcome: null, evidence: 'Subscriber count hidden or channel not found.' };
    const hit = subs >= threshold;
    const closed = Date.now() >= m.closeAt.getTime();
    return {
      suggestedOutcome: hit ? 'YES' : closed ? 'NO' : null,
      evidence: `Channel has ${subs.toLocaleString('en-US')} subscribers (threshold ${threshold.toLocaleString('en-US')}).`,
    };
  },
};

export const resolutionSources: Record<string, ResolutionSource> = {
  [manualSource.type]: manualSource,
  [youtubeSubscribersSource.type]: youtubeSubscribersSource,
};

export const sourceFor = (type: string) => resolutionSources[type] ?? manualSource;
