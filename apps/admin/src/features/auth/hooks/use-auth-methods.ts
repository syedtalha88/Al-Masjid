// Which sign-in ways this server offers besides the screen lock (`GET /auth/methods`: e-mail, Google).
import { useQuery } from '@tanstack/react-query';

import { authApi } from '../api/auth-api.ts';

export const METHODS_KEY = ['auth', 'methods'] as const;

/**
 * The sign-in ways of this server. No answer (offline, error) counts as "none": the login screen then shows only the
 * screen-lock button. Asked once per start.
 */
export function useAuthMethods() {
  return useQuery({
    queryKey: METHODS_KEY,
    queryFn: ({ signal }) => authApi.methods(signal),
    staleTime: Infinity,
    retry: false,
  });
}
