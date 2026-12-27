interface IconProps {
  size?: number;
  className?: string;
}

export function CheckCircleIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.4" />
      <path d="M5.25 8.1L7.1 9.95L10.85 6.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function AlertTriangleIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M8 2.1L14.2 13.1H1.8L8 2.1Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M8 6.1V9.3" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
      <circle cx="8" cy="11.3" r="0.75" fill="currentColor" />
    </svg>
  );
}

export function SlashCircleIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.4" />
      <path d="M4.2 11.8L11.8 4.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function ShieldAlertIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M8 1.6L13.4 3.7V7.7C13.4 10.9 11.1 13.3 8 14.4C4.9 13.3 2.6 10.9 2.6 7.7V3.7L8 1.6Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M8 5.2V8.7" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
      <circle cx="8" cy="11" r="0.75" fill="currentColor" />
    </svg>
  );
}

export function ZoomInIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <circle cx="6.8" cy="6.8" r="4.8" stroke="currentColor" strokeWidth="1.4" />
      <path d="M10.4 10.4L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M6.8 4.4V9.2M4.4 6.8H9.2" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
    </svg>
  );
}

export function ZoomOutIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <circle cx="6.8" cy="6.8" r="4.8" stroke="currentColor" strokeWidth="1.4" />
      <path d="M10.4 10.4L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M4.4 6.8H9.2" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
    </svg>
  );
}

export function RotateLeftIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M3.2 7.5A4.9 4.9 0 1 1 4.8 11.7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M2.2 4.8L3.1 7.8L6.1 7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function RotateRightIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M12.8 7.5A4.9 4.9 0 1 0 11.2 11.7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M13.8 4.8L12.9 7.8L9.9 7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ChevronDownIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M4 6.2L8 10.2L12 6.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ChevronRightIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M6.2 4L10.2 8L6.2 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function SearchIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <circle cx="7" cy="7" r="4.6" stroke="currentColor" strokeWidth="1.4" />
      <path d="M10.5 10.5L13.6 13.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function PencilIcon({ size = 13, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M11.1 2.4L13.6 4.9L5.4 13.1H2.9V10.6L11.1 2.4Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
    </svg>
  );
}

export function EyeOffIcon({ size = 13, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M2.2 2.2L13.8 13.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M6.2 4.3C6.8 4.1 7.4 4 8 4C11.4 4 14 8 14 8C13.5 8.8 12.7 9.7 11.7 10.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
      <path d="M4.2 5.6C3.1 6.5 2.4 7.5 2 8C2 8 4.6 12 8 12C8.8 12 9.5 11.8 10.2 11.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  );
}

export function CheckIcon({ size = 13, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M3.2 8.2L6.6 11.6L13 4.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function XIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M4 4L12 12M12 4L4 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function FileIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M4 2H9.5L12.5 5V14H4V2Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
      <path d="M9.5 2V5H12.5" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
    </svg>
  );
}

export function UploadIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M8 10.5V3M8 3L5.2 5.8M8 3L10.8 5.8" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2.8 11.2V13H13.2V11.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Parakh geometric logo mark: a flat document sheet with a highlighted
 * evidence band, anchor dot, and verified seal — echoing the desk's
 * highlighter mark and joining line.
 */
export function ParakhLogo({ size = 28, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M5 3.25H14.5L19.75 8.5V23.25H5V3.25Z"
        fill="#F3F5F4"
        stroke="#25313C"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M14.5 3.25V8.5H19.75"
        fill="#FFFFFF"
        stroke="#25313C"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M8.2 9.4H12.4"
        stroke="#25313C"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
      <rect
        x="7.6"
        y="12.6"
        width="9.6"
        height="3.8"
        rx="1"
        fill="#C9DCEF"
        stroke="#244F78"
        strokeWidth="1.2"
      />
      <path
        d="M17.2 14.5H20.8"
        stroke="#244F78"
        strokeWidth="1.2"
      />
      <circle cx="17.2" cy="14.5" r="1.3" fill="#244F78" />
      <path
        d="M8.2 19.6H13.4"
        stroke="#566470"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <circle
        cx="20.6"
        cy="20.4"
        r="5"
        fill="#CFE5D4"
        stroke="#25313C"
        strokeWidth="1.4"
      />
      <path
        d="M18.3 20.4L19.9 22L23 18.8"
        stroke="#25313C"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
