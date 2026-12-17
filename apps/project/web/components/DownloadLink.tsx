import type { AnchorHTMLAttributes } from "react";
export function DownloadLink({
  href,
  filename,
  children,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  filename: string;
}) {
  return (
    <a href={href} {...props} download={filename}>
      {children}
    </a>
  );
}
