import { openUrl } from '@tauri-apps/plugin-opener';

type NodePriceBadgeProps = {
  label: string;
  title?: string;
  href?: string;
};

export function NodePriceBadge({ label, title, href }: NodePriceBadgeProps) {
  if (href) {
    return (
      <a
        href={href}
        title={title}
        className="mr-2 shrink-0 text-[13px] leading-none font-normal text-[rgba(15,23,42,0.68)] underline decoration-dotted underline-offset-2 transition-colors hover:text-[rgba(15,23,42,0.88)] dark:text-white/55 dark:hover:text-white/80"
        onClick={(event) => {
          event.preventDefault();
          void openUrl(href);
        }}
      >
        {label}
      </a>
    );
  }

  return (
    <span
      title={title}
      className="mr-2 shrink-0 text-[14px] leading-none font-normal text-[rgba(15,23,42,0.68)] dark:text-white/55"
    >
      {label}
    </span>
  );
}

