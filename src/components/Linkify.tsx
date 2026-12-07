/** Plain report text → links clickable (links to this app open in place, shown as a short path). */
export function Linkify({ text }: { text: string }) {
  return (
    <>
      {text.split(/(https?:\/\/[^\s]+)/g).map((part, i) =>
        /^https?:\/\//.test(part) ? (
          <a key={i} href={part} target={part.includes("kavix-mkt-center") ? undefined : "_blank"} rel="noopener">
            {part.replace(/^https?:\/\/kavix-mkt-center\.vercel\.app/, "")}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}
