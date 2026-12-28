import { buildMatchBrief } from '../ai/brief.service';

export { buildFactors, ruleBasedExplanation } from './match-context';
export type { Factor, PreferenceFacts } from './match-context';

export type Explanation = {
  text: string;
  source: 'ai' | 'rules';
};

/**
 * Backwards-compatible single-paragraph explanation.
 *
 * The product now generates a structured brief (headline, talking points,
 * icebreaker). This endpoint keeps the older `{ text, source }` contract for the
 * existing UI while sharing the same cache, quota and fallback path, so there is
 * exactly one AI code path to reason about.
 */
export async function explainMatch(viewerId: string, otherId: string): Promise<Explanation> {
  const brief = await buildMatchBrief(viewerId, otherId);
  return { text: brief.summary, source: brief.source };
}
