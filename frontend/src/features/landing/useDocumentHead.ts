import { useEffect } from 'react';

/**
 * The HTML shell (index.html) is shared by every page, so a page that wants its own title, description and canonical address sets them while it is
 * on screen and puts the previous values back when it leaves (the next page then starts from what the shell says).
 */
export function useDocumentHead({
  title,
  description,
  canonicalPath,
}: {
  title: string;
  description: string;
  canonicalPath: string;
}): void {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = title;

    let meta = document.head.querySelector<HTMLMetaElement>('meta[name="description"]');
    const createdMeta = !meta;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'description';
      document.head.appendChild(meta);
    }
    const previousDescription = meta.getAttribute('content');
    meta.setAttribute('content', description);

    let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const createdLink = !link;
    if (!link) {
      link = document.createElement('link');
      link.rel = 'canonical';
      document.head.appendChild(link);
    }
    const previousHref = link.getAttribute('href');
    link.setAttribute('href', `${window.location.origin}${canonicalPath}`);

    return () => {
      document.title = previousTitle;
      if (createdMeta) meta.remove();
      else if (previousDescription === null) meta.removeAttribute('content');
      else meta.setAttribute('content', previousDescription);
      if (createdLink) link.remove();
      else if (previousHref === null) link.removeAttribute('href');
      else link.setAttribute('href', previousHref);
    };
  }, [title, description, canonicalPath]);
}
