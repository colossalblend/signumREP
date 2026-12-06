// Официальное фото модели для крупной карточки подтверждения устройства.
// В списке моделей остаётся лёгкий PhoneGlyph: десятки внешних изображений при открытии
// шита ухудшили бы первый рендер и расходовали трафик Telegram WebView.
//
// Поведение:
// 1. Пока фото грузится, видна SVG-подложка (PhoneGlyph) — карточка никогда не пустая.
// 2. После onLoad фото проявляется через opacity (композитное свойство, без перерисовки).
// 3. Ошибка загрузки или неизвестная модель → остаётся только SVG, без иконки битой картинки.

import { useState } from "react";
import { PhoneGlyph } from "./PhoneGlyph";
import "./phone-product-image.css";

interface ProductImage {
  match: RegExp;
  src: string;
  /** Короткое имя семейства для диагностики DOM и будущих визуальных тестов. */
  family: string;
}

const CDN = "https://cdsassets.apple.com/live/7WUAS350/images/iphone";

// Только проверенные изображения с официального CDN Apple из справочника моделей:
// https://support.apple.com/ru-ru/108044
// Более частные модели должны идти раньше общих.
const PRODUCT_IMAGES: ProductImage[] = [
  { match: /iphone duo/i, family: "iphone-duo", src: `${CDN}/iphone-duo/iphone-duo-colors.png` },
  { match: /iphone 18 pro max/i, family: "iphone-18-pro-max", src: `${CDN}/iphone-18-pro-max-colors.png` },
  { match: /iphone 18 pro/i, family: "iphone-18-pro", src: `${CDN}/iphone-18-pro-colors.png` },
  { match: /iphone 17 pro max/i, family: "iphone-17-pro-max", src: `${CDN}/iphone-17-pro-max-colors.png` },
  { match: /iphone 17 pro/i, family: "iphone-17-pro", src: `${CDN}/iphone-17-pro-colors.png` },
  { match: /^iphone 17(?:$|\s+(?:plus|mini))/i, family: "iphone-17", src: `${CDN}/iphone-17-colors.png` },
  { match: /iphone air/i, family: "iphone-air", src: `${CDN}/iphone-air-colors.png` },
  { match: /iphone 16 pro/i, family: "iphone-16-pro", src: `${CDN}/iphone-16-pro-colors.png` },
  { match: /^iphone 16(?:$|\s+(?:plus|mini))/i, family: "iphone-16", src: `${CDN}/iphone-16-colors.png` },
  { match: /iphone 14 pro/i, family: "iphone-14-pro", src: `${CDN}/iphone-14-pro-colors.png` },
];

function imageFor(model: string) {
  const name = model.trim();
  return PRODUCT_IMAGES.find(({ match }) => match.test(name));
}

/** Рендеры Apple «*-colors.png» альбомные (~4:3), поэтому контейнер шире, чем выше. */
const ASPECT = 1.3;

// React 18 не знает проп fetchPriority, но пропускает неизвестные атрибуты в нижнем
// регистре в DOM как есть. Спред вместо @ts-expect-error: сборка не зависит от того,
// появится ли атрибут в типах.
const HIGH_PRIORITY = { fetchpriority: "high" } as object;

export function PhoneProductImage({ model, size = 96 }: { model: string; size?: number }) {
  const image = imageFor(model);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);

  const photo = image && failedSrc !== image.src ? image : null;
  const loaded = photo !== null && loadedSrc === photo.src;
  const width = photo ? Math.round(size * ASPECT) : size;

  return (
    <span
      className={`phone-product-image${photo ? "" : " phone-product-image--fallback"}${loaded ? " is-loaded" : ""}`}
      data-family={image?.family}
      style={{ width, height: size }}
      aria-hidden="true"
    >
      {/* SVG-подложка: видна до загрузки фото и навсегда, если фото нет. */}
      <span className="phone-product-image__glyph">
        <PhoneGlyph model={model} size={Math.round(size * 0.78)} />
      </span>
      {photo && (
        <img
          key={photo.src}
          src={photo.src}
          alt=""
          width={width}
          height={size}
          decoding="async"
          loading="eager"
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={() => setLoadedSrc(photo.src)}
          onError={() => setFailedSrc(photo.src)}
          {...HIGH_PRIORITY}
        />
      )}
    </span>
  );
}
