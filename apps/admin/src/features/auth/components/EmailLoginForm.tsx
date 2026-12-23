import { useEmailLogin } from '../hooks/use-email-login.ts';
import { EmailLogin } from './EmailLogin.tsx';

/** The e-mail way in with its state, as one lazy piece of the login screen; `onDone` runs once the session exists. */
export function EmailLoginForm({ onDone }: { readonly onDone: () => Promise<void> }) {
  const login = useEmailLogin(onDone);
  return <EmailLogin login={login} />;
}
