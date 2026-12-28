import { Response } from 'express';
import { AuthRequest } from '../../types/auth';
import { getPresence } from './presence.service';

const MAX_IDS = 50;

export async function getPresenceFor(req: AuthRequest, res: Response): Promise<void> {
  const raw = typeof req.query.userIds === 'string' ? req.query.userIds : '';
  const userIds = raw
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(0, MAX_IDS);

  if (userIds.length === 0) {
    res.json({ presence: {} });
    return;
  }

  const presence = await getPresence(userIds);
  res.json({ presence });
}
