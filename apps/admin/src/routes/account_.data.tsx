import { createFileRoute } from '@tanstack/react-router';

import { MyDataScreen } from '../features/account/components/MyDataScreen.tsx';

/** My account → My data (07 B21, 05 §4). */
export const Route = createFileRoute('/account_/data')({
  component: MyDataScreen,
});
