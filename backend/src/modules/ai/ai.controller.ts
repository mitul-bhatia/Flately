import { Response } from 'express';
import { AuthRequest } from '../../types/auth';
import { buildMatchBrief } from './brief.service';
import { aiHealth } from './groq.client';
import { readAiQuota } from './quota';
import env from '../../config/env';

export async function getMatchBrief(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.userId as string;
  const otherId = String(req.params.userId || '');
  const bypassCache = req.query.refresh === '1';

  try {
    const brief = await buildMatchBrief(userId, otherId, { bypassCache });
    res.json(brief);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'AI_BRIEF_FAILED';

    if (message === 'CANDIDATE_NOT_ELIGIBLE') {
      res.status(404).json({ message: 'No brief available for this candidate' });
      return;
    }

    if (message === 'AI_QUOTA_EXCEEDED') {
      const retryAfter = (error as Error & { retryAfterSeconds?: number }).retryAfterSeconds ?? 3600;
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({
        message: 'Daily AI brief limit reached. The rules-based summary still works.',
        retryAfterSeconds: retryAfter,
      });
      return;
    }

    res.status(500).json({ message: 'AI brief failed' });
  }
}

export async function getAiStatus(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.userId as string;
  const quota = await readAiQuota(userId, env.AI_BRIEF_DAILY_QUOTA);
  res.json({
    ...aiHealth(),
    quota,
    cacheTtlSeconds: env.AI_BRIEF_CACHE_TTL_SECONDS,
  });
}
