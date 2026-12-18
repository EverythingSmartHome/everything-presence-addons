export function FirmwareNotes({ summary, url }: { summary?: string; url?: string }) {
  if (typeof summary !== 'string' || !summary.trim()) return null;
  const breaking = /^breaking change\b/im.test(summary);
  return (
    <div className={breaking
      ? 'mt-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm text-amber-100'
      : 'mt-2 text-sm text-slate-300'}>
      <p className="whitespace-pre-line break-words">{summary}</p>
      {typeof url === 'string' && /^https:\/\//i.test(url) && (
        <a className="mt-1 inline-block underline" href={url} target="_blank" rel="noopener noreferrer">
          Full release notes
        </a>
      )}
    </div>
  );
}
