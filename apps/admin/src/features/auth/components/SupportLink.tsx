import { formatPhone, whatsappChatUrl } from '@mc/domain/phone';
import { ChatCircleIcon } from '@mc/ui/icons';

export interface SupportLinkProps {
  /** The team's number (E.164), from `GET /auth/methods`. */
  readonly number: string;
  /** The words above the number, in the reader's language. */
  readonly label: string;
  /** Login: keeps two lines free for the label, as for the plain sentence (DECISIONS #239). */
  readonly twoLines?: boolean;
}

/**
 * The team's WhatsApp number as a link that opens the chat (F78): on Login (07 B1) and in the quick-start guide (B20).
 * The number is readable, so it can also be called or typed into another phone.
 */
export function SupportLink({ number, label, twoLines = false }: SupportLinkProps) {
  const url = whatsappChatUrl(number);
  if (url === null) return null; // not a number a chat can be opened with
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-h-14 flex-col items-center justify-center gap-1 rounded-md py-2 text-center"
    >
      <span className={`flex items-end type-footnote text-text-secondary ${twoLines ? 'min-h-[2lh]' : ''}`}>
        {label}
      </span>
      <span className="inline-flex items-center gap-2 type-subhead-strong text-primary-700">
        <ChatCircleIcon size={20} />
        <bdi dir="ltr">{formatPhone(number)}</bdi>
      </span>
    </a>
  );
}
