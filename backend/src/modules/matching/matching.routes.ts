import { Router } from 'express';
import checkJwt from '../../middlewares/jwt.middleware';
import { withAuthenticatedController } from '../../middlewares/controller-chain.middleware';
import { getMatches, getMatchExplanation } from './matching.controller';

const router = Router();

router.get(
	'/me',
	checkJwt,
	...withAuthenticatedController(getMatches, {
		domainErrors: {
			ONBOARDING_REQUIRED: {
				status: 403,
				body: { message: 'Onboarding completion is required' },
			},
		},
		fallbackError: { status: 500, body: { message: 'Matching failed' } },
	}),
);

router.get(
	'/explain/:userId',
	checkJwt,
	...withAuthenticatedController(getMatchExplanation, {
		domainErrors: {
			ONBOARDING_REQUIRED: {
				status: 403,
				body: { message: 'Onboarding completion is required' },
			},
			CANDIDATE_NOT_ELIGIBLE: {
				status: 404,
				body: { message: 'No explanation available for this candidate' },
			},
		},
		fallbackError: { status: 500, body: { message: 'Explanation failed' } },
	}),
);

export default router;
