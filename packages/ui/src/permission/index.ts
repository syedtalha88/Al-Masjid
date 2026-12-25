// `@mc/ui/permission` — help when the camera, the microphone or notifications are not allowed (DECISIONS #255).
export { PermissionSteps, type PermissionStepsProps } from './PermissionSteps.tsx';
export {
  ANSWER_LIMIT_MS,
  type AskedPermission,
  askForNotifications,
  type NotificationAnswer,
  type PermissionPlace,
  permissionPlace,
  readyPushManager,
  watchAllowed,
} from './watch.ts';
