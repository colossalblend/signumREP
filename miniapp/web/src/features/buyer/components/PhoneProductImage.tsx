// Официальное фото модели для крупной карточки подтверждения устройства.
// В списке моделей остаётся лёгкий PhoneGlyph: десятки внешних изображений при открытии
// шита ухудшили бы первый рендер и расходовали трафик Telegram WebView.

import { useEffect, useState } from "react";
import { PhoneGlyph } from "./PhoneGlyph";
import "./phone-product-image.css";

interface ProductImage {
  match: RegExp;
  src: string;
  /** Короткое имя семейства для диагностик DOM и будущих визуальных тестов. */
  family: string;
}

// Только проверенные изображения с официального CDN Apple из справочника моделей:
// https://support.apple.com/ru-ru/108044
// Более частные модели должны идти раньше общих.
const PRODUCT_IMAGES: ProductImage[] = [
  {
    match: /iphone duo/i,
    family: "iphone-duo",
    src: "https://cdsassets.apple.com/live/7WUAS350/images/iphone/iphone-duo/iphone-duo-colors.png",
  },
  {
    match: /iphone 18 pro max/i,
    family: "iphone-18-pro-max",
    src: "https://cdsassets.apple.com/live/7WUAS350/images/iphone/iphone-18-pro-max-colors.png",
  },
  {
    match: /iphone 18 pro/i,
    family: "iphone-18-pro",
    src: "https://cdsassets.apple.com/live/7WUAS350/images/iphone/iphone-18-pro-colors.png",
  },
  {
    match: /iphone 17 pro max/i,
    family: "iphone-17-pro-max",
    src: "https://cdsassets.apple.com/live/7WUAS350/images/iphone/iphone-17-pro-max-colors.png",
  },
  {
    match: /iphone 17 pro/i,
    family: "iphone-17-pro",
    src: "https://cdsassets.apple.com/live/7WUAS350/images/iphone/iphone-17-pro-colors.png",
  },
  {
    match: /^iphone 17(?:$|\s+(?:plus|mini))/i,
    family: "iphone-17",
    src: "https://cdsassets.apple.com/live/7WUAS350/images/iphone/iphone-17-colors.png",
  },
  {
    match: /iphone air/i,
    family: "iphone-air",
    src: "https://cdsassets.apple.com/live/7WUAS350/images/iphone/iphone-air-colors.png",
  },
  {
    match: /iphone 16 pro/i,
    family: "iphone-16-pro",
    src: "https://cdsassets.apple.com/live/7WUAS350/images/iphone/iphone-16-pro-colors.png",
  },
  {
    match: /^iphone 16(?:$|\s+(?:plus|mini))/i,
    family: "iphone-16",
    src: "https://cdsassets.apple.com/live/7WUAS350/images/iphone/iphone-16-colors.png",
  },
  {
    match: /iphone 14 pro/i,
    family: "iphone-14-pro",
    src: "https://cdsassets.apple.com/live/7WUAS350/images/iphone/iphone-14-pro-colors.png",
  },
];

function imageFor(model: string) {
  return PRODUCT_IMAGES.find(({ match }) => match.test(model));
}

export function PhoneProductImage({ model, size = 96 }: { model: string; size?: number }) {
  const image = imageFor(model);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    setFailedSrc(null);
  }, [model]);

  // CDN недоступен, модель старая или URL изменился: карточка не ломается и не
  // показывает системную иконку битого изображения, а мгновенно возвращается к SVG.
  if (!image || failedSrc === image.src) {
    return (
      <span className="phone-product-image phone-product-image--fallback" style={{ width: size, height: size }} aria-hidden="true">
        <PhoneGlyph model={model} size={Math.round(size * 0.78)} />
      </span>
    );
  }

  return (
    <span
      className="phone-product-image"
      data-family={image.family}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <img
        src={image.src}
        alt=""
        width={size}
        height={size}
        decoding="async"
        loading="eager"
        draggable={false}
        onError={() => setFailedSrc(image.src)}
      />
    </span>
  );
}
