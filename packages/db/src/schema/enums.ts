// Enums of 02 §1 — the only allowed values; validators and Zod both come from these tuples.

export const MASJID_STATUS = ['pending', 'active', 'suspended', 'deleted'] as const;
export const ADMIN_ROLE = ['super_admin', 'masjid_admin'] as const;
/** `member`: a community member — posts of their own only (DECISIONS #253). */
export const MASJID_ADMIN_ROLE = ['owner', 'editor', 'member'] as const;
export const ADMIN_STATUS = ['invited', 'active', 'disabled'] as const;
export const INVITE_PURPOSE = ['register', 'add_device', 'recovery'] as const;
/** Masjid self-registration (DECISIONS #199 D5e / #201): a request waits for the Super Admin's decision. */
export const REGISTRATION_STATUS = ['open', 'approved', 'rejected'] as const;
export const APPLICANT_ROLE = ['imam', 'mutawalli', 'committee', 'other'] as const;
export const CALC_METHOD = ['karachi', 'mwl', 'isna', 'egypt', 'umm_al_qura', 'other_custom'] as const;
export const ASR_MADHAB = ['hanafi', 'shafi'] as const;
export const PRAYER = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;
export const ADHAN_MODE = ['auto', 'manual'] as const;
export const JAMAAT_MODE = ['fixed', 'offset', 'none'] as const;
export const SPECIAL_TYPE = ['eid_ul_fitr', 'eid_ul_adha', 'taraweeh', 'shab_e_barat', 'shab_e_qadr', 'other'] as const;
export const ITEM_TYPE = [
  'announcement',
  'daily_content',
  'dua_request',
  'campaign',
  'chanda_update',
  'video',
  'timing_update',
] as const;
export const ITEM_STATUS = ['draft', 'published', 'hidden', 'deleted', 'removed'] as const;
export const AUDIENCE = ['everyone', 'brothers', 'sisters'] as const;
export const AUDIENCE_PREF = ['brothers', 'sisters'] as const;
export const LOCALE = ['en', 'hi', 'ur', 'te'] as const;
export const ANNOUNCEMENT_CATEGORY = ['general', 'event', 'facilities', 'timing'] as const;
export const DUA_CATEGORY = ['illness', 'inteqal', 'other'] as const;
/** What `daily_content` may be; `dua`: the dua of the day (DECISIONS #254). */
export const DAILY_KIND = ['hadith', 'ayah', 'dua'] as const;
export type DailyKind = (typeof DAILY_KIND)[number];
export const LIBRARY_KIND = ['hadith', 'ayah', 'dua', 'dhikr'] as const; // dhikr: DECISIONS #104
/** When a `dhikr` library entry is said (DECISIONS #104). */
export const DHIKR_OCCASION = ['after_salah', 'morning', 'evening'] as const;
export const LIBRARY_STATUS = ['draft', 'verified', 'retired'] as const;
export const TEMPLATE_STATUS = ['draft', 'active', 'retired'] as const; // draft: DECISIONS #111
export const CAMPAIGN_PURPOSE = ['renovation', 'repair', 'utilities', 'welfare', 'other'] as const;
export const CAMPAIGN_STATUS = ['active', 'completed', 'closed'] as const;
/** Needy people (DECISIONS #104): why the masjid lists the person. */
export const BENEFICIARY_CATEGORY = [
  'widow',
  'orphan',
  'disability',
  'illness',
  'elderly',
  'homeless',
  'debt',
  'student',
  'other',
] as const;
/** `fulfilled` = the cap was reached (set by the data layer); `closed` / `deleted` by the masjid. */
/** `upi_stopped`: the Super Admin switched the person's UPI ID off (F82, DECISIONS #233) — not public, not ended. */
export const BENEFICIARY_STATUS = ['active', 'upi_stopped', 'fulfilled', 'closed', 'deleted'] as const;
/** `stopped`: live details the Super Admin switched off (F82, DECISIONS #233) — in no public view. */
export const PAYMENT_STATUS = ['pending', 'approved_on_hold', 'active', 'stopped', 'rejected', 'superseded'] as const;
/** Why a request was closed without a Super Admin decision (DECISIONS #161 — F69, review L3). */
export const PAYMENT_REJECT_CODE = ['requester_removed'] as const;
export const PUSH_STATUS = ['active', 'dead', 'none'] as const;
export const JOB_STATUS = ['pending', 'running', 'completed', 'failed'] as const;
export const REPORT_REASON = [
  'misleading',
  'hateful',
  'off_topic',
  'fraud',
  'private_info',
  'copyright',
  'other',
] as const;
export const REPORT_STATUS = ['open', 'actioned', 'dismissed'] as const;
export const GRIEVANCE_STATUS = ['open', 'acknowledged', 'resolved', 'rejected'] as const;
export const LEGAL_ORDER_STATUS = ['received', 'actioned', 'contested', 'closed'] as const;
export const ACTOR_TYPE = ['admin', 'super_admin', 'system', 'device'] as const;
/** Ruqyah headings, in the order A19 shows them (DECISIONS #104). */
export const RUQYAH_CATEGORY = ['nazar', 'sihr', 'shifa', 'protection', 'general'] as const;
export const RUQYAH_SOURCE = ['library', 'text', 'audio'] as const;
/** ruqyah_entries, masjid_contacts: delete = `deleted` (02 §1). */
export const RECORD_STATUS = ['active', 'deleted'] as const;

// Not named as enums in 02 §1 but closed sets in 02 §2:
export const PLATFORM = ['android', 'ios', 'desktop', 'other'] as const;
export const REPORT_TARGET = ['item', 'masjid'] as const;
export const GRIEVANCE_CATEGORY = ['privacy', 'content', 'technical', 'feedback', 'other'] as const;
export const TEMPLATE_PARAM_TYPE = [
  'time',
  'date',
  'date_range',
  'time_range',
  'prayer',
  'number',
  'short_text',
  'phone', // E.164, rendered as a WhatsApp button (blood camp — DECISIONS #104)
] as const;
