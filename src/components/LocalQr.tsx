import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";

// Activation data and private LAN links never leave this WebView.
export default function LocalQr({ value, alt, onError, className }: {
  value: string; alt: string; onError: () => void; className?: string;
}) {
  const [image, setImage] = useState<{ value: string; src: string }>();
  const fail = useRef(onError);
  fail.current = onError;
  useEffect(() => {
    let active = true;
    void QRCode.toDataURL(value, { width: 400, margin: 4 }).then(src => {
      if (active) setImage({ value, src });
    }, () => { if (active) fail.current(); });
    return () => { active = false; };
  }, [value]);
  return image?.value === value ? <img src={image.src} alt={alt} width={200} height={200} className={className} onError={onError} /> : null;
}
