// `@mc/ui/navigation` — stack navigator, tab bar and screen layout (08 §3, 06 §6).
export { type AdapterLocation, type NavAdapter, type ResolvedScreen, tanstackAdapter } from './adapter.ts';
export { MODAL_TITLE_ID, type NavigatorApi, type ScreenInfo, useNavigator, useScreen } from './context.ts';
export { ErrorBoundary, type ErrorBoundaryProps } from './ErrorBoundary.tsx';
export {
  BackIcon,
  CloseIcon,
  HomeIcon,
  type IconWeight,
  MasjidsIcon,
  ScanIcon,
  SettingsIcon,
  UpdatesIcon,
  type WeightedIconProps,
} from './icons.tsx';
export { type NavConfig, type TabConfig } from './model.ts';
export { NavBar, type NavBarProps, type NavBarVariant } from './NavBar.tsx';
export { Screen, type ScreenProps } from './Screen.tsx';
export { StackNavigator, type StackNavigatorProps } from './StackNavigator.tsx';
export { ScanFab, type ScanFabProps, TabBar, type TabBarProps, type TabItem } from './TabBar.tsx';
