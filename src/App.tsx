import { createHashRouter, Navigate, RouterProvider } from "react-router-dom";
import Layout from "./components/Layout";
import Catalog from "./pages/Catalog";
import { About, Account, Devices, Installs, IpaLibrary, IpaSigning, Settings } from "./routes";

const router = createHashRouter([{ path: "/", element: <Layout />, children: [
  { index: true, element: <Catalog /> },
  // Поиск по App Store теперь вкладка Каталога; старые ссылки ведём туда.
  { path: "find", element: <Navigate to="/?scope=store" replace /> },
  // Market оставлен в исходниках, но скрыт из desktop-приложения.
  { path: "market", element: <Navigate to="/" replace /> },
  { path: "devices", element: <Devices /> },
  { path: "account", element: <Account /> },
  { path: "installs", element: <Installs /> },
  { path: "ipa-signing", element: <IpaSigning /> },
  { path: "library", element: <IpaLibrary /> },
  { path: "settings", element: <Settings /> },
  { path: "settings/about", element: <About /> },
  { path: "*", element: <Navigate to="/" replace /> },
] }]);
export default function App() { return <RouterProvider router={router} />; }
