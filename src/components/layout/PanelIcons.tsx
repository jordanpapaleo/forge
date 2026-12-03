export function AnvilMark({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`${className} text-warning`}
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M3 7h13c0 2.2 1.8 4 4 4v1h-5.5c-.8 0-1.5.7-1.5 1.5V15h2v2H9v-2h2v-1.5c0-.8-.7-1.5-1.5-1.5H7C4.8 12 3 9.8 3 7z" />
    </svg>
  );
}
