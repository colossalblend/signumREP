import { invoke } from "@tauri-apps/api/core";
import { revealWindow } from "./lib/startup";

   
                                                                          
                                                
  
                               
                              
                    
                                           
                                               
   
function installContextMenuGuard() {
  document.addEventListener(
    "contextmenu",
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        event.preventDefault();
        return;
      }
      const allow = target.closest(
        [
          "input",
          "textarea",
          "select",
          "[contenteditable='true']",
          "[contenteditable='']",
          "[data-allow-context-menu]",
          ".select-text",
        ].join(","),
      );
      if (allow) return;
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true },
  );
}

installContextMenuGuard();

async function boot() {
  const [{ mount }, uninstall] = await Promise.all([
    import("./mount"),
    invoke<boolean>("is_uninstall_mode").catch(() => false),
  ]);
  if (uninstall) revealWindow(true);
  mount(uninstall);
}

void boot().catch(() => {
  revealWindow(true);
  const retry = document.createElement("button");
  retry.textContent = "Повторить запуск";
  retry.onclick = () => location.reload();
  document.getElementById("root")?.replaceChildren(retry);
});
