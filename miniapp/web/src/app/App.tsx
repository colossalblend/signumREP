import { HashRouter } from "react-router-dom";
import { MotionConfig } from "motion/react";
import { MeProvider } from "./MeProvider";
import { Shell } from "./Shell";

export default function App() {
  return (
    <HashRouter>
      <MotionConfig reducedMotion="user">
        <MeProvider>
          <Shell />
        </MeProvider>
      </MotionConfig>
    </HashRouter>
  );
}
