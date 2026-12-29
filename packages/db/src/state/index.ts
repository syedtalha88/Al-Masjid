// `@mc/db/state` — the only way to perform sensitive changes (02 §3); each runs in one transaction with its audit entry.
export type { AccessEnded, OnAccessEnded } from './access.ts';
export { cancelAccountDeletion, type OwnAccount, readOwnAccount, requestAccountDeletion } from './account-deletion.ts';
export { type AdhkarInput, setAdhkar } from './adhkar.ts';
export {
  type AdminPushSubscription,
  type AlertTarget,
  type DisplacedPhones,
  getAlertTargets,
  MAX_ADMIN_PUSH_SUBSCRIPTIONS,
  pruneAdminPushSubscriptions,
  recordAlertDelivery,
  removeAdminPushSubscription,
  saveAdminPushSubscription,
  sessionCarriesAlerts,
} from './admin-push.ts';
export {
  addAdminToMasjid,
  changeMasjidRole,
  createAdmin,
  createAdminForMasjid,
  createInvite,
  INVITE_TTL_MS,
  type InvitePurpose,
  MAX_ADMINS_PER_MASJID,
  removeAdminFromMasjid,
} from './admins.ts';
export { type AnnouncementInput, type AnnouncementPublished, publishAnnouncement } from './announcements.ts';
export {
  type AdminRole,
  completeAssertion,
  counterAdvances,
  createAddDeviceInvite,
  credentialLabel,
  findLoginCredential,
  type InviteView,
  LAST_SEEN_THROTTLE_MS,
  listPasskeys,
  listSessions,
  type LoginCredential,
  type NewCredential,
  type PasskeyView,
  readInvite,
  readSupportNumber,
  recordLoginFailure,
  registerCredential,
  removePasskey,
  renamePasskey,
  type ResolvedSession,
  resolveSession,
  revokeSessions,
  SESSION_LIFETIMES,
  UNDERTAKING_REMINDER_MS,
} from './auth.ts';
export {
  allowBeneficiaryUpi,
  type BeneficiaryCategory,
  type BeneficiaryInput,
  type BeneficiaryStatus,
  type BeneficiaryUpiResult,
  createBeneficiary,
  endBeneficiary,
  fundedPermille,
  purgeBeneficiaries,
  readBeneficiaryPrivate,
  restoreBeneficiaryUpi,
  setBeneficiaryReceived,
  stopBeneficiaryUpi,
  updateBeneficiary,
} from './beneficiary.ts';
export { bootstrapSuperAdmin } from './bootstrap.ts';
export {
  CAMPAIGN_PURPOSES,
  CAMPAIGN_TARGET_MIN_PAISE,
  type CampaignCover,
  type CampaignInput,
  type CampaignPatch,
  type CampaignPurpose,
  CAMPAIGNS_ACTIVE_MAX,
  closeEndedCampaigns,
  completeCampaign,
  createCampaign,
  setCampaignReceived,
  updateCampaign,
} from './campaigns.ts';
export {
  CHANDA_NOTE_MAX,
  CHANDA_WEEK_START_DEFAULT,
  type ChandaSettingsInput,
  type ChandaWeekInput,
  setChandaSettings,
  setChandaWeek,
  setShowChanda,
} from './chanda.ts';
export { addContact, type ContactInput, deleteContact, updateContact } from './contacts.ts';
export { type DailyContentInput, type DailyContentPublished, publishDailyContent } from './daily.ts';
export {
  type AudiencePref,
  deleteDevice,
  DEVICE_SEEN_THROTTLE_MS,
  type DeviceCredential,
  type DeviceLocale,
  type DevicePlatform,
  type DevicePushSubscription,
  type DeviceRecordView,
  findDeviceCredential,
  type FollowView,
  getDeviceRecord,
  listFollows,
  recordAmeen,
  registerDevice,
  setDevicePrefs,
  setDevicePush,
  setFollowMuted,
  touchDevice,
} from './devices.ts';
export { type DuaRequestInput, type DuaRequestPublished, publishDuaRequest } from './duas.ts';
export {
  acceptInviteWithEmail,
  completeEmailLogin,
  completeEmailStepUp,
  type EmailSignInAdmin,
  emailStepUpTarget,
  findEmailSignIn,
  removeSignInEmail,
  setSignInEmail,
  signInAlertTarget,
  signInMethods,
} from './email-auth.ts';
export { followMasjid, MAX_FOLLOWS_PER_DEVICE, unfollowMasjid } from './follows.ts';
export {
  acknowledgeGrievance,
  createGrievance,
  type GrievanceCategory,
  type GrievanceRow,
  type GrievanceStatus,
  listGrievances,
  readGrievanceContact,
  resolveGrievance,
} from './grievances.ts';
export { requireSuper, STEP_UP_WINDOW_MS } from './guards.ts';
export {
  deleteExpiredItem,
  type ExpiredItem,
  ITEM_PURGE_BATCH,
  listExpiredItems,
  mediaForTakedown,
} from './item-retention.ts';
export { deleteItem, EDIT_WINDOW_MS, EDITABLE_ITEM_TYPES, editItem, type ItemEdit } from './items.ts';
export {
  createLegalOrder,
  LEGAL_ORDER_LOG_MAX,
  type LegalOrderRow,
  type LegalOrderStatus,
  type LegalTargetType,
  listLegalOrders,
  readLegalOrderDocument,
  resolveLegalTarget,
  setLegalOrderDocument,
  updateLegalOrder,
} from './legal-orders.ts';
export {
  DEMO_LIBRARY_VERIFIER,
  enableDemoLibrary,
  findLibraryDuplicates,
  importLibraryEntries,
  type LibraryBatch,
  type LibraryEntryInput,
  type LibraryKey,
  libraryKey,
  type LibraryPatch,
  libraryPatchNeedsStepUp,
  listLibraryBatches,
  refreshLibrarySearchText,
  retireDemoLibraryExtras,
  retireLibraryEntry,
  updateLibraryEntry,
  verifyLibraryBatch,
  verifyLibraryEntry,
} from './library.ts';
export {
  changeMasjidStatus,
  createMasjid,
  type MasjidTransition,
  mirrorVisibility,
  type NewMasjid,
} from './masjids.ts';
export { type ImagePurpose, recordAudioUpload, recordImageUpload } from './media.ts';
export { mediaOf, type PurgedMedia } from './media-use.ts';
export { dismissReport, itemPurgeRef, type RemovedItem, removeItem, restoreItem } from './moderation.ts';
export {
  activateDuePaymentProfiles,
  approvePaymentChange,
  PAYMENT_HOLD_MIN_PRODUCTION,
  PAYMENT_NOTICE_TEMPLATE,
  type PaymentActivation,
  type PaymentActivationRun,
  type PaymentStopResult,
  rejectPaymentChange,
  requestPaymentChange,
  restorePaymentProfile,
  stopPaymentProfile,
} from './payment.ts';
export { findPaymentTexts, type PaymentText } from './payment-texts.ts';
export { type MasjidProfilePatch, requestMasjidChange, setMasjidPhotoBySuper, updateMasjidProfile } from './profile.ts';
export {
  enqueueNotification,
  insertPublishedItem,
  type ItemAudience,
  type PublishedItemInput,
  publishTimingUpdate,
} from './publish.ts';
export {
  beginFanout,
  completeIfDone,
  failJob,
  type FanoutJob,
  fanoutPage,
  type FanoutRecipient,
  getFanoutJob,
  getPushContent,
  getPushSubscriptions,
  isPushPaused,
  listStalledPendingJobs,
  listStuckCandidates,
  markSubscriptionsDead,
  type PushContent,
  type PushLocale,
  type PushSubscriptionRow,
  recordBatchResult,
  recordFanoutPage,
  type StuckCandidate,
  touchJobProgress,
} from './push.ts';
export { checkCounters, COUNTER_CHECK_MAX_MS, type CounterCheck, type CounterDrift } from './reconcile.ts';
export * from './registrations.ts';
export {
  autoHideItem,
  countRecentReporters,
  createReport,
  listUntriagedReports,
  markReportsTriaged,
  readAutohideThreshold,
  type ReportInput,
  type ReportReasonValue,
  type ReportTarget,
  TRIAGE_BATCH,
  type UntriagedReport,
} from './reports.ts';
export {
  deleteExpiredLegalOrder,
  deleteExpiredRuqyah,
  listExpiredLegalOrders,
  listExpiredRuqyah,
  recordRetentionRun,
  REMOVED_ADMIN_NAME,
  RETENTION,
  RETENTION_BATCH,
  type RetentionCounts,
  type RetentionOptions,
  runRetention,
} from './retention.ts';
export {
  addRuqyahEntry,
  deleteRuqyahEntry,
  orderRuqyahEntries,
  type RuqyahContent,
  type RuqyahEntryInput,
  updateRuqyahEntry,
} from './ruqyah.ts';
export { type RemovedSectionEntry, removeSectionEntry, type SectionKind } from './section-removal.ts';
export {
  listSlaTimers,
  type ListSlaTimersOptions,
  markSlaAlerted,
  SLA_TIMERS_MAX,
  type SlaKind,
  type SlaTimer,
} from './sla.ts';
export {
  deleteSpecialDate,
  type RamadanInput,
  saveRamadan,
  saveSpecialDate,
  SPECIAL_TIMINGS_TEMPLATE,
  type SpecialDateInput,
} from './special.ts';
export {
  type CloudinaryStats,
  computeStatsCounts,
  latestSnapshotForSystem,
  listStatsSnapshots,
  type QueueStats,
  refreshAmeens7d,
  SLA_WINDOW_MS,
  type SlaTally,
  snapshotHour,
  type StatsCounts,
  type StatsSnapshot,
  writeStatsSnapshot,
} from './stats.ts';
export {
  acceptUndertaking,
  lockSuperAdmin,
  type MasjidPatch,
  readAdminPhone,
  recordAuditExport,
  revokeAdminPasskeys,
  revokeAdminSessions,
  setAdminReadOnly,
  setMasjidPilot,
  setPushPaused,
  settingsNeedStepUp,
  type SettingsPatch,
  updateMasjid,
  updateSettings,
} from './super.ts';
export {
  addStarterTemplates,
  createTemplate,
  type StarterTemplateInput,
  type TemplateInput,
  type TemplateParamInput,
  type TemplatePatch,
  templatePatchNeedsStepUp,
  updateTemplate,
} from './templates.ts';
export {
  PRAYER_KEYS,
  type PrayerKey,
  type PrayerTimingInput,
  saveTimings,
  TIMINGS_UPDATED_TEMPLATE,
  type TimingsInput,
} from './timings.ts';
export { type DueMedia, forgetDueMedia, HELD_MEDIA_MS, listDueMedia, UNUSED_MEDIA_MS, usedOf } from './unused-media.ts';
export { HIGHEST_RAISED_VERSION, raiseContentVersions, VERSION_JUMP, type VersionsRaised } from './versions.ts';
export {
  editVideo,
  publishVideo,
  VIDEO_DESCRIPTION_MAX,
  VIDEO_SPEAKER_MAX,
  VIDEO_TITLE_MAX,
  type VideoInput,
} from './videos.ts';
