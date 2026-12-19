import { IconFrame, type IconProps } from '../Icon.tsx';

/** E-mail login (DECISIONS #199) — Phosphor `envelope-simple` (regular), MIT (../PHOSPHOR_LICENSE). */
export function EnvelopeIcon(props: IconProps) {
  return (
    <IconFrame {...props}>
      <path d="M32 56h192v136a8 8 0 0 1-8 8H40a8 8 0 0 1-8-8Z" />
      <path d="m224 56-96 88-96-88" />
    </IconFrame>
  );
}
