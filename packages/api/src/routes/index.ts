// The feature routes of each process — one list used by the entrypoints AND the OpenAPI build, so the committed
// contract always matches what is mounted.
import type { RouteDefinition } from '../http/define-route.ts';
import { accessEndedNotifier } from '../mail/access-ended.ts';
import type { MailHold } from '../mail/mail-hold.ts';
import { type AccountDeletionDeps, adminAccountRoutes, superDeletionRoutes } from './account-deletion.ts';
import { type AdminAuthDeps, adminSessionRoutes } from './admin-auth.ts';
import { adminContactRoutes } from './admin-contacts.ts';
import { type AdminEmailDeps, adminEmailRoutes } from './admin-email.ts';
import { type AdminGoogleDeps, adminGoogleRoutes } from './admin-google.ts';
import { adminLibraryRoutes } from './admin-library.ts';
import { type AdminMasjidRouteDeps, adminMasjidRoutes } from './admin-masjid.ts';
import { type AdminPasskeyDeps, adminPasskeyRoutes } from './admin-passkeys.ts';
import { adminRegistrationRoutes, type RegistrationRouteDeps, superRegistrationRoutes } from './admin-registration.ts';
import { adminRuqyahRoutes } from './admin-ruqyah.ts';
import { adminBeneficiaryRoutes } from './beneficiaries.ts';
import { adminCampaignRoutes } from './campaigns.ts';
import { adminChandaRoutes } from './chanda.ts';
import { linkPreviewRoutes } from './link-preview.ts';
import { adminPaymentRoutes, type PaymentRouteDeps, superPaymentRoutes } from './payments.ts';
import { type PublicRouteDeps, publicRoutes } from './public.ts';
import { type SuperRouteDeps, superRoutes } from './super.ts';
import { superLibraryRoutes } from './super-library.ts';
import { superTemplateRoutes } from './super-templates.ts';
import { adminVideoRoutes, type VideoRouteDeps } from './videos.ts';

export type AdminRouteDeps = AdminAuthDeps &
  AccountDeletionDeps &
  AdminPasskeyDeps &
  AdminEmailDeps &
  Pick<RegistrationRouteDeps, 'registrationTickets'> &
  Omit<AdminGoogleDeps, 'adminOrigin'> &
  SuperRouteDeps &
  PaymentRouteDeps &
  Pick<AdminMasjidRouteDeps, 'media' | 'notifier'> &
  Pick<VideoRouteDeps, 'video'> & {
    /** Merges notice mails to one address; the process flushes it when it ends (AN5). */
    readonly mailHold?: MailHold | undefined;
  };
export type { PublicRouteDeps };

/** api-public feature routes (03 §3, PHASE_02 T2.2). */
export function apiPublicRoutes(deps: PublicRouteDeps & { readonly appOrigin?: string }): RouteDefinition[] {
  return [
    ...publicRoutes(deps),
    ...linkPreviewRoutes({ db: deps.db, ...(deps.appOrigin ? { appOrigin: deps.appOrigin } : {}) }),
  ];
}

/** api-admin feature routes (03 §4) and Super Admin routes (03 §5, mounted under `/api/super`). */
export function adminRoutes(given: AdminRouteDeps): { routes: RouteDefinition[]; superRoutes: RouteDefinition[] } {
  const deps: AdminRouteDeps = { ...given, accessEnded: given.accessEnded ?? accessEndedNotifier(given) };
  return {
    routes: [
      ...adminSessionRoutes(deps),
      ...adminAccountRoutes(deps),
      ...adminPasskeyRoutes(deps),
      ...adminEmailRoutes(deps),
      ...adminGoogleRoutes(deps),
      ...adminRegistrationRoutes(deps),
      ...adminMasjidRoutes(deps),
      ...adminLibraryRoutes(deps),
      ...adminRuqyahRoutes(deps),
      ...adminContactRoutes(deps),
      ...adminPaymentRoutes(deps),
      ...adminCampaignRoutes(deps),
      ...adminChandaRoutes(deps),
      ...adminBeneficiaryRoutes(deps),
      ...adminVideoRoutes(deps),
    ],
    superRoutes: [
      ...superRoutes(deps),
      ...superLibraryRoutes(deps),
      ...superRegistrationRoutes(deps),
      ...superDeletionRoutes(deps),
      ...superTemplateRoutes(deps),
      ...superPaymentRoutes(deps),
    ],
  };
}
