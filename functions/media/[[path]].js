// Serves uploaded product photographs from the site's own address.
import { mediaResponse } from '../../backend/src/media-proxy.js';

export const onRequest = ({ request, env }) => mediaResponse(request, env);
