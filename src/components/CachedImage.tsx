import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from "react";
import { catalogCommand } from "../lib/catalogRequest";
import { forgetImage, imageKey, resolveImage } from "../lib/catalogImages";

type Props = ComponentPropsWithoutRef<"img"> & { src: string };

export default function CachedImage({ src, ...props }: Props) {
  const key = imageKey(src);
  if (!key) return <img {...props} src={src} />;
  return <Artwork key={key} cacheKey={key} src={src} {...props} />;
}

function Artwork({ cacheKey, src, onError, ...props }: Props & { cacheKey: string }) {
  const node = useRef<HTMLImageElement>(null);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    const start = () => {
      void resolveImage(cacheKey, controller.signal, data => setUrl(data === cacheKey ? src : data),
        signal => catalogCommand<string | null>("public_catalog_image", { url: src }, signal));
    };
    let observer: IntersectionObserver | undefined;
    if (props.loading === "lazy" && node.current && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          observer?.disconnect();
          start();
        }
      }, { rootMargin: "400px" });
      observer.observe(node.current);
    } else start();
    return () => { observer?.disconnect(); controller.abort(); };
  }, [cacheKey, src, props.loading]);

  return <img {...props} ref={node} src={url} onError={event => {
    if (url?.startsWith("data:")) {
      forgetImage(cacheKey);
      setUrl(src);
    } else onError?.(event);
  }} />;
}
