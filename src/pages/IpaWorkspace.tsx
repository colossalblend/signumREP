import { BadgeCheck, Library } from "lucide-react";
import { Activity } from "react";
import { useNavigate } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import { IpaLibrary, IpaSigning } from "../routes";

export default function IpaWorkspace({ library = false }: { library?: boolean }) {
  const navigate = useNavigate();
  return (
    <div className="mx-auto max-w-6xl p-7 lg:p-9">
      <PageHeader title="IPA-файл" subtitle={library
        ? "Файлы из папки экспорта Signum и IPA, добавленные с компьютера."
        : "Установите приложение на iPhone или сохраните подписанную копию."} />
      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-3 gap-y-4 motion-reduce:[&_button]:!transition-none">
        <div className="scope-switch flex-wrap" role="group" aria-label="Раздел IPA">
          <button type="button" className={!library ? "is-active" : ""} aria-pressed={!library}
            onClick={() => library && navigate("/ipa-signing")}>
            <BadgeCheck size={16} aria-hidden />Установка и подпись
          </button>
          <button type="button" className={library ? "is-active" : ""} aria-pressed={library}
            onClick={() => !library && navigate("/library")}>
            <Library size={16} aria-hidden />Медиатека IPA
          </button>
        </div>
        <Activity mode={library ? "hidden" : "visible"}>
          <IpaSigning />
        </Activity>
        {library && <IpaLibrary />}
      </div>
    </div>
  );
}
