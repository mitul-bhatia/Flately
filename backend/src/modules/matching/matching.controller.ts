import { Response } from 'express';
import { AuthRequest } from '../../types/auth';
import { findMatches } from './matching.service';
import { explainMatch } from './explain.service';

export class MatchingController {
  async getMatches(req: AuthRequest, res: Response): Promise<void> {
    const userId = req.userId as string;
    const matches = await findMatches(userId);
    res.json(matches);
  }
}

const matchingController = new MatchingController();

export async function getMatches(req: AuthRequest, res: Response): Promise<void> {
  return matchingController.getMatches(req, res);
}

export async function getMatchExplanation(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.userId as string;
  const otherId = String(req.params.userId || '');
  const explanation = await explainMatch(userId, otherId);
  res.json(explanation);
}
