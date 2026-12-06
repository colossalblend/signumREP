// Полный набор возможностей motion (анимации, жесты, drag, layout/layoutId) — отдельным
// чанком. Компоненты используют лёгкий `m` (импорт `m as motion`), а этот модуль подгружается
// асинхронно в LazyMotion (app/App.tsx) — параллельно с загрузкой профиля, до первого экрана.
import { domMax } from "motion/react";

export default domMax;
