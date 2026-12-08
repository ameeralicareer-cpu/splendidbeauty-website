import { handle } from '../../../backend/src/api/router.js';

export const onRequest = ({ request, env, waitUntil }) => handle(request, env, { waitUntil });
