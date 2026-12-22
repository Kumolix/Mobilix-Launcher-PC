import { h, t, row, group, openUrl } from "../lib.js";
import { registerPage } from "../shell.js";

registerPage("social", ["Соцсети", "Social"], () => {
  const link = (name, sub, url) => row(name, sub, h("button", { class: "btn pri", onclick: () => openUrl(url) }, t("Открыть", "Open")));
  return [
    group(t("Mobilix в сети", "Mobilix online"), true,
      link(t("Сайт", "Website"), "kumolix.github.io/Mobilix-Launcher-for-Minecraft", "https://kumolix.github.io/Mobilix-Launcher-for-Minecraft/"),
      link("GitHub · PC", "Kumolix/Mobilix-Launcher-PC", "https://github.com/Kumolix/Mobilix-Launcher-PC"),
      link("GitHub · Android", "Kumolix/Mobilix-Launcher-for-Minecraft", "https://github.com/Kumolix/Mobilix-Launcher-for-Minecraft"),
      link("Telegram", "@MOBILIX_LAUNCHER", "https://t.me/mobilix_launcher"),
      link("TikTok", "@mobilix_launcher", "https://www.tiktok.com/@mobilix_launcher")),
    h("p", { class: "note" }, t("Разработчик: Kumolix. Основано на Mobilix Launcher for Minecraft.", "Developer: Kumolix. Based on Mobilix Launcher for Minecraft.")),
  ];
});
