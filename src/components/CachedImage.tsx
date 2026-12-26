import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from "react";
import { catalogCommand } from "../lib/catalogRequest";
import { forgetImage, imageKey, resolveImage } from "../lib/catalogImages";
import { queueArtwork } from "../lib/artworkQueue";

type Props = ComponentPropsWithoutRef<"img"> & { src: string };

function artworkObserver(rootMargin: string) {
  const callbacks = new Map<Element, (intersecting: boolean) => void>();
  let observer: IntersectionObserver | undefined;
  return (node: Element, callback: (intersecting: boolean) => void) => {
    observer ??= new IntersectionObserver(entries => {
      for (const entry of entries) callbacks.get(entry.target)?.(entry.isIntersecting);
    }, { rootMargin });
    callbacks.set(node, callback);
    observer.observe(node);
    return () => {
      callbacks.delete(node);
      observer?.unobserve(node);
      if (!callbacks.size) { observer?.disconnect(); observer = undefined; }
    };
  };
}

const watchViewport = artworkObserver("0px");
const watchMargin = artworkObserver("400px");

export default function CachedImage({ src, ...props }: Props) {
  const key = imageKey(src);
  if (!key) return <img {...props} src={src} />;
  return <Artwork key={key} cacheKey={key} src={src} {...props} />;
}

function Artwork({ cacheKey, src, onError, ...props }: Props & { cacheKey: string }) {
  const node = useRef<HTMLImageElement>(null);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let task: ReturnType<typeof queueArtwork> | undefined;
    let controller: AbortController | undefined;
    let near = false, visible = false;
    const stop = () => {
      task?.cancel();
      task = undefined;
      controller?.abort();
      controller = undefined;
    };
    const update = () => {
      if (!visible && !near) {
        if (task) { stop(); setUrl(undefined); }
        return;
      }
      if (task) {
        task.setBackground(!visible);
        return;
      }
      controller = new AbortController();
      const { signal } = controller;
      task = queueArtwork(() => resolveImage(cacheKey, signal, data => setUrl(data === cacheKey ? src : data),
        shared => catalogCommand<string | null>("public_catalog_image", { url: src }, shared)), !visible);
    };
    let viewport: (() => void) | undefined, margin: (() => void) | undefined;
    if (props.loading === "lazy" && node.current && typeof IntersectionObserver !== "undefined") {
      viewport = watchViewport(node.current, value => { visible = value; update(); });
      if (!document.documentElement.classList.contains("lite")) {
        margin = watchMargin(node.current, value => { near = value; update(); });
      }
    } else { visible = true; update(); }
    return () => { viewport?.(); margin?.(); stop(); };
  }, [cacheKey, src, props.loading]);

  return <img {...props} ref={node} src={url} onError={event => {
    if (url?.startsWith("data:")) {
      forgetImage(cacheKey);
      setUrl(src);
    } else onError?.(event);
  }} />;
}
