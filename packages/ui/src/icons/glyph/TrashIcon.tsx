import { IconFrame, type IconProps } from '../Icon.tsx';

/** Bin (remove a login). */
export function TrashIcon(props: IconProps) {
  return (
    <IconFrame {...props}>
      <path d="M216 56H40M104 104v64M152 104v64M200 56v152a8 8 0 0 1-8 8H64a8 8 0 0 1-8-8V56" />
      <path d="M168 56V40a16 16 0 0 0-16-16h-48a16 16 0 0 0-16 16v16" />
    </IconFrame>
  );
}
