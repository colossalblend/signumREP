import { HashRouter } from "react-router-dom";
import { LazyMotion, MotionConfig } from "motion/react";
import { MeProvider } from "./MeProvider";
import { Shell } from "./Shell";

// Возможности motion грузятся отдельным чанком (lib/motionFeatures.ts). Импорт стартует при
// загрузке модуля App — к моменту, когда профиль загружен и снимается заставка, он уже готов.
const motionFeatures = import("../lib/motionFeatures").then((m) => m.default);
const loadMotionFeatures = () => motionFeatures;

export default function App() {
  return (
    <HashRouter>
      <LazyMotion features={loadMotionFeatures} strict>
        <MotionConfig reducedMotion="user">
          <MeProvider>
            <Shell />
          </MeProvider>
        </MotionConfig>
      </LazyMotion>
    </HashRouter>
  );
}
